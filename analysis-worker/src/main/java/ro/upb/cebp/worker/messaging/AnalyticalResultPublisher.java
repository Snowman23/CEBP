package ro.upb.cebp.worker.messaging;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.topics.KafkaTopics;

import java.util.Objects;
import java.util.concurrent.CompletableFuture;

/** Publishes analytical results to the {@code analytics.results} topic. */
@Component
public class AnalyticalResultPublisher {

    private static final Logger log = LoggerFactory.getLogger(AnalyticalResultPublisher.class);

    private final KafkaTemplate<String, Object> kafkaTemplate;

    public AnalyticalResultPublisher(KafkaTemplate<String, Object> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    /**
     * Sends the result asynchronously. The returned future never throws directly: both synchronous
     * and asynchronous Kafka failures complete it exceptionally with a {@link ResultPublicationException}.
     */
    public CompletableFuture<SendResult<String, Object>> publish(AnalyticalResultMessage result) {
        Objects.requireNonNull(result, "result must not be null");
        String key = result.source() + ":" + result.routeId();

        CompletableFuture<SendResult<String, Object>> sendFuture;
        try {
            sendFuture = kafkaTemplate.send(KafkaTopics.ANALYTICS_RESULTS, key, result);
        } catch (RuntimeException exception) {
            return CompletableFuture.failedFuture(failure(result, key, exception));
        }

        return sendFuture.handle((sendResult, throwable) -> {
            if (throwable != null) {
                throw failure(result, key, throwable);
            }
            return sendResult;
        });
    }

    private ResultPublicationException failure(AnalyticalResultMessage result, String key, Throwable cause) {
        String message = "Failed to publish result " + result.resultId() + " for job " + result.jobId()
                + " to " + KafkaTopics.ANALYTICS_RESULTS + " (key=" + key + ")";
        log.error(message, cause);
        return new ResultPublicationException(message, cause);
    }
}
