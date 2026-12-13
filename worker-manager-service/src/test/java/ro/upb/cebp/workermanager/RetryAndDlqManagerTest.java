package ro.upb.cebp.workermanager;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;
import ro.upb.cebp.workermanager.registry.HeartbeatWatchdog;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;
import ro.upb.cebp.workermanager.scheduler.JobDispatcher;
import ro.upb.cebp.workermanager.scheduler.RetryAndDlqManager;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class RetryAndDlqManagerTest {

    @SuppressWarnings("unchecked")
    @Test
    void retriesUpToThreeAttemptsThenRoutesToDlqAndReplaysCleanly() {
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        JobDispatcher dispatcher = new JobDispatcher(kafka, metrics);
        RetryAndDlqManager retryManager = new RetryAndDlqManager(dispatcher, metrics, kafka);

        AnalyticalJobMessage job = new AnalyticalJobMessage("job-1", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                TransitSource.TFNSW, "T1", "T1 Western", 1, Instant.now(), List.of());
        dispatcher.dispatch(job);

        // Attempt 1 fails -> retried as attempt 2 (marked replayed=true)
        retryManager.handleFailure("job-1", "worker-1", "Transient error 1");
        assertEquals(1, metrics.pendingJobs());
        assertEquals(2, dispatcher.getInFlight("job-1").attemptCount());
        assertTrue(retryManager.listFailures().getFirst().replayed());

        // Attempt 2 fails -> retried as attempt 3
        retryManager.handleFailure("job-1", "worker-1", "Transient error 2");
        assertEquals(1, metrics.pendingJobs());
        assertEquals(3, dispatcher.getInFlight("job-1").attemptCount());

        // Attempt 3 fails -> routed to DLQ (marked replayed=false)
        retryManager.handleFailure("job-1", "worker-1", "Permanent failure");
        assertEquals(0, metrics.pendingJobs());
        assertNull(dispatcher.getInFlight("job-1"));
        assertFalse(retryManager.listFailures().getFirst().replayed());

        ArgumentCaptor<AnalyticalJobMessage> dlqCaptor = ArgumentCaptor.forClass(AnalyticalJobMessage.class);
        verify(kafka).send(eq(RetryAndDlqManager.DLQ_TOPIC), eq("job-1"), dlqCaptor.capture());
        assertEquals(3, dlqCaptor.getValue().attemptCount());

        // Manual replay from DLQ resets attemptCount=1 and flips replayed=true
        List<String> replayed = retryManager.replay(List.of("job-1", "missing-id", "job-1"));
        assertEquals(List.of("job-1"), replayed);
        assertEquals(1, metrics.pendingJobs());
        assertEquals(1, dispatcher.getInFlight("job-1").attemptCount());
        assertTrue(retryManager.listFailures().stream().allMatch(f -> f.replayed()));
    }

    @SuppressWarnings("unchecked")
    @Test
    void watchdogRecoversJobsTimedOutBeyondThirtySeconds() throws Exception {
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        JobDispatcher dispatcher = new JobDispatcher(kafka, metrics);
        RetryAndDlqManager retryManager = new RetryAndDlqManager(dispatcher, metrics, kafka);
        WorkerRegistryService registry = new WorkerRegistryService();
        HeartbeatWatchdog watchdog = new HeartbeatWatchdog(registry, dispatcher, retryManager);

        AnalyticalJobMessage job = new AnalyticalJobMessage("job-slow", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                TransitSource.TFNSW, "333", "Route 333", 1, Instant.now(), List.of());
        dispatcher.dispatch(job);
        registry.accept(new WorkerTelemetryMessage("worker-1", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-slow", null, 0, 0, null, Instant.now()));

        // Backdate dispatchedAt entry by 45s to simulate a stuck job
        var field = JobDispatcher.class.getDeclaredField("dispatchedAt");
        field.setAccessible(true);
        @SuppressWarnings("unchecked")
        var map = (java.util.Map<String, Instant>) field.get(dispatcher);
        map.put("job-slow", Instant.now().minusSeconds(45));

        watchdog.detectTimedOutJobs();

        assertEquals(WorkerStatus.ACTIVE, registry.get("worker-1").status());
        assertNull(registry.get("worker-1").currentJobId());
        assertEquals(2, dispatcher.getInFlight("job-slow").attemptCount());
        verify(kafka).send(eq(KafkaTopics.ANALYTICS_JOBS), eq("job-slow"), eq(dispatcher.getInFlight("job-slow")));
    }
}
