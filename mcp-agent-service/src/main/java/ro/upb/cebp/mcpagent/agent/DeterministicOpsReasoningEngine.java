package ro.upb.cebp.mcpagent.agent;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.dto.FailedJobDto;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.dto.RouteAnalyticsSummaryDto;
import ro.upb.cebp.common.dto.TransitAnomalyDto;
import ro.upb.cebp.common.dto.WorkerClusterStatusDto;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.mcpagent.mcp.LoopbackMcpClient;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Deterministic multi-step MCP reasoning engine used when {@code GEMINI_API_KEY} is unset
 * or when the external Gemini API is unavailable/rate-limited.
 */
@Component
public class DeterministicOpsReasoningEngine implements AgentReasoningEngine {

    public static final String ENGINE_NAME = "DETERMINISTIC_FALLBACK";

    private record RouteKey(TransitSource source, String routeId) {
    }

    private final LoopbackMcpClient mcpClient;

    public DeterministicOpsReasoningEngine(LoopbackMcpClient mcpClient) {
        this.mcpClient = mcpClient;
    }

    @Override
    @SuppressWarnings("unchecked")
    public ReasoningOutcome investigate(InvestigationContext context) {
        PendingProposalIndex pendingIndex = context.pendingProposals();
        boolean canSubmitProposals = context.coreProposalsReadable();
        List<String> toolsInvoked = new ArrayList<>();
        List<OperationalProposalDto> proposalsCreated = new ArrayList<>();
        List<String> reasoningSteps = new ArrayList<>();

        mcpClient.initialize();
        List<Map<String, Object>> availableTools = mcpClient.listTools();
        reasoningSteps.add(String.format(Locale.ROOT,
                "Initialized loopback MCP session and discovered %d tool(s).", availableTools.size()));

        if (!canSubmitProposals) {
            reasoningSteps.add(
                    "Core Management (:8081) unreachable; skipping proposal submission to preserve SSOT and deduplication.");
        }

        // Step 1: Worker cluster status
        toolsInvoked.add("get_worker_cluster_status");
        LoopbackMcpClient.McpCallOutcome clusterOutcome = mcpClient.callTool("get_worker_cluster_status", Map.of());
        WorkerClusterStatusDto cluster = (!clusterOutcome.isError()
                && clusterOutcome.structuredContent() instanceof WorkerClusterStatusDto dto)
                ? dto
                : null;
        int waitingTasks = cluster != null ? cluster.waitingTasksCount() : 0;
        if (cluster != null) {
            reasoningSteps.add(String.format(Locale.ROOT,
                    "Read worker cluster via get_worker_cluster_status()%s -> %d active, %d dead, %d waiting tasks, p95=%.0fms, throughput=%.1f jobs/s.",
                    clusterOutcome.fromFallback() ? " [OFFLINE FALLBACK]" : "",
                    cluster.activeWorkersCount(), cluster.deadWorkersCount(), waitingTasks,
                    cluster.p95ProcessingTimeMs(), cluster.throughputTasksPerSec()));
        } else {
            reasoningSteps.add("Worker Manager unavailable via get_worker_cluster_status(): "
                    + clusterOutcome.jsonText());
        }

        // Step 2: Failed/DLQ analytical jobs
        toolsInvoked.add("list_failed_analytical_jobs");
        LoopbackMcpClient.McpCallOutcome failedOutcome = mcpClient.callTool(
                "list_failed_analytical_jobs",
                Map.of("since_minutes", 60, "include_replayed", false)
        );
        List<FailedJobDto> failedJobs = (!failedOutcome.isError()
                && failedOutcome.structuredContent() instanceof List<?> rawList)
                ? rawList.stream()
                        .filter(FailedJobDto.class::isInstance)
                        .map(FailedJobDto.class::cast)
                        .toList()
                : List.of();
        if (!failedOutcome.isError()) {
            reasoningSteps.add(String.format(Locale.ROOT,
                    "Scanned un-replayed DLQ failures via list_failed_analytical_jobs(since_minutes=60, include_replayed=false)%s -> %d job(s).",
                    failedOutcome.fromFallback() ? " [OFFLINE FALLBACK]" : "",
                    failedJobs.size()));
        } else {
            reasoningSteps.add("Failed jobs unavailable via list_failed_analytical_jobs(): "
                    + failedOutcome.jsonText());
        }

        // Step 3: Recent transit anomalies across all active sources
        toolsInvoked.add("get_transit_anomalies");
        LoopbackMcpClient.McpCallOutcome anomaliesOutcome = mcpClient.callTool(
                "get_transit_anomalies",
                Map.of("since_minutes", 30)
        );
        List<TransitAnomalyDto> rawAnomalies = (!anomaliesOutcome.isError()
                && anomaliesOutcome.structuredContent() instanceof List<?> rawList)
                ? rawList.stream()
                        .filter(TransitAnomalyDto.class::isInstance)
                        .map(TransitAnomalyDto.class::cast)
                        .toList()
                : List.of();
        List<TransitAnomalyDto> prioritized = rawAnomalies.stream()
                .sorted(Comparator
                        .comparingInt((TransitAnomalyDto a) -> severityRank(a.severity()))
                        .reversed()
                        .thenComparing(Comparator.comparingDouble(TransitAnomalyDto::metricValue).reversed()))
                .toList();
        if (!anomaliesOutcome.isError()) {
            reasoningSteps.add(String.format(Locale.ROOT,
                    "Queried recent anomalies via get_transit_anomalies(since_minutes=30)%s -> %d incident(s) across active transit feeds.",
                    anomaliesOutcome.fromFallback() ? " [OFFLINE FALLBACK]" : "",
                    prioritized.size()));
        } else {
            reasoningSteps.add("Transit anomalies unavailable via get_transit_anomalies(): "
                    + anomaliesOutcome.jsonText());
        }

        // Step 4: Route performance drill-down + transit mitigation proposals (up to 2 HIGH/CRITICAL routes)
        List<TransitAnomalyDto> focusAnomalies = selectFocusAnomalies(prioritized);
        Map<RouteKey, TransitAnomalyDto> uniqueRoutes = new LinkedHashMap<>();
        for (TransitAnomalyDto anomaly : focusAnomalies) {
            if (anomaly.source() != null && anomaly.source().isOperationalFeed()
                    && anomaly.routeId() != null && !anomaly.routeId().isBlank()) {
                uniqueRoutes.putIfAbsent(new RouteKey(anomaly.source(), anomaly.routeId().trim()), anomaly);
                if (uniqueRoutes.size() >= 2) {
                    break;
                }
            }
        }

        for (Map.Entry<RouteKey, TransitAnomalyDto> entry : uniqueRoutes.entrySet()) {
            RouteKey key = entry.getKey();
            TransitAnomalyDto anomaly = entry.getValue();

            toolsInvoked.add("get_route_performance");
            LoopbackMcpClient.McpCallOutcome routeOutcome = mcpClient.callTool(
                    "get_route_performance",
                    Map.of("source", key.source().name(), "route_id", key.routeId())
            );
            RouteAnalyticsSummaryDto routeSummary = (!routeOutcome.isError()
                    && routeOutcome.structuredContent() instanceof RouteAnalyticsSummaryDto dto)
                    ? dto
                    : null;

            if (routeSummary != null) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Inspected %s:%s via get_route_performance()%s -> avgDelay=%.1fs, p95=%.1fs, onTime=%.1f%%, bunched=%d, health=%s.",
                        key.source().name(), key.routeId(),
                        routeOutcome.fromFallback() ? " [OFFLINE FALLBACK]" : "",
                        routeSummary.averageDelaySeconds(), routeSummary.p95DelaySeconds(),
                        routeSummary.onTimePercentage(), routeSummary.bunchedVehiclesCount(),
                        routeSummary.healthStatus()));
            } else {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Route summary unavailable for %s:%s; relying on anomaly telemetry (%s %s).",
                        key.source().name(), key.routeId(), anomaly.severity(), anomaly.anomalyType()));
            }

            if (!canSubmitProposals) {
                continue;
            }
            if (anomaliesOutcome.fromFallback() || routeOutcome.fromFallback()) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Skipped ROUTE_MITIGATION_ALERT for %s:%s (telemetry came from offline fallback).",
                        key.source().name(), key.routeId()));
                continue;
            }
            if (pendingIndex.hasPendingMitigationFor(key.source(), key.routeId())) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Skipped duplicate ROUTE_MITIGATION_ALERT for %s:%s (PENDING proposal already exists).",
                        key.source().name(), key.routeId()));
                continue;
            }

            String recommendedAction = craftMitigationAction(anomaly, routeSummary);
            String reason = craftMitigationReason(anomaly, routeSummary);

            Map<String, Object> mitigationArgs = new LinkedHashMap<>();
            mitigationArgs.put("source", key.source().name());
            mitigationArgs.put("route_id", key.routeId());
            if (anomaly.anomalyType() != null && !anomaly.anomalyType().isBlank()) {
                mitigationArgs.put("issue_type", anomaly.anomalyType().trim());
            }
            mitigationArgs.put("recommended_action", recommendedAction);
            mitigationArgs.put("reason", reason);

            toolsInvoked.add("propose_transit_mitigation");
            LoopbackMcpClient.McpCallOutcome propOutcome = mcpClient.callTool(
                    "propose_transit_mitigation",
                    mitigationArgs
            );
            if (!propOutcome.isError() && propOutcome.structuredContent() instanceof OperationalProposalDto created) {
                proposalsCreated.add(created);
                pendingIndex.addCreated(created);
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Submitted mitigation proposal %s for %s:%s via propose_transit_mitigation().",
                        created.proposalId(), key.source().name(), key.routeId()));
            } else {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Mitigation proposal for %s:%s failed: %s",
                        key.source().name(), key.routeId(), propOutcome.jsonText()));
            }
        }

        // Step 5: Dynamic worker pool scaling evaluation (aligned with Worker Manager DynamicWorkerScaler)
        if (cluster != null && canSubmitProposals) {
            if (clusterOutcome.fromFallback()) {
                reasoningSteps.add(
                        "Skipped SCALE_WORKERS proposal (worker cluster telemetry came from offline fallback).");
            } else {
                evaluateWorkerScaling(cluster, pendingIndex, toolsInvoked, proposalsCreated, reasoningSteps);
            }
        }

        // Step 6: Failed/DLQ job replay evaluation
        if (canSubmitProposals && !failedOutcome.fromFallback()) {
            List<String> candidateJobIds = failedJobs.stream()
                    .map(FailedJobDto::jobId)
                    .filter(id -> id != null && !id.isBlank())
                    .toList();
            List<String> unproposedJobIds = pendingIndex.filterUnproposedJobIds(candidateJobIds);
            if (!unproposedJobIds.isEmpty()) {
                Set<String> errorCauses = failedJobs.stream()
                        .filter(j -> unproposedJobIds.contains(j.jobId()))
                        .map(FailedJobDto::errorMessage)
                        .filter(msg -> msg != null && !msg.isBlank())
                        .collect(Collectors.toCollection(LinkedHashSet::new));
                String replayReason = String.format(Locale.ROOT,
                        "Detected %d un-replayed DLQ job(s) ready for replay (%s).",
                        unproposedJobIds.size(),
                        errorCauses.isEmpty() ? "transient worker failure" : String.join("; ", errorCauses));

                toolsInvoked.add("propose_failed_jobs_replay");
                LoopbackMcpClient.McpCallOutcome replayOutcome = mcpClient.callTool(
                        "propose_failed_jobs_replay",
                        Map.of("job_ids", unproposedJobIds, "reason", replayReason)
                );
                if (!replayOutcome.isError() && replayOutcome.structuredContent() instanceof OperationalProposalDto created) {
                    proposalsCreated.add(created);
                    pendingIndex.addCreated(created);
                    reasoningSteps.add(String.format(Locale.ROOT,
                            "Submitted REPLAY_FAILED_JOBS proposal %s for %d job(s) via propose_failed_jobs_replay().",
                            created.proposalId(), unproposedJobIds.size()));
                } else {
                    reasoningSteps.add("DLQ replay proposal failed: " + replayOutcome.jsonText());
                }
            } else if (!candidateJobIds.isEmpty()) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Skipped duplicate REPLAY_FAILED_JOBS (%d DLQ job(s) already covered by PENDING replay proposals).",
                        candidateJobIds.size()));
            }
        }

        String summary = buildSummary(cluster, prioritized, failedJobs, proposalsCreated);
        return new ReasoningOutcome(
                List.copyOf(toolsInvoked),
                prioritized.size(),
                waitingTasks,
                List.copyOf(proposalsCreated),
                summary,
                List.copyOf(reasoningSteps),
                ENGINE_NAME
        );
    }

    private void evaluateWorkerScaling(
            WorkerClusterStatusDto cluster,
            PendingProposalIndex pendingIndex,
            List<String> toolsInvoked,
            List<OperationalProposalDto> proposalsCreated,
            List<String> reasoningSteps
    ) {
        int active = Math.max(0, cluster.activeWorkersCount());
        int dead = Math.max(0, cluster.deadWorkersCount());
        int waitingTasks = Math.max(0, cluster.waitingTasksCount());
        double p95 = cluster.p95ProcessingTimeMs();

        int capacityBaseline = Math.max(1, active);
        boolean queuePressure = waitingTasks > capacityBaseline * 10;
        boolean highLatency = waitingTasks > 0 && p95 > 2500.0;
        boolean scaleUpTriggered = queuePressure || dead > 0 || highLatency;

        if (scaleUpTriggered) {
            int queueDelta = queuePressure ? (waitingTasks > capacityBaseline * 20 ? 2 : 1) : 0;
            int latencyDelta = (highLatency && queueDelta == 0) ? 1 : 0;
            int delta = dead + queueDelta + latencyDelta;
            int recommendedWorkers = Math.min(8, Math.max(2, active + Math.max(1, delta)));

            if (pendingIndex.hasPendingScaling()) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Skipped duplicate SCALE_WORKERS proposal (target=%d covered by existing PENDING scaling proposal).",
                        recommendedWorkers));
                return;
            }
            if (recommendedWorkers <= active && dead == 0) {
                return;
            }

            String urgency = (dead > 0 || waitingTasks > capacityBaseline * 20) ? "CRITICAL" : "HIGH";
            String scaleReason = String.format(Locale.ROOT,
                    "Observed %d waiting task(s), %d dead worker(s), and p95 latency %.0fms across %d active worker(s).",
                    waitingTasks, dead, p95, active);
            submitScaleProposal(recommendedWorkers, scaleReason, urgency, toolsInvoked, proposalsCreated, pendingIndex, reasoningSteps);
            return;
        }

        boolean scaleDownEligible = waitingTasks == 0 && dead == 0 && active > 2 && p95 < 1000.0;
        if (scaleDownEligible) {
            int targetWorkers = Math.max(1, active - 1);
            if (pendingIndex.hasPendingScaling()) {
                reasoningSteps.add(String.format(Locale.ROOT,
                        "Skipped duplicate SCALE_WORKERS scale-down proposal (target=%d covered by existing PENDING scaling proposal).",
                        targetWorkers));
                return;
            }
            String scaleReason = String.format(Locale.ROOT,
                    "Queue is idle (0 waiting tasks, 0 dead workers, p95=%.0fms) across %d active workers; scale down to reclaim resources.",
                    p95, active);
            submitScaleProposal(targetWorkers, scaleReason, "LOW", toolsInvoked, proposalsCreated, pendingIndex, reasoningSteps);
        }
    }

    private void submitScaleProposal(
            int targetWorkers,
            String reason,
            String urgency,
            List<String> toolsInvoked,
            List<OperationalProposalDto> proposalsCreated,
            PendingProposalIndex pendingIndex,
            List<String> reasoningSteps
    ) {
        toolsInvoked.add("propose_worker_scaling");
        LoopbackMcpClient.McpCallOutcome scaleOutcome = mcpClient.callTool(
                "propose_worker_scaling",
                Map.of(
                        "target_workers", targetWorkers,
                        "reason", reason,
                        "urgency", urgency
                )
        );
        if (!scaleOutcome.isError() && scaleOutcome.structuredContent() instanceof OperationalProposalDto created) {
            proposalsCreated.add(created);
            pendingIndex.addCreated(created);
            reasoningSteps.add(String.format(Locale.ROOT,
                    "Submitted SCALE_WORKERS proposal %s -> %d workers via propose_worker_scaling().",
                    created.proposalId(), targetWorkers));
        } else {
            reasoningSteps.add("Worker scaling proposal failed: " + scaleOutcome.jsonText());
        }
    }

    private static List<TransitAnomalyDto> selectFocusAnomalies(List<TransitAnomalyDto> prioritized) {
        return prioritized.stream()
                .filter(a -> a.severity() == AnomalySeverity.CRITICAL || a.severity() == AnomalySeverity.HIGH)
                .toList();
    }

    private static int severityRank(AnomalySeverity severity) {
        if (severity == null) {
            return 0;
        }
        return switch (severity) {
            case CRITICAL -> 4;
            case HIGH -> 3;
            case MEDIUM -> 2;
            case LOW -> 1;
        };
    }

    private static String craftMitigationAction(TransitAnomalyDto anomaly, RouteAnalyticsSummaryDto route) {
        String sourceLabel = anomaly.source() != null ? anomaly.source().name() : "TRANSIT";
        String routeLabel = anomaly.routeId() != null ? anomaly.routeId() : "unknown";
        String stop = (anomaly.stopName() != null && !anomaly.stopName().isBlank())
                ? anomaly.stopName()
                : "major interchange";
        String vehicle = (anomaly.vehicleId() != null && !anomaly.vehicleId().isBlank())
                ? anomaly.vehicleId()
                : "affected vehicle";
        String type = anomaly.anomalyType() == null ? "" : anomaly.anomalyType().toUpperCase(Locale.ROOT);
        String routeMetric = route != null
                ? String.format(Locale.ROOT, " (avgDelay=%.0fs, onTime=%.1f%%)",
                route.averageDelaySeconds(), route.onTimePercentage())
                : "";

        return switch (type) {
            case "SEVERE_DELAY" -> String.format(Locale.ROOT,
                    "Insert headway recovery buffer near %s, authorize express short-turn dispatch on %s:%s%s, and prioritize route partition.",
                    stop, sourceLabel, routeLabel, routeMetric);
            case "VEHICLE_BUNCHING" -> String.format(Locale.ROOT,
                    "Apply headway spacing hold at %s to separate bunched %s:%s vehicles%s.",
                    stop, sourceLabel, routeLabel, routeMetric);
            case "STALLED_VEHICLE", "TELEMETRY_OUTLIER" -> String.format(Locale.ROOT,
                    "Dispatch transit operations inspection for vehicle %s near %s on %s:%s and verify telemetry feed%s.",
                    vehicle, stop, sourceLabel, routeLabel, routeMetric);
            default -> String.format(Locale.ROOT,
                    "Apply headway spacing regulation near %s and prioritize monitoring on %s:%s%s.",
                    stop, sourceLabel, routeLabel, routeMetric);
        };
    }

    private static String craftMitigationReason(TransitAnomalyDto anomaly, RouteAnalyticsSummaryDto route) {
        String baseDesc = (anomaly.description() != null && !anomaly.description().isBlank())
                ? anomaly.description().trim()
                : String.format(Locale.ROOT, "%s detected on route %s",
                anomaly.anomalyType() != null ? anomaly.anomalyType() : "Anomaly",
                anomaly.routeId() != null ? anomaly.routeId() : "unknown");
        if (route == null) {
            return baseDesc;
        }
        return String.format(Locale.ROOT,
                "%s Route metrics: avgDelay=%.1fs, p95=%.1fs, onTime=%.1f%%, bunchedPairs=%d.",
                baseDesc, route.averageDelaySeconds(), route.p95DelaySeconds(),
                route.onTimePercentage(), route.bunchedVehiclesCount());
    }

    private static String buildSummary(
            WorkerClusterStatusDto cluster,
            List<TransitAnomalyDto> anomalies,
            List<FailedJobDto> failedJobs,
            List<OperationalProposalDto> proposals
    ) {
        String clusterPart = cluster == null
                ? "Cluster: unavailable"
                : String.format(Locale.ROOT,
                "Cluster: %d active/%d dead workers, %d waiting (p95=%.0fms)",
                cluster.activeWorkersCount(), cluster.deadWorkersCount(),
                cluster.waitingTasksCount(), cluster.p95ProcessingTimeMs());
        String anomalyPart;
        if (anomalies.isEmpty()) {
            anomalyPart = "no recent transit anomalies";
        } else {
            TransitAnomalyDto top = anomalies.getFirst();
            String src = top.source() != null ? top.source().name() : "UNKNOWN";
            String route = top.routeId() != null ? top.routeId() : "unknown";
            String type = top.anomalyType() != null ? top.anomalyType() : "ANOMALY";
            anomalyPart = String.format(Locale.ROOT, "%d anomaly(ies) led by %s %s (%s)",
                    anomalies.size(), src, route, type);
        }
        String dlqPart = failedJobs.isEmpty()
                ? "0 DLQ jobs"
                : failedJobs.size() + " un-replayed DLQ job(s)";
        String proposalPart = proposals.isEmpty()
                ? "no new proposals required"
                : "submitted " + proposals.size() + " operational proposal(s)";
        return clusterPart + "; " + anomalyPart + "; " + dlqPart + "; " + proposalPart + ".";
    }
}
