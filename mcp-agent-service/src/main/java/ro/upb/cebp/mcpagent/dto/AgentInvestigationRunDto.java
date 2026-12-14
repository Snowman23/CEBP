package ro.upb.cebp.mcpagent.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import ro.upb.cebp.common.dto.OperationalProposalDto;

import java.time.Instant;
import java.util.List;

/**
 * Typed record of a single autonomous MCP investigation run, compatible with {@code web-client}'s
 * {@code AgentInvestigationRun} contract and enriched with execution diagnostics.
 */
@Schema(description = "Audit record of an autonomous transit & cluster investigation executed over MCP tools")
public record AgentInvestigationRunDto(
        @Schema(description = "Unique run identifier", example = "run-7f9a21bc")
        String runId,
        @Schema(description = "UTC timestamp when the investigation finished")
        Instant timestamp,
        @Schema(description = "Ordered list of MCP tools invoked during this investigation")
        List<String> mcpToolsInvoked,
        @Schema(description = "Number of anomalies inspected via MCP")
        int anomaliesInspected,
        @Schema(description = "Waiting task queue depth observed in Worker Manager")
        int workerQueueDepthInspected,
        @Schema(description = "Operational proposals created via MCP during this run")
        List<OperationalProposalDto> proposalsCreated,
        @Schema(description = "Human-readable root-cause summary synthesized by the AI agent")
        String summary,
        @Schema(description = "Step-by-step reasoning and MCP tool call trace")
        List<String> reasoningSteps,
        @Schema(description = "Reasoning engine used for this run", example = "GEMINI_LLM")
        String engineUsed,
        @Schema(description = "How this investigation was triggered", example = "MANUAL")
        String triggerType,
        @Schema(description = "Total execution time in milliseconds")
        long durationMs
) {
}
