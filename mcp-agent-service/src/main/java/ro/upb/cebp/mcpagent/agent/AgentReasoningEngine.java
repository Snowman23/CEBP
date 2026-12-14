package ro.upb.cebp.mcpagent.agent;

import ro.upb.cebp.common.dto.OperationalProposalDto;

import java.util.List;

/**
 * Contract implemented by both the primary Gemini Function-Calling engine and the
 * deterministic multi-step fallback reasoning engine.
 */
public interface AgentReasoningEngine {

    record InvestigationContext(
            String triggerType,
            PendingProposalIndex pendingProposals,
            boolean coreProposalsReadable
    ) {
        public InvestigationContext(String triggerType, PendingProposalIndex pendingProposals) {
            this(triggerType, pendingProposals, true);
        }
    }

    record ReasoningOutcome(
            List<String> toolsInvoked,
            int anomaliesInspected,
            int workerQueueDepthInspected,
            List<OperationalProposalDto> proposalsCreated,
            String summary,
            List<String> reasoningSteps,
            String engineUsed
    ) {
    }

    ReasoningOutcome investigate(InvestigationContext context);
}
