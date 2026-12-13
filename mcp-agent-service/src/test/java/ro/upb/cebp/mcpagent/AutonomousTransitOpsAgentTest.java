package ro.upb.cebp.mcpagent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.mcpagent.agent.AgentInvestigationLogService;
import ro.upb.cebp.mcpagent.agent.AutonomousTransitOpsAgent;
import ro.upb.cebp.mcpagent.agent.DeterministicOpsReasoningEngine;
import ro.upb.cebp.mcpagent.agent.GeminiFunctionCallingEngine;
import ro.upb.cebp.mcpagent.client.UpstreamPlatformClient;
import ro.upb.cebp.mcpagent.config.HttpClientConfig;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;
import ro.upb.cebp.mcpagent.controller.AgentControlController;
import ro.upb.cebp.mcpagent.dto.AgentInvestigationRunDto;
import ro.upb.cebp.mcpagent.mcp.LoopbackMcpClient;
import ro.upb.cebp.mcpagent.mcp.McpJsonRpcDispatcher;
import ro.upb.cebp.mcpagent.mcp.McpSessionRegistry;
import ro.upb.cebp.mcpagent.mcp.TransitOperationsMcpTools;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AutonomousTransitOpsAgentTest {

    private ObjectMapper createObjectMapper() {
        return new ObjectMapper().registerModule(new JavaTimeModule());
    }

    private record AgentHarness(
            AutonomousTransitOpsAgent agent,
            AgentInvestigationLogService logService
    ) {
    }

    private AgentHarness createHarness(
            McpAgentProperties props,
            RestClient internalClient,
            RestClient geminiClient
    ) {
        ObjectMapper mapper = createObjectMapper();
        UpstreamPlatformClient upstream = new UpstreamPlatformClient(internalClient, props);
        TransitOperationsMcpTools tools = new TransitOperationsMcpTools(upstream);
        McpJsonRpcDispatcher dispatcher = new McpJsonRpcDispatcher(tools, mapper);
        LoopbackMcpClient loopback = new LoopbackMcpClient(dispatcher, mapper);
        GeminiFunctionCallingEngine gemini = new GeminiFunctionCallingEngine(geminiClient, props, mapper, loopback);
        DeterministicOpsReasoningEngine deterministic = new DeterministicOpsReasoningEngine(loopback);
        AgentInvestigationLogService logService = new AgentInvestigationLogService(props);
        McpSessionRegistry registry = new McpSessionRegistry();
        AutonomousTransitOpsAgent agent = new AutonomousTransitOpsAgent(
                gemini, deterministic, upstream, logService, registry, tools, props);
        return new AgentHarness(agent, logService);
    }

    private HttpServer startMockPlatform(
            List<OperationalProposalDto> storedProposals,
            AtomicReference<String> clusterJsonRef,
            AtomicReference<String> failedJsonRef,
            AtomicReference<String> anomaliesJsonRef,
            AtomicReference<String> routesJsonRef
    ) throws Exception {
        ObjectMapper mapper = createObjectMapper();
        HttpServer platformServer = HttpServer.create(new InetSocketAddress(0), 0);
        platformServer.createContext("/api/v1/workers/status", ex -> {
            byte[] json = clusterJsonRef.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        platformServer.createContext("/api/v1/jobs/failed", ex -> {
            byte[] json = failedJsonRef.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        platformServer.createContext("/api/v1/analytics/anomalies", ex -> {
            byte[] json = anomaliesJsonRef.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        platformServer.createContext("/api/v1/analytics/routes", ex -> {
            byte[] json = routesJsonRef.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        platformServer.createContext("/api/v1/proposals", ex -> {
            if ("GET".equalsIgnoreCase(ex.getRequestMethod())) {
                byte[] json = mapper.writeValueAsBytes(storedProposals);
                ex.getResponseHeaders().add("Content-Type", "application/json");
                ex.sendResponseHeaders(200, json.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(json); }
                return;
            }
            JsonNode req = mapper.readTree(ex.getRequestBody());
            OperationalProposalDto dto = new OperationalProposalDto(
                    "prop-" + (storedProposals.size() + 1),
                    ProposalType.valueOf(req.path("proposalType").asText()),
                    ProposalStatus.PENDING,
                    req.path("targetSource").isNull() ? null : TransitSource.valueOf(req.path("targetSource").asText()),
                    req.path("targetRouteId").isNull() ? null : req.path("targetRouteId").asText(),
                    req.path("requestedWorkerCount").isNull() ? null : req.path("requestedWorkerCount").asInt(),
                    req.path("targetJobIds").isArray()
                            ? mapper.convertValue(req.path("targetJobIds"), List.class)
                            : null,
                    req.path("title").asText(),
                    req.path("reason").asText(),
                    req.path("recommendedAction").asText(),
                    req.path("createdByAgent").asText(),
                    Instant.now(),
                    null
            );
            storedProposals.add(dto);
            byte[] json = mapper.writeValueAsBytes(dto);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        platformServer.start();
        return platformServer;
    }

    @Test
    void deterministicMultiStepRunDrillsRoutesClampsScalingSkipsReplayedAndDeduplicatesPending() throws Exception {
        List<OperationalProposalDto> storedProposals = new CopyOnWriteArrayList<>();
        AtomicReference<String> clusterRef = new AtomicReference<>("""
                {
                  "activeWorkersCount": 7,
                  "deadWorkersCount": 1,
                  "waitingTasksCount": 42,
                  "completedTasksTotal": 120,
                  "failedTasksTotal": 3,
                  "throughputTasksPerSec": 5.2,
                  "p50ProcessingTimeMs": 120.0,
                  "p95ProcessingTimeMs": 2400.0,
                  "p99ProcessingTimeMs": 3900.0,
                  "autoScalingEnabled": true,
                  "lastScalingDecision": "High lag",
                  "updatedAt": "2026-12-13T10:00:00Z",
                  "workers": []
                }
                """);
        AtomicReference<String> failedRef = new AtomicReference<>(String.format("""
                [
                  {"jobId":"job-unreplayed-1","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"TFNSW","routeId":"T1","attemptCount":3,"lastWorkerId":"worker-2","errorMessage":"heartbeat timeout","failedAt":"%s","replayed":false},
                  {"jobId":"job-already-replayed","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"MTA","routeId":"A","attemptCount":3,"lastWorkerId":"worker-1","errorMessage":"timeout","failedAt":"%s","replayed":true}
                ]
                """, Instant.now().minusSeconds(60), Instant.now().minusSeconds(60)));
        AtomicReference<String> anomaliesRef = new AtomicReference<>(String.format("""
                [
                  {"anomalyId":"anom-1","source":"TFNSW","routeId":"T1","routeName":"T1 Western","anomalyType":"SEVERE_DELAY","severity":"CRITICAL","vehicleId":"TFNSW-T1-1","stopName":"Central Station","description":"Delay 610s","metricValue":610.0,"detectedAt":"%s"},
                  {"anomalyId":"anom-low","source":"HSL","routeId":"550","routeName":"HSL 550","anomalyType":"VEHICLE_BUNCHING","severity":"LOW","vehicleId":"HSL-1","stopName":"Kamppi","description":"Minor headway","metricValue":85.0,"detectedAt":"%s"}
                ]
                """, Instant.now().minusSeconds(30), Instant.now().minusSeconds(30)));
        AtomicReference<String> routesRef = new AtomicReference<>(String.format("""
                [
                  {"source":"TFNSW","transportMode":"TRAIN","routeId":"T1","routeName":"T1 Western","analyzedEventsCount":50,"averageDelaySeconds":340.0,"p95DelaySeconds":610.0,"maxDelaySeconds":720.0,"onTimePercentage":58.0,"bunchedVehiclesCount":1,"speedAnomaliesCount":0,"averageSpeedMps":9.2,"healthStatus":"CRITICAL_DELAY","lastUpdatedAt":"%s"}
                ]
                """, Instant.now()));

        HttpServer platformServer = startMockPlatform(storedProposals, clusterRef, failedRef, anomaliesRef, routesRef);
        try {
            String baseUrl = "http://localhost:" + platformServer.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl);
            AutonomousTransitOpsAgent agent = createHarness(
                    props,
                    HttpClientConfig.buildTimedClient(1000, 3000),
                    HttpClientConfig.buildTimedClient(1000, 3000)
            ).agent();

            // First run creates 3 proposals (HIGH/CRITICAL mitigation only — NOT LOW, clamped scale=8, replay only un-replayed job)
            AgentInvestigationRunDto run1 = agent.triggerManualInvestigation();
            assertEquals("DETERMINISTIC_FALLBACK", run1.engineUsed());
            assertEquals("MANUAL", run1.triggerType());
            assertNotNull(run1.summary());
            assertFalse(run1.reasoningSteps().isEmpty());
            assertTrue(run1.mcpToolsInvoked().contains("get_route_performance"));
            assertEquals(3, run1.proposalsCreated().size());
            assertFalse(run1.proposalsCreated().stream()
                    .anyMatch(p -> p.proposalType() == ProposalType.ROUTE_MITIGATION_ALERT && p.targetSource() == TransitSource.HSL));

            OperationalProposalDto scaleProp = run1.proposalsCreated().stream()
                    .filter(p -> p.proposalType() == ProposalType.SCALE_WORKERS)
                    .findFirst()
                    .orElseThrow();
            assertEquals(8, scaleProp.requestedWorkerCount());

            OperationalProposalDto replayProp = run1.proposalsCreated().stream()
                    .filter(p -> p.proposalType() == ProposalType.REPLAY_FAILED_JOBS)
                    .findFirst()
                    .orElseThrow();
            assertEquals(List.of("job-unreplayed-1"), replayProp.targetJobIds());

            // Second run skips duplicate PENDING proposals
            AgentInvestigationRunDto run2 = agent.triggerManualInvestigation();
            assertEquals(0, run2.proposalsCreated().size());
            assertTrue(run2.reasoningSteps().stream().anyMatch(s -> s.contains("Skipped duplicate")));
        } finally {
            platformServer.stop(0);
        }
    }

    @Test
    void deterministicScalingAvoidsOvershootSupportsScaleDownAndHandlesOfflineGracefully() throws Exception {
        List<OperationalProposalDto> storedProposals = new CopyOnWriteArrayList<>();
        // Case A: 2 active, 1 dead, 0 waiting -> proportionate delta is +1 (target=3, NOT 4)
        AtomicReference<String> clusterRef = new AtomicReference<>("""
                {
                  "activeWorkersCount": 2,
                  "deadWorkersCount": 1,
                  "waitingTasksCount": 0,
                  "completedTasksTotal": 40,
                  "failedTasksTotal": 1,
                  "throughputTasksPerSec": 1.2,
                  "p50ProcessingTimeMs": 90.0,
                  "p95ProcessingTimeMs": 220.0,
                  "p99ProcessingTimeMs": 350.0,
                  "autoScalingEnabled": true,
                  "lastScalingDecision": "Worker dead",
                  "updatedAt": "2026-12-13T10:00:00Z",
                  "workers": []
                }
                """);
        AtomicReference<String> failedRef = new AtomicReference<>("[]");
        AtomicReference<String> anomaliesRef = new AtomicReference<>("[]");
        AtomicReference<String> routesRef = new AtomicReference<>("[]");

        HttpServer platformServer = startMockPlatform(storedProposals, clusterRef, failedRef, anomaliesRef, routesRef);
        try {
            String baseUrl = "http://localhost:" + platformServer.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl);
            AutonomousTransitOpsAgent agent = createHarness(
                    props,
                    HttpClientConfig.buildTimedClient(1000, 3000),
                    HttpClientConfig.buildTimedClient(1000, 3000)
            ).agent();

            AgentInvestigationRunDto runUp = agent.triggerManualInvestigation();
            assertEquals(1, runUp.proposalsCreated().size());
            assertEquals(3, runUp.proposalsCreated().getFirst().requestedWorkerCount());

            // While scale-up is PENDING, any subsequent scaling proposal (even scale-down) must be skipped
            clusterRef.set("""
                    {
                      "activeWorkersCount": 4,
                      "deadWorkersCount": 0,
                      "waitingTasksCount": 0,
                      "completedTasksTotal": 80,
                      "failedTasksTotal": 0,
                      "throughputTasksPerSec": 0.0,
                      "p50ProcessingTimeMs": 50.0,
                      "p95ProcessingTimeMs": 180.0,
                      "p99ProcessingTimeMs": 240.0,
                      "autoScalingEnabled": true,
                      "lastScalingDecision": "Idle",
                      "updatedAt": "2026-12-13T10:01:00Z",
                      "workers": []
                    }
                    """);
            AgentInvestigationRunDto blockedWhilePending = agent.triggerManualInvestigation();
            assertEquals(0, blockedWhilePending.proposalsCreated().size());

            // Clear pending proposals -> idle 4 active workers proposes conservative scale-down to 3
            storedProposals.clear();
            AgentInvestigationRunDto runDown = agent.triggerManualInvestigation();
            assertEquals(1, runDown.proposalsCreated().size());
            OperationalProposalDto downProp = runDown.proposalsCreated().getFirst();
            assertEquals(ProposalType.SCALE_WORKERS, downProp.proposalType());
            assertEquals(3, downProp.requestedWorkerCount());
            assertTrue(downProp.reason().contains("[LOW]"));
        } finally {
            platformServer.stop(0);
        }

        // Strict offline (offlineFallbackEnabled=false) with unreachable upstreams must complete cleanly without NPE/ClassCast
        McpAgentProperties closedProps = McpAgentProperties.defaults(
                "http://localhost:19991",
                "http://localhost:19992",
                "http://localhost:19993"
        );
        AutonomousTransitOpsAgent offlineAgent = createHarness(
                closedProps,
                HttpClientConfig.buildTimedClient(500, 1000),
                HttpClientConfig.buildTimedClient(500, 1000)
        ).agent();
        AgentInvestigationRunDto unreachableRun = offlineAgent.triggerManualInvestigation();
        assertEquals(0, unreachableRun.proposalsCreated().size());
        assertTrue(unreachableRun.summary().contains("Cluster: unavailable"));
    }

    @Test
    void fallbackTelemetryReadsNeverPolluteLiveCoreProposals() throws Exception {
        List<OperationalProposalDto> storedProposals = new CopyOnWriteArrayList<>();
        // Core (:8081) is LIVE, while Worker Manager & Results are closed -> fallback reads must NOT write to Core!
        ObjectMapper mapper = createObjectMapper();
        HttpServer coreOnly = HttpServer.create(new InetSocketAddress(0), 0);
        coreOnly.createContext("/api/v1/proposals", ex -> {
            if ("GET".equalsIgnoreCase(ex.getRequestMethod())) {
                byte[] json = mapper.writeValueAsBytes(storedProposals);
                ex.getResponseHeaders().add("Content-Type", "application/json");
                ex.sendResponseHeaders(200, json.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(json); }
                return;
            }
            storedProposals.add(new OperationalProposalDto(
                    "should-not-exist", ProposalType.ROUTE_MITIGATION_ALERT, ProposalStatus.PENDING,
                    TransitSource.TFNSW, "T1", null, null, "Bad", "Bad", "Bad", "Agent", Instant.now(), null));
            ex.sendResponseHeaders(200, 2);
            try (OutputStream os = ex.getResponseBody()) { os.write("{}".getBytes(StandardCharsets.UTF_8)); }
        });
        coreOnly.start();
        try {
            String coreUrl = "http://localhost:" + coreOnly.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(
                    coreUrl,
                    "http://localhost:19992",
                    "http://localhost:19993"
            ).withOfflineFallback(true);
            AutonomousTransitOpsAgent agent = createHarness(
                    props,
                    HttpClientConfig.buildTimedClient(500, 1000),
                    HttpClientConfig.buildTimedClient(500, 1000)
            ).agent();

            AgentInvestigationRunDto run = agent.triggerManualInvestigation();
            assertEquals(0, run.proposalsCreated().size());
            assertTrue(storedProposals.isEmpty(), "Fallback anomalies must never be written into live Core SSOT");
            assertTrue(run.reasoningSteps().stream().anyMatch(s -> s.contains("offline fallback")));
        } finally {
            coreOnly.stop(0);
        }
    }

    @Test
    void geminiFunctionCallingHandlesSynthesisThoughtPartsAggregationPartialFailoverAnd429() throws Exception {
        List<OperationalProposalDto> storedProposals = new CopyOnWriteArrayList<>();
        storedProposals.add(new OperationalProposalDto(
                "prop-existing-replay",
                ProposalType.REPLAY_FAILED_JOBS,
                ProposalStatus.PENDING,
                TransitSource.TFNSW,
                "T1",
                null,
                List.of("job-already-pending"),
                "Existing replay",
                "Pending",
                "Replay",
                "Test",
                Instant.now(),
                null
        ));

        AtomicReference<String> clusterRef = new AtomicReference<>("""
                {
                  "activeWorkersCount": 2,
                  "deadWorkersCount": 0,
                  "waitingTasksCount": 28,
                  "completedTasksTotal": 50,
                  "failedTasksTotal": 2,
                  "throughputTasksPerSec": 2.4,
                  "p50ProcessingTimeMs": 120.0,
                  "p95ProcessingTimeMs": 1400.0,
                  "p99ProcessingTimeMs": 2200.0,
                  "autoScalingEnabled": true,
                  "lastScalingDecision": "OK",
                  "updatedAt": "2026-12-13T10:00:00Z",
                  "workers": []
                }
                """);
        AtomicReference<String> failedRef = new AtomicReference<>(String.format("""
                [
                  {"jobId":"job-already-pending","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"TFNSW","routeId":"T1","attemptCount":3,"lastWorkerId":"worker-1","errorMessage":"timeout","failedAt":"%s","replayed":false},
                  {"jobId":"job-new-dlq","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"HSL","routeId":"550","attemptCount":3,"lastWorkerId":"worker-2","errorMessage":"timeout","failedAt":"%s","replayed":false}
                ]
                """, Instant.now().minusSeconds(60), Instant.now().minusSeconds(60)));
        AtomicReference<String> anomaliesRef = new AtomicReference<>(String.format("""
                [
                  {"anomalyId":"anom-1","source":"TFNSW","routeId":"T1","routeName":"T1","anomalyType":"SEVERE_DELAY","severity":"HIGH","vehicleId":"V1","stopName":"Central","description":"Delay 400s","metricValue":400.0,"detectedAt":"%s"},
                  {"anomalyId":"anom-2","source":"TFNSW","routeId":"333","routeName":"333","anomalyType":"VEHICLE_BUNCHING","severity":"HIGH","vehicleId":"V2","stopName":"Bondi","description":"Bunched","metricValue":60.0,"detectedAt":"%s"}
                ]
                """, Instant.now().minusSeconds(30), Instant.now().minusSeconds(30)));
        AtomicReference<String> routesRef = new AtomicReference<>("[]");

        HttpServer platformServer = startMockPlatform(storedProposals, clusterRef, failedRef, anomaliesRef, routesRef);

        AtomicInteger geminiCallCounter = new AtomicInteger(0);
        AtomicReference<String> capturedApiKeyHeader = new AtomicReference<>();
        AtomicReference<String> scenario = new AtomicReference<>("FULL_LOOP");

        HttpServer geminiMock = HttpServer.create(new InetSocketAddress(0), 0);
        geminiMock.createContext("/v1beta/models/gemini-2.5-flash:generateContent", ex -> {
            capturedApiKeyHeader.set(ex.getRequestHeaders().getFirst("x-goog-api-key"));
            int call = geminiCallCounter.incrementAndGet();
            String mode = scenario.get();

            if ("FULL_LOOP".equals(mode)) {
                // maxToolIterations=2 -> turn 0 is tool call, then forced final synthesis turn (no tools)
                if (call == 1) {
                    byte[] turn1 = """
                            {
                              "candidates": [{
                                "content": {
                                  "role": "model",
                                  "parts": [
                                    {"thought": true, "text": "Internal thought that should not leak into summary"},
                                    {"functionCall": {"name": "get_worker_cluster_status", "args": {}}},
                                    {"functionCall": {"name": "get_transit_anomalies", "args": {"source": "TFNSW"}}},
                                    {"functionCall": {"name": "get_transit_anomalies", "args": {"source": "HSL"}}},
                                    {"functionCall": {"name": "propose_failed_jobs_replay", "args": {"job_ids": ["job-already-pending", "job-new-dlq"], "reason": "Replay unproposed job"}}},
                                    {"functionCall": {"name": "propose_worker_scaling", "args": {"target_workers": 4, "reason": "Queue depth 28 across 2 workers"}}}
                                  ]
                                }
                              }]
                            }
                            """.getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().add("Content-Type", "application/json");
                    ex.sendResponseHeaders(200, turn1.length);
                    try (OutputStream os = ex.getResponseBody()) { os.write(turn1); }
                    return;
                }
                if (call == 2) {
                    // Final synthesis response with thought part + visible summary
                    byte[] synth = """
                            {
                              "candidates": [{
                                "content": {
                                  "role": "model",
                                  "parts": [
                                    {"thought": true, "text": "Secret internal monologue"},
                                    {"text": "Cluster had 28 waiting tasks; proposed scaling to 4 workers and replayed job-new-dlq."}
                                  ]
                                }
                              }]
                            }
                            """.getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().add("Content-Type", "application/json");
                    ex.sendResponseHeaders(200, synth.length);
                    try (OutputStream os = ex.getResponseBody()) { os.write(synth); }
                    return;
                }
            } else if ("MID_RUN_FAILOVER".equals(mode)) {
                if (call == 3) {
                    byte[] turn1 = """
                            {
                              "candidates": [{
                                "content": {
                                  "role": "model",
                                  "parts": [
                                    {"functionCall": {"name": "propose_worker_scaling", "args": {"target_workers": 5, "reason": "Gemini mid-run scaling"}}}
                                  ]
                                }
                              }]
                            }
                            """.getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().add("Content-Type", "application/json");
                    ex.sendResponseHeaders(200, turn1.length);
                    try (OutputStream os = ex.getResponseBody()) { os.write(turn1); }
                    return;
                }
            }

            // Simulate 429 rate limit
            byte[] rateLimit = "{\"error\":{\"code\":429,\"message\":\"Quota exceeded\"}}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(429, rateLimit.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(rateLimit); }
        });

        geminiMock.start();
        try {
            String platformUrl = "http://localhost:" + platformServer.getAddress().getPort();
            String geminiUrl = "http://localhost:" + geminiMock.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(platformUrl, platformUrl, platformUrl)
                    .withAi("test-gemini-key", "gemini-2.5-flash", geminiUrl, 2);

            AutonomousTransitOpsAgent agent = createHarness(
                    props,
                    HttpClientConfig.buildTimedClient(1000, 2000),
                    HttpClientConfig.buildTimedClient(1000, 3000)
            ).agent();

            // Run 1: Gemini executes tools + strips already-pending replay ID + ignores thought parts + synthesizes summary
            AgentInvestigationRunDto geminiRun = agent.triggerManualInvestigation();
            assertEquals("GEMINI_LLM", geminiRun.engineUsed());
            assertEquals("test-gemini-key", capturedApiKeyHeader.get());
            assertEquals(2, geminiRun.anomaliesInspected(), "Must aggregate unique anomalies across multiple calls (not overwrite with 0)");
            assertEquals(28, geminiRun.workerQueueDepthInspected());
            assertEquals(2, geminiRun.proposalsCreated().size());
            OperationalProposalDto replayProp = geminiRun.proposalsCreated().stream()
                    .filter(p -> p.proposalType() == ProposalType.REPLAY_FAILED_JOBS)
                    .findFirst()
                    .orElseThrow();
            assertEquals(List.of("job-new-dlq"), replayProp.targetJobIds());
            assertTrue(geminiRun.summary().contains("4 workers"));
            assertFalse(geminiRun.summary().contains("Secret internal monologue"));

            // Run 2: Reset stored proposals except replay, test mid-run failover preserves Gemini's created proposal
            storedProposals.removeIf(p -> p.proposalType() == ProposalType.SCALE_WORKERS);
            scenario.set("MID_RUN_FAILOVER");
            AgentInvestigationRunDto partialFailoverRun = agent.triggerManualInvestigation();
            assertEquals("GEMINI_LLM_PARTIAL_FALLBACK", partialFailoverRun.engineUsed());
            assertTrue(partialFailoverRun.proposalsCreated().stream()
                    .anyMatch(p -> p.proposalType() == ProposalType.SCALE_WORKERS && p.requestedWorkerCount() == 5));
            assertEquals(1, partialFailoverRun.proposalsCreated().stream()
                    .filter(p -> p.proposalType() == ProposalType.SCALE_WORKERS)
                    .count(), "Deterministic failover must NOT duplicate Gemini's created SCALE_WORKERS proposal");

            // Run 3: Immediate 429 before any proposal -> pure DETERMINISTIC_FALLBACK
            scenario.set("IMMEDIATE_429");
            AgentInvestigationRunDto failoverRun = agent.triggerManualInvestigation();
            assertEquals("DETERMINISTIC_FALLBACK", failoverRun.engineUsed());
            assertTrue(failoverRun.reasoningSteps().getFirst().contains("failed over to deterministic MCP reasoning"));
        } finally {
            geminiMock.stop(0);
            platformServer.stop(0);
        }
    }

    @Test
    void concurrentManualInvestigationReturns409ConflictInsteadOfStaleRun() throws Exception {
        CountDownLatch enteredFirst = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        AtomicBoolean firstCall = new AtomicBoolean(true);

        ObjectMapper mapper = createObjectMapper();
        HttpServer slowPlatform = HttpServer.create(new InetSocketAddress(0), 0);
        slowPlatform.createContext("/api/v1/proposals", ex -> {
            if (firstCall.compareAndSet(true, false)) {
                enteredFirst.countDown();
                try {
                    releaseFirst.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            byte[] json = "[]".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        slowPlatform.start();
        try {
            String baseUrl = "http://localhost:" + slowPlatform.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl);
            AgentHarness harness = createHarness(
                    props,
                    HttpClientConfig.buildTimedClient(1000, 12000),
                    HttpClientConfig.buildTimedClient(1000, 2000)
            );
            MockMvc mvc = MockMvcBuilders.standaloneSetup(
                    new AgentControlController(harness.agent(), harness.logService())).build();

            Thread t1 = Thread.ofVirtual().start(() -> harness.agent().triggerManualInvestigation());
            assertTrue(enteredFirst.await(3, TimeUnit.SECONDS));

            // Concurrent manual trigger waits 2s then gets 409 Conflict with structured error body
            mvc.perform(post("/api/v1/agent/investigate"))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.status").value("INVESTIGATION_IN_PROGRESS"));

            releaseFirst.countDown();
            t1.join(5000);
        } finally {
            releaseFirst.countDown();
            slowPlatform.stop(0);
        }
    }
}
