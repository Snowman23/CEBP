package ro.upb.cebp.mcpagent.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.util.List;

/**
 * Typed configuration properties for {@code mcp-agent-service} ({@code cebp.*}).
 */
@ConfigurationProperties(prefix = "cebp")
public record McpAgentProperties(
        @DefaultValue Services services,
        @DefaultValue Http http,
        @DefaultValue Mcp mcp,
        @DefaultValue Ai ai,
        @DefaultValue Agent agent,
        @DefaultValue Security security
) {

    private static final List<String> DEFAULT_ALLOWED_ORIGINS = List.of(
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:5173"
    );

    public McpAgentProperties {
        services = services != null ? services : new Services(null, null, null);
        http = http != null ? http : new Http(2000, 5000, 20000);
        mcp = mcp != null ? mcp : new Mcp(false, 15000, 50, 1800000L);
        ai = ai != null ? ai : new Ai("", null, null, 6);
        agent = agent != null ? agent : new Agent(true, 30000, 120000, 50);
        security = security != null ? security : new Security(DEFAULT_ALLOWED_ORIGINS);
    }

    /** Convenience factory for unit tests without a Spring Boot context. */
    public static McpAgentProperties defaults(String coreUrl, String workerManagerUrl, String resultsUrl) {
        return new McpAgentProperties(
                new Services(coreUrl, workerManagerUrl, resultsUrl),
                new Http(2000, 5000, 20000),
                new Mcp(false, 15000, 50, 1800000L),
                new Ai("", "gemini-2.5-flash", "https://generativelanguage.googleapis.com", 6),
                new Agent(false, 30000, 120000, 50),
                new Security(DEFAULT_ALLOWED_ORIGINS)
        );
    }

    /** Returns a copy with custom Gemini settings for unit tests. */
    public McpAgentProperties withAi(String geminiApiKey, String geminiModel, String geminiBaseUrl, int maxToolIterations) {
        return new McpAgentProperties(
                services,
                http,
                mcp,
                new Ai(geminiApiKey, geminiModel, geminiBaseUrl, maxToolIterations),
                agent,
                security
        );
    }

    /** Returns a copy with custom offline fallback behavior for unit tests. */
    public McpAgentProperties withOfflineFallback(boolean enabled) {
        return new McpAgentProperties(
                services,
                http,
                new Mcp(enabled, mcp.sseKeepaliveIntervalMs(), mcp.maxSseSessions(), mcp.sseSessionIdleTimeoutMs()),
                ai,
                agent,
                security
        );
    }

    /** Returns a copy with custom max SSE sessions for unit tests. */
    public McpAgentProperties withMaxSseSessions(int maxSseSessions) {
        return new McpAgentProperties(
                services,
                http,
                new Mcp(mcp.offlineFallbackEnabled(), mcp.sseKeepaliveIntervalMs(), maxSseSessions, mcp.sseSessionIdleTimeoutMs()),
                ai,
                agent,
                security
        );
    }

    public record Services(
            @DefaultValue("http://localhost:8081") String coreManagementUrl,
            @DefaultValue("http://localhost:8082") String workerManagerUrl,
            @DefaultValue("http://localhost:8083") String analyticsResultsUrl
    ) {
        public Services {
            coreManagementUrl = trimOrDefault(coreManagementUrl, "http://localhost:8081");
            workerManagerUrl = trimOrDefault(workerManagerUrl, "http://localhost:8082");
            analyticsResultsUrl = trimOrDefault(analyticsResultsUrl, "http://localhost:8083");
        }
    }

    public record Http(
            @DefaultValue("2000") int connectTimeoutMs,
            @DefaultValue("5000") int readTimeoutMs,
            @DefaultValue("20000") int geminiReadTimeoutMs
    ) {
        public Http {
            connectTimeoutMs = connectTimeoutMs > 0 ? connectTimeoutMs : 2000;
            readTimeoutMs = readTimeoutMs > 0 ? readTimeoutMs : 5000;
            geminiReadTimeoutMs = geminiReadTimeoutMs > 0 ? geminiReadTimeoutMs : 20000;
        }
    }

    public record Mcp(
            @DefaultValue("false") boolean offlineFallbackEnabled,
            @DefaultValue("15000") long sseKeepaliveIntervalMs,
            @DefaultValue("50") int maxSseSessions,
            @DefaultValue("1800000") long sseSessionIdleTimeoutMs
    ) {
        public Mcp {
            sseKeepaliveIntervalMs = sseKeepaliveIntervalMs > 0 ? sseKeepaliveIntervalMs : 15000L;
            maxSseSessions = maxSseSessions > 0 ? maxSseSessions : 50;
            sseSessionIdleTimeoutMs = sseSessionIdleTimeoutMs > 0 ? sseSessionIdleTimeoutMs : 1800000L;
        }
    }

    public record Ai(
            @DefaultValue("") String geminiApiKey,
            @DefaultValue("gemini-2.5-flash") String geminiModel,
            @DefaultValue("https://generativelanguage.googleapis.com") String geminiBaseUrl,
            @DefaultValue("6") int maxToolIterations
    ) {
        public Ai {
            geminiApiKey = geminiApiKey == null ? "" : geminiApiKey.trim();
            geminiModel = trimOrDefault(geminiModel, "gemini-2.5-flash");
            geminiBaseUrl = trimOrDefault(geminiBaseUrl, "https://generativelanguage.googleapis.com");
            maxToolIterations = maxToolIterations > 0 ? maxToolIterations : 6;
        }
    }

    public record Agent(
            @DefaultValue("true") boolean scheduleEnabled,
            @DefaultValue("30000") long initialDelayMs,
            @DefaultValue("120000") long intervalMs,
            @DefaultValue("50") int maxHistorySize
    ) {
        public Agent {
            initialDelayMs = initialDelayMs >= 0 ? initialDelayMs : 30000;
            intervalMs = intervalMs > 0 ? intervalMs : 120000;
            maxHistorySize = maxHistorySize > 0 ? maxHistorySize : 50;
        }
    }

    public record Security(
            @DefaultValue({"http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173"})
            List<String> allowedOrigins
    ) {
        public Security {
            List<String> sanitized = allowedOrigins == null
                    ? List.of()
                    : allowedOrigins.stream()
                            .filter(s -> s != null && !s.isBlank())
                            .map(String::trim)
                            .toList();
            allowedOrigins = sanitized.isEmpty() ? DEFAULT_ALLOWED_ORIGINS : List.copyOf(sanitized);
        }
    }

    private static String trimOrDefault(String value, String fallback) {
        if (value == null || value.isBlank()) {
            return fallback;
        }
        String trimmed = value.trim();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }
}
