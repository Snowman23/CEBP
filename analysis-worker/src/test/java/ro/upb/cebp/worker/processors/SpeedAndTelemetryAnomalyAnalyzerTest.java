package ro.upb.cebp.worker.processors;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.worker.processors.SpeedAndTelemetryAnomalyAnalyzer.SpeedAnalysisResult;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Covers the average speed and the preserved placeholder: stalled count is 1 when the average is below 2.0 m/s. */
class SpeedAndTelemetryAnomalyAnalyzerTest {

    private static final double EPS = 1e-9;

    private final SpeedAndTelemetryAnomalyAnalyzer analyzer = new SpeedAndTelemetryAnomalyAnalyzer();

    @Test
    void calculatesAverageSpeedForNormalInput() {
        SpeedAnalysisResult result = analyze(event("veh-1", 10.0), event("veh-2", 14.0), event("veh-3", 6.0));

        assertEquals(3, result.sampleSize());
        assertEquals(10.0, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void flagsBatchWhenAverageSpeedIsBelowThreshold() {
        SpeedAnalysisResult result = analyze(event("veh-1", 0.5), event("veh-2", 1.5));

        assertEquals(1.0, result.averageSpeedMps(), EPS);
        assertEquals(1, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void thresholdIsExclusiveAt2MetersPerSecond() {
        assertEquals(2.0, SpeedAndTelemetryAnomalyAnalyzer.STALLED_AVERAGE_SPEED_THRESHOLD_MPS, EPS);

        assertEquals(0, analyze(event("veh-1", 2.0)).stalledOrAnomalyVehiclesCount());
        assertEquals(1, analyze(event("veh-1", 1.99)).stalledOrAnomalyVehiclesCount());
        assertEquals(0, analyze(event("veh-1", 1.0), event("veh-2", 3.0)).stalledOrAnomalyVehiclesCount());
    }

    @Test
    void stalledCountIsNeverMoreThanOneEvenWhenManyVehiclesAreStopped() {
        assertEquals(1, analyze(event("a", 0.0), event("b", 0.0), event("c", 0.0)).stalledOrAnomalyVehiclesCount());
    }

    @Test
    void emptyAndNullInputsReturnZeroedResult() {
        assertEmpty(analyzer.analyze(List.of()));
        assertEmpty(analyzer.analyze(null));
    }

    @Test
    void nullEventsAreIgnored() {
        List<NormalizedTransitEvent> events = new ArrayList<>(List.of(event("veh-1", 10.0)));
        events.add(null);

        SpeedAnalysisResult result = analyzer.analyze(events);

        assertEquals(1, result.sampleSize());
        assertEquals(10.0, result.averageSpeedMps(), EPS);
    }

    @Test
    void missingVehicleIdentifiersDoNotAffectTheResult() {
        SpeedAnalysisResult result = analyze(event(null, 8.0), event(null, 4.0));

        assertEquals(6.0, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void missingSpeedCountsAsZeroAndStaysInTheSample() {
        SpeedAnalysisResult result = analyze(event("veh-1", 10.0), event("veh-2", null));

        assertEquals(2, result.sampleSize());
        assertEquals(5.0, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void batchWithoutAnySpeedDataIsReportedAsStalledLikeBefore() {
        SpeedAnalysisResult result = analyze(event("veh-1", null), event("veh-2", null));

        assertEquals(0.0, result.averageSpeedMps(), EPS);
        assertEquals(1, result.stalledOrAnomalyVehiclesCount());
    }

    @Test
    void nonFiniteSpeedsAreTreatedAsMissing() {
        SpeedAnalysisResult result = analyze(
                event("veh-1", Double.NaN), event("veh-2", Double.POSITIVE_INFINITY), event("veh-3", 9.0));

        assertTrue(Double.isFinite(result.averageSpeedMps()));
        assertEquals(3.0, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());
    }

    private SpeedAnalysisResult analyze(NormalizedTransitEvent... events) {
        return analyzer.analyze(Arrays.asList(events));
    }

    private static void assertEmpty(SpeedAnalysisResult result) {
        assertEquals(0, result.sampleSize());
        assertEquals(0.0, result.averageSpeedMps(), EPS);
        assertEquals(0, result.stalledOrAnomalyVehiclesCount());
    }

    private static NormalizedTransitEvent event(String vehicleId, Double speedMps) {
        return new NormalizedTransitEvent(
                "evt", TransitSource.SIMULATOR, Instant.now(), Instant.now(), TransportMode.BUS,
                "agency", "T1", "T1 Route", "1", vehicleId, "stop", "Central",
                null, null, speedMps, null, null, null, null, null, null);
    }
}
