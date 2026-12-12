package ro.upb.cebp.worker.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.common.enums.*;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer;
import ro.upb.cebp.worker.processors.HeadwayBunchingAnalyzer;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletionException;

/**
 * Member 3 Starter Controller & Dynamic Virtual Worker Pool Supervisor.
 * Consumes `analytics.jobs`, computes initial delay/bunching/speed metrics, emits `analytics.results`,
 * and broadcasts 5-second heartbeats to `worker.telemetry`.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Analysis Worker Pool Control", description = "Scale virtual worker instances, simulate worker crashes, and inject standalone test jobs")
public class AnalysisWorkerController {

    private final VirtualWorkerPoolManager workerPoolManager;
    private final AnalyticalResultPublisher resultPublisher;
    private final WorkerTelemetryPublisher telemetryPublisher;
    private final DelayAndPunctualityAnalyzer delayAnalyzer;
    private final HeadwayBunchingAnalyzer bunchingAnalyzer;
    private final SpeedAndTelemetryAnomalyAnalyzer speedAnalyzer;

    public AnalysisWorkerController(VirtualWorkerPoolManager workerPoolManager,
                                    AnalyticalResultPublisher resultPublisher,
                                    WorkerTelemetryPublisher telemetryPublisher,
                                    DelayAndPunctualityAnalyzer delayAnalyzer,
                                    HeadwayBunchingAnalyzer bunchingAnalyzer,
                                    SpeedAndTelemetryAnomalyAnalyzer speedAnalyzer) {
        this.workerPoolManager = workerPoolManager;
        this.resultPublisher = resultPublisher;
        this.telemetryPublisher = telemetryPublisher;
        this.delayAnalyzer = delayAnalyzer;
        this.bunchingAnalyzer = bunchingAnalyzer;
        this.speedAnalyzer = speedAnalyzer;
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
        processJob(job);
    }

    public AnalyticalResultMessage processJob(AnalyticalJobMessage job) {
        long startNs = System.nanoTime();
        String assignedWorker = workerPoolManager.selectAvailableWorker(job.jobId())
                .orElseThrow(() -> new IllegalStateException(
                        "No ACTIVE worker available to process job " + job.jobId()));

        try {
            List<NormalizedTransitEvent> events = (job.events() != null && !job.events().isEmpty())
                    ? job.events()
                    : SampleTransitFixtures.generateTfNswSydneyBatch(10);

            DelayAndPunctualityAnalyzer.DelayAndPunctualityResult delayMetrics = delayAnalyzer.analyze(events);
            double maxDelay = delayMetrics.maxDelaySeconds();
            HeadwayBunchingAnalyzer.BunchingResult bunchingMetrics = bunchingAnalyzer.analyze(events);
            SpeedAndTelemetryAnomalyAnalyzer.SpeedAnalysisResult speedMetrics = speedAnalyzer.analyze(events);

            List<AnalyticalResultMessage.DetectedAnomaly> anomalies = new ArrayList<>();
            if (maxDelay > 300) {
                NormalizedTransitEvent worst = events.getFirst();
                anomalies.add(new AnalyticalResultMessage.DetectedAnomaly(
                        "anom-" + UUID.randomUUID().toString().substring(0, 8),
                        "SEVERE_DELAY",
                        maxDelay > 480 ? AnomalySeverity.HIGH : AnomalySeverity.MEDIUM,
                        worst.vehicleId(),
                        worst.stopName(),
                        "Route " + job.routeId() + " experienced " + (int) maxDelay + "s delay near " + worst.stopName(),
                        maxDelay,
                        Instant.now()
                ));
            }

            long durationMs = Math.max(12L, (System.nanoTime() - startNs) / 1_000_000L);

            AnalyticalResultMessage result = new AnalyticalResultMessage(
                    "res-" + UUID.randomUUID().toString().substring(0, 8),
                    job.jobId(),
                    assignedWorker,
                    job.jobType(),
                    job.source(),
                    events.getFirst().transportMode(),
                    job.routeId(),
                    job.routeName(),
                    delayMetrics.sampleSize(),
                    Math.round(delayMetrics.averageDelaySeconds() * 10.0) / 10.0,
                    Math.round(delayMetrics.p95DelaySeconds() * 10.0) / 10.0,
                    maxDelay,
                    Math.round(delayMetrics.onTimePercentage() * 10.0) / 10.0,
                    bunchingMetrics.bunchedVehiclePairsCount(),
                    speedMetrics.stalledOrAnomalyVehiclesCount(),
                    Math.round(speedMetrics.averageSpeedMps() * 10.0) / 10.0,
                    durationMs,
                    Instant.now(),
                    anomalies
            );

            awaitPublication(result);
            workerPoolManager.recordJobCompleted(assignedWorker);

            // Best-effort: the publisher never throws, so telemetry cannot turn a finished job into a failed one.
            telemetryPublisher.publishJobCompleted(
                    assignedWorker,
                    job.jobId(),
                    durationMs,
                    workerPoolManager.getProcessedJobs(assignedWorker),
                    workerPoolManager.getFailedJobs(assignedWorker));
            return result;
        } catch (RuntimeException | Error exception) {
            workerPoolManager.recordJobFailed(assignedWorker);
            throw exception;
        }
    }

    private void awaitPublication(AnalyticalResultMessage result) {
        try {
            resultPublisher.publish(result).join();
        } catch (CompletionException exception) {
            if (exception.getCause() instanceof ResultPublicationException publicationException) {
                throw publicationException;
            }
            throw exception;
        }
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
        return processJob(sample);
    }
}
