package ro.upb.cebp.worker.messaging;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.topics.KafkaTopics;

import java.time.Instant;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class WorkerTelemetryPublisherTest {

    private KafkaTemplate<String, Object> kafkaTemplate;
    private WorkerTelemetryPublisher publisher;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        kafkaTemplate = Mockito.mock(KafkaTemplate.class);
        publisher = new WorkerTelemetryPublisher(kafkaTemplate);
    }

    @Test
    void publishesHeartbeatToTelemetryTopicKeyedByWorkerId() {
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));
        Instant now = Instant.now();

        boolean sent = publisher.publishHeartbeat("worker-2", WorkerStatus.BUSY, 7, 1, now).join();

        assertTrue(sent);
        ArgumentCaptor<Object> value = ArgumentCaptor.forClass(Object.class);
        Mockito.verify(kafkaTemplate).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-2"), value.capture());
        WorkerTelemetryMessage message = (WorkerTelemetryMessage) value.getValue();
        assertEquals("worker-2", message.workerId());
        assertEquals(TelemetryEventType.HEARTBEAT, message.eventType());
        assertEquals(WorkerStatus.BUSY, message.workerStatus());
        assertNull(message.currentJobId());
        assertNull(message.durationMs());
        assertEquals(7, message.processedJobsTotal());
        assertEquals(1, message.failedJobsTotal());
        assertEquals(now, message.timestamp());
    }

    @Test
    void publishesJobCompletedWithJobDetails() {
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));

        assertTrue(publisher.publishJobCompleted("worker-1", "job-9", 42L, 3, 0).join());

        ArgumentCaptor<Object> value = ArgumentCaptor.forClass(Object.class);
        Mockito.verify(kafkaTemplate).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-1"), value.capture());
        WorkerTelemetryMessage message = (WorkerTelemetryMessage) value.getValue();
        assertEquals(TelemetryEventType.JOB_COMPLETED, message.eventType());
        assertEquals(WorkerStatus.ACTIVE, message.workerStatus());
        assertEquals("job-9", message.currentJobId());
        assertEquals(42L, message.durationMs());
        assertEquals(3, message.processedJobsTotal());
    }

    @Test
    void asyncSendFailureIsReportedWithoutThrowing() {
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.<SendResult<String, Object>>failedFuture(new RuntimeException("broker down")));

        assertFalse(publisher.publishHeartbeat("worker-1", WorkerStatus.ACTIVE, 0, 0, Instant.now()).join());
    }

    @Test
    void synchronousSendFailureIsReportedWithoutThrowing() {
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenThrow(new IllegalStateException("producer closed"));

        assertFalse(publisher.publishJobCompleted("worker-1", "job-1", 10L, 1, 0).join());
    }
}
