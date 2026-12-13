package ro.upb.cebp.worker.processors;

import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.worker.processors.DelayAndPunctualityAnalyzer.DelayAndPunctualityResult;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class DelayAndPunctualityAnalyzerTest {

    private static final double EPS = 1e-9;

    private final DelayAndPunctualityAnalyzer analyzer = new DelayAndPunctualityAnalyzer();

    @Test
    void calculatesMetricsForNormalDelays() {
        DelayAndPunctualityResult result = analyzer.analyze(events(60, 120, 240, 400));

        assertEquals(4, result.sampleSize());
        assertEquals(205.0, result.averageDelaySeconds(), EPS);
        assertEquals(400.0, result.maxDelaySeconds(), EPS);
        assertEquals(400.0, result.p95DelaySeconds(), EPS);
        assertEquals(50.0, result.onTimePercentage(), EPS);
    }

    @Test
    void handlesPositiveAndNegativeDelays() {
        DelayAndPunctualityResult result = analyzer.analyze(events(-60, 30, 90, -30));

        assertEquals(7.5, result.averageDelaySeconds(), EPS);
        assertEquals(90.0, result.maxDelaySeconds(), EPS);
        assertEquals(100.0, result.onTimePercentage(), EPS);
    }

    @Test
    void maximumCanBeNegativeWhenAllVehiclesAreEarly() {
        DelayAndPunctualityResult result = analyzer.analyze(events(-120, -30, -60));

        assertEquals(-30.0, result.maxDelaySeconds(), EPS);
        assertEquals(-30.0, result.p95DelaySeconds(), EPS);
        assertEquals(-70.0, result.averageDelaySeconds(), EPS);
    }

    @Test
    void onTimeThresholdIsInclusiveAt180Seconds() {
        assertEquals(180, DelayAndPunctualityAnalyzer.ON_TIME_THRESHOLD_SECONDS);

        assertEquals(100.0, analyzer.analyze(events(180)).onTimePercentage(), EPS);
        assertEquals(0.0, analyzer.analyze(events(181)).onTimePercentage(), EPS);
        assertEquals(50.0, analyzer.analyze(events(180, 181)).onTimePercentage(), EPS);
    }

    @Test
    void p95UsesNearestRankOnSortedDelays() {
        // 1..20 -> rank ceil(0.95 * 20) = 19 -> 19
        int[] twenty = IntStream.rangeClosed(1, 20).toArray();
        assertEquals(19.0, analyzer.analyze(events(twenty)).p95DelaySeconds(), EPS);

        // 1..100 -> rank 95 -> 95, independent of input order
        int[] hundred = IntStream.rangeClosed(1, 100).map(i -> 101 - i).toArray();
        DelayAndPunctualityResult result = analyzer.analyze(events(hundred));
        assertEquals(95.0, result.p95DelaySeconds(), EPS);
        assertEquals(100.0, result.maxDelaySeconds(), EPS);

        // 21 values -> rank ceil(19.95) = 20
        int[] twentyOne = IntStream.rangeClosed(1, 21).toArray();
        assertEquals(20.0, analyzer.analyze(events(twentyOne)).p95DelaySeconds(), EPS);
    }

    @Test
    void singleEventIsItsOwnP95AndMax() {
        DelayAndPunctualityResult result = analyzer.analyze(events(250));

        assertEquals(1, result.sampleSize());
        assertEquals(250.0, result.p95DelaySeconds(), EPS);
        assertEquals(250.0, result.maxDelaySeconds(), EPS);
    }

    @Test
    void emptyAndNullInputsReturnZeroedMetrics() {
        assertAllZero(analyzer.analyze(List.of()));
        assertAllZero(analyzer.analyze(null));
    }

    @Test
    void missingDelaysCountAsZeroAndStayInTheSample() {
        List<NormalizedTransitEvent> events = new ArrayList<>(events(300));
        events.add(eventWithDelay(null));

        DelayAndPunctualityResult result = analyzer.analyze(events);

        assertEquals(2, result.sampleSize());
        assertEquals(150.0, result.averageDelaySeconds(), EPS);
        assertEquals(300.0, result.maxDelaySeconds(), EPS);
        assertEquals(50.0, result.onTimePercentage(), EPS);
    }

    @Test
    void allMissingDelaysGiveFiniteZeroDelayAndFullPunctuality() {
        DelayAndPunctualityResult result = analyzer.analyze(
                Arrays.asList(eventWithDelay(null), eventWithDelay(null)));

        assertEquals(2, result.sampleSize());
        assertEquals(0.0, result.averageDelaySeconds(), EPS);
        assertEquals(0.0, result.maxDelaySeconds(), EPS);
        assertEquals(100.0, result.onTimePercentage(), EPS);
    }

    @Test
    void nullEventsAreIgnored() {
        List<NormalizedTransitEvent> events = new ArrayList<>(events(100));
        events.add(null);

        assertEquals(1, analyzer.analyze(events).sampleSize());
    }

    private static void assertAllZero(DelayAndPunctualityResult result) {
        assertEquals(0, result.sampleSize());
        assertEquals(0.0, result.averageDelaySeconds(), EPS);
        assertEquals(0.0, result.p95DelaySeconds(), EPS);
        assertEquals(0.0, result.maxDelaySeconds(), EPS);
        assertEquals(0.0, result.onTimePercentage(), EPS);
        assertFalse(Double.isNaN(result.onTimePercentage()));
    }

    private static List<NormalizedTransitEvent> events(int... delays) {
        return Arrays.stream(delays).mapToObj(DelayAndPunctualityAnalyzerTest::eventWithDelay).toList();
    }

    private static NormalizedTransitEvent eventWithDelay(Integer delaySeconds) {
        return new NormalizedTransitEvent(
                "evt", TransitSource.SIMULATOR, Instant.now(), Instant.now(), TransportMode.TRAIN,
                "agency", "T1", "T1 Line", "1", "veh", "stop", "Central",
                null, null, null, null, delaySeconds, null, null, null, null);
    }
}
