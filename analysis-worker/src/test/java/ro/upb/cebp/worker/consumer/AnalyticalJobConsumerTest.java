package ro.upb.cebp.worker.consumer;

import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.worker.messaging.AnalyticalResultPublisher;
import ro.upb.cebp.worker.messaging.ResultPublicationException;
import ro.upb.cebp.worker.messaging.WorkerTelemetryPublisher;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer;
import ro.upb.cebp.worker.processors.HeadwayBunchingAnalyzer;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;

class AnalyticalJobConsumerTest {

    @Test
    void passesTheExactMessageToTheProcessor() {
        AnalyticalJobProcessor processor = Mockito.mock(AnalyticalJobProcessor.class);
        AnalyticalJobMessage job = SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, "T1");

        new AnalyticalJobConsumer(processor).onAnalyticalJob(job);

        Mockito.verify(processor).process(job);
        Mockito.verifyNoMoreInteractions(processor);
    }

    @Test
    void processorExceptionsPropagateUnchanged() {
        AnalyticalJobProcessor processor = Mockito.mock(AnalyticalJobProcessor.class);
        AnalyticalJobMessage job = SampleTransitFixtures.sampleAnalyticalJob(TransitSource.TFNSW, "T1");
        ResultPublicationException failure = new ResultPublicationException("kafka down", new RuntimeException());
        Mockito.when(processor.process(job)).thenThrow(failure);

        AnalyticalJobConsumer consumer = new AnalyticalJobConsumer(processor);

        assertSame(failure, assertThrows(ResultPublicationException.class, () -> consumer.onAnalyticalJob(job)));
    }

    @Test
    void nullMessageIsRejectedByTheProcessorAsBefore() {
        AnalyticalJobConsumer consumer = new AnalyticalJobConsumer(realProcessor(Mockito.mock(AnalyticalResultPublisher.class)));

        assertThrows(NullPointerException.class, () -> consumer.onAnalyticalJob(null));
    }

    @Test
    void emptyEventListIsRejectedByTheProcessorWithoutFixtureData() {
        AnalyticalResultPublisher resultPublisher = Mockito.mock(AnalyticalResultPublisher.class);
        AnalyticalJobConsumer consumer = new AnalyticalJobConsumer(realProcessor(resultPublisher));
        AnalyticalJobMessage emptyJob = new AnalyticalJobMessage("job-1", JobType.DELAY_ANALYSIS, TransitSource.TFNSW,
                "T1", "T1 Route", 1, Instant.now(), List.<NormalizedTransitEvent>of());

        assertThrows(IllegalArgumentException.class, () -> consumer.onAnalyticalJob(emptyJob));

        Mockito.verify(resultPublisher, Mockito.never()).publish(any());
    }

    @Test
    void listensToTheJobsTopicWithTheWorkerConsumerGroup() throws NoSuchMethodException {
        KafkaListener listener = AnalyticalJobConsumer.class
                .getMethod("onAnalyticalJob", AnalyticalJobMessage.class)
                .getAnnotation(KafkaListener.class);

        assertNotNull(listener);
        assertArrayEquals(new String[]{"analytics.jobs"}, listener.topics());
        assertEquals("analysis-workers-group", listener.groupId());
    }

    @SuppressWarnings("unchecked")
    private static AnalyticalJobProcessor realProcessor(AnalyticalResultPublisher resultPublisher) {
        return new AnalyticalJobProcessor(new VirtualWorkerPoolManager(), resultPublisher,
                new WorkerTelemetryPublisher(Mockito.mock(KafkaTemplate.class)),
                new DelayAndPunctualityAnalyzer(), new HeadwayBunchingAnalyzer(),
                new SpeedAndTelemetryAnomalyAnalyzer());
    }
}
