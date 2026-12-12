package ro.upb.cebp.worker.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class AnalysisWorkerControllerTest {

    private VirtualWorkerPoolManager pool;
    private KafkaTemplate<String, Object> telemetryKafka;
    private AnalyticalJobProcessor processor;
    private AnalysisWorkerController controller;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        telemetryKafka = Mockito.mock(KafkaTemplate.class);
        Mockito.when(telemetryKafka.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(null));
        processor = Mockito.mock(AnalyticalJobProcessor.class);
        controller = new AnalysisWorkerController(pool, new WorkerTelemetryPublisher(telemetryKafka), processor);
    }

    @Test
    void kafkaJobsAreDelegatedToTheProcessor() {
        AnalyticalJobMessage job = SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, "T1");

        controller.onAnalyticalJob(job);

        Mockito.verify(processor).process(job);
    }

    @Test
    void processingFailuresPropagateToTheKafkaListener() {
        AnalyticalJobMessage job = SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, "T1");
        ResultPublicationException failure = new ResultPublicationException("kafka down", new RuntimeException());
        Mockito.when(processor.process(job)).thenThrow(failure);

        assertSame(failure, assertThrows(ResultPublicationException.class, () -> controller.onAnalyticalJob(job)));
    }

    @Test
    void devInjectJobProcessesAFixtureJobForTheRequestedRoute() {
        AnalyticalResultMessage expected = SampleTransitFixtures.sampleAnalyticalResult("worker-1");
        Mockito.when(processor.process(any())).thenReturn(expected);

        AnalyticalResultMessage result = controller.devInjectJob("333");

        assertSame(expected, result);
        ArgumentCaptor<AnalyticalJobMessage> job = ArgumentCaptor.forClass(AnalyticalJobMessage.class);
        Mockito.verify(processor).process(job.capture());
        assertEquals("333", job.getValue().routeId());
        assertEquals(TransitSource.TFNSW, job.getValue().source());
        assertEquals(JobType.COMPREHENSIVE_ROUTE_ANALYSIS, job.getValue().jobType());
        assertFalse(job.getValue().events().isEmpty());
    }

    @Test
    void heartbeatsAreSentForLiveWorkersOnly() {
        pool.markWorkerDead("worker-2");

        controller.emitHeartbeats();

        Mockito.verify(telemetryKafka).send(eq(KafkaTopics.WORKER_TELEMETRY), eq("worker-1"), any());
        Mockito.verify(telemetryKafka, Mockito.never()).send(any(String.class), eq("worker-2"), any());
    }

    @Test
    void killEndpointMarksWorkerDeadAndStopsItsHeartbeat() {
        controller.killWorker("worker-1");

        assertEquals(WorkerStatus.DEAD, pool.getWorkerPool().get("worker-1"));
        controller.emitHeartbeats();
        Mockito.verify(telemetryKafka, Mockito.never()).send(any(String.class), eq("worker-1"), any());
        assertTrue(pool.getWorkerPool().containsKey("worker-1"));
    }
}
