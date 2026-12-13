package ro.upb.cebp.worker.processors;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.util.List;
import java.util.Objects;

/**
 * Computes delay and punctuality metrics for a batch of transit events.
 * Pure calculation: no Kafka, worker or lifecycle concerns.
 */
@Component
public class DelayAndPunctualityAnalyzer {

    /** A vehicle is on time when its delay is at most this many seconds (inclusive). */
    public static final int ON_TIME_THRESHOLD_SECONDS = 180;

    private static final int P95_PERCENT = 95;

    /** Unrounded metrics; an empty input yields sampleSize 0 and all other metrics 0.0. */
    public record DelayAndPunctualityResult(
            int sampleSize,
            double averageDelaySeconds,
            double p95DelaySeconds,
            double maxDelaySeconds,
            double onTimePercentage
    ) {
        static DelayAndPunctualityResult empty() {
            return new DelayAndPunctualityResult(0, 0.0, 0.0, 0.0, 0.0);
        }
    }

    /**
     * Analyzes the events. A missing delay value ({@code null}) counts as 0 seconds and still
     * counts toward the sample size; {@code null} events are ignored. P95 uses the nearest-rank method.
     */
    public DelayAndPunctualityResult analyze(List<NormalizedTransitEvent> events) {
        if (events == null) {
            return DelayAndPunctualityResult.empty();
        }

        int[] delays = events.stream()
                .filter(Objects::nonNull)
                .mapToInt(event -> event.delaySeconds() != null ? event.delaySeconds() : 0)
                .sorted()
                .toArray();
        int count = delays.length;
        if (count == 0) {
            return DelayAndPunctualityResult.empty();
        }

        long sum = 0;
        long onTimeCount = 0;
        for (int delay : delays) {
            sum += delay;
            if (delay <= ON_TIME_THRESHOLD_SECONDS) {
                onTimeCount++;
            }
        }

        int p95Rank = (P95_PERCENT * count + 99) / 100; // ceil(0.95 * count) using integer math
        return new DelayAndPunctualityResult(
                count,
                (double) sum / count,
                delays[p95Rank - 1],
                delays[count - 1],
                (onTimeCount * 100.0) / count
        );
    }
}
