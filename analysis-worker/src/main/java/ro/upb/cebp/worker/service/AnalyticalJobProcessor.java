package ro.upb.cebp.worker.service;

import org.springframework.stereotype.Service;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer;
import ro.upb.cebp.worker.processors.HeadwayBunchingAnalyzer;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletionException;

/**
 * Orchestrates the processing of a single analytical job: reserves a worker, runs the analyzers,
 * builds and publishes the result, updates the worker counters and emits the completion telemetry.
 *
 * <p>Every job type currently runs all three analyzers; the job type is only copied into the result.
 */
@Service
public class AnalyticalJobProcessor {

    private static final int SEVERE_DELAY_ANOMALY_THRESHOLD_SECONDS = 300;
    private static final int HIGH_SEVERITY_DELAY_THRESHOLD_SECONDS = 480;

    private final VirtualWorkerPoolManager workerPoolManager;
    private final AnalyticalResultPublisher resultPublisher;
    private final WorkerTelemetryPublisher telemetryPublisher;
    private final DelayAndPunctualityAnalyzer delayAnalyzer;
    private final HeadwayBunchingAnalyzer bunchingAnalyzer;
    private final SpeedAndTelemetryAnomalyAnalyzer speedAnalyzer;

    public AnalyticalJobProcessor(VirtualWorkerPoolManager workerPoolManager,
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

    /**
     * Processes one job and returns the published result.
     *
     * @throws IllegalArgumentException if the job has no events (no worker is reserved)
     * @throws IllegalStateException    if no ACTIVE worker is available
     * @throws ResultPublicationException if the result could not be published; the job then counts as failed
     */
    public AnalyticalResultMessage process(AnalyticalJobMessage job) {
        Objects.requireNonNull(job, "job must not be null");
        long startNs = System.nanoTime();

        List<NormalizedTransitEvent> events = job.events();
        if (events == null || events.isEmpty()) {
            throw new IllegalArgumentException("Job " + job.jobId() + " has no events to analyze");
        }

        String assignedWorker = workerPoolManager.selectAvailableWorker(job.jobId())
                .orElseThrow(() -> new IllegalStateException(
                        "No ACTIVE worker available to process job " + job.jobId()));

        try {
            DelayAndPunctualityAnalyzer.DelayAndPunctualityResult delayMetrics = delayAnalyzer.analyze(events);
            HeadwayBunchingAnalyzer.BunchingResult bunchingMetrics = bunchingAnalyzer.analyze(events);
            SpeedAndTelemetryAnomalyAnalyzer.SpeedAnalysisResult speedMetrics = speedAnalyzer.analyze(events);
            double maxDelay = delayMetrics.maxDelaySeconds();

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
                    detectSevereDelay(job, events, maxDelay)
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

    private List<AnalyticalResultMessage.DetectedAnomaly> detectSevereDelay(AnalyticalJobMessage job,
                                                                           List<NormalizedTransitEvent> events,
                                                                           double maxDelay) {
        List<AnalyticalResultMessage.DetectedAnomaly> anomalies = new ArrayList<>();
        if (maxDelay > SEVERE_DELAY_ANOMALY_THRESHOLD_SECONDS) {
            NormalizedTransitEvent worst = events.getFirst();
            anomalies.add(new AnalyticalResultMessage.DetectedAnomaly(
                    "anom-" + UUID.randomUUID().toString().substring(0, 8),
                    "SEVERE_DELAY",
                    maxDelay > HIGH_SEVERITY_DELAY_THRESHOLD_SECONDS ? AnomalySeverity.HIGH : AnomalySeverity.MEDIUM,
                    worst.vehicleId(),
                    worst.stopName(),
                    "Route " + job.routeId() + " experienced " + (int) maxDelay + "s delay near " + worst.stopName(),
                    maxDelay,
                    Instant.now()
            ));
        }
        return anomalies;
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
}
