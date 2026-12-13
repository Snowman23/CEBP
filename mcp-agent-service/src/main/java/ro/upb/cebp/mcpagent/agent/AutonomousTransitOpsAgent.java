package ro.upb.cebp.mcpagent.agent;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.mcpagent.client.UpstreamPlatformClient;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;
import ro.upb.cebp.mcpagent.dto.AgentInvestigationRunDto;
import ro.upb.cebp.mcpagent.dto.AgentStatusDto;
import ro.upb.cebp.mcpagent.mcp.McpSessionRegistry;
import ro.upb.cebp.mcpagent.mcp.TransitOperationsMcpTools;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Orchestrates scheduled and manual autonomous investigations over MCP tools,
 * preferring Gemini Function Calling when configured and seamlessly failing over
 * to deterministic multi-step reasoning.
 */
@Service
public class AutonomousTransitOpsAgent {

    public static final String PARTIAL_FAILOVER_ENGINE_NAME = "GEMINI_LLM_PARTIAL_FALLBACK";

    public static class InvestigationInProgressException extends RuntimeException {
        public InvestigationInProgressException(String message) {
            super(message);
        }
    }

    private static final Logger log = LoggerFactory.getLogger(AutonomousTransitOpsAgent.class);

    private final GeminiFunctionCallingEngine geminiEngine;
    private final DeterministicOpsReasoningEngine deterministicEngine;
    private final UpstreamPlatformClient upstreamClient;
    private final AgentInvestigationLogService logService;
    private final McpSessionRegistry sessionRegistry;
    private final TransitOperationsMcpTools mcpTools;
    private final McpAgentProperties properties;

    private final ReentrantLock investigationLock = new ReentrantLock();
    private final AtomicBoolean investigationInProgress = new AtomicBoolean(false);

    public AutonomousTransitOpsAgent(
            GeminiFunctionCallingEngine geminiEngine,
            DeterministicOpsReasoningEngine deterministicEngine,
            UpstreamPlatformClient upstreamClient,
            AgentInvestigationLogService logService,
            McpSessionRegistry sessionRegistry,
            TransitOperationsMcpTools mcpTools,
            McpAgentProperties properties
    ) {
        this.geminiEngine = geminiEngine;
        this.deterministicEngine = deterministicEngine;
        this.upstreamClient = upstreamClient;
        this.logService = logService;
        this.sessionRegistry = sessionRegistry;
        this.mcpTools = mcpTools;
        this.properties = properties;
    }

    public AgentInvestigationRunDto triggerManualInvestigation() {
        boolean acquired = false;
        try {
            acquired = investigationLock.tryLock(2, TimeUnit.SECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
        if (!acquired) {
            throw new InvestigationInProgressException(
                    "An autonomous investigation cycle is already in progress; try again shortly.");
        }
        try {
            return executeInvestigation("MANUAL");
        } finally {
            investigationLock.unlock();
        }
    }

    @Scheduled(
            initialDelayString = "${cebp.agent.initial-delay-ms:30000}",
            fixedDelayString = "${cebp.agent.interval-ms:120000}"
    )
    public void runScheduledInvestigation() {
        if (!properties.agent().scheduleEnabled()) {
            return;
        }
        if (!investigationLock.tryLock()) {
            log.debug("Skipping scheduled investigation because another run is already active");
            return;
        }
        try {
            executeInvestigation("SCHEDULED");
        } catch (Exception ex) {
            log.warn("Scheduled autonomous investigation encountered an error: {}", ex.getMessage());
        } finally {
            investigationLock.unlock();
        }
    }

    public AgentStatusDto getStatus() {
        boolean geminiConfigured = geminiEngine.isAvailable();
        return new AgentStatusDto(
                geminiConfigured ? GeminiFunctionCallingEngine.ENGINE_NAME : DeterministicOpsReasoningEngine.ENGINE_NAME,
                geminiConfigured,
                properties.ai().geminiModel(),
                properties.agent().scheduleEnabled(),
                properties.agent().intervalMs(),
                investigationInProgress.get(),
                logService.count(),
                logService.lastRunAt().orElse(null),
                sessionRegistry.activeSessionCount(),
                mcpTools.listToolDefinitions().size()
        );
    }

    private AgentInvestigationRunDto executeInvestigation(String triggerType) {
        investigationInProgress.set(true);
        long startNanos = System.nanoTime();
        try {
            PendingProposalIndex pendingIndex;
            boolean coreProposalsReadable;
            try {
                UpstreamPlatformClient.ReadResult<List<OperationalProposalDto>> proposalsRes =
                        upstreamClient.fetchProposalsWithMeta();
                pendingIndex = new PendingProposalIndex(proposalsRes.value());
                coreProposalsReadable = !proposalsRes.fromFallback();
            } catch (RuntimeException ex) {
                log.warn("Unable to read existing proposals from Core Management: {}", ex.getMessage());
                pendingIndex = new PendingProposalIndex(List.of());
                coreProposalsReadable = false;
            }

            AgentReasoningEngine.InvestigationContext context =
                    new AgentReasoningEngine.InvestigationContext(triggerType, pendingIndex, coreProposalsReadable);

            AgentReasoningEngine.ReasoningOutcome outcome;
            String failoverNote = null;

            if (geminiEngine.isAvailable()) {
                try {
                    outcome = geminiEngine.investigate(context);
                } catch (GeminiFunctionCallingEngine.PartialGeminiInvestigationException partialEx) {
                    log.warn("Gemini failed mid-run after creating {} proposal(s) ({}); completing via deterministic MCP engine",
                            partialEx.partialOutcome().proposalsCreated().size(), partialEx.getMessage());
                    AgentReasoningEngine.ReasoningOutcome partial = partialEx.partialOutcome();
                    AgentReasoningEngine.ReasoningOutcome det = deterministicEngine.investigate(context);
                    outcome = mergePartialOutcome(partial, det, summarizeError(partialEx));
                } catch (Exception ex) {
                    log.warn("Gemini reasoning failed ({}); failing over to deterministic MCP engine", ex.getMessage());
                    failoverNote = "Gemini LLM unavailable (" + summarizeError(ex)
                            + "); failed over to deterministic MCP reasoning.";
                    outcome = deterministicEngine.investigate(context);
                }
            } else {
                outcome = deterministicEngine.investigate(context);
            }

            List<String> steps = new ArrayList<>();
            if (failoverNote != null) {
                steps.add(failoverNote);
            }
            steps.addAll(outcome.reasoningSteps());

            long durationMs = Math.max(1L, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos));
            AgentInvestigationRunDto run = new AgentInvestigationRunDto(
                    "run-" + UUID.randomUUID().toString().substring(0, 8),
                    Instant.now(),
                    outcome.toolsInvoked(),
                    outcome.anomaliesInspected(),
                    outcome.workerQueueDepthInspected(),
                    outcome.proposalsCreated(),
                    outcome.summary(),
                    List.copyOf(steps),
                    outcome.engineUsed(),
                    triggerType,
                    durationMs
            );
            logService.record(run);
            return run;
        } finally {
            investigationInProgress.set(false);
        }
    }

    private static AgentReasoningEngine.ReasoningOutcome mergePartialOutcome(
            AgentReasoningEngine.ReasoningOutcome partial,
            AgentReasoningEngine.ReasoningOutcome deterministic,
            String errorSummary
    ) {
        List<String> mergedTools = new ArrayList<>(partial.toolsInvoked());
        mergedTools.addAll(deterministic.toolsInvoked());

        List<OperationalProposalDto> mergedProposals = new ArrayList<>(partial.proposalsCreated());
        mergedProposals.addAll(deterministic.proposalsCreated());

        List<String> mergedSteps = new ArrayList<>(partial.reasoningSteps());
        mergedSteps.add("Gemini LLM failed mid-run (" + errorSummary
                + "); preserved " + partial.proposalsCreated().size()
                + " proposal(s) and completed remaining checks with deterministic MCP reasoning.");
        mergedSteps.addAll(deterministic.reasoningSteps());

        String summary = "Gemini partially ran before failover (" + errorSummary + "); " + deterministic.summary();
        return new AgentReasoningEngine.ReasoningOutcome(
                List.copyOf(mergedTools),
                Math.max(partial.anomaliesInspected(), deterministic.anomaliesInspected()),
                Math.max(partial.workerQueueDepthInspected(), deterministic.workerQueueDepthInspected()),
                List.copyOf(mergedProposals),
                summary,
                List.copyOf(mergedSteps),
                PARTIAL_FAILOVER_ENGINE_NAME
        );
    }

    private static String summarizeError(Exception ex) {
        String msg = ex.getMessage();
        if (msg == null || msg.isBlank()) {
            return ex.getClass().getSimpleName();
        }
        return msg.length() > 140 ? msg.substring(0, 140) + "..." : msg;
    }
}
