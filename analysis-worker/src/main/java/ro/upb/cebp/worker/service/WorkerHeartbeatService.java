package ro.upb.cebp.worker.service;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;

import java.time.Instant;
import java.util.Map;

/**
 * Broadcasts a heartbeat to {@code worker.telemetry} for every worker in the pool every 5 seconds,
 * and on demand (for example right after the pool is scaled).
 * DEAD workers are skipped so that a simulated crash makes Worker Manager see them go silent.
 */
@Service
public class WorkerHeartbeatService {

    private final VirtualWorkerPoolManager workerPoolManager;
    private final WorkerTelemetryPublisher telemetryPublisher;

    public WorkerHeartbeatService(VirtualWorkerPoolManager workerPoolManager,
                                  WorkerTelemetryPublisher telemetryPublisher) {
        this.workerPoolManager = workerPoolManager;
        this.telemetryPublisher = telemetryPublisher;
    }

    @Scheduled(fixedRate = 5000)
    public void emitHeartbeats() {
        Instant now = Instant.now();
        for (Map.Entry<String, WorkerStatus> entry : workerPoolManager.getWorkerPool().entrySet()) {
            if (entry.getValue() == WorkerStatus.DEAD) {
                continue; // Simulated crashed worker stops sending heartbeats!
            }
            telemetryPublisher.publishHeartbeat(
                    entry.getKey(),
                    entry.getValue(),
                    workerPoolManager.getProcessedJobs(entry.getKey()),
                    workerPoolManager.getFailedJobs(entry.getKey()),
                    now);
        }
    }
}
