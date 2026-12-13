package ro.upb.cebp.mcpagent.mcp;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.Hidden;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Remote MCP Server HTTP+SSE & Stateless JSON-RPC Transport (excluded from OpenAPI per spec).
 */
@Hidden
@RestController
public class RemoteMcpTransportController {

    private final McpSessionRegistry sessionRegistry;
    private final McpJsonRpcDispatcher dispatcher;
    private final ObjectMapper objectMapper;

    public RemoteMcpTransportController(
            McpSessionRegistry sessionRegistry,
            McpJsonRpcDispatcher dispatcher,
            ObjectMapper objectMapper
    ) {
        this.sessionRegistry = sessionRegistry;
        this.dispatcher = dispatcher;
        this.objectMapper = objectMapper;
    }

    @GetMapping(path = "/mcp/sse", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter connectSse() throws IOException {
        return sessionRegistry.createSession();
    }

    @PostMapping(path = "/mcp/message", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<?> handleMessage(
            @RequestParam(name = "sessionId", required = false) String sessionId,
            @RequestBody(required = false) Map<String, Object> rpcRequest
    ) {
        boolean hasSessionParam = sessionId != null && !sessionId.isBlank();
        if (hasSessionParam && !sessionRegistry.hasSession(sessionId)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("error", "Unknown or expired MCP SSE session: " + sessionId));
        }

        if (hasSessionParam && isInitializeRequest(rpcRequest)) {
            String clientName = extractClientName(rpcRequest);
            if (clientName != null) {
                sessionRegistry.setClientName(sessionId, clientName);
            }
        }

        String callerIdentity = resolveCallerIdentity(sessionId, rpcRequest);

        if (dispatcher.isNotification(rpcRequest)) {
            dispatcher.dispatch(rpcRequest, callerIdentity);
            return ResponseEntity.accepted().build();
        }

        Map<String, Object> response;
        try {
            response = dispatcher.dispatch(rpcRequest, callerIdentity);
        } catch (Exception ex) {
            response = internalErrorResponse(rpcRequest != null ? rpcRequest.get("id") : null, ex.getMessage());
        }

        if (hasSessionParam) {
            String compactJson;
            try {
                compactJson = objectMapper.writeValueAsString(response);
            } catch (JsonProcessingException ex) {
                return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("error", "Failed to serialize MCP JSON-RPC response"));
            }
            boolean delivered = sessionRegistry.sendMessage(sessionId, compactJson);
            if (!delivered) {
                return ResponseEntity.status(HttpStatus.NOT_FOUND)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("error", "Unknown or expired MCP SSE session: " + sessionId));
            }
            return ResponseEntity.accepted().build();
        }

        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .body(response);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> handleInvalidJson(HttpMessageNotReadableException ex) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", null);
        response.put("error", Map.of("code", -32700, "message", "Parse error: invalid JSON payload"));
        return ResponseEntity.badRequest()
                .contentType(MediaType.APPLICATION_JSON)
                .body(response);
    }

    private String resolveCallerIdentity(String sessionId, Map<String, Object> rpcRequest) {
        String storedClient = sessionRegistry.getClientName(sessionId);
        if (storedClient != null && !storedClient.isBlank()) {
            return storedClient + " (via Remote MCP)";
        }
        String requestClient = extractClientName(rpcRequest);
        if (requestClient != null) {
            return requestClient + " (via Remote MCP)";
        }
        return TransitOperationsMcpTools.DEFAULT_CALLER_IDENTITY;
    }

    private static boolean isInitializeRequest(Map<String, Object> rpcRequest) {
        return rpcRequest != null && "initialize".equals(rpcRequest.get("method"));
    }

    private static String extractClientName(Map<String, Object> rpcRequest) {
        if (rpcRequest == null) {
            return null;
        }
        Object rawParams = rpcRequest.get("params");
        if (!(rawParams instanceof Map<?, ?> paramMap)) {
            return null;
        }
        Object rawClientInfo = paramMap.get("clientInfo");
        if (!(rawClientInfo instanceof Map<?, ?> clientInfoMap)) {
            return null;
        }
        Object rawName = clientInfoMap.get("name");
        if (rawName == null) {
            return null;
        }
        String trimmed = String.valueOf(rawName).trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static Map<String, Object> internalErrorResponse(Object id, String message) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", id);
        response.put("error", Map.of(
                "code", -32603,
                "message", message == null || message.isBlank() ? "Internal MCP server error" : message
        ));
        return response;
    }
}
