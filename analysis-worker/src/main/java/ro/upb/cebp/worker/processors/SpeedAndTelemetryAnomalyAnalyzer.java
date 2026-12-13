package ro.upb.cebp.worker.processors;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.util.List;
import java.util.Objects;

/**
 * Computes the batch average speed and the stalled/anomalous vehicle count.
 *
 * <p>The average uses the real {@code speedMps} measurements from the events. The stalled count is a
 * <b>PLACEHOLDER</b> preserved from the original worker behavior: it is 1 when the batch average speed is
 * below {@value #STALLED_AVERAGE_SPEED_THRESHOLD_MPS} m/s and 0 otherwise. It does not identify individual
 * vehicles, so it can never exceed 1, and it ignores vehicle ids, positions and timestamps.
 *
 * <p>Real speed-anomaly detection would need per-vehicle speed over time (consecutive events with
 * timestamps and positions), the vehicle's mode and expected speed range, and an indication of whether
 * the vehicle is legitimately stopped (at a stop or terminal).
 *
 * <p>Pure calculation: no Kafka, worker or lifecycle concerns.
 */
@Component
public class SpeedAndTelemetryAnomalyAnalyzer {

    /** A non-empty batch is flagged when its average speed is strictly below this value. */
    public static final double STALLED_AVERAGE_SPEED_THRESHOLD_MPS = 2.0;

    /** Unrounded metrics; an empty input yields sampleSize 0, average 0.0 and no stalled vehicles. */
    public record SpeedAnalysisResult(
            int sampleSize,
            double averageSpeedMps,
            int stalledOrAnomalyVehiclesCount
    ) {
    }

    /**
     * A missing or non-finite (NaN/Infinite) speed counts as 0.0 m/s and still counts toward the sample size,
     * so batches without speed data are reported as stalled. {@code null} events are ignored.
     */
    public SpeedAnalysisResult analyze(List<NormalizedTransitEvent> events) {
        if (events == null) {
            return new SpeedAnalysisResult(0, 0.0, 0);
        }

        double[] speeds = events.stream()
                .filter(Objects::nonNull)
                .mapToDouble(event -> validSpeed(event.speedMps()))
                .toArray();
        if (speeds.length == 0) {
            return new SpeedAnalysisResult(0, 0.0, 0);
        }

        double sum = 0.0;
        for (double speed : speeds) {
            sum += speed;
        }
        double average = sum / speeds.length;

        return new SpeedAnalysisResult(
                speeds.length,
                average,
                average < STALLED_AVERAGE_SPEED_THRESHOLD_MPS ? 1 : 0
        );
    }

    private static double validSpeed(Double speedMps) {
        return speedMps != null && Double.isFinite(speedMps) ? speedMps : 0.0;
    }
}
