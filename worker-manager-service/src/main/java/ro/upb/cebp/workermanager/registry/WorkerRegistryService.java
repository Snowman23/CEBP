package ro.upb.cebp.workermanager.registry;

import org.springframework.stereotype.Service;
import ro.upb.cebp.common.dto.WorkerClusterStatusDto;
import ro.upb.cebp.common.enums.TelemetryEventType;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.WorkerTelemetryMessage;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** In-memory worker projection built from registration requests and Kafka telemetry. */
@Service
public class WorkerRegistryService {
    private final Map<String, WorkerState> workers = new ConcurrentHashMap<>();

    public WorkerClusterStatusDto.WorkerNodeDto register(String workerId) {
        return register(workerId, "localhost", 8091, 1);
    }

    public WorkerClusterStatusDto.WorkerNodeDto register(String workerId, String host, int port, int capacity) {
        WorkerState state = workers.computeIfAbsent(workerId, WorkerState::new);
        synchronized (state) {
            state.host = (host == null || host.isBlank()) ? "localhost" : host;
            state.port = port > 0 ? port : 8091;
            state.capacity = Math.max(1, capacity);
            state.status = WorkerStatus.ACTIVE;
            state.lastHeartbeatAt = Instant.now();
            state.currentJobId = null;
            return state.toDto();
        }
    }

    public void accept(WorkerTelemetryMessage telemetry) {
        if (telemetry == null || telemetry.workerId() == null) return;
        WorkerState state = workers.computeIfAbsent(telemetry.workerId(), WorkerState::new);
        synchronized (state) {
            state.lastHeartbeatAt = telemetry.timestamp() != null ? telemetry.timestamp() : Instant.now();
            switch (telemetry.eventType()) {
                case HEARTBEAT -> {
                    if (telemetry.workerStatus() != null && (state.currentJobId == null
                            || telemetry.workerStatus() == WorkerStatus.DEAD
                            || telemetry.workerStatus() == WorkerStatus.DRAINING)) {
                        state.status = telemetry.workerStatus();
                    }
                }
                case JOB_STARTED -> {
                    state.currentJobId = telemetry.currentJobId();
                    if (state.status != WorkerStatus.DRAINING) {
                        state.status = WorkerStatus.BUSY;
                    }
                }
                case JOB_COMPLETED -> {
                    state.currentJobId = null;
                    state.processedJobsCount = Math.max(state.processedJobsCount, telemetry.processedJobsTotal());
                    if (state.status == WorkerStatus.DRAINING) {
                        workers.remove(state.workerId);
                    } else {
                        state.status = WorkerStatus.ACTIVE;
                    }
                }
                case JOB_FAILED -> {
                    state.currentJobId = null;
                    state.failedJobsCount = Math.max(state.failedJobsCount, telemetry.failedJobsTotal());
                    if (state.status == WorkerStatus.DRAINING) {
                        workers.remove(state.workerId);
                    } else {
                        state.status = WorkerStatus.ACTIVE;
                    }
                }
            }
        }
    }

    /** Marks stale workers DEAD once, skipping already DEAD or intentionally DRAINING workers. */
    public List<DeadWorker> markDeadWorkers(Instant now, Duration timeout) {
        List<DeadWorker> dead = new ArrayList<>();
        for (WorkerState state : workers.values()) {
            synchronized (state) {
                if (state.status != WorkerStatus.DEAD && state.status != WorkerStatus.DRAINING
                        && state.lastHeartbeatAt != null
                        && Duration.between(state.lastHeartbeatAt, now).compareTo(timeout) > 0) {
                    String abandonedJobId = state.currentJobId;
                    state.currentJobId = null;
                    state.status = WorkerStatus.DEAD;
                    dead.add(new DeadWorker(state.workerId, abandonedJobId));
                }
            }
        }
        return dead;
    }

    /** Reconciles the local worker projection with the active IDs reported by the worker pool on scale. */
    public void reconcilePoolWorkers(Collection<String> activeWorkerIds) {
        if (activeWorkerIds == null) return;
        Set<String> activeSet = new HashSet<>();
        for (String id : activeWorkerIds) {
            if (id != null && !id.isBlank()) activeSet.add(id);
        }

        for (WorkerState state : new ArrayList<>(workers.values())) {
            synchronized (state) {
                if (!activeSet.contains(state.workerId) && state.status != WorkerStatus.DEAD) {
                    if (state.currentJobId == null) {
                        workers.remove(state.workerId);
                    } else {
                        state.status = WorkerStatus.DRAINING;
                    }
                }
            }
        }

        Instant now = Instant.now();
        for (String id : activeSet) {
            WorkerState state = workers.computeIfAbsent(id, WorkerState::new);
            synchronized (state) {
                if (state.status == WorkerStatus.DEAD || state.status == WorkerStatus.DRAINING) {
                    state.status = WorkerStatus.ACTIVE;
                    state.currentJobId = null;
                    state.lastHeartbeatAt = now;
                }
            }
        }
    }

    /** Clears a timed-out job from whichever live worker currently holds it and returns that workerId. */
    public String clearCurrentJobForJobId(String jobId) {
        if (jobId == null) return null;
        for (WorkerState state : new ArrayList<>(workers.values())) {
            synchronized (state) {
                if (state.status != WorkerStatus.DEAD && jobId.equals(state.currentJobId)) {
                    state.currentJobId = null;
                    if (state.status == WorkerStatus.DRAINING) {
                        workers.remove(state.workerId);
                    } else {
                        state.status = WorkerStatus.ACTIVE;
                    }
                    return state.workerId;
                }
            }
        }
        return null;
    }

    public WorkerRegistration getRegistration(String workerId) {
        WorkerState state = workers.get(workerId);
        if (state == null) return null;
        synchronized (state) {
            return new WorkerRegistration(state.workerId, state.host, state.port, state.capacity);
        }
    }

    public WorkerClusterStatusDto.WorkerNodeDto get(String workerId) {
        WorkerState state = workers.get(workerId);
        if (state == null) return null;
        synchronized (state) { return state.toDto(); }
    }

    public List<WorkerClusterStatusDto.WorkerNodeDto> list() {
        return workers.values().stream().map(state -> {
            synchronized (state) { return state.toDto(); }
        }).toList();
    }

    public int activeCount() {
        return (int) workers.values().stream().filter(state -> {
            synchronized (state) { return state.status == WorkerStatus.ACTIVE || state.status == WorkerStatus.BUSY; }
        }).count();
    }

    public int deadCount() {
        return (int) workers.values().stream().filter(state -> {
            synchronized (state) { return state.status == WorkerStatus.DEAD; }
        }).count();
    }

    public record DeadWorker(String workerId, String currentJobId) { }

    public record WorkerRegistration(String workerId, String host, int port, int capacity) { }

    private static final class WorkerState {
        private final String workerId;
        private String host = "localhost";
        private int port = 8091;
        private int capacity = 1;
        private WorkerStatus status = WorkerStatus.ACTIVE;
        private String currentJobId;
        private long processedJobsCount;
        private long failedJobsCount;
        private Instant lastHeartbeatAt = Instant.now();

        private WorkerState(String workerId) { this.workerId = workerId; }

        private WorkerClusterStatusDto.WorkerNodeDto toDto() {
            return new WorkerClusterStatusDto.WorkerNodeDto(workerId, status, currentJobId,
                    processedJobsCount, failedJobsCount, lastHeartbeatAt);
        }
    }
}
