package ro.upb.cebp.worker.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

import java.time.Instant;
import java.util.Map;

/**
 * Member 3 Starter Controller & Dynamic Virtual Worker Pool Supervisor.
 * Consumes `analytics.jobs` (delegating each job to {@link AnalyticalJobProcessor}), exposes worker pool
 * controls, and broadcasts 5-second heartbeats to `worker.telemetry`.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Analysis Worker Pool Control", description = "Scale virtual worker instances, simulate worker crashes, and inject standalone test jobs")
public class AnalysisWorkerController {

    private final VirtualWorkerPoolManager workerPoolManager;
    private final WorkerTelemetryPublisher telemetryPublisher;
    private final AnalyticalJobProcessor jobProcessor;

    public AnalysisWorkerController(VirtualWorkerPoolManager workerPoolManager,
                                    WorkerTelemetryPublisher telemetryPublisher,
                                    AnalyticalJobProcessor jobProcessor) {
        this.workerPoolManager = workerPoolManager;
        this.telemetryPublisher = telemetryPublisher;
        this.jobProcessor = jobProcessor;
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

    @KafkaListener(topics = KafkaTopics.ANALYTICS_JOBS, groupId = "analysis-workers-group")
    public void onAnalyticalJob(AnalyticalJobMessage job) {
        jobProcessor.process(job);
    }

    @GetMapping("/worker-pool")
    @Operation(summary = "List all virtual worker instances and their status")
    public Map<String, Object> getWorkerPool() {
        return Map.of("workers", workerPoolManager.getWorkerPool(), "timestamp", Instant.now());
    }

    @PostMapping("/worker-pool/scale")
    @Operation(summary = "Scale the virtual worker pool up or down in <100ms")
    public Map<String, Object> scalePool(@RequestBody ScaleWorkerPoolRequest request) {
        int target = Math.max(VirtualWorkerPoolManager.MIN_WORKERS,
                Math.min(VirtualWorkerPoolManager.MAX_WORKERS, request.targetWorkerCount()));
        workerPoolManager.scalePool(target);
        emitHeartbeats();
        return Map.of("activeWorkers", workerPoolManager.getWorkerPool().keySet(), "reason", request.reason());
    }

    @PostMapping("/worker-pool/{workerId}/kill")
    @Operation(summary = "Simulate a worker crash (stops its 5s heartbeat so Worker Manager marks it DEAD)")
    public Map<String, Object> killWorker(@PathVariable String workerId) {
        workerPoolManager.markWorkerDead(workerId);
        return Map.of("workerId", workerId, "status", WorkerStatus.DEAD);
    }

    @PostMapping("/dev/inject-job")
    @Operation(summary = "[Member 3 Standalone Dev Tool] Execute a sample TfNSW analytical job directly without needing Worker Manager")
    public AnalyticalResultMessage devInjectJob(@RequestParam(defaultValue = "T1") String routeId) {
        AnalyticalJobMessage sample = SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, routeId);
        return jobProcessor.process(sample);
    }
}
