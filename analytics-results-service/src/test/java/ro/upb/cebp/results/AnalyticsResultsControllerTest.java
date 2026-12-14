package ro.upb.cebp.results;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.dto.RouteAnalyticsSummaryDto;
import ro.upb.cebp.common.dto.TransitOverviewDto;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.results.controller.AnalyticsResultsController;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

class AnalyticsResultsControllerTest {

    @Test
    void seedsAllOperationalSystemsEquallyAndComputesDynamicAverageDelayBySource() {
        AnalyticsResultsController controller = new AnalyticsResultsController();

        TransitOverviewDto initial = controller.getOverview();
        Set<String> expectedSources = TransitSource.operationalSources().stream()
                .map(Enum::name)
                .collect(Collectors.toSet());
        assertEquals(expectedSources, initial.averageDelayBySource().keySet());
        assertEquals(expectedSources.size(), controller.getRoutes(null).size());
        assertEquals(expectedSources.size(), controller.getAnomalies(null, null).size());
        assertNotEquals(95.0, initial.averageDelayBySource().get("TFL"));
        assertNotEquals(42.0, initial.averageDelayBySource().get("HSL"));

        double initialTflAvg = initial.averageDelayBySource().get("TFL");
        controller.ingestResult(new AnalyticalResultMessage(
                "res-tfl-2",
                "job-tfl-2",
                "worker-2",
                JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                TransitSource.TFL,
                TransportMode.METRO,
                "victoria",
                "Victoria Line",
                20,
                300.0,
                420.0,
                510.0,
                68.0,
                1,
                0,
                11.0,
                55L,
                Instant.now(),
                List.of()
        ));

        TransitOverviewDto updated = controller.getOverview();
        double expectedTflAvg = Math.round(((initialTflAvg + 300.0) / 2.0) * 10.0) / 10.0;
        assertEquals(expectedTflAvg, updated.averageDelayBySource().get("TFL"));

        List<RouteAnalyticsSummaryDto> tflRoutes = controller.getRoutes(TransitSource.TFL);
        assertEquals(2, tflRoutes.size());
    }
}
