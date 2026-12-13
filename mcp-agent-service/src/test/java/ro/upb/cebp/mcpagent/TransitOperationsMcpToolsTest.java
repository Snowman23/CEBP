package ro.upb.cebp.mcpagent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.dto.RouteAnalyticsSummaryDto;
import ro.upb.cebp.common.dto.TransitAnomalyDto;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.mcpagent.client.UpstreamPlatformClient;
import ro.upb.cebp.mcpagent.config.HttpClientConfig;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;
import ro.upb.cebp.mcpagent.mcp.McpToolResult;
import ro.upb.cebp.mcpagent.mcp.TransitOperationsMcpTools;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TransitOperationsMcpToolsTest {

    private final ObjectMapper mapper = new ObjectMapper().registerModule(new JavaTimeModule());

    private TransitOperationsMcpTools toolsWithFallback(boolean offlineFallbackEnabled) {
        McpAgentProperties props = McpAgentProperties.defaults(
                "http://localhost:19991",
                "http://localhost:19992",
                "http://localhost:19993"
        ).withOfflineFallback(offlineFallbackEnabled);
        return new TransitOperationsMcpTools(
                new UpstreamPlatformClient(HttpClientConfig.buildTimedClient(1000, 1500), props)
        );
    }

    @Test
    @SuppressWarnings("unchecked")
    void listsAllSevenToolsWithExpectedSchemasEnumsAndBounds() {
        TransitOperationsMcpTools tools = toolsWithFallback(false);
        List<Map<String, Object>> defs = tools.listToolDefinitions();
        Map<String, Map<String, Object>> byName = defs.stream()
                .collect(Collectors.toMap(d -> String.valueOf(d.get("name")), d -> d));

        assertEquals(7, defs.size());
        assertTrue(byName.containsKey("get_transit_anomalies"));
        assertTrue(byName.containsKey("get_route_performance"));
        assertTrue(byName.containsKey("get_worker_cluster_status"));
        assertTrue(byName.containsKey("list_failed_analytical_jobs"));
        assertTrue(byName.containsKey("propose_worker_scaling"));
        assertTrue(byName.containsKey("propose_failed_jobs_replay"));
        assertTrue(byName.containsKey("propose_transit_mitigation"));

        Map<String, Object> anomaliesProps = (Map<String, Object>)
                ((Map<String, Object>) byName.get("get_transit_anomalies").get("inputSchema")).get("properties");
        assertTrue(anomaliesProps.containsKey("since_minutes"));
        assertEquals(1, ((Map<String, Object>) anomaliesProps.get("since_minutes")).get("minimum"));
        assertTrue(((Map<String, Object>) anomaliesProps.get("source")).containsKey("enum"));
        assertTrue(((Map<String, Object>) anomaliesProps.get("severity")).containsKey("enum"));

        Map<String, Object> replayProps = (Map<String, Object>)
                ((Map<String, Object>) byName.get("propose_failed_jobs_replay").get("inputSchema")).get("properties");
        Map<String, Object> jobIdsSchema = (Map<String, Object>) replayProps.get("job_ids");
        assertEquals("array", jobIdsSchema.get("type"));
        assertTrue(jobIdsSchema.containsKey("items"));

        Map<String, Object> scaleProps = (Map<String, Object>)
                ((Map<String, Object>) byName.get("propose_worker_scaling").get("inputSchema")).get("properties");
        assertTrue(scaleProps.containsKey("urgency"));
        assertTrue(((Map<String, Object>) scaleProps.get("urgency")).containsKey("enum"));
        Map<String, Object> targetWorkersSchema = (Map<String, Object>) scaleProps.get("target_workers");
        assertEquals(1, targetWorkersSchema.get("minimum"));
        assertEquals(8, targetWorkersSchema.get("maximum"));
    }

    @Test
    void offlineFallbackDisabledReturnsMcpErrorAndNeverFabricatesProposals() {
        TransitOperationsMcpTools strictTools = toolsWithFallback(false);

        McpToolResult clusterRes = strictTools.execute("get_worker_cluster_status", Map.of());
        assertTrue(clusterRes.isError());
        assertFalse(clusterRes.fromFallback());

        McpToolResult anomaliesRes = strictTools.execute("get_transit_anomalies", Map.of());
        assertTrue(anomaliesRes.isError());

        McpToolResult failedRes = strictTools.execute("list_failed_analytical_jobs", Map.of());
        assertTrue(failedRes.isError());

        McpToolResult scaleRes = strictTools.execute(
                "propose_worker_scaling",
                Map.of("target_workers", 4, "reason", "Queue pressure")
        );
        assertTrue(scaleRes.isError());

        // Even with offlineFallbackEnabled=true, submitProposal MUST NEVER fabricate phantom proposals when Core is unreachable
        TransitOperationsMcpTools fallbackTools = toolsWithFallback(true);
        McpToolResult phantomCheck = fallbackTools.execute(
                "propose_worker_scaling",
                Map.of("target_workers", 4, "reason", "Queue pressure")
        );
        assertTrue(phantomCheck.isError());
    }

    @Test
    void scalingAndMitigationAndReplayValidateStrictInputsAgainstLiveServer() throws Exception {
        List<OperationalProposalDto> stored = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/jobs/failed", ex -> {
            byte[] json = String.format("""
                    [
                      {"jobId":"job-dlq-1","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"MTA","routeId":"A","attemptCount":3,"lastWorkerId":"worker-1","errorMessage":"timeout","failedAt":"%s","replayed":false},
                      {"jobId":"job-replayed-2","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"HSL","routeId":"550","attemptCount":3,"lastWorkerId":"worker-2","errorMessage":"timeout","failedAt":"%s","replayed":true}
                    ]
                    """, Instant.now().minusSeconds(60), Instant.now().minusSeconds(60)).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        server.createContext("/api/v1/proposals", ex -> {
            var req = mapper.readTree(ex.getRequestBody());
            OperationalProposalDto dto = new OperationalProposalDto(
                    "prop-" + (stored.size() + 1),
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
            stored.add(dto);
            byte[] json = mapper.writeValueAsBytes(dto);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });

        server.start();
        try {
            String baseUrl = "http://localhost:" + server.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl);
            TransitOperationsMcpTools tools = new TransitOperationsMcpTools(
                    new UpstreamPlatformClient(HttpClientConfig.buildTimedClient(1000, 2000), props)
            );

            // Scaling validation
            assertTrue(tools.execute("propose_worker_scaling", Map.of("target_workers", 0, "reason", "Down")).isError());
            assertTrue(tools.execute("propose_worker_scaling", Map.of("target_workers", 9, "reason", "Burst")).isError());
            assertTrue(tools.execute("propose_worker_scaling", Map.of("reason", "Missing target")).isError());
            assertTrue(tools.execute("propose_worker_scaling", Map.of("target_workers", 4, "reason", "   ")).isError());
            assertTrue(tools.execute("propose_worker_scaling", Map.of("target_workers", 4, "reason", "Lag", "urgency", "BOGUS")).isError());
            assertTrue(tools.execute("propose_worker_scaling", Map.of("target_workers", 4, "reason", "Lag", "source", "SIMULATOR")).isError());

            McpToolResult clusterScaleRes = tools.execute(
                    "propose_worker_scaling",
                    Map.of("target_workers", 5, "reason", "Queue lag", "urgency", "HIGH")
            );
            assertFalse(clusterScaleRes.isError());
            OperationalProposalDto clusterScale = assertInstanceOf(OperationalProposalDto.class, clusterScaleRes.payload());
            assertEquals(ProposalType.SCALE_WORKERS, clusterScale.proposalType());
            assertNull(clusterScale.targetSource());
            assertEquals(5, clusterScale.requestedWorkerCount());
            assertTrue(clusterScale.reason().contains("[HIGH]"));
            assertTrue(clusterScale.recommendedAction().contains("/api/v1/scaling/trigger"));

            McpToolResult scopedRes = tools.execute(
                    "propose_worker_scaling",
                    Map.of("target_workers", 4, "reason", "MTA burst", "source", "MTA")
            );
            assertFalse(scopedRes.isError());
            OperationalProposalDto scopedScale = assertInstanceOf(OperationalProposalDto.class, scopedRes.payload());
            assertEquals(TransitSource.MTA, scopedScale.targetSource());

            // Route performance requires BOTH source and route_id
            assertTrue(tools.execute("get_route_performance", Map.of("route_id", "T1")).isError());
            assertTrue(tools.execute("get_route_performance", Map.of("source", "SIMULATOR", "route_id", "T1")).isError());

            // Mitigation validation
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("route_id", "A")).isError());
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("source", "HSL")).isError());
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("source", "UNKNOWN", "route_id", "A")).isError());
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("source", "SIMULATOR", "route_id", "A", "recommended_action", "Hold", "reason", "Delay")).isError());
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("source", "MTA", "route_id", "A", "reason", "Delay")).isError());
            assertTrue(tools.execute("propose_transit_mitigation", Map.of("source", "MTA", "route_id", "A", "recommended_action", "Hold")).isError());

            McpToolResult validRes = tools.execute("propose_transit_mitigation", Map.of(
                    "source", "MTA",
                    "route_id", "A",
                    "issue_type", "VEHICLE_BUNCHING",
                    "reason", "Headway gap",
                    "recommended_action", "Hold train at 14 St"
            ));
            assertFalse(validRes.isError());
            OperationalProposalDto valid = assertInstanceOf(OperationalProposalDto.class, validRes.payload());
            assertEquals(TransitSource.MTA, valid.targetSource());
            assertEquals("A", valid.targetRouteId());
            assertTrue(valid.title().contains("VEHICLE_BUNCHING"));

            // Replay validation: rejects empty, missing reason, unknown, and already-replayed IDs
            assertTrue(tools.execute("propose_failed_jobs_replay", Map.of("job_ids", List.of(), "reason", "Empty")).isError());
            assertTrue(tools.execute("propose_failed_jobs_replay", Map.of("reason", "Missing")).isError());
            assertTrue(tools.execute("propose_failed_jobs_replay", Map.of("job_ids", List.of("job-dlq-1"), "reason", " ")).isError());
            assertTrue(tools.execute("propose_failed_jobs_replay", Map.of("job_ids", List.of("job-does-not-exist"), "reason", "Test")).isError());
            assertTrue(tools.execute("propose_failed_jobs_replay", Map.of("job_ids", List.of("job-replayed-2"), "reason", "Already replayed")).isError());

            McpToolResult replayRes = tools.execute("propose_failed_jobs_replay", Map.of(
                    "job_ids", List.of("job-dlq-1"),
                    "reason", "Transient timeout cleared"
            ));
            assertFalse(replayRes.isError());
            OperationalProposalDto replayDto = assertInstanceOf(OperationalProposalDto.class, replayRes.payload());
            assertEquals(TransitSource.MTA, replayDto.targetSource());
            assertEquals("A", replayDto.targetRouteId());
        } finally {
            server.stop(0);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void offlineFallbackCoversAllFourSystemsAndOnlineFilteringWorks() throws Exception {
        TransitOperationsMcpTools offline = toolsWithFallback(true);
        McpToolResult fallbackRes = offline.execute("get_transit_anomalies", Map.of());
        assertTrue(fallbackRes.fromFallback());
        List<TransitAnomalyDto> fallback = (List<TransitAnomalyDto>) fallbackRes.payload();
        Set<TransitSource> fallbackSources = fallback.stream()
                .map(TransitAnomalyDto::source)
                .collect(Collectors.toSet());
        assertEquals(Set.copyOf(TransitSource.operationalSources()), fallbackSources);

        List<TransitAnomalyDto> mtaOnly = (List<TransitAnomalyDto>) offline.execute(
                "get_transit_anomalies",
                Map.of("source", "MTA", "severity", AnomalySeverity.HIGH.name())
        ).payload();
        assertEquals(1, mtaOnly.size());
        assertEquals(TransitSource.MTA, mtaOnly.getFirst().source());

        RouteAnalyticsSummaryDto hslRoute = assertInstanceOf(
                RouteAnalyticsSummaryDto.class,
                offline.execute("get_route_performance", Map.of("source", "HSL", "route_id", "550")).payload()
        );
        assertEquals(TransitSource.HSL, hslRoute.source());
        assertEquals("550", hslRoute.routeId());

        Instant recentTime = Instant.now().minus(5, ChronoUnit.MINUTES);
        Instant staleTime = Instant.now().minus(90, ChronoUnit.MINUTES);
        List<OperationalProposalDto> storedProposals = new CopyOnWriteArrayList<>();

        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/api/v1/analytics/anomalies", ex -> {
            String query = ex.getRequestURI().getQuery();
            byte[] json;
            if (query != null && query.contains("source=TFL")) {
                json = String.format("""
                        [
                          {"anomalyId":"a-recent","source":"TFL","routeId":"central","routeName":"Central","anomalyType":"VEHICLE_BUNCHING","severity":"HIGH","vehicleId":"V1","stopName":"Oxford Circus","description":"Recent","metricValue":65.0,"detectedAt":"%s"},
                          {"anomalyId":"a-old","source":"TFL","routeId":"central","routeName":"Central","anomalyType":"SEVERE_DELAY","severity":"HIGH","vehicleId":"V2","stopName":"Bank","description":"Old","metricValue":410.0,"detectedAt":"%s"}
                        ]
                        """, recentTime, staleTime).getBytes(StandardCharsets.UTF_8);
            } else {
                json = "[]".getBytes(StandardCharsets.UTF_8);
            }
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        server.createContext("/api/v1/jobs/failed", ex -> {
            byte[] json = String.format("""
                    [
                      {"jobId":"job-1","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"HSL","routeId":"550","attemptCount":3,"lastWorkerId":"worker-1","errorMessage":"timeout","failedAt":"%s","replayed":false},
                      {"jobId":"job-2","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"HSL","routeId":"TRAM-4","attemptCount":3,"lastWorkerId":"worker-2","errorMessage":"timeout","failedAt":"%s","replayed":false},
                      {"jobId":"job-3","jobType":"COMPREHENSIVE_ROUTE_ANALYSIS","source":"MTA","routeId":"A","attemptCount":3,"lastWorkerId":"worker-2","errorMessage":"timeout","failedAt":"%s","replayed":true}
                    ]
                    """, recentTime, recentTime, staleTime).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        server.createContext("/api/v1/proposals", ex -> {
            var req = mapper.readTree(ex.getRequestBody());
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
        server.start();
        try {
            String baseUrl = "http://localhost:" + server.getAddress().getPort();
            McpAgentProperties onlineProps = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl);
            TransitOperationsMcpTools online = new TransitOperationsMcpTools(
                    new UpstreamPlatformClient(HttpClientConfig.buildTimedClient(1000, 2000), onlineProps)
            );

            // Preserves empty list when online
            List<TransitAnomalyDto> emptyAnomalies = (List<TransitAnomalyDto>)
                    online.execute("get_transit_anomalies", Map.of()).payload();
            assertTrue(emptyAnomalies.isEmpty());

            // Filters anomalies by since_minutes
            List<TransitAnomalyDto> recentOnly = (List<TransitAnomalyDto>) online.execute(
                    "get_transit_anomalies",
                    Map.of("source", "TFL", "since_minutes", 30)
            ).payload();
            assertEquals(1, recentOnly.size());
            assertEquals("a-recent", recentOnly.getFirst().anomalyId());

            // Filters failed jobs by include_replayed and since_minutes
            List<?> unReplayedOnly = (List<?>) online.execute(
                    "list_failed_analytical_jobs",
                    Map.of("include_replayed", false, "since_minutes", 30)
            ).payload();
            assertEquals(2, unReplayedOnly.size());

            // Infers single vs mixed route on replay proposal
            OperationalProposalDto singleReplay = assertInstanceOf(
                    OperationalProposalDto.class,
                    online.execute("propose_failed_jobs_replay", Map.of("job_ids", "job-1", "reason", "Retry HSL")).payload()
            );
            assertEquals(TransitSource.HSL, singleReplay.targetSource());
            assertEquals("550", singleReplay.targetRouteId());
            assertEquals(List.of("job-1"), singleReplay.targetJobIds());

            OperationalProposalDto mixedReplay = assertInstanceOf(
                    OperationalProposalDto.class,
                    online.execute("propose_failed_jobs_replay", Map.of("job_ids", List.of("job-1", "job-2"), "reason", "Retry mixed")).payload()
            );
            assertEquals(TransitSource.HSL, mixedReplay.targetSource());
            assertNull(mixedReplay.targetRouteId());
            assertEquals(List.of("job-1", "job-2"), mixedReplay.targetJobIds());
        } finally {
            server.stop(0);
        }
    }
}
