package ro.upb.cebp.mcpagent.agent;

import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Indexes currently {@code PENDING} operational proposals so autonomous investigation runs
 * avoid spamming duplicate scaling, DLQ replay, or route mitigation proposals.
 */
public class PendingProposalIndex {

    private final List<OperationalProposalDto> pendingProposals = new CopyOnWriteArrayList<>();

    public PendingProposalIndex(List<OperationalProposalDto> allProposals) {
        if (allProposals != null) {
            allProposals.stream()
                    .filter(Objects::nonNull)
                    .filter(p -> p.status() == ProposalStatus.PENDING)
                    .forEach(pendingProposals::add);
        }
    }

    public void addCreated(OperationalProposalDto proposal) {
        if (proposal != null && proposal.status() == ProposalStatus.PENDING) {
            pendingProposals.add(proposal);
        }
    }

    public boolean hasPendingScaling() {
        return pendingProposals.stream()
                .anyMatch(p -> p.proposalType() == ProposalType.SCALE_WORKERS);
    }

    public boolean hasPendingScalingAtOrAbove(int targetWorkers) {
        return pendingProposals.stream()
                .filter(p -> p.proposalType() == ProposalType.SCALE_WORKERS)
                .anyMatch(p -> p.requestedWorkerCount() != null && p.requestedWorkerCount() >= targetWorkers);
    }

    public List<String> filterUnproposedJobIds(List<String> candidateJobIds) {
        if (candidateJobIds == null || candidateJobIds.isEmpty()) {
            return List.of();
        }
        Set<String> alreadyPending = new HashSet<>();
        for (OperationalProposalDto proposal : pendingProposals) {
            if (proposal.proposalType() == ProposalType.REPLAY_FAILED_JOBS && proposal.targetJobIds() != null) {
                alreadyPending.addAll(proposal.targetJobIds());
            }
        }
        List<String> filtered = new ArrayList<>();
        for (String jobId : candidateJobIds) {
            if (jobId != null && !jobId.isBlank() && !alreadyPending.contains(jobId)) {
                filtered.add(jobId);
            }
        }
        return filtered;
    }

    public boolean hasPendingMitigationFor(TransitSource source, String routeId) {
        if (source == null || routeId == null || routeId.isBlank()) {
            return false;
        }
        return pendingProposals.stream()
                .filter(p -> p.proposalType() == ProposalType.ROUTE_MITIGATION_ALERT)
                .anyMatch(p -> p.targetSource() == source
                        && p.targetRouteId() != null
                        && p.targetRouteId().equalsIgnoreCase(routeId.trim()));
    }

    public boolean isDuplicateToolProposal(String toolName, Map<String, Object> args) {
        if (toolName == null || args == null) {
            return false;
        }
        return switch (toolName) {
            case "propose_worker_scaling" -> hasPendingScaling();
            case "propose_failed_jobs_replay" -> {
                List<String> jobIds = parseJobIds(args.get("job_ids"));
                yield !jobIds.isEmpty() && filterUnproposedJobIds(jobIds).isEmpty();
            }
            case "propose_transit_mitigation" -> {
                TransitSource src = parseSource(args.get("source"));
                String routeId = args.get("route_id") == null ? null : String.valueOf(args.get("route_id")).trim();
                yield hasPendingMitigationFor(src, routeId);
            }
            default -> false;
        };
    }

    public String summarizeForPrompt() {
        if (pendingProposals.isEmpty()) {
            return "None (no active PENDING proposals in Core Management).";
        }
        StringBuilder sb = new StringBuilder();
        for (OperationalProposalDto p : pendingProposals) {
            sb.append("- [").append(p.proposalType()).append("] ");
            if (p.proposalType() == ProposalType.SCALE_WORKERS) {
                sb.append("targetWorkers=").append(p.requestedWorkerCount());
            } else if (p.proposalType() == ProposalType.REPLAY_FAILED_JOBS) {
                sb.append("jobIds=").append(p.targetJobIds());
            } else {
                sb.append(p.targetSource()).append(":").append(sanitizePromptText(p.targetRouteId(), 40));
            }
            sb.append(" (title: ").append(sanitizePromptText(p.title(), 100)).append(")\n");
        }
        return sb.toString().trim();
    }

    private static String sanitizePromptText(String text, int maxLen) {
        if (text == null || text.isBlank()) {
            return "";
        }
        String collapsed = text.replaceAll("[\\p{Cntrl}\\r\\n]+", " ").trim();
        return collapsed.length() > maxLen ? collapsed.substring(0, maxLen) + "..." : collapsed;
    }

    private static Integer parseInt(Object raw) {
        if (raw instanceof Number n) {
            return n.intValue();
        }
        if (raw == null) {
            return null;
        }
        try {
            return Integer.parseInt(String.valueOf(raw).trim());
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static TransitSource parseSource(Object raw) {
        if (raw == null) {
            return null;
        }
        try {
            return TransitSource.valueOf(String.valueOf(raw).trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static List<String> parseJobIds(Object raw) {
        if (raw instanceof List<?> list) {
            return list.stream()
                    .filter(Objects::nonNull)
                    .map(v -> String.valueOf(v).trim())
                    .filter(s -> !s.isEmpty())
                    .toList();
        }
        if (raw == null) {
            return List.of();
        }
        String text = String.valueOf(raw).trim();
        if (text.isEmpty()) {
            return List.of();
        }
        List<String> out = new ArrayList<>();
        for (String part : text.split(",")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) {
                out.add(trimmed);
            }
        }
        return out;
    }
}
