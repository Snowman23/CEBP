package ro.upb.cebp.worker.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class WorkerHeartbeatServiceTest {

    private VirtualWorkerPoolManager pool;
    private KafkaTemplate<String, Object> telemetryKafka;
    private WorkerHeartbeatService service;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        telemetryKafka = Mockito.mock(KafkaTemplate.class);
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));
        service = new WorkerHeartbeatService(pool, new WorkerTelemetryPublisher(telemetryKafka));
    }

    @Test
    void publishesAHeartbeatForEveryWorkerKeyedByWorkerId() {
        service.emitHeartbeats();

        Map<String, WorkerTelemetryMessage> sent = sentHeartbeats();
        assertEquals(Set.of("worker-1", "worker-2"), sent.keySet());
        sent.forEach((workerId, message) -> {
            assertEquals(workerId, message.workerId());
            assertEquals(TelemetryEventType.HEARTBEAT, message.eventType());
            assertEquals(WorkerStatus.ACTIVE, message.workerStatus());
            assertNull(message.currentJobId());
            assertNull(message.durationMs());
            assertNull(message.errorMessage());
            assertEquals(0, message.processedJobsTotal());
            assertEquals(0, message.failedJobsTotal());
        });
        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-1"), any());
        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-2"), any());
    }

    @Test
    void heartbeatsAreSentForLiveWorkersOnly() {
        pool.markWorkerDead("worker-2");

        service.emitHeartbeats();

        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-1"), any());
        Mockito.verify(telemetryKafka, Mockito.never()).send(any(String.class), eq("worker-2"), any());
    }

    @Test
    void killedWorkerIsNoLongerHeartbeating() {
        pool.markWorkerDead("worker-1");

        service.emitHeartbeats();

        Mockito.verify(telemetryKafka, Mockito.never()).send(any(String.class), eq("worker-1"), any());
        assertTrue(pool.getWorkerPool().containsKey("worker-1"));
    }

    @Test
    void nothingIsPublishedWhenEveryWorkerIsDead() {
        pool.markWorkerDead("worker-1");
        pool.markWorkerDead("worker-2");

        service.emitHeartbeats();

        Mockito.verifyNoInteractions(telemetryKafka);
    }

    @Test
    void busyWorkersReportBusyStatus() {
        String busyWorker = pool.selectAvailableWorker("job-1").orElseThrow();

        service.emitHeartbeats();

        assertEquals(WorkerStatus.BUSY, sentHeartbeats().get(busyWorker).workerStatus());
    }

    @Test
    void drainingWorkersKeepHeartbeatingWithDrainingStatus() {
        String drainingWorker = pool.selectAvailableWorker("job-1").orElseThrow();
        assertTrue(pool.markWorkerDraining(drainingWorker));

        service.emitHeartbeats();

        Map<String, WorkerTelemetryMessage> sent = sentHeartbeats();
        assertEquals(2, sent.size());
        assertEquals(WorkerStatus.DRAINING, sent.get(drainingWorker).workerStatus());
    }

    @Test
    void handlesManyWorkersWithTheirOwnStatuses() {
        pool.scalePool(5);
        pool.markWorkerDead("worker-3");

        service.emitHeartbeats();

        assertEquals(Set.of("worker-1", "worker-2", "worker-4", "worker-5"), sentHeartbeats().keySet());
    }

    @Test
    void heartbeatsCarryEachWorkersCountersAndASharedTimestamp() {
        pool.markWorkerBusy("worker-1");
        pool.recordJobCompleted("worker-1");
        pool.markWorkerBusy("worker-1");
        pool.recordJobCompleted("worker-1");
        pool.markWorkerBusy("worker-1");
        pool.recordJobFailed("worker-1");

        Instant before = Instant.now();
        service.emitHeartbeats();
        Instant after = Instant.now();

        Map<String, WorkerTelemetryMessage> sent = sentHeartbeats();
        assertEquals(2, sent.get("worker-1").processedJobsTotal());
        assertEquals(1, sent.get("worker-1").failedJobsTotal());
        assertEquals(0, sent.get("worker-2").processedJobsTotal());
        assertEquals(0, sent.get("worker-2").failedJobsTotal());

        Instant timestamp = sent.get("worker-1").timestamp();
        assertNotNull(timestamp);
        assertFalse(timestamp.isBefore(before) || timestamp.isAfter(after));
        assertEquals(timestamp, sent.get("worker-2").timestamp());
    }

    @Test
    void publicationFailureForOneWorkerDoesNotStopTheOthers() {
        pool.scalePool(3);
        Mockito.when(telemetryKafka.send(any(String.class), eq("worker-1"), any()))
                .thenThrow(new IllegalStateException("producer closed"));

        service.emitHeartbeats();

        Mockito.verify(telemetryKafka).send(any(String.class), eq("worker-2"), any());
        Mockito.verify(telemetryKafka).send(any(String.class), eq("worker-3"), any());
    }

    @Test
    void asyncPublicationFailuresAreSwallowedForEveryWorker() {
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.failedFuture(new RuntimeException("broker down")));

        service.emitHeartbeats();

        Mockito.verify(telemetryKafka, Mockito.times(2)).send(any(String.class), any(String.class), any());
    }

    @Test
    void isScheduledEveryFiveSeconds() throws NoSuchMethodException {
        Scheduled scheduled = WorkerHeartbeatService.class.getMethod("emitHeartbeats")
                .getAnnotation(Scheduled.class);

        assertNotNull(scheduled);
        assertEquals(5000L, scheduled.fixedRate());
    }

    private Map<String, WorkerTelemetryMessage> sentHeartbeats() {
        List<WorkerTelemetryMessage> messages = Mockito.mockingDetails(telemetryKafka).getInvocations().stream()
                .filter(invocation -> invocation.getMethod().getName().equals("send"))
                .map(invocation -> (WorkerTelemetryMessage) invocation.getArgument(2))
                .toList();
        return messages.stream().collect(Collectors.toMap(WorkerTelemetryMessage::workerId, message -> message));
    }
}
