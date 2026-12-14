package ro.upb.cebp.workermanager;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.workermanager.autoscaler.DynamicWorkerScaler;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;
import ro.upb.cebp.workermanager.controller.WorkerManagerController;
import ro.upb.cebp.workermanager.registry.WorkerRegistryService;
import ro.upb.cebp.workermanager.scheduler.JobDispatcher;
import ro.upb.cebp.workermanager.scheduler.RawEventWindowBatcher;
import ro.upb.cebp.workermanager.scheduler.RetryAndDlqManager;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class WorkerManagerControllerTest {

    private record ControllerFixture(MockMvc mvc, KafkaTemplate<String, Object> kafka,
                                     JobDispatcher dispatcher, RetryAndDlqManager retry,
                                     RawEventWindowBatcher batcher) { }

    @SuppressWarnings("unchecked")
    private ControllerFixture buildFixture(String poolUrl) {
        WorkerRegistryService registry = new WorkerRegistryService();
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        JobDispatcher dispatcher = new JobDispatcher(kafka, metrics);
        RetryAndDlqManager retry = new RetryAndDlqManager(dispatcher, metrics, kafka);
        DynamicWorkerScaler scaler = new DynamicWorkerScaler(registry, metrics, poolUrl);
        RawEventWindowBatcher batcher = new RawEventWindowBatcher(dispatcher);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(
                new WorkerManagerController(registry, metrics, dispatcher, retry, scaler, batcher)).build();
        return new ControllerFixture(mvc, kafka, dispatcher, retry, batcher);
    }

    @Test
    void scalingReturns200WhenPoolHealthyAnd502WhenUnreachable() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/worker-pool/scale", ex -> {
            byte[] json = "{\"activeWorkers\":[\"worker-1\",\"worker-2\",\"worker-3\"]}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        server.start();
        try {
            MockMvc okMvc = buildFixture("http://localhost:" + server.getAddress().getPort()).mvc();
            okMvc.perform(post("/api/v1/scaling/trigger")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetWorkerCount\":3,\"reason\":\"Load\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("SCALED"))
                    .andExpect(jsonPath("$.decision").value("Scaled to 3 workers: Load"))
                    .andExpect(jsonPath("$.error").doesNotExist());

            okMvc.perform(post("/api/v1/scaling/autoscaler").param("enabled", "false"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.autoScalingEnabled").value(false));

            okMvc.perform(post("/api/v1/workers/register")
                            .param("workerId", "worker-9")
                            .param("host", "worker-host")
                            .param("port", "8099")
                            .param("capacity", "4"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.host").value("worker-host"))
                    .andExpect(jsonPath("$.port").value(8099))
                    .andExpect(jsonPath("$.capacity").value(4));

            okMvc.perform(get("/api/v1/workers/status"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.autoScalingEnabled").value(false));
        } finally {
            server.stop(0);
        }

        MockMvc failMvc = buildFixture("http://localhost:19999").mvc();
        failMvc.perform(post("/api/v1/scaling/trigger")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":4,\"reason\":\"Outage\"}"))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.error").exists());
    }

    @Test
    void registerWorkerRejectsBlankWorkerIdWithBadRequest() throws Exception {
        MockMvc mvc = buildFixture("http://localhost:19999").mvc();

        mvc.perform(post("/api/v1/workers/register").param("workerId", ""))
                .andExpect(status().isBadRequest());

        mvc.perform(post("/api/v1/workers/register").param("workerId", "   "))
                .andExpect(status().isBadRequest());
    }

    @Test
    void replayDeduplicatesRetriesWithSameIdempotencyKey() throws Exception {
        ControllerFixture fixture = buildFixture("http://localhost:19999");
        AnalyticalJobMessage job = new AnalyticalJobMessage("job-dlq-1", JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                TransitSource.TFNSW, "T1", "T1 Western", 1, Instant.now(), List.of());
        fixture.dispatcher().dispatch(job);
        fixture.retry().handleFailure("job-dlq-1", "worker-1", "err1");
        fixture.retry().handleFailure("job-dlq-1", "worker-1", "err2");
        fixture.retry().handleFailure("job-dlq-1", "worker-1", "err3");

        // First replay request executes and caches response under Idempotency-Key
        fixture.mvc().perform(post("/api/v1/jobs/replay")
                        .header("Idempotency-Key", "prop-replay-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[\"job-dlq-1\"]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REQUEUED_TO_KAFKA"))
                .andExpect(jsonPath("$.replayedJobIds[0]").value("job-dlq-1"));

        // Retry with the same Idempotency-Key returns cached response without duplicating work
        fixture.mvc().perform(post("/api/v1/jobs/replay")
                        .header("Idempotency-Key", "prop-replay-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[\"job-dlq-1\"]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REQUEUED_TO_KAFKA"))
                .andExpect(jsonPath("$.replayedJobIds[0]").value("job-dlq-1"));

        // 1 initial dispatch + 2 auto-retries + 1 manual replay = 4 sends (not 5)
        verify(fixture.kafka(), times(4)).send(eq(KafkaTopics.ANALYTICS_JOBS), eq("job-dlq-1"), any());
    }

    @Test
    void scalingIdempotencyKeyCaches200ButDoesNotCache502() throws Exception {
        AtomicBoolean healthy = new AtomicBoolean(false);
        AtomicInteger callCount = new AtomicInteger(0);
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/worker-pool/scale", ex -> {
            callCount.incrementAndGet();
            if (!healthy.get()) {
                byte[] err = "{\"error\":\"pool restarting\"}".getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().add("Content-Type", "application/json");
                ex.sendResponseHeaders(500, err.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(err); }
                return;
            }
            byte[] json = "{\"activeWorkers\":[\"worker-1\",\"worker-2\",\"worker-3\"]}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        server.start();
        try {
            MockMvc mvc = buildFixture("http://localhost:" + server.getAddress().getPort()).mvc();

            // 1. Outage -> 502 (must NOT be cached)
            mvc.perform(post("/api/v1/scaling/trigger")
                            .header("Idempotency-Key", "prop-scale-1")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetWorkerCount\":3,\"reason\":\"Burst\"}"))
                    .andExpect(status().isBadGateway())
                    .andExpect(jsonPath("$.status").value("FAILED"))
                    .andExpect(jsonPath("$.error").exists());
            assertEquals(1, callCount.get());

            // 2. Pool recovers -> retry with SAME Idempotency-Key succeeds and IS cached
            healthy.set(true);
            mvc.perform(post("/api/v1/scaling/trigger")
                            .header("Idempotency-Key", "prop-scale-1")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetWorkerCount\":3,\"reason\":\"Burst\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("SCALED"))
                    .andExpect(jsonPath("$.decision").value("Scaled to 3 workers: Burst"))
                    .andExpect(jsonPath("$.error").doesNotExist());
            assertEquals(2, callCount.get());

            // 3. Duplicate retry with SAME Idempotency-Key returns cached 200 without hitting pool again
            mvc.perform(post("/api/v1/scaling/trigger")
                            .header("Idempotency-Key", "prop-scale-1")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetWorkerCount\":3,\"reason\":\"Burst\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("SCALED"))
                    .andExpect(jsonPath("$.decision").value("Scaled to 3 workers: Burst"))
                    .andExpect(jsonPath("$.error").doesNotExist());
            assertEquals(2, callCount.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void devInjectRawEventsSupportsBalancedMultiSourceAndExplicitSource() throws Exception {
        ControllerFixture multiFixture = buildFixture("http://localhost:19999");
        multiFixture.mvc().perform(post("/api/v1/dev/inject-raw-events").param("count", "8"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.injectedEvents").value(8));
        multiFixture.batcher().flushWindow();

        ArgumentCaptor<AnalyticalJobMessage> multiCaptor = ArgumentCaptor.forClass(AnalyticalJobMessage.class);
        verify(multiFixture.kafka(), atLeastOnce()).send(eq(KafkaTopics.ANALYTICS_JOBS), any(), multiCaptor.capture());
        Set<TransitSource> multiSources = multiCaptor.getAllValues().stream()
                .map(AnalyticalJobMessage::source)
                .collect(Collectors.toSet());
        assertEquals(Set.copyOf(TransitSource.operationalSources()), multiSources);
        int multiEventCount = multiCaptor.getAllValues().stream().mapToInt(j -> j.events().size()).sum();
        assertEquals(8, multiEventCount);

        ControllerFixture mtaFixture = buildFixture("http://localhost:19999");
        mtaFixture.mvc().perform(post("/api/v1/dev/inject-raw-events")
                        .param("count", "4")
                        .param("source", "MTA"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.injectedEvents").value(4));
        mtaFixture.batcher().flushWindow();

        ArgumentCaptor<AnalyticalJobMessage> mtaCaptor = ArgumentCaptor.forClass(AnalyticalJobMessage.class);
        verify(mtaFixture.kafka(), atLeastOnce()).send(eq(KafkaTopics.ANALYTICS_JOBS), any(), mtaCaptor.capture());
        Set<TransitSource> mtaSources = mtaCaptor.getAllValues().stream()
                .map(AnalyticalJobMessage::source)
                .collect(Collectors.toSet());
        assertEquals(Set.of(TransitSource.MTA), mtaSources);
        int mtaEventCount = mtaCaptor.getAllValues().stream().mapToInt(j -> j.events().size()).sum();
        assertEquals(4, mtaEventCount);
    }
}
