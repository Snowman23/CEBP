package ro.upb.cebp.mcpagent.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.ArraySchema;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ro.upb.cebp.mcpagent.agent.AgentInvestigationLogService;
import ro.upb.cebp.mcpagent.agent.AutonomousTransitOpsAgent;
import ro.upb.cebp.mcpagent.dto.AgentInvestigationRunDto;
import ro.upb.cebp.mcpagent.dto.AgentStatusDto;

import java.time.Instant;
import java.util.List;

/**
 * OpenAPI-documented REST API for triggering and inspecting the Autonomous Transit & Ops AI Agent.
 */
@RestController
@RequestMapping("/api/v1/agent")
@Tag(
        name = "Autonomous Transit & Ops AI Agent",
        description = "Trigger autonomous MCP investigations, inspect reasoning traces, and check agent runtime status"
)
public class AgentControlController {

    @Schema(description = "Structured error response returned by Agent Control endpoints")
    public record AgentErrorResponse(
            @Schema(description = "Human-readable error explanation")
            String error,
            @Schema(description = "Machine-readable status code", example = "INVESTIGATION_IN_PROGRESS")
            String status,
            @Schema(description = "UTC timestamp when the error occurred")
            Instant timestamp
    ) {
    }

    private final AutonomousTransitOpsAgent agent;
    private final AgentInvestigationLogService logService;

    public AgentControlController(
            AutonomousTransitOpsAgent agent,
            AgentInvestigationLogService logService
    ) {
        this.agent = agent;
        this.logService = logService;
    }

    @PostMapping("/investigate")
    @Operation(summary = "Run an autonomous AI Agent investigation cycle over MCP tools")
    @ApiResponses({
            @ApiResponse(
                    responseCode = "200",
                    description = "Investigation completed and recorded",
                    content = @Content(
                            mediaType = "application/json",
                            schema = @Schema(implementation = AgentInvestigationRunDto.class)
                    )
            ),
            @ApiResponse(
                    responseCode = "409",
                    description = "An investigation cycle is already in progress",
                    content = @Content(
                            mediaType = "application/json",
                            schema = @Schema(implementation = AgentErrorResponse.class)
                    )
            ),
            @ApiResponse(
                    responseCode = "503",
                    description = "Upstream platform or reasoning service unavailable",
                    content = @Content(
                            mediaType = "application/json",
                            schema = @Schema(implementation = AgentErrorResponse.class)
                    )
            )
    })
    public AgentInvestigationRunDto triggerInvestigation() {
        return agent.triggerManualInvestigation();
    }

    @ExceptionHandler(AutonomousTransitOpsAgent.InvestigationInProgressException.class)
    public ResponseEntity<AgentErrorResponse> handleInProgress(
            AutonomousTransitOpsAgent.InvestigationInProgressException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(new AgentErrorResponse(ex.getMessage(), "INVESTIGATION_IN_PROGRESS", Instant.now()));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<AgentErrorResponse> handleServiceUnavailable(IllegalStateException ex) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new AgentErrorResponse(ex.getMessage(), "SERVICE_UNAVAILABLE", Instant.now()));
    }

    @GetMapping("/runs")
    @Operation(summary = "List recent autonomous agent investigation runs and MCP tool call traces")
    @ApiResponses({
            @ApiResponse(
                    responseCode = "200",
                    description = "Ordered list of recent investigation runs (newest first)",
                    content = @Content(
                            mediaType = "application/json",
                            array = @ArraySchema(schema = @Schema(implementation = AgentInvestigationRunDto.class))
                    )
            )
    })
    public List<AgentInvestigationRunDto> getInvestigationRuns() {
        return logService.listRuns();
    }

    @GetMapping("/status")
    @Operation(summary = "Inspect AI Agent engine configuration, schedule state, and Remote MCP session metrics")
    @ApiResponses({
            @ApiResponse(
                    responseCode = "200",
                    description = "Current runtime status of the AI Agent and Remote MCP Server",
                    content = @Content(
                            mediaType = "application/json",
                            schema = @Schema(implementation = AgentStatusDto.class)
                    )
            )
    })
    public AgentStatusDto getAgentStatus() {
        return agent.getStatus();
    }
}
