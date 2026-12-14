package ro.upb.cebp.mcpagent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import ro.upb.cebp.mcpagent.client.UpstreamPlatformClient;
import ro.upb.cebp.mcpagent.config.HttpClientConfig;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;
import ro.upb.cebp.mcpagent.mcp.McpJsonRpcDispatcher;
import ro.upb.cebp.mcpagent.mcp.McpSessionRegistry;
import ro.upb.cebp.mcpagent.mcp.RemoteMcpTransportController;
import ro.upb.cebp.mcpagent.mcp.TransitOperationsMcpTools;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "cebp.agent.schedule-enabled=false",
                "cebp.mcp.offline-fallback-enabled=true",
                "cebp.services.core-management-url=http://localhost:19991",
                "cebp.services.worker-manager-url=http://localhost:19992",
                "cebp.services.analytics-results-url=http://localhost:19993"
        }
)
class RemoteMcpTransportControllerTest {

    @LocalServerPort
    int port;

    @Autowired
    McpSessionRegistry sessionRegistry;

    @Autowired
    McpJsonRpcDispatcher dispatcher;

    @Autowired
    ObjectMapper objectMapper;

    @Test
    void sseHandshakeClientInfoAndAsyncMessageDeliveryWorkEndToEnd() throws Exception {
        HttpClient http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3))
                .build();

        HttpRequest sseReq = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + "/mcp/sse"))
                .header("Accept", "text/event-stream")
                .GET()
                .build();

        HttpResponse<java.io.InputStream> sseResp = http.send(sseReq, HttpResponse.BodyHandlers.ofInputStream());
        assertEquals(200, sseResp.statusCode());

        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(sseResp.body(), StandardCharsets.UTF_8))) {

            // Read initial endpoint event
            String endpointData = readNextSseEventData(reader, "endpoint");
            assertNotNull(endpointData);
            assertTrue(endpointData.startsWith("/mcp/message?sessionId="),
                    "Expected session-scoped endpoint URL, got: " + endpointData);

            String sessionId = endpointData.substring("/mcp/message?sessionId=".length());

            // Send initialize with clientInfo & protocol negotiation
            String initBody = """
                    {
                      "jsonrpc": "2.0",
                      "id": 1,
                      "method": "initialize",
                      "params": {
                        "protocolVersion": "2025-06-18",
                        "clientInfo": { "name": "AuditClient" }
                      }
                    }
                    """;
            HttpRequest initReq = HttpRequest.newBuilder()
                    .uri(URI.create("http://localhost:" + port + endpointData))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(initBody))
                    .build();
            HttpResponse<String> initResp = http.send(initReq, HttpResponse.BodyHandlers.ofString());
            assertEquals(202, initResp.statusCode());

            String initMsg = readNextSseEventData(reader, "message");
            assertNotNull(initMsg);
            JsonNode initJson = objectMapper.readTree(initMsg);
            assertEquals("2025-06-18", initJson.path("result").path("protocolVersion").asText());
            assertEquals("AuditClient", sessionRegistry.getClientName(sessionId));

            // Send tools/call over POST /mcp/message?sessionId=...
            String rpcBody = """
                    {
                      "jsonrpc": "2.0",
                      "id": 42,
                      "method": "tools/call",
                      "params": {
                        "name": "get_route_performance",
                        "arguments": { "source": "HSL", "route_id": "550" }
                      }
                    }
                    """;
            HttpRequest postReq = HttpRequest.newBuilder()
                    .uri(URI.create("http://localhost:" + port + endpointData))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(rpcBody))
                    .build();
            HttpResponse<String> postResp = http.send(postReq, HttpResponse.BodyHandlers.ofString());
            assertEquals(202, postResp.statusCode());

            // Read JSON-RPC response pushed onto SSE stream
            String messageData = readNextSseEventData(reader, "message");
            assertNotNull(messageData);
            JsonNode rpcJson = objectMapper.readTree(messageData);
            assertEquals("2.0", rpcJson.path("jsonrpc").asText());
            assertEquals(42, rpcJson.path("id").asInt());
            assertFalseOrErrorFalse(rpcJson.path("result").path("isError").asBoolean());

            String contentText = rpcJson.path("result").path("content").get(0).path("text").asText();
            JsonNode parsedToolPayload = objectMapper.readTree(contentText);
            assertEquals("HSL", parsedToolPayload.path("source").asText());
            assertEquals("550", parsedToolPayload.path("routeId").asText());
        }
    }

    @Test
    void statelessHttpAndSessionValidationAndJsonRpcErrorsBehaveAccordingToSpec() throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(
                new RemoteMcpTransportController(sessionRegistry, dispatcher, objectMapper)).build();

        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.protocolVersion").value("2024-11-05"))
                .andExpect(jsonPath("$.result.serverInfo.name").value("cebp-transit-mcp-server"));

        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.tools.length()").value(7));

        String callResp = mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "jsonrpc": "2.0",
                                  "id": 3,
                                  "method": "tools/call",
                                  "params": { "name": "get_worker_cluster_status", "arguments": {} }
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.isError").value(false))
                .andReturn()
                .getResponse()
                .getContentAsString();
        String textJson = objectMapper.readTree(callResp)
                .path("result").path("content").get(0).path("text").asText();
        assertTrue(objectMapper.readTree(textJson).has("activeWorkersCount"));

        // Valid notification without sessionId -> 202 Accepted
        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                .andExpect(status().isAccepted());

        // Malformed payload without id or method must NOT be treated as notification -> -32600
        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32600));

        // Wrong jsonrpc version -> -32600
        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"1.0\",\"id\":9,\"method\":\"tools/list\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32600));

        // Unknown method -> -32601
        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"unknown/method\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32601));

        // Invalid JSON -> 400 with -32700 Parse error
        mvc.perform(post("/mcp/message")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32700));

        // Notification with invalid sessionId -> 404 Not Found
        mvc.perform(post("/mcp/message")
                        .param("sessionId", "expired-session-id")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void expiredSessionRejectsBeforeExecutingProposeToolAndRegistryCapsSessions() throws Exception {
        AtomicInteger coreProposalPosts = new AtomicInteger(0);
        HttpServer coreStub = HttpServer.create(new InetSocketAddress(0), 0);
        coreStub.createContext("/api/v1/proposals", ex -> {
            coreProposalPosts.incrementAndGet();
            byte[] json = "{}".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, json.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(json); }
        });
        coreStub.start();
        try {
            String baseUrl = "http://localhost:" + coreStub.getAddress().getPort();
            McpAgentProperties props = McpAgentProperties.defaults(baseUrl, baseUrl, baseUrl).withMaxSseSessions(1);
            McpSessionRegistry boundedRegistry = new McpSessionRegistry(props);
            TransitOperationsMcpTools tools = new TransitOperationsMcpTools(
                    new UpstreamPlatformClient(HttpClientConfig.buildTimedClient(1000, 2000), props)
            );
            McpJsonRpcDispatcher localDispatcher = new McpJsonRpcDispatcher(tools, objectMapper);
            MockMvc mvc = MockMvcBuilders.standaloneSetup(
                    new RemoteMcpTransportController(boundedRegistry, localDispatcher, objectMapper)).build();

            // Expired/unknown session must fail with 404 BEFORE dispatching propose_worker_scaling
            mvc.perform(post("/mcp/message")
                            .param("sessionId", "expired-session-id")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "jsonrpc": "2.0",
                                      "id": 99,
                                      "method": "tools/call",
                                      "params": {
                                        "name": "propose_worker_scaling",
                                        "arguments": { "target_workers": 5, "reason": "Must not execute" }
                                      }
                                    }
                                    """))
                    .andExpect(status().isNotFound());
            assertEquals(0, coreProposalPosts.get(), "Expired session must never execute propose_* side effects");

            // Bounded maxSseSessions=1 rejects second concurrent SSE session with 503
            boundedRegistry.createSession();
            ResponseStatusException capEx = assertThrows(ResponseStatusException.class, boundedRegistry::createSession);
            assertEquals(HttpStatus.SERVICE_UNAVAILABLE, capEx.getStatusCode());
            boundedRegistry.closeAllSessions();
        } finally {
            coreStub.stop(0);
        }
    }

    private static void assertFalseOrErrorFalse(boolean isError) {
        assertTrue(!isError, "Expected isError=false");
    }

    private static String readNextSseEventData(BufferedReader reader, String expectedEventName) throws Exception {
        String currentEvent = null;
        StringBuilder data = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            if (line.isEmpty()) {
                if (expectedEventName.equals(currentEvent) && !data.isEmpty()) {
                    return data.toString().trim();
                }
                currentEvent = null;
                data.setLength(0);
                continue;
            }
            if (line.startsWith(":")) {
                continue;
            }
            if (line.startsWith("event:")) {
                currentEvent = line.substring(6).trim();
            } else if (line.startsWith("data:")) {
                if (!data.isEmpty()) {
                    data.append('\n');
                }
                data.append(line.substring(5).trim());
            }
        }
        return null;
    }
}
