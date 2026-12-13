package ro.upb.cebp.worker.pool;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.WorkerStatus;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

@Component
public class VirtualWorkerPoolManager {

    public static final int MIN_WORKERS = 1;
    public static final int MAX_WORKERS = 12;

    private final Map<String, WorkerStatus> workers = new LinkedHashMap<>();
    private final Map<String, AtomicLong> processedJobsPerWorker = new ConcurrentHashMap<>();
    private final Map<String, AtomicLong> failedJobsPerWorker = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> inFlightJobsPerWorker = new ConcurrentHashMap<>();
    private final java.util.Set<String> tombstonedWorkerIds = java.util.Collections.newSetFromMap(
            new ConcurrentHashMap<>());

    public VirtualWorkerPoolManager() {
        for (int i = 1; i <= 2; i++) {
            String workerId = workerId(i);
            workers.put(workerId, WorkerStatus.ACTIVE);
            processedJobsPerWorker.put(workerId, new AtomicLong());
            failedJobsPerWorker.put(workerId, new AtomicLong());
            inFlightJobsPerWorker.put(workerId, new AtomicInteger());
        }
    }

    public synchronized Map<String, WorkerStatus> getWorkerPool() {
        return new LinkedHashMap<>(workers);
    }

    public synchronized void scalePool(int targetWorkerCount) {
        int target = Math.max(MIN_WORKERS, Math.min(MAX_WORKERS, targetWorkerCount));

        for (int i = 1; i <= target; i++) {
            String workerId = workerId(i);
            if (!tombstonedWorkerIds.contains(workerId) && !workers.containsKey(workerId)) {
                workers.put(workerId, WorkerStatus.ACTIVE);
                processedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
                failedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
                inFlightJobsPerWorker.putIfAbsent(workerId, new AtomicInteger());
            }
        }

        for (String workerId : new java.util.ArrayList<>(workers.keySet())) {
            int workerNumber = parseWorkerNumber(workerId);
            if (workerNumber <= target) {
                continue;
            }

            WorkerStatus status = workers.get(workerId);
            if (status == WorkerStatus.BUSY) {
                workers.put(workerId, WorkerStatus.DRAINING);
            } else if (status != WorkerStatus.DRAINING) {
                workers.remove(workerId);
                if (status == WorkerStatus.DEAD) {
                    tombstonedWorkerIds.add(workerId);
                }
            }
        }
    }

    public synchronized WorkerStatus markWorkerDead(String workerId) {
        if (workers.containsKey(workerId)) {
            workers.put(workerId, WorkerStatus.DEAD);
            tombstonedWorkerIds.add(workerId);
        }
        processedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
        failedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
        inFlightJobsPerWorker.putIfAbsent(workerId, new AtomicInteger());
        return WorkerStatus.DEAD;
    }

    public synchronized Optional<String> selectAvailableWorker(String jobId) {
        var available = workers.entrySet().stream()
                .filter(entry -> entry.getValue() == WorkerStatus.ACTIVE)
                .map(Map.Entry::getKey)
                .toList();

        if (available.isEmpty()) {
            return Optional.empty();
        }

        int index = jobId == null
                ? 0
                : Math.floorMod(jobId.hashCode(), available.size());
        String workerId = available.get(index);
        workers.put(workerId, WorkerStatus.BUSY);
        inFlightJobsPerWorker.computeIfAbsent(workerId, ignored -> new AtomicInteger())
                .incrementAndGet();
        return Optional.of(workerId);
    }

    public synchronized boolean markWorkerBusy(String workerId) {
        if (workers.get(workerId) != WorkerStatus.ACTIVE) {
            return false;
        }
        workers.put(workerId, WorkerStatus.BUSY);
        inFlightJobsPerWorker.computeIfAbsent(workerId, ignored -> new AtomicInteger())
                .incrementAndGet();
        return true;
    }

    public synchronized boolean markWorkerActive(String workerId) {
        if (!workers.containsKey(workerId)
                || workers.get(workerId) == WorkerStatus.DEAD
                || workers.get(workerId) == WorkerStatus.DRAINING
                || inFlightJobsPerWorker.getOrDefault(workerId, new AtomicInteger()).get() > 0) {
            return false;
        }
        workers.put(workerId, WorkerStatus.ACTIVE);
        return true;
    }

    public synchronized boolean markWorkerDraining(String workerId) {
        if (workers.get(workerId) != WorkerStatus.BUSY) {
            return false;
        }
        workers.put(workerId, WorkerStatus.DRAINING);
        return true;
    }

    public synchronized boolean recordJobCompleted(String workerId) {
        if (!workers.containsKey(workerId)) {
            return false;
        }

        processedJobsPerWorker.computeIfAbsent(workerId, ignored -> new AtomicLong())
                .incrementAndGet();
        decrementInFlight(workerId);

        WorkerStatus status = workers.get(workerId);
        if (status == WorkerStatus.DRAINING) {
            workers.remove(workerId);
            inFlightJobsPerWorker.remove(workerId);
        } else if (status == WorkerStatus.BUSY) {
            if (getInFlightJobs(workerId) == 0) {
                workers.put(workerId, WorkerStatus.ACTIVE);
            }
        }
        return true;
    }

    public synchronized boolean recordJobFailed(String workerId) {
        if (!workers.containsKey(workerId)) {
            return false;
        }

        failedJobsPerWorker.computeIfAbsent(workerId, ignored -> new AtomicLong())
                .incrementAndGet();
        decrementInFlight(workerId);

        WorkerStatus status = workers.get(workerId);
        if (status == WorkerStatus.DRAINING) {
            workers.remove(workerId);
            inFlightJobsPerWorker.remove(workerId);
        } else if (status == WorkerStatus.BUSY) {
            if (getInFlightJobs(workerId) == 0) {
                workers.put(workerId, WorkerStatus.ACTIVE);
            }
        }
        return true;
    }

    public synchronized boolean restartWorker(String workerId) {
        if (parseWorkerNumber(workerId) < 1 || parseWorkerNumber(workerId) > MAX_WORKERS) {
            return false;
        }
        tombstonedWorkerIds.remove(workerId);
        workers.put(workerId, WorkerStatus.ACTIVE);
        processedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
        failedJobsPerWorker.putIfAbsent(workerId, new AtomicLong());
        inFlightJobsPerWorker.putIfAbsent(workerId, new AtomicInteger());
        return true;
    }

    public long getProcessedJobs(String workerId) {
        AtomicLong counter = processedJobsPerWorker.get(workerId);
        return counter == null ? 0L : counter.get();
    }

    public long getFailedJobs(String workerId) {
        AtomicLong counter = failedJobsPerWorker.get(workerId);
        return counter == null ? 0L : counter.get();
    }

    public synchronized int getInFlightJobs(String workerId) {
        AtomicInteger counter = inFlightJobsPerWorker.get(workerId);
        return counter == null ? 0 : counter.get();
    }

    public synchronized long getTotalProcessedJobs() {
        return processedJobsPerWorker.values().stream()
                .mapToLong(AtomicLong::get)
                .sum();
    }

    public synchronized long getTotalFailedJobs() {
        return failedJobsPerWorker.values().stream()
                .mapToLong(AtomicLong::get)
                .sum();
    }

    private void decrementInFlight(String workerId) {
        AtomicInteger counter = inFlightJobsPerWorker.get(workerId);
        if (counter != null) {
            counter.updateAndGet(value -> Math.max(0, value - 1));
        }
    }

    private String workerId(int workerNumber) {
        return "worker-" + workerNumber;
    }

    private int parseWorkerNumber(String workerId) {
        if (workerId == null || !workerId.startsWith("worker-")) {
            return MAX_WORKERS + 1;
        }
        try {
            return Integer.parseInt(workerId.substring("worker-".length()));
        } catch (NumberFormatException exception) {
            return MAX_WORKERS + 1;
        }
    }
}
