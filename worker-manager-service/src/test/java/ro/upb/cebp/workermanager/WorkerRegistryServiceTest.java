package ro.upb.cebp.workermanager;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

class WorkerRegistryServiceTest {
    @Test
    void heartbeatRefreshesWorkerAndStaleWorkerIsMarkedDead() {
        WorkerRegistryService registry = new WorkerRegistryService();
        Instant now = Instant.now();
        registry.accept(new WorkerTelemetryMessage("worker-a", TelemetryEventType.HEARTBEAT,
                WorkerStatus.ACTIVE, null, null, 0, 0, null, now.minusSeconds(20)));

        var dead = registry.markDeadWorkers(now, Duration.ofSeconds(15));

        assertEquals(1, dead.size());
        assertEquals("worker-a", dead.getFirst().workerId());
        assertEquals(WorkerStatus.DEAD, registry.get("worker-a").status());
    }

    @Test
    void completedTelemetryClearsTheWorkersCurrentJob() {
        WorkerRegistryService registry = new WorkerRegistryService();
        registry.accept(new WorkerTelemetryMessage("worker-a", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-a", null, 0, 0, null, Instant.now()));
        registry.accept(new WorkerTelemetryMessage("worker-a", TelemetryEventType.JOB_COMPLETED,
                WorkerStatus.ACTIVE, "job-a", 50L, 1, 0, null, Instant.now()));

        assertEquals(WorkerStatus.ACTIVE, registry.get("worker-a").status());
        assertNull(registry.get("worker-a").currentJobId());
        assertEquals(1, registry.get("worker-a").processedJobsCount());
    }

    @Test
    void registerStoresMetadataAndHeartbeatDoesNotClearBusyStatusMidJob() {
        WorkerRegistryService registry = new WorkerRegistryService();
        registry.register("worker-1", "analysis-worker", 8092, 4);

        var reg = registry.getRegistration("worker-1");
        assertNotNull(reg);
        assertEquals("analysis-worker", reg.host());
        assertEquals(8092, reg.port());
        assertEquals(4, reg.capacity());

        registry.accept(new WorkerTelemetryMessage("worker-1", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-99", null, 0, 0, null, Instant.now()));
        registry.accept(new WorkerTelemetryMessage("worker-1", TelemetryEventType.HEARTBEAT,
                WorkerStatus.ACTIVE, null, null, 0, 0, null, Instant.now()));

        assertEquals(WorkerStatus.BUSY, registry.get("worker-1").status());
        assertEquals("job-99", registry.get("worker-1").currentJobId());
    }

    @Test
    void reconcilePoolWorkersPrunesIdleAndDrainsBusyWithoutMarkingDead() {
        WorkerRegistryService registry = new WorkerRegistryService();
        Instant staleTime = Instant.now().minusSeconds(25);
        registry.register("worker-1");
        registry.register("worker-2");
        registry.register("worker-3");
        registry.accept(new WorkerTelemetryMessage("worker-3", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-3", null, 0, 0, null, staleTime));

        // Scale down to worker-1 only: worker-2 (idle) removed, worker-3 (busy) drained
        registry.reconcilePoolWorkers(List.of("worker-1"));

        assertNotNull(registry.get("worker-1"));
        assertNull(registry.get("worker-2"));
        assertEquals(WorkerStatus.DRAINING, registry.get("worker-3").status());

        // Watchdog must not mark DRAINING worker DEAD
        var dead = registry.markDeadWorkers(Instant.now(), Duration.ofSeconds(15));
        assertEquals(0, dead.size());
        assertEquals(WorkerStatus.DRAINING, registry.get("worker-3").status());

        // Completing the in-flight job removes the draining worker cleanly
        registry.accept(new WorkerTelemetryMessage("worker-3", TelemetryEventType.JOB_COMPLETED,
                WorkerStatus.ACTIVE, "job-3", 25L, 1, 0, null, Instant.now()));
        assertNull(registry.get("worker-3"));
    }

    @Test
    void clearCurrentJobForJobIdFreesTimedOutWorker() {
        WorkerRegistryService registry = new WorkerRegistryService();
        registry.accept(new WorkerTelemetryMessage("worker-1", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-timeout", null, 0, 0, null, Instant.now()));

        String freedWorker = registry.clearCurrentJobForJobId("job-timeout");
        assertEquals("worker-1", freedWorker);
        assertEquals(WorkerStatus.ACTIVE, registry.get("worker-1").status());
        assertNull(registry.get("worker-1").currentJobId());
    }

    @Test
    void markDeadWorkersClearsCurrentJobIdWhileReturningAbandonedJob() {
        WorkerRegistryService registry = new WorkerRegistryService();
        Instant now = Instant.now();
        registry.accept(new WorkerTelemetryMessage("worker-dead", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-abandoned", null, 0, 0, null, now.minusSeconds(20)));

        var dead = registry.markDeadWorkers(now, Duration.ofSeconds(15));

        assertEquals(1, dead.size());
        assertEquals("worker-dead", dead.getFirst().workerId());
        assertEquals("job-abandoned", dead.getFirst().currentJobId());
        assertEquals(WorkerStatus.DEAD, registry.get("worker-dead").status());
        assertNull(registry.get("worker-dead").currentJobId());
    }

    @Test
    void clearCurrentJobForJobIdSkipsDeadWorkersAndFreesLiveWorker() {
        WorkerRegistryService registry = new WorkerRegistryService();
        Instant now = Instant.now();
        // worker-dead reports DEAD heartbeat while still holding job-retried
        registry.accept(new WorkerTelemetryMessage("worker-dead", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-retried", null, 0, 0, null, now));
        registry.accept(new WorkerTelemetryMessage("worker-dead", TelemetryEventType.HEARTBEAT,
                WorkerStatus.DEAD, null, null, 0, 0, null, now));
        // worker-live takes over the retried job
        registry.accept(new WorkerTelemetryMessage("worker-live", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-retried", null, 0, 0, null, now));

        String freedWorker = registry.clearCurrentJobForJobId("job-retried");
        assertEquals("worker-live", freedWorker);
        assertEquals(WorkerStatus.ACTIVE, registry.get("worker-live").status());
        assertNull(registry.get("worker-live").currentJobId());
        assertEquals(WorkerStatus.DEAD, registry.get("worker-dead").status());

        // Subsequent call must ignore worker-dead and return null
        assertNull(registry.clearCurrentJobForJobId("job-retried"));
    }

    @Test
    void delayedJobStartedPreservesDrainingStatus() {
        WorkerRegistryService registry = new WorkerRegistryService();
        registry.register("worker-1");
        registry.register("worker-2");
        registry.accept(new WorkerTelemetryMessage("worker-2", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-1", null, 0, 0, null, Instant.now()));
        registry.reconcilePoolWorkers(List.of("worker-1"));
        assertEquals(WorkerStatus.DRAINING, registry.get("worker-2").status());

        registry.accept(new WorkerTelemetryMessage("worker-2", TelemetryEventType.JOB_STARTED,
                WorkerStatus.BUSY, "job-2", null, 0, 0, null, Instant.now()));
        assertEquals(WorkerStatus.DRAINING, registry.get("worker-2").status());
        assertEquals("job-2", registry.get("worker-2").currentJobId());
    }
}
