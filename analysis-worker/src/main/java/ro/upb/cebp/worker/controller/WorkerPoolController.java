package ro.upb.cebp.worker.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ro.upb.cebp.common.dto.ScaleWorkerPoolRequest;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.service.WorkerHeartbeatService;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** REST endpoints to inspect, scale and crash-simulate the virtual worker pool. */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Analysis Worker Pool Control", description = "Scale virtual worker instances, simulate worker crashes, and inject standalone test jobs")
public class WorkerPoolController {

    private final VirtualWorkerPoolManager workerPoolManager;
    private final WorkerHeartbeatService heartbeatService;

    public WorkerPoolController(VirtualWorkerPoolManager workerPoolManager,
                                WorkerHeartbeatService heartbeatService) {
        this.workerPoolManager = workerPoolManager;
        this.heartbeatService = heartbeatService;
    }

    @GetMapping("/worker-pool")
    @Operation(summary = "List all virtual worker instances and their status")
    public Map<String, Object> getWorkerPool() {
        return Map.of("workers", workerPoolManager.getWorkerPool(), "timestamp", Instant.now());
    }

    @PostMapping("/worker-pool/scale")
    @Operation(summary = "Scale the virtual worker pool up or down in <100ms")
    public Map<String, Object> scalePool(@RequestBody ScaleWorkerPoolRequest request) {
        int target = Math.max(VirtualWorkerPoolManager.MIN_WORKERS,
                Math.min(VirtualWorkerPoolManager.MAX_WORKERS, request.targetWorkerCount()));
        workerPoolManager.scalePool(target);
        heartbeatService.emitHeartbeats();
        List<String> activeWorkers = workerPoolManager.getWorkerPool().entrySet().stream()
                .filter(e -> e.getValue() != WorkerStatus.DEAD)
                .map(Map.Entry::getKey)
                .toList();
        String reason = request.reason() != null ? request.reason() : "";
        return Map.of("activeWorkers", activeWorkers, "reason", reason);
    }

    @PostMapping("/worker-pool/{workerId}/kill")
    @Operation(summary = "Simulate a worker crash (stops its 5s heartbeat so Worker Manager marks it DEAD)")
    public Map<String, Object> killWorker(@PathVariable String workerId) {
        workerPoolManager.markWorkerDead(workerId);
        return Map.of("workerId", workerId, "status", WorkerStatus.DEAD);
    }
}
