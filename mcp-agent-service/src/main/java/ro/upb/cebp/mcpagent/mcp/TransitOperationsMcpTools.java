package ro.upb.cebp.mcpagent.mcp;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.dto.CreateProposalRequest;
import ro.upb.cebp.common.dto.FailedJobDto;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.dto.RouteAnalyticsSummaryDto;
import ro.upb.cebp.common.dto.TransitAnomalyDto;
import ro.upb.cebp.common.dto.WorkerClusterStatusDto;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.mcpagent.client.UpstreamPlatformClient;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Defines and executes the 7 Remote MCP tools (4 Read + 3 Propose Change) over the CEBP platform.
 */
@Component
public class TransitOperationsMcpTools {

    public static final String DEFAULT_CALLER_IDENTITY = "MCP Client (via Remote MCP)";
    public static final String AGENT_CALLER_IDENTITY = "AutonomousTransitOpsAgent (via MCP)";

    private static final int MIN_WORKERS = 1;
    private static final int MAX_WORKERS = 8;

    private final UpstreamPlatformClient upstreamClient;

    public TransitOperationsMcpTools(UpstreamPlatformClient upstreamClient) {
        this.upstreamClient = upstreamClient;
    }

    private static List<String> operationalSourceNames() {
        return TransitSource.operationalSources().stream()
                .map(Enum::name)
                .toList();
    }

    private static List<String> severityNames() {
        return Arrays.stream(AnomalySeverity.values())
                .map(Enum::name)
                .toList();
    }

    public List<Map<String, Object>> listToolDefinitions() {
        List<String> sources = operationalSourceNames();
        List<String> severities = severityNames();
        String sourcesJoined = String.join(", ", sources);
        String severitiesJoined = String.join(", ", severities);

        return List.of(
                Map.of(
                        "name", "get_transit_anomalies",
                        "description", "[READ TOOL] Fetch recent public transit delays, vehicle bunching, and speed anomalies from Analytics Results Service",
                        "inputSchema", Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "source", Map.of(
                                                "type", "string",
                                                "enum", sources,
                                                "description", "Optional transit source (" + sourcesJoined + ")"
                                        ),
                                        "severity", Map.of(
                                                "type", "string",
                                                "enum", severities,
                                                "description", "Optional severity (" + severitiesJoined + ")"
                                        ),
                                        "since_minutes", Map.of(
                                                "type", "integer",
                                                "minimum", 1,
                                                "description", "Lookback window in minutes (default 30)"
                                        )
                                )
                        )
                ),
                Map.of(
                        "name", "get_route_performance",
                        "description", "[READ TOOL] Fetch route-level delay, p95, on-time percentage, bunching, and speed performance from Analytics Results Service",
                        "inputSchema", Map.of(
                                "type", "object",
                                "required", List.of("source", "route_id"),
                                "properties", Map.of(
                                        "source", Map.of(
                                                "type", "string",
                                                "enum", sources,
                                                "description", "Transit source (" + sourcesJoined + ")"
                                        ),
                                        "route_id", Map.of(
                                                "type", "string",
                                                "description", "Route identifier on the selected transit source (e.g., T1, central, 550, A)"
                                        )
                                )
                        )
                ),
                Map.of(
                        "name", "get_worker_cluster_status",
                        "description", "[READ TOOL] Fetch active/dead workers, waiting task queue depth, p50/p95/p99 latency, and throughput from Worker Manager",
                        "inputSchema", Map.of("type", "object", "properties", Map.of())
                ),
                Map.of(
                        "name", "list_failed_analytical_jobs",
                        "description", "[READ TOOL] List failed/DLQ analytical jobs with error reasons and attempt counts from Worker Manager",
                        "inputSchema", Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "since_minutes", Map.of(
                                                "type", "integer",
                                                "minimum", 1,
                                                "description", "Optional lookback window in minutes"
                                        ),
                                        "include_replayed", Map.of(
                                                "type", "boolean",
                                                "description", "Include already-replayed jobs (default true)"
                                        )
                                )
                        )
                ),
                Map.of(
                        "name", "propose_worker_scaling",
                        "description", "[PROPOSE CHANGE TOOL] Propose scaling the Analysis Worker pool up or down (1..8 workers) based on queue lag or p95 latency",
                        "inputSchema", Map.of(
                                "type", "object",
                                "required", List.of("target_workers", "reason"),
                                "properties", Map.of(
                                        "target_workers", Map.of(
                                                "type", "integer",
                                                "minimum", MIN_WORKERS,
                                                "maximum", MAX_WORKERS,
                                                "description", "Target number of virtual workers (1..8)"
                                        ),
                                        "reason", Map.of(
                                                "type", "string",
                                                "description", "Justification citing queue depth, dead workers, or latency"
                                        ),
                                        "urgency", Map.of(
                                                "type", "string",
                                                "enum", severities,
                                                "description", "Optional urgency (" + severitiesJoined + ")"
                                        ),
                                        "source", Map.of(
                                                "type", "string",
                                                "enum", sources,
                                                "description", "Optional transit source scope (omit for cluster-wide scaling)"
                                        )
                                )
                        )
                ),
                Map.of(
                        "name", "propose_failed_jobs_replay",
                        "description", "[PROPOSE CHANGE TOOL] Propose replaying failed analytical jobs from the Dead-Letter Queue",
                        "inputSchema", Map.of(
                                "type", "object",
                                "required", List.of("job_ids", "reason"),
                                "properties", Map.of(
                                        "job_ids", Map.of(
                                                "type", "array",
                                                "items", Map.of("type", "string"),
                                                "description", "Non-empty list of un-replayed failed/DLQ job IDs to replay"
                                        ),
                                        "reason", Map.of(
                                                "type", "string",
                                                "description", "Operational reason for replay"
                                        )
                                )
                        )
                ),
                Map.of(
                        "name", "propose_transit_mitigation",
                        "description", "[PROPOSE CHANGE TOOL] Propose an operational transit mitigation (e.g., headway regulation or express dispatch) on a delayed route across configured operational sources",
                        "inputSchema", Map.of(
                                "type", "object",
                                "required", List.of("source", "route_id", "recommended_action", "reason"),
                                "properties", Map.of(
                                        "source", Map.of(
                                                "type", "string",
                                                "enum", sources,
                                                "description", "Transit source (" + sourcesJoined + ")"
                                        ),
                                        "route_id", Map.of(
                                                "type", "string",
                                                "description", "Target route identifier on the selected transit source"
                                        ),
                                        "issue_type", Map.of(
                                                "type", "string",
                                                "description", "Optional anomaly/issue type (e.g., SEVERE_DELAY, VEHICLE_BUNCHING, STALLED_VEHICLE)"
                                        ),
                                        "recommended_action", Map.of(
                                                "type", "string",
                                                "description", "Operational mitigation action to propose"
                                        ),
                                        "reason", Map.of(
                                                "type", "string",
                                                "description", "Observed delay, bunching, or speed anomaly evidence"
                                        )
                                )
                        )
                )
        );
    }

    public McpToolResult execute(String toolName, Map<String, Object> rawArgs) {
        return execute(toolName, rawArgs, DEFAULT_CALLER_IDENTITY);
    }

    public McpToolResult execute(String toolName, Map<String, Object> rawArgs, String callerIdentity) {
        Map<String, Object> args = rawArgs == null ? Map.of() : rawArgs;
        String caller = (callerIdentity == null || callerIdentity.isBlank()) ? DEFAULT_CALLER_IDENTITY : callerIdentity;
        try {
            return switch (toolName) {
                case "get_transit_anomalies" -> getTransitAnomaliesTool(args);
                case "get_route_performance" -> getRoutePerformanceTool(args);
                case "get_worker_cluster_status" -> getWorkerClusterStatusTool();
                case "list_failed_analytical_jobs" -> listFailedJobsTool(args);
                case "propose_worker_scaling" -> proposeWorkerScalingTool(args, caller);
                case "propose_failed_jobs_replay" -> proposeFailedJobsReplayTool(args, caller);
                case "propose_transit_mitigation" -> proposeTransitMitigationTool(args, caller);
                default -> McpToolResult.error("Unknown MCP tool: " + toolName);
            };
        } catch (RuntimeException ex) {
            return McpToolResult.error(ex.getMessage());
        }
    }

    private McpToolResult getWorkerClusterStatusTool() {
        UpstreamPlatformClient.ReadResult<WorkerClusterStatusDto> result =
                upstreamClient.fetchWorkerClusterStatusWithMeta();
        return result.fromFallback() ? McpToolResult.okFallback(result.value()) : McpToolResult.ok(result.value());
    }

    private McpToolResult getTransitAnomaliesTool(Map<String, Object> args) {
        TransitSource source = null;
        if (trimToNull(args.get("source")) != null) {
            source = parseOperationalSource(args.get("source"));
            if (source == null) {
                return McpToolResult.error("Invalid transit source: " + args.get("source")
                        + " (valid: " + String.join(", ", operationalSourceNames()) + ")");
            }
        }
        AnomalySeverity severity = null;
        if (trimToNull(args.get("severity")) != null) {
            severity = parseStrictSeverity(args.get("severity"));
            if (severity == null) {
                return McpToolResult.error("Invalid anomaly severity: " + args.get("severity")
                        + " (valid: " + String.join(", ", severityNames()) + ")");
            }
        }
        Integer sinceMinutes = parseOptionalPositiveInt(args.get("since_minutes"), "since_minutes");
        UpstreamPlatformClient.ReadResult<List<TransitAnomalyDto>> result =
                upstreamClient.fetchAnomaliesWithMeta(source, severity, sinceMinutes);
        return result.fromFallback() ? McpToolResult.okFallback(result.value()) : McpToolResult.ok(result.value());
    }

    private McpToolResult getRoutePerformanceTool(Map<String, Object> args) {
        Object rawSource = args.get("source");
        if (trimToNull(rawSource) == null) {
            return McpToolResult.error("source is required (valid: "
                    + String.join(", ", operationalSourceNames()) + ")");
        }
        TransitSource source = parseOperationalSource(rawSource);
        if (source == null) {
            return McpToolResult.error("Invalid transit source: " + rawSource
                    + " (valid: " + String.join(", ", operationalSourceNames()) + ")");
        }
        String routeId = trimToNull(args.get("route_id"));
        if (routeId == null) {
            return McpToolResult.error("route_id is required");
        }
        UpstreamPlatformClient.ReadResult<List<RouteAnalyticsSummaryDto>> routesResult =
                upstreamClient.fetchRoutesWithMeta(source);
        return routesResult.value().stream()
                .filter(r -> r.source() == source)
                .filter(r -> r.routeId() != null && r.routeId().equalsIgnoreCase(routeId))
                .<McpToolResult>map(dto -> routesResult.fromFallback()
                        ? McpToolResult.okFallback(dto)
                        : McpToolResult.ok(dto))
                .findFirst()
                .orElseGet(() -> McpToolResult.error("Route not found: " + source.name() + ":" + routeId));
    }

    private McpToolResult listFailedJobsTool(Map<String, Object> args) {
        Integer sinceMinutes = parseOptionalPositiveInt(args.get("since_minutes"), "since_minutes");
        boolean includeReplayed = parseBooleanOrDefault(args.get("include_replayed"), true);
        UpstreamPlatformClient.ReadResult<List<FailedJobDto>> result =
                upstreamClient.fetchFailedJobsWithMeta(sinceMinutes, includeReplayed);
        return result.fromFallback() ? McpToolResult.okFallback(result.value()) : McpToolResult.ok(result.value());
    }

    private McpToolResult proposeWorkerScalingTool(Map<String, Object> args, String callerIdentity) {
        TransitSource targetSource = null;
        if (trimToNull(args.get("source")) != null) {
            targetSource = parseOperationalSource(args.get("source"));
            if (targetSource == null) {
                return McpToolResult.error("Invalid transit source: " + args.get("source")
                        + " (valid: " + String.join(", ", operationalSourceNames()) + ")");
            }
        }
        Integer targetWorkers = parseStrictInt(args.get("target_workers"));
        if (targetWorkers == null || targetWorkers < MIN_WORKERS || targetWorkers > MAX_WORKERS) {
            return McpToolResult.error(
                    "target_workers must be an integer between " + MIN_WORKERS + " and " + MAX_WORKERS);
        }
        String baseReason = trimToNull(args.get("reason"));
        if (baseReason == null) {
            return McpToolResult.error("reason is required and must be non-blank");
        }
        String rawUrgency = trimToNull(args.get("urgency"));
        AnomalySeverity urgency = null;
        if (rawUrgency != null) {
            urgency = parseStrictSeverity(rawUrgency);
            if (urgency == null) {
                return McpToolResult.error("Invalid urgency: " + rawUrgency
                        + " (valid: " + String.join(", ", severityNames()) + ")");
            }
        }
        String reason = urgency != null && !baseReason.toUpperCase(Locale.ROOT).contains(urgency.name())
                ? "[" + urgency.name() + "] " + baseReason
                : baseReason;

        OperationalProposalDto created = upstreamClient.submitProposal(new CreateProposalRequest(
                ProposalType.SCALE_WORKERS,
                targetSource,
                null,
                targetWorkers,
                null,
                "Scale Analysis Worker Pool to " + targetWorkers + " instances",
                reason,
                "Trigger POST /api/v1/scaling/trigger on Worker Manager with targetWorkerCount=" + targetWorkers,
                callerIdentity
        ));
        return McpToolResult.ok(created);
    }

    private McpToolResult proposeFailedJobsReplayTool(Map<String, Object> args, String callerIdentity) {
        List<String> jobIds = parseJobIds(args.get("job_ids"));
        if (jobIds.isEmpty()) {
            return McpToolResult.error("job_ids must contain at least one job ID");
        }
        String reason = trimToNull(args.get("reason"));
        if (reason == null) {
            return McpToolResult.error("reason is required and must be non-blank");
        }

        List<FailedJobDto> eligibleJobs = upstreamClient.fetchFailedJobsWithMeta(null, false).value();
        Map<String, FailedJobDto> eligibleById = eligibleJobs.stream()
                .filter(j -> j.jobId() != null)
                .collect(Collectors.toMap(FailedJobDto::jobId, j -> j, (a, b) -> a, LinkedHashMap::new));

        List<String> invalidIds = jobIds.stream()
                .filter(id -> !eligibleById.containsKey(id))
                .toList();
        if (!invalidIds.isEmpty()) {
            return McpToolResult.error(
                    "Job ID(s) are not eligible un-replayed DLQ jobs: " + String.join(", ", invalidIds));
        }

        List<FailedJobDto> matched = jobIds.stream()
                .map(eligibleById::get)
                .filter(Objects::nonNull)
                .toList();
        TransitSource targetSource = inferSingleSource(matched);
        String targetRouteId = inferSingleRouteId(matched);

        OperationalProposalDto created = upstreamClient.submitProposal(new CreateProposalRequest(
                ProposalType.REPLAY_FAILED_JOBS,
                targetSource,
                targetRouteId,
                null,
                jobIds,
                "Replay " + jobIds.size() + " Failed Analytical Job(s) in DLQ",
                reason,
                "Re-publish failed jobs to Kafka topic `analytics.jobs`",
                callerIdentity
        ));
        return McpToolResult.ok(created);
    }

    private McpToolResult proposeTransitMitigationTool(Map<String, Object> args, String callerIdentity) {
        TransitSource source = parseOperationalSource(args.get("source"));
        String routeId = trimToNull(args.get("route_id"));
        if (source == null || routeId == null) {
            return McpToolResult.error("source and route_id are required (valid source: "
                    + String.join(", ", operationalSourceNames()) + ")");
        }
        String action = trimToNull(args.get("recommended_action"));
        if (action == null) {
            return McpToolResult.error("recommended_action is required and must be non-blank");
        }
        String reason = trimToNull(args.get("reason"));
        if (reason == null) {
            return McpToolResult.error("reason is required and must be non-blank");
        }
        String issueType = trimToNull(args.get("issue_type"));
        String title = issueType != null
                ? "Mitigate " + issueType + " on " + source.name() + " Route " + routeId
                : "Operational Mitigation for " + source.name() + " Route " + routeId;
        OperationalProposalDto created = upstreamClient.submitProposal(new CreateProposalRequest(
                ProposalType.ROUTE_MITIGATION_ALERT,
                source,
                routeId,
                null,
                null,
                title,
                reason,
                action,
                callerIdentity
        ));
        return McpToolResult.ok(created);
    }

    private static TransitSource parseOperationalSource(Object raw) {
        String text = trimToNull(raw);
        if (text == null) {
            return null;
        }
        try {
            TransitSource parsed = TransitSource.valueOf(text.toUpperCase(Locale.ROOT));
            return parsed.isOperationalFeed() ? parsed : null;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static AnomalySeverity parseStrictSeverity(Object raw) {
        String text = trimToNull(raw);
        if (text == null) {
            return null;
        }
        try {
            return AnomalySeverity.valueOf(text.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static Integer parseOptionalPositiveInt(Object raw, String fieldName) {
        String text = trimToNull(raw);
        if (text == null) {
            return null;
        }
        Integer parsed = parseStrictInt(raw);
        if (parsed == null || parsed < 1) {
            throw new IllegalArgumentException(fieldName + " must be a positive integer");
        }
        return parsed;
    }

    private static Integer parseStrictInt(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Integer i) {
            return i;
        }
        if (raw instanceof Long l) {
            return (l >= Integer.MIN_VALUE && l <= Integer.MAX_VALUE) ? l.intValue() : null;
        }
        if (raw instanceof Number n) {
            double d = n.doubleValue();
            if (!Double.isFinite(d) || d != Math.rint(d)) {
                return null;
            }
            return (d >= Integer.MIN_VALUE && d <= Integer.MAX_VALUE) ? (int) d : null;
        }
        String text = trimToNull(raw);
        if (text == null) {
            return null;
        }
        try {
            return Integer.parseInt(text);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static boolean parseBooleanOrDefault(Object raw, boolean fallback) {
        if (raw instanceof Boolean b) {
            return b;
        }
        String text = trimToNull(raw);
        if (text == null) {
            return fallback;
        }
        if ("true".equalsIgnoreCase(text)) {
            return true;
        }
        if ("false".equalsIgnoreCase(text)) {
            return false;
        }
        return fallback;
    }

    private static List<String> parseJobIds(Object raw) {
        Set<String> ids = new LinkedHashSet<>();
        if (raw instanceof List<?> list) {
            for (Object item : list) {
                String trimmed = trimToNull(item);
                if (trimmed != null) {
                    ids.add(trimmed);
                }
            }
            return new ArrayList<>(ids);
        }
        String text = trimToNull(raw);
        if (text == null) {
            return List.of();
        }
        for (String part : text.split(",")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) {
                ids.add(trimmed);
            }
        }
        return new ArrayList<>(ids);
    }

    private static TransitSource inferSingleSource(List<FailedJobDto> jobs) {
        Set<TransitSource> sources = jobs.stream()
                .map(FailedJobDto::source)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return sources.size() == 1 ? sources.iterator().next() : null;
    }

    private static String inferSingleRouteId(List<FailedJobDto> jobs) {
        Set<String> routes = jobs.stream()
                .map(FailedJobDto::routeId)
                .map(TransitOperationsMcpTools::trimToNull)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return routes.size() == 1 ? routes.iterator().next() : null;
    }

    private static String trimToNull(Object raw) {
        if (raw == null) {
            return null;
        }
        String s = String.valueOf(raw).trim();
        return s.isEmpty() ? null : s;
    }
}
