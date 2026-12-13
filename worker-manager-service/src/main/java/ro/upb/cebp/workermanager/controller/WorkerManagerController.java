package ro.upb.cebp.workermanager.controller;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import ro.upb.cebp.common.dto.FailedJobDto;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.common.dto.WorkerClusterStatusDto;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.workermanager.autoscaler.DynamicWorkerScaler;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;
import ro.upb.cebp.workermanager.scheduler.JobDispatcher;
import ro.upb.cebp.workermanager.scheduler.RawEventWindowBatcher;
import ro.upb.cebp.workermanager.scheduler.RetryAndDlqManager;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** HTTP façade for Worker Manager APIs; orchestration lives in focused services. */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Worker Manager & Dynamic Scaling", description = "Worker registry, queue metrics, retries and scaling")
public class WorkerManagerController {
    private static final int MAX_IDEMPOTENCY_ENTRIES = 200;

    private final WorkerRegistryService registry;
    private final WorkloadMetricsTracker metrics;
    private final JobDispatcher dispatcher;
    private final RetryAndDlqManager retryManager;
    private final DynamicWorkerScaler scaler;
    private final RawEventWindowBatcher batcher;
    private final BoundedIdempotencyCache<ReplayResponse> replayIdempotencyCache =
            new BoundedIdempotencyCache<>(MAX_IDEMPOTENCY_ENTRIES);
    private final BoundedIdempotencyCache<ScaleResponse> scaleIdempotencyCache =
            new BoundedIdempotencyCache<>(MAX_IDEMPOTENCY_ENTRIES);

    public WorkerManagerController(WorkerRegistryService registry, WorkloadMetricsTracker metrics,
                                   JobDispatcher dispatcher, RetryAndDlqManager retryManager,
                                   DynamicWorkerScaler scaler, RawEventWindowBatcher batcher) {
        this.registry = registry;
        this.metrics = metrics;
        this.dispatcher = dispatcher;
        this.retryManager = retryManager;
        this.scaler = scaler;
        this.batcher = batcher;
    }

    @KafkaListener(topics = KafkaTopics.WORKER_TELEMETRY, groupId = "worker-manager-telemetry-group",
            properties = "auto.offset.reset=latest")
    public void onWorkerTelemetry(WorkerTelemetryMessage telemetry) {
        if (telemetry == null) return;
        registry.accept(telemetry);
        if (telemetry.eventType() == TelemetryEventType.JOB_COMPLETED) {
            dispatcher.completed(telemetry.currentJobId(), telemetry.durationMs());
        } else if (telemetry.eventType() == TelemetryEventType.JOB_FAILED) {
            retryManager.handleFailure(telemetry.currentJobId(), telemetry.workerId(), telemetry.errorMessage());
        }
    }

    @GetMapping("/workers/status")
    @Operation(summary = "Get worker states, pending jobs, throughput and latency percentiles")
    public WorkerClusterStatusDto getClusterStatus() {
        return new WorkerClusterStatusDto(registry.activeCount(), registry.deadCount(), metrics.pendingJobs(),
                metrics.completedTotal(), metrics.failedTotal(), metrics.throughputJobsPerSecond(),
                metrics.percentile(50), metrics.percentile(95), metrics.percentile(99), scaler.isEnabled(),
                scaler.lastDecision(), Instant.now(), registry.list());
    }

    @GetMapping("/jobs/failed")
    @Operation(summary = "List failed analytical attempts and exhausted jobs")
    public List<FailedJobDto> getFailedJobs() { return retryManager.listFailures(); }

    @PostMapping("/jobs/replay")
    @Operation(summary = "Replay selected jobs currently retained in the dead-letter queue")
    public ReplayResponse replayFailedJobs(
            @RequestBody(required = false) List<String> jobIds,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        String normalizedKey = normalizeIdempotencyKey(idempotencyKey);
        if (normalizedKey == null) {
            return new ReplayResponse(retryManager.replay(jobIds), "REQUEUED_TO_KAFKA");
        }
        synchronized (replayIdempotencyCache) {
            ReplayResponse cached = replayIdempotencyCache.get(normalizedKey);
            if (cached != null) return cached;
            ReplayResponse response = new ReplayResponse(retryManager.replay(jobIds), "REQUEUED_TO_KAFKA");
            replayIdempotencyCache.put(normalizedKey, response);
            return response;
        }
    }

    @PostMapping("/scaling/trigger")
    @Operation(summary = "Request analysis worker pool scaling")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Worker pool scaled successfully",
                    content = @Content(mediaType = "application/json", schema = @Schema(implementation = ScaleResponse.class))),
            @ApiResponse(responseCode = "502", description = "Analysis worker pool unreachable or rejected scaling",
                    content = @Content(mediaType = "application/json", schema = @Schema(implementation = ScaleResponse.class)))
    })
    public ResponseEntity<ScaleResponse> scaleCluster(
            @RequestBody ScaleWorkerPoolRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        String normalizedKey = normalizeIdempotencyKey(idempotencyKey);
        ScaleResponse cached = scaleIdempotencyCache.get(normalizedKey);
        if (cached != null) {
            return ResponseEntity.ok(cached);
        }
        DynamicWorkerScaler.ScaleResult result = scaler.scaleTo(request.targetWorkerCount(), request.reason());
        ScaleResponse response = ScaleResponse.from(result);
        if (result.succeeded()) {
            scaleIdempotencyCache.put(normalizedKey, response);
            return ResponseEntity.ok(response);
        }
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(response);
    }

    @PostMapping("/scaling/autoscaler")
    @Operation(summary = "Enable or disable automatic queue/latency scaling")
    public AutoscalerStateResponse setAutoscalerEnabled(@RequestParam boolean enabled) {
        scaler.setEnabled(enabled);
        return new AutoscalerStateResponse(scaler.isEnabled(), scaler.lastDecision(), Instant.now());
    }

    @PostMapping("/workers/register")
    @Operation(summary = "Register or refresh an analysis worker")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Worker registered or refreshed",
                    content = @Content(mediaType = "application/json", schema = @Schema(implementation = WorkerRegistrationResponse.class))),
            @ApiResponse(responseCode = "400", description = "Blank or invalid workerId")
    })
    public WorkerRegistrationResponse registerWorker(@RequestParam String workerId,
            @RequestParam(defaultValue = "localhost") String host,
            @RequestParam(defaultValue = "8091") int port,
            @RequestParam(defaultValue = "1") int capacity) {
        if (workerId == null || workerId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "workerId must not be blank");
        }
        String trimmedWorkerId = workerId.trim();
        var node = registry.register(trimmedWorkerId, host, port, capacity);
        var reg = registry.getRegistration(trimmedWorkerId);
        return new WorkerRegistrationResponse(node.workerId(), reg.host(), reg.port(),
                reg.capacity(), node.status().name());
    }

    @PostMapping("/dev/inject-raw-events")
    @Operation(summary = "Inject sample transit events through the production batcher")
    public DevInjectResponse devInjectEvents(
            @RequestParam(defaultValue = "20") int count,
            @RequestParam(required = false) TransitSource source) {
        int clamped = Math.max(0, Math.min(count, 10000));
        List<NormalizedTransitEvent> events = (source == null)
                ? SampleTransitFixtures.generateBalancedMultiSystemBatch(clamped)
                : SampleTransitFixtures.generateForSource(source, clamped);
        events.forEach(batcher::accept);
        return new DevInjectResponse(events.size(), metrics.pendingJobs());
    }

    private static String normalizeIdempotencyKey(String key) {
        if (key == null) return null;
        String trimmed = key.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    public record ReplayResponse(List<String> replayedJobIds, String status) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ScaleResponse(int targetWorkerCount, String status, String decision,
                                String error, Instant timestamp) {
        static ScaleResponse from(DynamicWorkerScaler.ScaleResult result) {
            return new ScaleResponse(result.targetWorkerCount(), result.status(),
                    result.decision(), result.error(), result.timestamp());
        }
    }

    public record AutoscalerStateResponse(boolean autoScalingEnabled, String decision, Instant timestamp) { }

    public record WorkerRegistrationResponse(String workerId, String host, int port, int capacity, String status) { }

    public record DevInjectResponse(int injectedEvents, int waitingJobsNow) { }

    private static final class BoundedIdempotencyCache<T> {
        private final int maxEntries;
        private final Map<String, T> entries;

        private BoundedIdempotencyCache(int maxEntries) {
            this.maxEntries = maxEntries;
            this.entries = new LinkedHashMap<>(64, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, T> eldest) {
                    return size() > BoundedIdempotencyCache.this.maxEntries;
                }
            };
        }

        private synchronized T get(String key) {
            return key == null ? null : entries.get(key);
        }

        private synchronized void put(String key, T value) {
            if (key != null && value != null) {
                entries.put(key, value);
            }
        }
    }
}
