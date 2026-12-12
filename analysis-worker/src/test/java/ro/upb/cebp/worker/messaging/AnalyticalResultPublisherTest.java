package ro.upb.cebp.worker.messaging;

import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.TopicPartition;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.topics.KafkaTopics;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;

class AnalyticalResultPublisherTest {

    private KafkaTemplate<String, Object> kafkaTemplate;
    private AnalyticalResultPublisher publisher;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        kafkaTemplate = Mockito.mock(KafkaTemplate.class);
        publisher = new AnalyticalResultPublisher(kafkaTemplate);
    }

    @Test
    void publishesToResultsTopicWithSourceAndRouteKey() {
        AnalyticalResultMessage result = sampleResult();
        SendResult<String, Object> sendResult = sendResult();
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.completedFuture(sendResult));

        SendResult<String, Object> published = publisher.publish(result).join();

        assertSame(sendResult, published);
        ArgumentCaptor<Object> value = ArgumentCaptor.forClass(Object.class);
        Mockito.verify(kafkaTemplate).send(eq(KafkaTopics.ANALYTICS_RESULTS), eq("TFNSW:T1"), value.capture());
        assertSame(result, value.getValue());
    }

    @Test
    void asyncSendFailureCompletesFutureWithPublicationException() {
        RuntimeException brokerError = new RuntimeException("broker down");
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any()))
                .thenReturn(CompletableFuture.failedFuture(brokerError));

        CompletableFuture<SendResult<String, Object>> future = publisher.publish(sampleResult());

        assertTrue(future.isCompletedExceptionally());
        CompletionException thrown = assertThrows(CompletionException.class, future::join);
        ResultPublicationException cause = assertInstanceOf(ResultPublicationException.class, thrown.getCause());
        assertSame(brokerError, cause.getCause());
        assertTrue(cause.getMessage().contains("job-1"));
        assertTrue(cause.getMessage().contains("TFNSW:T1"));
    }

    @Test
    void synchronousSendFailureIsReturnedAsFailedFuture() {
        IllegalStateException sendError = new IllegalStateException("producer closed");
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any())).thenThrow(sendError);

        CompletableFuture<SendResult<String, Object>> future = publisher.publish(sampleResult());

        assertTrue(future.isCompletedExceptionally());
        CompletionException thrown = assertThrows(CompletionException.class, future::join);
        ResultPublicationException cause = assertInstanceOf(ResultPublicationException.class, thrown.getCause());
        assertSame(sendError, cause.getCause());
    }

    @Test
    void failureStaysPendingUntilKafkaCompletesTheSend() {
        CompletableFuture<SendResult<String, Object>> pending = new CompletableFuture<>();
        Mockito.when(kafkaTemplate.send(any(String.class), any(String.class), any())).thenReturn(pending);

        CompletableFuture<SendResult<String, Object>> future = publisher.publish(sampleResult());
        assertFalse(future.isDone());

        pending.completeExceptionally(new RuntimeException("timeout"));
        assertTrue(future.isCompletedExceptionally());
    }

    static AnalyticalResultMessage sampleResult() {
        return new AnalyticalResultMessage(
                "res-1", "job-1", "worker-1", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                TransitSource.TFNSW, TransportMode.TRAIN, "T1", "T1 Line",
                10, 60.0, 90.0, 100.0, 95.0, 0, 0, 12.0, 15L, Instant.now(), List.of());
    }

    private static SendResult<String, Object> sendResult() {
        RecordMetadata metadata = new RecordMetadata(new TopicPartition("analytics.results", 0), 0L, 0, 0L, 0, 0);
        return new SendResult<>(null, metadata);
    }
}
