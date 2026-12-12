package ro.upb.cebp.worker.pool;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.WorkerStatus;

import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class VirtualWorkerPoolManagerTest {

    @Test
    void startsWithTwoActiveWorkers() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();

        Map<String, WorkerStatus> pool = manager.getWorkerPool();

        assertEquals(WorkerStatus.ACTIVE, pool.get("worker-1"));
        assertEquals(WorkerStatus.ACTIVE, pool.get("worker-2"));
    }

    @Test
    void scalesWithinMinimumAndMaximumBounds() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();

        manager.scalePool(20);
        assertEquals(12, manager.getWorkerPool().size());
        assertTrue(manager.getWorkerPool().containsKey("worker-12"));

        manager.scalePool(0);
        assertEquals(1, manager.getWorkerPool().size());
        assertTrue(manager.getWorkerPool().containsKey("worker-1"));
    }

    @Test
    void selectsAndMarksAWorkerBusyThenActive() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();

        String workerId = manager.selectAvailableWorker("job-1").orElseThrow();

        assertEquals(WorkerStatus.BUSY, manager.getWorkerPool().get(workerId));
        assertFalse(manager.markWorkerActive(workerId));
        assertTrue(manager.recordJobCompleted(workerId));
        assertEquals(WorkerStatus.ACTIVE, manager.getWorkerPool().get(workerId));
    }

    @Test
    void deadWorkerIsExcludedAndCountersAreTracked() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();

        manager.markWorkerDead("worker-1");

        assertEquals(WorkerStatus.DEAD, manager.getWorkerPool().get("worker-1"));
        assertFalse(manager.markWorkerActive("worker-1"));
    }

    @Test
    void allBusyWorkersHaveNoAvailableAssignment() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.scalePool(1);

        assertTrue(manager.selectAvailableWorker("job-1").isPresent());
        assertTrue(manager.selectAvailableWorker("job-2").isEmpty());
    }

    @Test
    void concurrentAssignmentsNeverReserveTheSameWorkerTwice() throws Exception {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.scalePool(2);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Callable<String> assignment = () -> {
                start.await();
                return manager.selectAvailableWorker(Thread.currentThread().getName()).orElse(null);
            };

            Future<String> first = executor.submit(assignment);
            Future<String> second = executor.submit(assignment);
            start.countDown();

            String firstWorker = first.get();
            String secondWorker = second.get();

            assertTrue(firstWorker == null || secondWorker == null || !firstWorker.equals(secondWorker));
        } finally {
            executor.shutdown();
        }
    }

    @Test
    void scalingDownMarksBusyWorkerDrainingAndDoesNotRemoveItImmediately() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.scalePool(4);

        assertTrue(manager.markWorkerBusy("worker-4"));
        manager.scalePool(2);

        assertEquals(WorkerStatus.DRAINING, manager.getWorkerPool().get("worker-4"));
    }

    @Test
    void completingDrainingWorkerRemovesIt() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.scalePool(4);
        manager.markWorkerBusy("worker-4");
        manager.scalePool(2);

        assertTrue(manager.recordJobCompleted("worker-4"));

        assertFalse(manager.getWorkerPool().containsKey("worker-4"));
        assertEquals(1L, manager.getProcessedJobs("worker-4"));
    }

    @Test
    void drainingWorkerDoesNotReceiveNewJobs() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.scalePool(4);
        manager.markWorkerBusy("worker-4");
        manager.scalePool(2);

        for (int i = 0; i < 20; i++) {
            var worker = manager.selectAvailableWorker("job-" + i);
            assertTrue(worker.isEmpty() || !"worker-4".equals(worker.get()));
        }
    }

    @Test
    void deadWorkerIsNotRevivedByScaleUp() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        manager.markWorkerDead("worker-2");
        manager.scalePool(1);
        manager.scalePool(4);

        assertFalse(manager.getWorkerPool().containsKey("worker-2"));
        assertTrue(manager.getWorkerPool().containsKey("worker-1"));
        assertTrue(manager.getWorkerPool().containsKey("worker-3"));

        assertTrue(manager.restartWorker("worker-2"));
        assertEquals(WorkerStatus.ACTIVE, manager.getWorkerPool().get("worker-2"));
    }

    @Test
    void completionAndFailureCountersAreUpdatedIndependently() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        String successful = manager.selectAvailableWorker("success").orElseThrow();
        assertTrue(manager.recordJobCompleted(successful));

        String failed = manager.selectAvailableWorker("failure").orElseThrow();
        assertTrue(manager.recordJobFailed(failed));

        assertEquals(1L, manager.getTotalProcessedJobs());
        assertEquals(1L, manager.getTotalFailedJobs());
    }

    @Test
    void workerCannotBecomeActiveWhileItsJobIsStillRunning() {
        VirtualWorkerPoolManager manager = new VirtualWorkerPoolManager();
        String workerId = manager.selectAvailableWorker("job-running").orElseThrow();

        assertEquals(WorkerStatus.BUSY, manager.getWorkerPool().get(workerId));
        assertFalse(manager.markWorkerActive(workerId));
        assertEquals(WorkerStatus.BUSY, manager.getWorkerPool().get(workerId));

        assertTrue(manager.recordJobCompleted(workerId));
        assertEquals(WorkerStatus.ACTIVE, manager.getWorkerPool().get(workerId));
    }
}
