package ro.upb.cebp.workermanager;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.workermanager.autoscaler.DynamicWorkerScaler;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;
import ro.upb.cebp.workermanager.scheduler.JobDispatcher;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

class DynamicWorkerScalerTest {

    @Test
    void scaleToFollowsMember1ContractAndReconcilesPoolWorkers() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/worker-pool/scale", exchange -> {
            byte[] json = "{\"activeWorkers\":[\"worker-1\",\"worker-2\",\"worker-3\"]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, json.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(json);
            }
        });
        server.start();
        try {
            WorkerRegistryService registry = new WorkerRegistryService();
            registry.register("worker-4"); // stale worker that should be pruned on scale to 3
            WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
            DynamicWorkerScaler scaler = new DynamicWorkerScaler(registry, metrics,
                    "http://localhost:" + server.getAddress().getPort());

            var result = scaler.scaleTo(3, "Burst load");

            assertTrue(result.succeeded());
            assertEquals("SCALED", result.status());
            assertTrue(result.decision().startsWith("Scaled to 3 workers"));
            assertEquals(3, registry.activeCount());
            assertNull(registry.get("worker-4"));
            assertNotNull(registry.get("worker-3"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void scaleToReturnsFailedWhenPoolIsUnreachable() {
        WorkerRegistryService registry = new WorkerRegistryService();
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        DynamicWorkerScaler scaler = new DynamicWorkerScaler(registry, metrics, "http://localhost:19999");

        var result = scaler.scaleTo(4, "Test failure");

        assertFalse(result.succeeded());
        assertEquals("FAILED", result.status());
        assertTrue(result.decision().contains("failed"));
        assertNotNull(result.error());
    }

    @SuppressWarnings("unchecked")
    @Test
    void evaluateScalesUpOnQueuePressureAndScalesDownAfterIdleWindow() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/worker-pool/scale", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            String payload = new String(body, StandardCharsets.UTF_8);
            String json = payload.contains("\"targetWorkerCount\":2")
                    ? "{\"activeWorkers\":[\"worker-1\",\"worker-2\"]}"
                    : "{\"activeWorkers\":[\"worker-1\"]}";
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        try {
            WorkerRegistryService registry = new WorkerRegistryService();
            registry.register("worker-1");
            WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
            JobDispatcher dispatcher = new JobDispatcher(mock(KafkaTemplate.class), metrics);
            DynamicWorkerScaler scaler = new DynamicWorkerScaler(registry, metrics,
                    "http://localhost:" + server.getAddress().getPort());

            // Enqueue 12 jobs (> 1 * 10 threshold) -> evaluate scales up to 2
            for (int i = 0; i < 12; i++) {
                dispatcher.dispatch(new AnalyticalJobMessage("job-" + i, JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                        TransitSource.TFNSW, "T1", "T1", 1, Instant.now(), List.of()));
            }
            scaler.evaluate();
            assertEquals(2, registry.activeCount());
            assertTrue(scaler.lastDecision().startsWith("Scaled to 2 workers"));

            // Drain all jobs and simulate 65s idle -> evaluate scales down to 1
            for (int i = 0; i < 12; i++) {
                dispatcher.completed("job-" + i, 50L);
            }
            scaler.evaluate(); // starts idle timer
            var idleSinceField = DynamicWorkerScaler.class.getDeclaredField("idleSince");
            idleSinceField.setAccessible(true);
            idleSinceField.set(scaler, Instant.now().minusSeconds(65));

            scaler.evaluate();
            assertEquals(1, registry.activeCount());
            assertTrue(scaler.lastDecision().startsWith("Scaled to 1 workers"));
        } finally {
            server.stop(0);
        }
    }

    @SuppressWarnings("unchecked")
    @Test
    void evaluateDoesNotScaleUpWhenIdleEvenWithHighP95Latency() throws Exception {
        AtomicInteger scaleCalls = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/worker-pool/scale", exchange -> {
            scaleCalls.incrementAndGet();
            byte[] bytes = "{\"activeWorkers\":[\"worker-1\",\"worker-2\"]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        try {
            WorkerRegistryService registry = new WorkerRegistryService();
            registry.register("worker-1");
            WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
            JobDispatcher dispatcher = new JobDispatcher(mock(KafkaTemplate.class), metrics);
            DynamicWorkerScaler scaler = new DynamicWorkerScaler(registry, metrics,
                    "http://localhost:" + server.getAddress().getPort());

            // Record a high-latency completed job, leaving pending == 0
            dispatcher.dispatch(new AnalyticalJobMessage("job-slow", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.TFNSW, "T1", "T1", 1, Instant.now(), List.of()));
            dispatcher.completed("job-slow", 4000L);
            assertEquals(0, metrics.pendingJobs());
            assertEquals(4000.0, metrics.percentile(95));

            // Idle cluster must NOT scale up despite p95 > 2500
            scaler.evaluate();
            scaler.evaluate();
            assertEquals(0, scaleCalls.get());
            assertEquals(1, registry.activeCount());

            // Once work arrives while p95 > 2500, scale-up triggers normally
            dispatcher.dispatch(new AnalyticalJobMessage("job-active", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.TFNSW, "T1", "T1", 1, Instant.now(), List.of()));
            scaler.evaluate();
            assertEquals(1, scaleCalls.get());
            assertEquals(2, registry.activeCount());
        } finally {
            server.stop(0);
        }
    }
}
