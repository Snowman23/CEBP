package ro.upb.cebp.workermanager.scheduler;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;
import ro.upb.cebp.common.dto.FailedJobDto;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** Retries failed jobs with bounded backoff and retains exhausted work for operator/MCP replay. */
@Service
public class RetryAndDlqManager {
    public static final String DLQ_TOPIC = "analytics.jobs.dlq";
    private static final Logger log = LoggerFactory.getLogger(RetryAndDlqManager.class);
    private static final int MAX_ATTEMPTS = 3;
    private static final int MAX_FAILURE_HISTORY = 200;

    private final JobDispatcher dispatcher;
    private final WorkloadMetricsTracker metrics;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final TaskScheduler taskScheduler;
    private final long retryBackoffBaseMs;
    private final Object failuresLock = new Object();
    private final List<FailedJobDto> failures = new ArrayList<>();
    private final Map<String, AnalyticalJobMessage> dlqJobs = new ConcurrentHashMap<>();

    public RetryAndDlqManager(JobDispatcher dispatcher, WorkloadMetricsTracker metrics,
                              KafkaTemplate<String, Object> kafkaTemplate) {
        this(dispatcher, metrics, kafkaTemplate, null, 0L);
    }

    @Autowired
    public RetryAndDlqManager(JobDispatcher dispatcher, WorkloadMetricsTracker metrics,
                              KafkaTemplate<String, Object> kafkaTemplate,
                              TaskScheduler taskScheduler,
                              @Value("${cebp.retry.backoff-base-ms:2000}") long retryBackoffBaseMs) {
        this.dispatcher = dispatcher;
        this.metrics = metrics;
        this.kafkaTemplate = kafkaTemplate;
        this.taskScheduler = taskScheduler;
        this.retryBackoffBaseMs = Math.max(0L, retryBackoffBaseMs);
    }

    public void handleFailure(String jobId, String workerId, String reason) {
        AnalyticalJobMessage job = dispatcher.removeInFlight(jobId);
        if (job == null) return;
        metrics.jobAttemptFailed();
        int attempt = Math.max(1, job.attemptCount());
        boolean willRetry = attempt < MAX_ATTEMPTS;
        String safeWorker = (workerId == null || workerId.isBlank()) ? "unknown" : workerId;
        String safeReason = (reason == null || reason.isBlank()) ? "Worker failed or timed out" : reason;

        recordFailure(new FailedJobDto(job.jobId(), job.jobType(), job.source(), job.routeId(), attempt,
                safeWorker, safeReason, Instant.now(), willRetry));

        if (willRetry) {
            AnalyticalJobMessage retry = new AnalyticalJobMessage(job.jobId(), job.jobType(), job.source(),
                    job.routeId(), job.routeName(), attempt + 1, Instant.now(), job.events());
            log.warn("Retrying job {} as attempt {} after failure", jobId, attempt + 1);
            if (retryBackoffBaseMs > 0 && taskScheduler != null) {
                taskScheduler.schedule(() -> dispatcher.markRetry(retry),
                        Instant.now().plusMillis(attempt * retryBackoffBaseMs));
            } else {
                dispatcher.markRetry(retry);
            }
        } else {
            dlqJobs.put(job.jobId(), job);
            metrics.jobMovedToDlq(job.jobId());
            kafkaTemplate.send(DLQ_TOPIC, job.jobId(), job);
            log.error("Job {} exhausted {} attempts and was routed to {}", jobId, MAX_ATTEMPTS, DLQ_TOPIC);
        }
    }

    private void recordFailure(FailedJobDto entry) {
        synchronized (failuresLock) {
            failures.add(0, entry);
            while (failures.size() > MAX_FAILURE_HISTORY) {
                failures.remove(failures.size() - 1);
            }
        }
    }

    public List<FailedJobDto> listFailures() {
        synchronized (failuresLock) {
            return List.copyOf(failures);
        }
    }

    public List<String> replay(List<String> jobIds) {
        if (jobIds == null || jobIds.isEmpty()) return List.of();
        List<String> replayed = new ArrayList<>();
        Set<String> replayedSet = new LinkedHashSet<>();
        for (String id : new LinkedHashSet<>(jobIds)) {
            if (id == null || id.isBlank()) continue;
            AnalyticalJobMessage job = dlqJobs.remove(id);
            if (job == null) continue;
            AnalyticalJobMessage replay = new AnalyticalJobMessage(job.jobId(), job.jobType(), job.source(),
                    job.routeId(), job.routeName(), 1, Instant.now(), job.events());
            dispatcher.markRetry(replay);
            replayed.add(id);
            replayedSet.add(id);
        }
        if (!replayedSet.isEmpty()) {
            synchronized (failuresLock) {
                for (int i = 0; i < failures.size(); i++) {
                    FailedJobDto dto = failures.get(i);
                    if (!dto.replayed() && replayedSet.contains(dto.jobId())) {
                        failures.set(i, new FailedJobDto(dto.jobId(), dto.jobType(), dto.source(), dto.routeId(),
                                dto.attemptCount(), dto.lastWorkerId(), dto.errorMessage(), dto.failedAt(), true));
                    }
                }
            }
        }
        return replayed;
    }
}
