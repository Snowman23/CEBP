package ro.upb.cebp.worker.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;

import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;

class AnalysisWorkerControllerPublicationTest {

    private VirtualWorkerPoolManager pool;
    private AnalyticalResultPublisher publisher;
    private AnalysisWorkerController controller;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        publisher = Mockito.mock(AnalyticalResultPublisher.class);
        controller = new AnalysisWorkerController(Mockito.mock(KafkaTemplate.class), pool, publisher);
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
