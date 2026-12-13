package ro.upb.cebp.mcpagent.client;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import ro.upb.cebp.common.dto.CreateProposalRequest;
import ro.upb.cebp.common.dto.FailedJobDto;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.dto.RouteAnalyticsSummaryDto;
import ro.upb.cebp.common.dto.TransitAnomalyDto;
import ro.upb.cebp.common.dto.WorkerClusterStatusDto;
import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * Typed HTTP client calling Core Management (:8081), Worker Manager (:8082),
 * and Analytics Results (:8083), with explicit opt-in offline read fallback and
 * strict SSOT write enforcement on Core proposals.
 */
@Component
public class UpstreamPlatformClient {

    public record ReadResult<T>(T value, boolean fromFallback) {
    }

    private static final Logger log = LoggerFactory.getLogger(UpstreamPlatformClient.class);

    private final RestClient restClient;
    private final McpAgentProperties properties;

    public UpstreamPlatformClient(
            @Qualifier("internalRestClient") RestClient restClient,
            McpAgentProperties properties
    ) {
        this.restClient = restClient;
        this.properties = properties;
    }

    public List<TransitAnomalyDto> fetchAnomalies(
            TransitSource source,
            AnomalySeverity severity,
            Integer sinceMinutes
    ) {
        return fetchAnomaliesWithMeta(source, severity, sinceMinutes).value();
    }

    public ReadResult<List<TransitAnomalyDto>> fetchAnomaliesWithMeta(
            TransitSource source,
            AnomalySeverity severity,
            Integer sinceMinutes
    ) {
        UriComponentsBuilder uri = UriComponentsBuilder
                .fromUriString(properties.services().analyticsResultsUrl() + "/api/v1/analytics/anomalies");
        if (source != null) {
            uri.queryParam("source", source.name());
        }
        if (severity != null) {
            uri.queryParam("severity", severity.name());
        }
        String url = uri.toUriString();
        try {
            List<TransitAnomalyDto> response = restClient.get()
                    .uri(url)
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            List<TransitAnomalyDto> items = response != null ? response : List.of();
            return new ReadResult<>(filterAnomaliesByWindow(items, source, severity, sinceMinutes), false);
        } catch (Exception ex) {
            log.warn("Analytics Results (/anomalies) unreachable at {}: {}",
                    properties.services().analyticsResultsUrl(), ex.getMessage());
            if (!properties.mcp().offlineFallbackEnabled()) {
                throw new IllegalStateException("Analytics Results (/api/v1/analytics/anomalies) is unreachable at "
                        + url + ": " + ex.getMessage(), ex);
            }
            return new ReadResult<>(
                    filterAnomaliesByWindow(offlineFallbackAnomalies(), source, severity, sinceMinutes),
                    true
            );
        }
    }

    public List<RouteAnalyticsSummaryDto> fetchRoutes(TransitSource source) {
        return fetchRoutesWithMeta(source).value();
    }

    public ReadResult<List<RouteAnalyticsSummaryDto>> fetchRoutesWithMeta(TransitSource source) {
        UriComponentsBuilder uri = UriComponentsBuilder
                .fromUriString(properties.services().analyticsResultsUrl() + "/api/v1/analytics/routes");
        if (source != null) {
            uri.queryParam("source", source.name());
        }
        String url = uri.toUriString();
        try {
            List<RouteAnalyticsSummaryDto> response = restClient.get()
                    .uri(url)
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            List<RouteAnalyticsSummaryDto> items = response != null ? response : List.of();
            List<RouteAnalyticsSummaryDto> filtered = items.stream()
                    .filter(r -> source == null || r.source() == source)
                    .toList();
            return new ReadResult<>(filtered, false);
        } catch (Exception ex) {
            log.warn("Analytics Results (/routes) unreachable at {}: {}",
                    properties.services().analyticsResultsUrl(), ex.getMessage());
            if (!properties.mcp().offlineFallbackEnabled()) {
                throw new IllegalStateException("Analytics Results (/api/v1/analytics/routes) is unreachable at "
                        + url + ": " + ex.getMessage(), ex);
            }
            List<RouteAnalyticsSummaryDto> filtered = offlineFallbackRoutes().stream()
                    .filter(r -> source == null || r.source() == source)
                    .toList();
            return new ReadResult<>(filtered, true);
        }
    }

    public WorkerClusterStatusDto fetchWorkerClusterStatus() {
        return fetchWorkerClusterStatusWithMeta().value();
    }

    public ReadResult<WorkerClusterStatusDto> fetchWorkerClusterStatusWithMeta() {
        String url = properties.services().workerManagerUrl() + "/api/v1/workers/status";
        try {
            WorkerClusterStatusDto dto = restClient.get()
                    .uri(url)
                    .retrieve()
                    .body(WorkerClusterStatusDto.class);
            if (dto != null) {
                return new ReadResult<>(dto, false);
            }
            throw new IllegalStateException("Worker Manager returned empty response for GET /api/v1/workers/status");
        } catch (Exception ex) {
            log.warn("Worker Manager (/workers/status) unreachable at {}: {}",
                    properties.services().workerManagerUrl(), ex.getMessage());
            if (!properties.mcp().offlineFallbackEnabled()) {
                throw new IllegalStateException("Worker Manager (/api/v1/workers/status) is unreachable at "
                        + url + ": " + ex.getMessage(), ex);
            }
            Instant now = Instant.now();
            WorkerClusterStatusDto fallback = new WorkerClusterStatusDto(
                    2, 0, 8, 26, 0, 2.4, 68.0, 142.0, 215.0, true,
                    "Standalone mock cluster status (Worker Manager offline)",
                    now,
                    List.of(
                            new WorkerClusterStatusDto.WorkerNodeDto(
                                    "worker-1", WorkerStatus.ACTIVE, null, 14, 0, now),
                            new WorkerClusterStatusDto.WorkerNodeDto(
                                    "worker-2", WorkerStatus.ACTIVE, null, 12, 0, now)
                    )
            );
            return new ReadResult<>(fallback, true);
        }
    }

    public List<FailedJobDto> fetchFailedJobs(Integer sinceMinutes, boolean includeReplayed) {
        return fetchFailedJobsWithMeta(sinceMinutes, includeReplayed).value();
    }

    public ReadResult<List<FailedJobDto>> fetchFailedJobsWithMeta(Integer sinceMinutes, boolean includeReplayed) {
        String url = properties.services().workerManagerUrl() + "/api/v1/jobs/failed";
        try {
            List<FailedJobDto> response = restClient.get()
                    .uri(url)
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            List<FailedJobDto> items = response != null ? response : List.of();
            Instant cutoff = (sinceMinutes != null && sinceMinutes > 0)
                    ? Instant.now().minus(Duration.ofMinutes(sinceMinutes))
                    : null;
            List<FailedJobDto> filtered = items.stream()
                    .filter(job -> includeReplayed || !job.replayed())
                    .filter(job -> cutoff == null
                            || (job.failedAt() != null && !job.failedAt().isBefore(cutoff)))
                    .toList();
            return new ReadResult<>(filtered, false);
        } catch (Exception ex) {
            log.warn("Worker Manager (/jobs/failed) unreachable at {}: {}",
                    properties.services().workerManagerUrl(), ex.getMessage());
            if (!properties.mcp().offlineFallbackEnabled()) {
                throw new IllegalStateException("Worker Manager (/api/v1/jobs/failed) is unreachable at "
                        + url + ": " + ex.getMessage(), ex);
            }
            return new ReadResult<>(List.of(), true);
        }
    }

    public List<OperationalProposalDto> fetchProposals() {
        return fetchProposalsWithMeta().value();
    }

    public ReadResult<List<OperationalProposalDto>> fetchProposalsWithMeta() {
        String url = properties.services().coreManagementUrl() + "/api/v1/proposals";
        try {
            List<OperationalProposalDto> response = restClient.get()
                    .uri(url)
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            return new ReadResult<>(response != null ? response : List.of(), false);
        } catch (Exception ex) {
            log.warn("Core Management (/proposals) unreachable at {}: {}",
                    properties.services().coreManagementUrl(), ex.getMessage());
            if (!properties.mcp().offlineFallbackEnabled()) {
                throw new IllegalStateException("Core Management (/api/v1/proposals) is unreachable at "
                        + url + ": " + ex.getMessage(), ex);
            }
            return new ReadResult<>(List.of(), true);
        }
    }

    public OperationalProposalDto submitProposal(CreateProposalRequest request) {
        String url = properties.services().coreManagementUrl() + "/api/v1/proposals";
        try {
            OperationalProposalDto created = restClient.post()
                    .uri(url)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(request)
                    .retrieve()
                    .body(OperationalProposalDto.class);
            if (created != null) {
                return created;
            }
            throw new IllegalStateException("Core Management returned empty response for POST /api/v1/proposals");
        } catch (HttpClientErrorException ex) {
            String body = ex.getResponseBodyAsString();
            String detail = body != null && !body.isBlank() ? body : ex.getMessage();
            throw new IllegalArgumentException(
                    "Core Management rejected proposal (" + ex.getStatusCode() + "): " + detail, ex);
        } catch (HttpServerErrorException ex) {
            String body = ex.getResponseBodyAsString();
            String detail = body != null && !body.isBlank() ? body : ex.getMessage();
            throw new IllegalStateException(
                    "Core Management (POST /api/v1/proposals) returned server error (" + ex.getStatusCode() + "): " + detail,
                    ex
            );
        } catch (Exception ex) {
            log.warn("Core Management (POST /proposals) unreachable at {}: {}",
                    properties.services().coreManagementUrl(), ex.getMessage());
            throw new IllegalStateException(
                    "Core Management (POST /api/v1/proposals) failed or is unreachable at " + url + ": " + ex.getMessage(),
                    ex
            );
        }
    }

    private static List<TransitAnomalyDto> filterAnomaliesByWindow(
            List<TransitAnomalyDto> anomalies,
            TransitSource source,
            AnomalySeverity severity,
            Integer sinceMinutes
    ) {
        Instant cutoff = (sinceMinutes != null && sinceMinutes > 0)
                ? Instant.now().minus(Duration.ofMinutes(sinceMinutes))
                : null;
        return anomalies.stream()
                .filter(a -> source == null || a.source() == source)
                .filter(a -> severity == null || a.severity() == severity)
                .filter(a -> cutoff == null
                        || (a.detectedAt() != null && !a.detectedAt().isBefore(cutoff)))
                .toList();
    }

    private static List<TransitAnomalyDto> offlineFallbackAnomalies() {
        return SampleTransitFixtures.sampleAnalyticalResults("worker-1").stream()
                .flatMap(res -> res.anomalies().stream().map(det -> new TransitAnomalyDto(
                        det.anomalyId(),
                        res.source(),
                        res.routeId(),
                        res.routeName(),
                        det.anomalyType(),
                        det.severity(),
                        det.vehicleId(),
                        det.stopName(),
                        det.description(),
                        det.metricValue(),
                        det.detectedAt()
                )))
                .toList();
    }

    private static List<RouteAnalyticsSummaryDto> offlineFallbackRoutes() {
        return SampleTransitFixtures.sampleAnalyticalResults("worker-1").stream()
                .map(UpstreamPlatformClient::toRouteSummary)
                .toList();
    }

    private static RouteAnalyticsSummaryDto toRouteSummary(AnalyticalResultMessage res) {
        String health = res.averageDelaySeconds() > 300 ? "CRITICAL_DELAY"
                : (res.averageDelaySeconds() > 150 ? "MODERATE_DELAY" : "HEALTHY");
        return new RouteAnalyticsSummaryDto(
                res.source(),
                res.transportMode(),
                res.routeId(),
                res.routeName(),
                res.sampleSize(),
                res.averageDelaySeconds(),
                res.p95DelaySeconds(),
                res.maxDelaySeconds(),
                res.onTimePercentage(),
                res.bunchedVehiclePairsCount(),
                res.stalledOrAnomalyVehiclesCount(),
                res.averageSpeedMps(),
                health,
                res.analyzedAt()
        );
    }
}
