package ro.upb.cebp.mcpagent.mcp;

import java.util.Map;

/**
 * Standardized outcome of executing an MCP tool, pairing the structured payload with an error flag
 * and whether the payload originated from an offline read fallback.
 */
public record McpToolResult(Object payload, boolean isError, boolean fromFallback) {

    public McpToolResult(Object payload, boolean isError) {
        this(payload, isError, false);
    }

    public static McpToolResult ok(Object payload) {
        return new McpToolResult(payload, false, false);
    }

    public static McpToolResult okFallback(Object payload) {
        return new McpToolResult(payload, false, true);
    }

    public static McpToolResult error(String message) {
        String safeMessage = (message == null || message.isBlank()) ? "Tool execution failed" : message;
        return new McpToolResult(Map.of("error", safeMessage), true, false);
    }
}
