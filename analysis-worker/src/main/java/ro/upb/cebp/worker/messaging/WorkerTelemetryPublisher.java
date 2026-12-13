package ro.upb.cebp.worker.messaging;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.topics.KafkaTopics;

import java.time.Instant;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;

/**
 * Publishes worker telemetry to the {@code worker.telemetry} topic.
 * Telemetry is best-effort: failures are logged and reported through the returned future
 * (completed with {@code false}) but never thrown, so they cannot affect job processing.
 */
@Component
public class WorkerTelemetryPublisher {

    private static final Logger log = LoggerFactory.getLogger(WorkerTelemetryPublisher.class);

    private final KafkaTemplate<String, Object> kafkaTemplate;

    public WorkerTelemetryPublisher(KafkaTemplate<String, Object> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    public CompletableFuture<Boolean> publishHeartbeat(String workerId, WorkerStatus status,
                                                       long processedJobsTotal, long failedJobsTotal,
                                                       Instant timestamp) {
        return publish(new WorkerTelemetryMessage(
                workerId, TelemetryEventType.HEARTBEAT, status, null, null,
                processedJobsTotal, failedJobsTotal, null, timestamp));
    }

    public CompletableFuture<Boolean> publishJobCompleted(String workerId, String jobId, long durationMs,
                                                          long processedJobsTotal, long failedJobsTotal) {
        return publish(new WorkerTelemetryMessage(
                workerId, TelemetryEventType.JOB_COMPLETED, WorkerStatus.ACTIVE, jobId, durationMs,
                processedJobsTotal, failedJobsTotal, null, Instant.now()));
    }

    /** Sends the message keyed by worker id; the future completes with true on success, false on failure. */
    public CompletableFuture<Boolean> publish(WorkerTelemetryMessage message) {
        Objects.requireNonNull(message, "message must not be null");
        try {
            return kafkaTemplate.send(KafkaTopics.WORKER_TELEMETRY, message.workerId(), message)
                    .handle((sendResult, throwable) -> {
                        if (throwable != null) {
                            logFailure(message, throwable);
                            return false;
                        }
                        return true;
                    });
        } catch (RuntimeException exception) {
            logFailure(message, exception);
            return CompletableFuture.completedFuture(false);
        }
    }

    private void logFailure(WorkerTelemetryMessage message, Throwable cause) {
        log.warn("Failed to publish {} telemetry for {} to {}: {}", message.eventType(), message.workerId(),
                KafkaTopics.WORKER_TELEMETRY, cause.toString());
    }
}
