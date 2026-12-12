package ro.upb.cebp.worker.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer;
import ro.upb.cebp.worker.processors.HeadwayBunchingAnalyzer;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer;

import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class AnalysisWorkerControllerPublicationTest {

    private VirtualWorkerPoolManager pool;
    private AnalyticalResultPublisher publisher;
    private KafkaTemplate<String, Object> telemetryKafka;
    private AnalysisWorkerController controller;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        publisher = Mockito.mock(AnalyticalResultPublisher.class);
        telemetryKafka = Mockito.mock(KafkaTemplate.class);
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));
        controller = new AnalysisWorkerController(pool, publisher, new WorkerTelemetryPublisher(telemetryKafka),
                new DelayAndPunctualityAnalyzer(), new HeadwayBunchingAnalyzer(),
                new SpeedAndTelemetryAnomalyAnalyzer());
    }

    @Test
    void telemetryFailureDoesNotAffectJobCounters() {
        Mockito.when(publisher.publish(any())).thenReturn(CompletableFuture.completedFuture(null));
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenThrow(new IllegalStateException("producer closed"));

        AnalyticalResultMessage result = controller.processJob(sampleJob());

        assertNotNull(result);
        assertEquals(1, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
    }

    @Test
    void completedJobEmitsJobCompletedTelemetryWithUpdatedCounters() {
        Mockito.when(publisher.publish(any())).thenReturn(CompletableFuture.completedFuture(null));

        AnalyticalResultMessage result = controller.processJob(sampleJob());

        ArgumentCaptor<Object> value = ArgumentCaptor.forClass(Object.class);
        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY),
                eq(result.processedByWorkerId()), value.capture());
        WorkerTelemetryMessage message = (WorkerTelemetryMessage) value.getValue();
        assertEquals(TelemetryEventType.JOB_COMPLETED, message.eventType());
        assertEquals(1, message.processedJobsTotal());
    }

    @Test
    void failedResultPublicationDoesNotEmitJobCompletedTelemetry() {
        Mockito.when(publisher.publish(any())).thenReturn(CompletableFuture.failedFuture(
                new ResultPublicationException("kafka down", new RuntimeException())));

        assertThrows(ResultPublicationException.class, () -> controller.processJob(sampleJob()));

        Mockito.verifyNoInteractions(telemetryKafka);
    }

    @Test
    void heartbeatsAreSentForLiveWorkersOnly() {
        pool.markWorkerDead("worker-2");

        controller.emitHeartbeats();

        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-1"), any());
        Mockito.verify(telemetryKafka, Mockito.never()).send(any(String.class), eq("worker-2"), any());
    }

    @Test
    void successfulPublicationCountsJobAsProcessed() {
        Mockito.when(publisher.publish(any())).thenReturn(CompletableFuture.completedFuture(null));

        AnalyticalResultMessage result = controller.processJob(sampleJob());

        assertNotNull(result);
        assertEquals(1, pool.getTotalProcessedJobs());
        assertEquals(0, pool.getTotalFailedJobs());
    }

    @Test
    void failedPublicationPropagatesAndCountsJobAsFailed() {
        ResultPublicationException failure = new ResultPublicationException("kafka down", new RuntimeException());
        Mockito.when(publisher.publish(any())).thenReturn(CompletableFuture.failedFuture(failure));

        ResultPublicationException thrown = assertThrows(ResultPublicationException.class,
                () -> controller.processJob(sampleJob()));

        assertEquals(failure, thrown);
        assertEquals(0, pool.getTotalProcessedJobs());
        assertEquals(1, pool.getTotalFailedJobs());
    }

    private static AnalyticalJobMessage sampleJob() {
        return SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, "T1");
    }
}
