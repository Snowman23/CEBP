package ro.upb.cebp.mcpagent.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;

/**
 * Runtime status and configuration summary for the Autonomous Transit & Ops AI Agent and Remote MCP Server.
 */
@Schema(description = "Runtime configuration and health status of the Autonomous AI Agent and Remote MCP Server")
public record AgentStatusDto(
        @Schema(description = "Primary reasoning engine currently configured", example = "DETERMINISTIC_FALLBACK")
        String activeEngine,
        @Schema(description = "Whether a Gemini API key is configured")
        boolean geminiConfigured,
        @Schema(description = "Configured Gemini model identifier", example = "gemini-2.5-flash")
        String geminiModel,
        @Schema(description = "Whether periodic scheduled investigations are enabled")
        boolean scheduleEnabled,
        @Schema(description = "Scheduled investigation interval in milliseconds")
        long intervalMs,
        @Schema(description = "Whether an investigation cycle is currently running")
        boolean investigationInProgress,
        @Schema(description = "Number of investigation runs currently retained in memory")
        int recordedRunsCount,
        @Schema(description = "UTC timestamp of the most recent investigation run, or null if none yet")
        Instant lastRunAt,
        @Schema(description = "Number of currently active Remote MCP SSE sessions")
        int activeMcpSseSessions,
        @Schema(description = "Total number of registered Remote MCP tools")
        int registeredMcpToolsCount
) {
}
