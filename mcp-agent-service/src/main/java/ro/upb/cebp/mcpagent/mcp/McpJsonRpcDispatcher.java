package ro.upb.cebp.mcpagent.mcp;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON-RPC 2.0 protocol dispatcher implementing MCP {@code initialize}, {@code ping},
 * {@code notifications/*}, {@code tools/list}, and {@code tools/call}.
 */
@Component
public class McpJsonRpcDispatcher {

    record DispatchOutcome(Map<String, Object> response, boolean fromFallback) {
    }

    private static final String DEFAULT_PROTOCOL_VERSION = "2024-11-05";
    private static final List<String> SUPPORTED_PROTOCOL_VERSIONS = List.of(
            "2025-06-18",
            "2025-03-26",
            "2024-11-05"
    );

    private final TransitOperationsMcpTools tools;
    private final ObjectMapper objectMapper;

    public McpJsonRpcDispatcher(TransitOperationsMcpTools tools, ObjectMapper objectMapper) {
        this.tools = tools;
        this.objectMapper = objectMapper;
    }

    public boolean isNotification(Map<String, Object> rpcRequest) {
        if (rpcRequest == null) {
            return false;
        }
        Object rawMethod = rpcRequest.get("method");
        String method = rawMethod == null ? "" : String.valueOf(rawMethod).trim();
        return !method.isEmpty() && !rpcRequest.containsKey("id");
    }

    public Map<String, Object> dispatch(Map<String, Object> rpcRequest) {
        return dispatch(rpcRequest, TransitOperationsMcpTools.DEFAULT_CALLER_IDENTITY);
    }

    public Map<String, Object> dispatch(Map<String, Object> rpcRequest, String callerIdentity) {
        return dispatchDetailed(rpcRequest, callerIdentity).response();
    }

    DispatchOutcome dispatchDetailed(Map<String, Object> rpcRequest, String callerIdentity) {
        if (rpcRequest == null) {
            return new DispatchOutcome(
                    errorResponse(null, -32600, "Invalid Request: empty JSON-RPC payload"), false);
        }
        Object id = rpcRequest.get("id");
        Object jsonrpc = rpcRequest.get("jsonrpc");
        if (!"2.0".equals(jsonrpc)) {
            return new DispatchOutcome(
                    errorResponse(id, -32600, "Invalid Request: jsonrpc must be \"2.0\""), false);
        }

        Object rawMethod = rpcRequest.get("method");
        String method = rawMethod == null ? "" : String.valueOf(rawMethod).trim();
        if (method.isEmpty()) {
            return new DispatchOutcome(
                    errorResponse(id, -32600, "Invalid Request: missing method"), false);
        }

        if (method.startsWith("notifications/")) {
            if (rpcRequest.containsKey("id")) {
                return new DispatchOutcome(
                        errorResponse(id, -32600, "Invalid Request: notifications must not include id"), false);
            }
            return new DispatchOutcome(null, false);
        }

        return switch (method) {
            case "initialize" -> new DispatchOutcome(resultResponse(id, Map.of(
                    "protocolVersion", negotiateProtocolVersion(rpcRequest.get("params")),
                    "serverInfo", Map.of("name", "cebp-transit-mcp-server", "version", "1.0.0"),
                    "capabilities", Map.of("tools", Map.of("listChanged", false))
            )), false);
            case "ping" -> new DispatchOutcome(resultResponse(id, Map.of()), false);
            case "tools/list" -> new DispatchOutcome(
                    resultResponse(id, Map.of("tools", tools.listToolDefinitions())), false);
            case "tools/call" -> handleToolsCall(id, rpcRequest.get("params"), callerIdentity);
            default -> new DispatchOutcome(
                    errorResponse(id, -32601, "Method not found: " + method), false);
        };
    }

    private static String negotiateProtocolVersion(Object rawParams) {
        if (rawParams instanceof Map<?, ?> paramMap) {
            Object requested = paramMap.get("protocolVersion");
            if (requested instanceof String version && SUPPORTED_PROTOCOL_VERSIONS.contains(version.trim())) {
                return version.trim();
            }
        }
        return DEFAULT_PROTOCOL_VERSION;
    }

    @SuppressWarnings("unchecked")
    private DispatchOutcome handleToolsCall(Object id, Object rawParams, String callerIdentity) {
        if (!(rawParams instanceof Map<?, ?> paramMap)) {
            return new DispatchOutcome(
                    errorResponse(id, -32602, "Invalid params: expected object"), false);
        }
        Object rawName = paramMap.get("name");
        String toolName = rawName == null ? "" : String.valueOf(rawName).trim();
        if (toolName.isEmpty()) {
            return new DispatchOutcome(
                    errorResponse(id, -32602, "Missing required params.name"), false);
        }

        Map<String, Object> args = Map.of();
        Object rawArgs = paramMap.get("arguments");
        if (rawArgs instanceof Map<?, ?> argMap) {
            args = (Map<String, Object>) argMap;
        } else if (rawArgs != null) {
            return new DispatchOutcome(
                    errorResponse(id, -32602, "Invalid params.arguments: expected object"), false);
        }

        McpToolResult toolResult;
        try {
            toolResult = tools.execute(toolName, args, callerIdentity);
        } catch (Exception ex) {
            toolResult = McpToolResult.error(ex.getMessage());
        }
        String jsonText = serializePrettyJson(toolResult.payload());

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("content", List.of(Map.of("type", "text", "text", jsonText)));
        result.put("structuredContent", toolResult.payload());
        result.put("isError", toolResult.isError());
        return new DispatchOutcome(resultResponse(id, result), toolResult.fromFallback());
    }

    private String serializePrettyJson(Object payload) {
        try {
            return objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(payload);
        } catch (JsonProcessingException ex) {
            return "{\"error\":\"Failed to serialize tool payload\"}";
        }
    }

    private static Map<String, Object> resultResponse(Object id, Object result) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", id);
        response.put("result", result);
        return response;
    }

    private static Map<String, Object> errorResponse(Object id, int code, String message) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", id);
        response.put("error", Map.of("code", code, "message", message));
        return response;
    }
}
