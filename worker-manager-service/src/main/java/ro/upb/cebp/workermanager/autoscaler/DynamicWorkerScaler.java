package ro.upb.cebp.workermanager.autoscaler;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;

import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/** Applies bounded queue/latency-based scaling to the remote virtual worker pool. */
@Service
public class DynamicWorkerScaler {
    private static final Logger log = LoggerFactory.getLogger(DynamicWorkerScaler.class);
    private static final int MIN_WORKERS = 1;
    private static final int MAX_WORKERS = 8;

    private final WorkerRegistryService registry;
    private final WorkloadMetricsTracker metrics;
    private final RestClient restClient;
    private volatile String lastDecision = "Autoscaler initialized";
    private volatile boolean enabled = true;
    private volatile Instant idleSince;

    @Autowired
    public DynamicWorkerScaler(WorkerRegistryService registry, WorkloadMetricsTracker metrics,
                               @Value("${cebp.worker-pool.base-url:http://localhost:8091}") String workerPoolBaseUrl) {
        this(registry, metrics, createRestClient(workerPoolBaseUrl));
    }

    DynamicWorkerScaler(WorkerRegistryService registry, WorkloadMetricsTracker metrics, RestClient restClient) {
        this.registry = registry;
        this.metrics = metrics;
        this.restClient = restClient;
    }

    private static RestClient createRestClient(String baseUrl) {
        var factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(3));
        return RestClient.builder().baseUrl(baseUrl).requestFactory(factory).build();
    }

    @Scheduled(fixedDelay = 10000)
    public void evaluate() {
        if (!enabled) return;
        int active = registry.activeCount();
        int pending = metrics.pendingJobs();
        double p95 = metrics.percentile(95);
        if ((pending > Math.max(1, active) * 10 || (pending > 0 && p95 > 2500)) && active < MAX_WORKERS) {
            idleSince = null;
            scaleTo(Math.min(MAX_WORKERS, active + 1), "Queue pressure or p95 latency threshold");
            return;
        }
        if (pending == 0 && active > MIN_WORKERS) {
            if (idleSince == null) idleSince = Instant.now();
            else if (Duration.between(idleSince, Instant.now()).toSeconds() >= 60) {
                scaleTo(Math.max(MIN_WORKERS, active - 1), "Queue idle for at least 60 seconds");
                idleSince = Instant.now();
            }
        } else {
            idleSince = null;
        }
    }

    @SuppressWarnings("unchecked")
    public ScaleResult scaleTo(int requestedWorkers, String reason) {
        int target = Math.max(MIN_WORKERS, Math.min(MAX_WORKERS, requestedWorkers));
        String safeReason = (reason == null || reason.isBlank()) ? "Manual scaling request" : reason;
        try {
            Map<String, Object> body = restClient.post()
                    .uri("/api/v1/worker-pool/scale")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(new ScaleWorkerPoolRequest(target, safeReason))
                    .retrieve()
                    .body(Map.class);
            if (body != null && body.get("activeWorkers") instanceof Collection<?> activeWorkers) {
                List<String> activeIds = activeWorkers.stream().map(String::valueOf).toList();
                registry.reconcilePoolWorkers(activeIds);
            }
            lastDecision = "Scaled to " + target + " workers: " + safeReason;
            return new ScaleResult(target, true, "SCALED", lastDecision, null, Instant.now());
        } catch (RestClientException exception) {
            lastDecision = "Scale request for " + target + " workers failed: " + exception.getMessage();
            log.warn("Worker pool scale request failed: {}", exception.getMessage());
            return new ScaleResult(target, false, "FAILED", lastDecision, exception.getMessage(), Instant.now());
        }
    }

    public String lastDecision() { return lastDecision; }
    public boolean isEnabled() { return enabled; }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
        if (!enabled) this.idleSince = null;
        this.lastDecision = enabled ? "Autoscaler enabled" : "Autoscaler paused (manual mode)";
    }

    public record ScaleResult(int targetWorkerCount, boolean succeeded, String status,
                              String decision, String error, Instant timestamp) { }
}
