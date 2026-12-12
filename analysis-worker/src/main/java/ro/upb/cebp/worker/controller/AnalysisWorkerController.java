package ro.upb.cebp.worker.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.common.enums.*;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;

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

    private static final Logger log = LoggerFactory.getLogger(AnalysisWorkerController.class);

    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final VirtualWorkerPoolManager workerPoolManager;
    private final AnalyticalResultPublisher resultPublisher;

    public AnalysisWorkerController(KafkaTemplate<String, Object> kafkaTemplate,
                                    VirtualWorkerPoolManager workerPoolManager,
                                    AnalyticalResultPublisher resultPublisher) {
        this.kafkaTemplate = kafkaTemplate;
        this.workerPoolManager = workerPoolManager;
        this.resultPublisher = resultPublisher;
    }

    @Scheduled(fixedRate = 5000)
    public void emitHeartbeats() {
        Instant now = Instant.now();
        for (Map.Entry<String, WorkerStatus> entry : workerPoolManager.getWorkerPool().entrySet()) {
            if (entry.getValue() == WorkerStatus.DEAD) {
                continue; // Simulated crashed worker stops sending heartbeats!
            }
            WorkerTelemetryMessage hb = new WorkerTelemetryMessage(
                    entry.getKey(),
                    TelemetryEventType.HEARTBEAT,
                    entry.getValue(),
                    null,
                    null,
                    workerPoolManager.getProcessedJobs(entry.getKey()),
                    workerPoolManager.getFailedJobs(entry.getKey()),
                    null,
                    now
            );
            try {
                kafkaTemplate.send(KafkaTopics.WORKER_TELEMETRY, entry.getKey(), hb);
            } catch (Exception ignored) {
            }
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

            double avgDelay = events.stream()
                    .mapToInt(e -> e.delaySeconds() != null ? e.delaySeconds() : 0)
                    .average()
                    .orElse(0.0);
            double maxDelay = events.stream()
                    .mapToInt(e -> e.delaySeconds() != null ? e.delaySeconds() : 0)
                    .max()
                    .orElse(0);
            long onTimeCount = events.stream()
                    .filter(e -> (e.delaySeconds() != null ? e.delaySeconds() : 0) <= 180)
                    .count();
            double onTimePct = (onTimeCount * 100.0) / events.size();
            double avgSpeed = events.stream()
                    .mapToDouble(e -> e.speedMps() != null ? e.speedMps() : 0.0)
                    .average()
                    .orElse(0.0);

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
                    events.size(),
                    Math.round(avgDelay * 10.0) / 10.0,
                    Math.round(maxDelay * 0.9 * 10.0) / 10.0,
                    maxDelay,
                    Math.round(onTimePct * 10.0) / 10.0,
                    maxDelay > 350 ? 1 : 0,
                    avgSpeed < 2.0 ? 1 : 0,
                    Math.round(avgSpeed * 10.0) / 10.0,
                    durationMs,
                    Instant.now(),
                    anomalies
            );

            awaitPublication(result);
            workerPoolManager.recordJobCompleted(assignedWorker);

            try {
                kafkaTemplate.send(KafkaTopics.WORKER_TELEMETRY, assignedWorker, new WorkerTelemetryMessage(
                        assignedWorker,
                        TelemetryEventType.JOB_COMPLETED,
                        WorkerStatus.ACTIVE,
                        job.jobId(),
                        durationMs,
                        workerPoolManager.getProcessedJobs(assignedWorker),
                        workerPoolManager.getFailedJobs(assignedWorker),
                        null,
                        Instant.now()
                ));
            } catch (Exception e) {
                log.warn("Kafka broker not reachable; telemetry not sent: {}", e.getMessage());
            }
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
