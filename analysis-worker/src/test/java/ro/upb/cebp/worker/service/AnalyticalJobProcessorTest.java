package ro.upb.cebp.worker.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer;
import ro.upb.cebp.worker.processors.HeadwayBunchingAnalyzer;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class AnalyticalJobProcessorTest {

    private static final double EPS = 1e-9;

    private VirtualWorkerPoolManager pool;
    private AnalyticalResultPublisher resultPublisher;
    private KafkaTemplate<String, Object> telemetryKafka;
    private AnalyticalJobProcessor processor;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        resultPublisher = Mockito.mock(AnalyticalResultPublisher.class);
        Mockito.when(resultPublisher.publish(any())).thenReturn(CompletableFuture.completedFuture(null));
        telemetryKafka = Mockito.mock(KafkaTemplate.class);
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));
        processor = new AnalyticalJobProcessor(pool, resultPublisher, new WorkerTelemetryPublisher(telemetryKafka),
                new DelayAndPunctualityAnalyzer(), new HeadwayBunchingAnalyzer(),
                new SpeedAndTelemetryAnomalyAnalyzer());
    }

    @Test
    void processesDelayAnalysisJobAndPublishesTheResult() {
        AnalyticalJobMessage job = job(JobType.DELAY_ANALYSIS,
                event("veh-1", 60, 10.0), event("veh-2", 120, 10.0), event("veh-3", 240, 10.0));

        AnalyticalResultMessage result = processor.process(job);

        assertEquals(JobType.DELAY_ANALYSIS, result.jobType());
        assertEquals("job-1", result.jobId());
        assertEquals(TransitSource.TFNSW, result.source());
        assertEquals("T1", result.routeId());
        assertEquals(TransportMode.BUS, result.transportMode());
        assertEquals(3, result.sampleSize());
        assertEquals(140.0, result.averageDelaySeconds(), EPS);
        assertEquals(240.0, result.p95DelaySeconds(), EPS);
        assertEquals(240.0, result.maxDelaySeconds(), EPS);
        assertEquals(66.7, result.onTimePercentage(), EPS);
        assertEquals(0, result.bunchedVehiclePairsCount());
        assertTrue(result.anomalies().isEmpty());
        assertSame(result, publishedResult());
    }

    @Test
    void processesSpeedAnalysisJob() {
        AnalyticalResultMessage result = processor.process(job(JobType.SPEED_ANOMALY,
                event("veh-1", 0, 0.5), event("veh-2", 0, 1.5)));

        assertEquals(JobType.SPEED_ANOMALY, result.jobType());
        assertEquals(1.0, result.averageSpeedMps(), EPS);
        assertEquals(1, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void comprehensiveJobCombinesAllAnalyzersAndReportsSevereDelay() {
        AnalyticalResultMessage result = processor.process(job(JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                event("veh-1", 100, 10.0), event("veh-2", 200, 12.0), event("veh-3", 500, 0.2)));

        assertEquals(266.7, result.averageDelaySeconds(), EPS);
        assertEquals(500.0, result.maxDelaySeconds(), EPS);
        assertEquals(33.3, result.onTimePercentage(), EPS);
        assertEquals(1, result.bunchedVehiclePairsCount());
        assertEquals(7.4, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());

        assertEquals(1, result.anomalies().size());
        AnalyticalResultMessage.DetectedAnomaly anomaly = result.anomalies().getFirst();
        assertEquals("SEVERE_DELAY", anomaly.anomalyType());
        assertEquals(AnomalySeverity.HIGH, anomaly.severity());
        assertEquals("veh-1", anomaly.vehicleId());
        assertEquals(500.0, anomaly.metricValue(), EPS);
        assertTrue(anomaly.description().contains("Route T1 experienced 500s delay near Central"));
    }

    @Test
    void severeDelayBelow480SecondsHasMediumSeverity() {
        AnalyticalResultMessage result = processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 400, 10.0)));

        assertEquals(AnomalySeverity.MEDIUM, result.anomalies().getFirst().severity());
    }

    @Test
    void everyJobTypeRunsTheSameAnalysisAsBefore() {
        for (JobType type : JobType.values()) {
            AnalyticalResultMessage result = processor.process(job(type, event("veh-1", 400, 10.0)));

            assertEquals(type, result.jobType());
            assertEquals(400.0, result.maxDelaySeconds(), EPS);
            assertEquals(1, result.bunchedVehiclePairsCount());
            assertEquals(1, result.anomalies().size());
        }
    }

    @Test
    void jobWithoutTypeIsStillProcessed() {
        AnalyticalResultMessage result = processor.process(job(null, event("veh-1", 60, 10.0)));

        assertNull(result.jobType());
        assertEquals(1, pool.getTotalProcessedJobs());
    }

    @Test
    void successfulJobCountsAsProcessedAndReleasesTheWorker() {
        AnalyticalResultMessage result = processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0)));

        assertEquals(1, pool.getProcessedJobs(result.processedByWorkerId()));
        assertEquals(1, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
        assertEquals(WorkerStatus.ACTIVE, pool.getWorkerPool().get(result.processedByWorkerId()));
        assertEquals(0, pool.getInFlightJobs(result.processedByWorkerId()));
    }

    @Test
    void completedJobEmitsJobCompletedTelemetryWithUpdatedCounters() {
        AnalyticalResultMessage result = processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0)));

        ArgumentCaptor<Object> value = ArgumentCaptor.forClass(Object.class);
        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY),
                eq(result.processedByWorkerId()), value.capture());
        WorkerTelemetryMessage message = (WorkerTelemetryMessage) value.getValue();
        assertEquals(TelemetryEventType.JOB_COMPLETED, message.eventType());
        assertEquals("job-1", message.currentJobId());
        assertEquals(result.processingDurationMs(), message.durationMs());
        assertEquals(1, message.processedJobsTotal());
        assertEquals(0, message.failedJobsTotal());
    }

    @Test
    void telemetryFailureDoesNotAffectTheJobOutcome() {
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenThrow(new IllegalStateException("producer closed"));

        AnalyticalResultMessage result = processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0)));

        assertNotNull(result);
        assertEquals(1, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
    }

    @Test
    void failedPublicationPropagatesCountsJobAsFailedAndReleasesTheWorker() {
        ResultPublicationException failure = new ResultPublicationException("kafka down", new RuntimeException());
        Mockito.when(resultPublisher.publish(any())).thenReturn(CompletableFuture.failedFuture(failure));

        ResultPublicationException thrown = assertThrows(ResultPublicationException.class,
                () -> processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0))));

        assertSame(failure, thrown);
        assertEquals(0, pool.getTotalProcessedJobs());
        assertEquals(1, pool.getTotalFailedJobs());
        assertTrue(pool.getWorkerPool().values().stream().allMatch(status -> status == WorkerStatus.ACTIVE));
        Mockito.verifyNoInteractions(telemetryKafka);
    }

    @Test
    void analyzerFailureCountsJobAsFailedAndReleasesTheWorker() {
        DelayAndPunctualityAnalyzer brokenAnalyzer = Mockito.mock(DelayAndPunctualityAnalyzer.class);
        Mockito.when(brokenAnalyzer.analyze(any())).thenThrow(new IllegalStateException("boom"));
        AnalyticalJobProcessor failing = new AnalyticalJobProcessor(pool, resultPublisher,
                new WorkerTelemetryPublisher(telemetryKafka), brokenAnalyzer, new HeadwayBunchingAnalyzer(),
                new SpeedAndTelemetryAnomalyAnalyzer());

        assertThrows(IllegalStateException.class,
                () -> failing.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0))));

        assertEquals(1, pool.getTotalFailedJobs());
        assertTrue(pool.getWorkerPool().values().stream().allMatch(status -> status == WorkerStatus.ACTIVE));
        Mockito.verify(resultPublisher, Mockito.never()).publish(any());
    }

    @Test
    void noAvailableWorkerFailsWithoutPublishingOrChangingCounters() {
        pool.markWorkerDead("worker-1");
        pool.markWorkerDead("worker-2");

        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> processor.process(job(JobType.DELAY_ANALYSIS, event("veh-1", 60, 10.0))));

        assertTrue(thrown.getMessage().contains("job-1"));
        assertEquals(0, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
        Mockito.verify(resultPublisher, Mockito.never()).publish(any());
        Mockito.verifyNoInteractions(telemetryKafka);
    }

    @Test
    void jobWithEmptyOrMissingEventsIsRejectedWithoutFabricatingData() {
        for (List<NormalizedTransitEvent> events : java.util.Arrays.asList(List.<NormalizedTransitEvent>of(), null)) {
            AnalyticalJobMessage job = new AnalyticalJobMessage("job-1", JobType.DELAY_ANALYSIS, TransitSource.TFNSW,
                    "T1", "T1 Route", 1, Instant.now(), events);

            assertThrows(IllegalArgumentException.class, () -> processor.process(job));
        }

        assertEquals(0, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
        assertTrue(pool.getWorkerPool().values().stream().allMatch(status -> status == WorkerStatus.ACTIVE));
        Mockito.verify(resultPublisher, Mockito.never()).publish(any());
        Mockito.verifyNoInteractions(telemetryKafka);
    }

    private AnalyticalResultMessage publishedResult() {
        ArgumentCaptor<AnalyticalResultMessage> captor = ArgumentCaptor.forClass(AnalyticalResultMessage.class);
        Mockito.verify(resultPublisher).publish(captor.capture());
        return captor.getValue();
    }

    private static AnalyticalJobMessage job(JobType type, NormalizedTransitEvent... events) {
        return new AnalyticalJobMessage("job-1", type, TransitSource.TFNSW, "T1", "T1 Route", 1, Instant.now(),
                List.of(events));
    }

    private static NormalizedTransitEvent event(String vehicleId, Integer delaySeconds, Double speedMps) {
        return new NormalizedTransitEvent(
                "evt-" + vehicleId, TransitSource.TFNSW, Instant.now(), Instant.now(), TransportMode.BUS,
                "agency", "T1", "T1 Route", "1", vehicleId, "stop", "Central",
                null, null, speedMps, null, delaySeconds, null, null, null, null);
    }
}
