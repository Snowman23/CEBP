package ro.upb.cebp.mcpagent.mcp;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Internal loopback MCP client used by the Autonomous AI Agent so every tool discovery
 * and execution passes through the exact same {@link McpJsonRpcDispatcher} JSON-RPC contract
 * as remote clients.
 */
@Component
public class LoopbackMcpClient {

    public record McpCallOutcome(
            String toolName,
            Object structuredContent,
            String jsonText,
            boolean isError,
            boolean fromFallback
    ) {
        public McpCallOutcome(String toolName, Object structuredContent, String jsonText, boolean isError) {
            this(toolName, structuredContent, jsonText, isError, false);
        }
    }

    private final McpJsonRpcDispatcher dispatcher;
    private final ObjectMapper objectMapper;
    private final AtomicLong requestSeq = new AtomicLong(1);

    public LoopbackMcpClient(McpJsonRpcDispatcher dispatcher, ObjectMapper objectMapper) {
        this.dispatcher = dispatcher;
        this.objectMapper = objectMapper;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> initialize() {
        Map<String, Object> response = dispatcher.dispatch(
                Map.of(
                        "jsonrpc", "2.0",
                        "id", requestSeq.getAndIncrement(),
                        "method", "initialize",
                        "params", Map.of()
                ),
                TransitOperationsMcpTools.AGENT_CALLER_IDENTITY
        );
        return (Map<String, Object>) response.getOrDefault("result", Map.of());
    }

    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> listTools() {
        Map<String, Object> response = dispatcher.dispatch(
                Map.of(
                        "jsonrpc", "2.0",
                        "id", requestSeq.getAndIncrement(),
                        "method", "tools/list",
                        "params", Map.of()
                ),
                TransitOperationsMcpTools.AGENT_CALLER_IDENTITY
        );
        Map<String, Object> result = (Map<String, Object>) response.getOrDefault("result", Map.of());
        Object rawTools = result.get("tools");
        if (rawTools instanceof List<?> list) {
            return (List<Map<String, Object>>) list;
        }
        return List.of();
    }

    @SuppressWarnings("unchecked")
    public McpCallOutcome callTool(String toolName, Map<String, Object> arguments) {
        McpJsonRpcDispatcher.DispatchOutcome dispatchOutcome = dispatcher.dispatchDetailed(
                Map.of(
                        "jsonrpc", "2.0",
                        "id", requestSeq.getAndIncrement(),
                        "method", "tools/call",
                        "params", Map.of(
                                "name", toolName,
                                "arguments", arguments == null ? Map.of() : arguments
                        )
                ),
                TransitOperationsMcpTools.AGENT_CALLER_IDENTITY
        );
        Map<String, Object> response = dispatchOutcome.response();
        Object rpcError = response.get("error");
        if (rpcError instanceof Map<?, ?> errMap) {
            String msg = String.valueOf(errMap.get("message"));
            return new McpCallOutcome(toolName, Map.of("error", msg), serializeErrorJson(msg), true, false);
        }
        Map<String, Object> result = (Map<String, Object>) response.getOrDefault("result", Map.of());
        Object structuredContent = result.get("structuredContent");
        boolean isError = Boolean.TRUE.equals(result.get("isError"));
        String jsonText = extractText(result.get("content"));
        return new McpCallOutcome(toolName, structuredContent, jsonText, isError, dispatchOutcome.fromFallback());
    }

    private String serializeErrorJson(String message) {
        try {
            return objectMapper.writeValueAsString(Map.of("error", message == null ? "MCP error" : message));
        } catch (JsonProcessingException ignored) {
            return "{\"error\":\"MCP tool call failed\"}";
        }
    }

    private static String extractText(Object rawContent) {
        if (!(rawContent instanceof List<?> items) || items.isEmpty()) {
            return "{}";
        }
        Object first = items.getFirst();
        if (first instanceof Map<?, ?> map && map.get("text") != null) {
            return String.valueOf(map.get("text"));
        }
        return "{}";
    }
}
