package ro.upb.cebp.worker.processors;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Covers the preserved placeholder: one bunched pair is reported when the maximum delay exceeds 350 s. */
class HeadwayBunchingAnalyzerTest {

    private final HeadwayBunchingAnalyzer analyzer = new HeadwayBunchingAnalyzer();

    @Test
    void reportsBunchingWhenMaximumDelayExceedsThreshold() {
        assertEquals(1, count(event("veh-1", "T1", 60), event("veh-2", "T1", 400)));
    }

    @Test
    void reportsNoBunchingWhenAllDelaysAreSmall() {
        assertEquals(0, count(event("veh-1", "T1", 60), event("veh-2", "T1", 120)));
    }

    @Test
    void thresholdIsExclusiveAt350Seconds() {
        assertEquals(350, HeadwayBunchingAnalyzer.PLACEHOLDER_MAX_DELAY_THRESHOLD_SECONDS);

        assertEquals(0, count(event("veh-1", "T1", 350)));
        assertEquals(1, count(event("veh-1", "T1", 351)));
    }

    @Test
    void countIsNeverMoreThanOneEvenWhenManyVehiclesAreLate() {
        assertEquals(1, count(event("veh-1", "T1", 500), event("veh-2", "T1", 600), event("veh-3", "T1", 700)));
    }

    @Test
    void emptyAndNullInputsReportNoBunching() {
        assertEquals(0, analyzer.analyze(List.of()).bunchedVehiclePairsCount());
        assertEquals(0, analyzer.analyze(null).bunchedVehiclePairsCount());
    }

    @Test
    void missingVehicleRouteAndTimestampDoNotAffectTheResult() {
        NormalizedTransitEvent anonymous = new NormalizedTransitEvent(
                null, TransitSource.SIMULATOR, null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, 400, null, null, null, null);

        assertEquals(1, count(anonymous));
    }

    @Test
    void missingDelaysCountAsZeroAndNeverTriggerBunching() {
        assertEquals(0, count(event("veh-1", "T1", null), event("veh-2", "T1", null)));
    }

    @Test
    void nullEventsAreIgnored() {
        List<NormalizedTransitEvent> events = new ArrayList<>(List.of(event("veh-1", "T1", 400)));
        events.add(null);

        assertEquals(1, analyzer.analyze(events).bunchedVehiclePairsCount());
    }

    @Test
    void multipleRoutesAreTreatedAsOneBatch() {
        assertEquals(1, count(event("veh-1", "T1", 10), event("veh-2", "T2", 360), event("veh-3", "T3", 20)));
        assertEquals(0, count(event("veh-1", "T1", 10), event("veh-2", "T2", 20)));
    }

    private int count(NormalizedTransitEvent... events) {
        return analyzer.analyze(Arrays.asList(events)).bunchedVehiclePairsCount();
    }

    private static NormalizedTransitEvent event(String vehicleId, String routeId, Integer delaySeconds) {
        return new NormalizedTransitEvent(
                "evt", TransitSource.SIMULATOR, Instant.now(), Instant.now(), TransportMode.BUS,
                "agency", routeId, routeId + " Route", "1", vehicleId, "stop", "Central",
                null, null, null, null, delaySeconds, null, null, null, null);
    }
}
