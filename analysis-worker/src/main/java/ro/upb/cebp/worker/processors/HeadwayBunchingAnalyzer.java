package ro.upb.cebp.worker.processors;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.util.List;
import java.util.Objects;

/**
 * Reports vehicle bunching for a batch of transit events.
 *
 * <p><b>PLACEHOLDER:</b> this does not measure real headways. It preserves the original worker behavior,
 * where one bunched pair is reported whenever the largest delay in the batch exceeds
 * {@value #PLACEHOLDER_MAX_DELAY_THRESHOLD_SECONDS} seconds, so the count is only ever 0 or 1.
 * Vehicle ids, routes, directions and timestamps are ignored. A real algorithm would group events by
 * route and direction, order each vehicle's arrival at a stop by time, and count consecutive vehicle
 * pairs whose gap is far below the scheduled headway.
 *
 * <p>Pure calculation: no Kafka, worker or lifecycle concerns.
 */
@Component
public class HeadwayBunchingAnalyzer {

    /** The batch is reported as bunched when its maximum delay is strictly greater than this value. */
    public static final int PLACEHOLDER_MAX_DELAY_THRESHOLD_SECONDS = 350;

    public record BunchingResult(int bunchedVehiclePairsCount) {
    }

    /**
     * A missing delay counts as 0 seconds and {@code null} events are ignored.
     * Null or empty input yields a count of 0.
     */
    public BunchingResult analyze(List<NormalizedTransitEvent> events) {
        if (events == null) {
            return new BunchingResult(0);
        }

        int maxDelaySeconds = events.stream()
                .filter(Objects::nonNull)
                .mapToInt(event -> event.delaySeconds() != null ? event.delaySeconds() : 0)
                .max()
                .orElse(0);

        return new BunchingResult(maxDelaySeconds > PLACEHOLDER_MAX_DELAY_THRESHOLD_SECONDS ? 1 : 0);
    }
}
