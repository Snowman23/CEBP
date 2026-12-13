package ro.upb.cebp.workermanager;

import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.workermanager.autoscaler.WorkloadMetricsTracker;
import ro.upb.cebp.workermanager.scheduler.JobDispatcher;
import ro.upb.cebp.workermanager.scheduler.RawEventWindowBatcher;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;

class WorkloadMetricsTrackerAndBatcherTest {

    private static NormalizedTransitEvent sampleEvent(String id, String routeId) {
        return new NormalizedTransitEvent(
                id, TransitSource.TFNSW, Instant.now(), Instant.now(),
                TransportMode.TRAIN, "SydneyTrains", routeId, routeId + " Line", "1",
                "veh-" + id, "200060", "Central", -33.88, 151.20, 12.0, 90,
                60, 120, Instant.now(), "MANY_SEATS_AVAILABLE", Map.of());
    }

    @SuppressWarnings("unchecked")
    @Test
    void batcherDispatchesOnTwentyFiveEventsAndFlushesRemainder() {
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        JobDispatcher dispatcher = new JobDispatcher(kafka, metrics);
        RawEventWindowBatcher batcher = new RawEventWindowBatcher(dispatcher);

        for (int i = 0; i < 27; i++) {
            batcher.accept(sampleEvent("ev-" + i, "T1"));
        }

        // First 25 events triggered 1 batch; 2 remain buffered
        assertEquals(1, metrics.pendingJobs());
        assertEquals(1, batcher.bufferedKeyCount());

        batcher.flushWindow();
        assertEquals(2, metrics.pendingJobs());
        assertEquals(0, batcher.bufferedKeyCount());
    }

    @SuppressWarnings("unchecked")
    @Test
    void batcherRemovesEmptyKeysAfterSizeDispatchAndFlush() {
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        JobDispatcher dispatcher = new JobDispatcher(kafka, metrics);
        RawEventWindowBatcher batcher = new RawEventWindowBatcher(dispatcher);

        for (int i = 0; i < 25; i++) {
            batcher.accept(sampleEvent("exact-" + i, "T1"));
        }
        assertEquals(1, metrics.pendingJobs());
        assertEquals(0, batcher.bufferedKeyCount());

        batcher.accept(sampleEvent("rem-1", "T2"));
        batcher.accept(sampleEvent("rem-2", "T3"));
        assertEquals(2, batcher.bufferedKeyCount());

        batcher.flushWindow();
        assertEquals(3, metrics.pendingJobs());
        assertEquals(0, batcher.bufferedKeyCount());
    }

    @Test
    void metricsTracksPendingAndLatencyPercentiles() {
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker();
        long[] durations = {10, 20, 30, 40, 50, 60, 70, 80, 90, 100};
        for (int i = 0; i < durations.length; i++) {
            String id = "job-" + i;
            metrics.jobDispatched(id);
            metrics.jobCompleted(id, durations[i]);
        }

        assertEquals(0, metrics.pendingJobs());
        assertEquals(10, metrics.completedTotal());
        assertEquals(50.0, metrics.percentile(50));
        assertEquals(100.0, metrics.percentile(95));
        assertEquals(100.0, metrics.percentile(99));
    }

    @Test
    void latencySamplesExpireAfterFiveMinutes() {
        MutableClock clock = new MutableClock(Instant.parse("2026-01-01T10:00:00Z"));
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker(clock);

        metrics.jobDispatched("job-spike");
        metrics.jobCompleted("job-spike", 4000L);
        assertEquals(4000.0, metrics.percentile(95));

        clock.advance(Duration.ofMinutes(4));
        metrics.jobDispatched("job-normal");
        metrics.jobCompleted("job-normal", 120L);
        assertEquals(4000.0, metrics.percentile(95));

        // 5m 1s after spike: spike evicted, normal sample (1m 1s old) remains
        clock.advance(Duration.ofMinutes(1).plusSeconds(1));
        assertEquals(120.0, metrics.percentile(95));

        // 5m 1s after normal sample: all samples evicted
        clock.advance(Duration.ofMinutes(4));
        assertEquals(0.0, metrics.percentile(95));
    }

    @Test
    void slidingThroughputStaysSmoothAcrossTenSecondBoundary() {
        MutableClock clock = new MutableClock(Instant.parse("2026-01-01T10:00:00Z"));
        WorkloadMetricsTracker metrics = new WorkloadMetricsTracker(clock);

        // Steady load: 1 completion every second across the 10-second boundary
        for (int sec = 1; sec <= 15; sec++) {
            clock.advance(Duration.ofSeconds(1));
            String id = "job-" + sec;
            metrics.jobDispatched(id);
            metrics.jobCompleted(id, 40L);
            if (sec >= 10) {
                assertEquals(1.0, metrics.throughputJobsPerSecond(), 0.001);
                // Consecutive read at boundary must never drop to 0.0
                assertEquals(1.0, metrics.throughputJobsPerSecond(), 0.001);
            }
        }

        // After >10s of complete idleness, sliding throughput decays back to 0.0
        clock.advance(Duration.ofSeconds(11));
        assertEquals(0.0, metrics.throughputJobsPerSecond(), 0.001);
    }

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        private MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        private void advance(Duration duration) {
            current.updateAndGet(t -> t.plus(duration));
        }

        @Override
        public ZoneId getZone() { return ZoneOffset.UTC; }

        @Override
        public Clock withZone(ZoneId zone) { return this; }

        @Override
        public Instant instant() { return current.get(); }
    }
}
