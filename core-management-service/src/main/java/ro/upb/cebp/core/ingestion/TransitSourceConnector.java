package ro.upb.cebp.core.ingestion;

import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.util.List;

/**
 * Polling-based transit connector (e.g. HTTP JSON or HTTP GTFS-RT).
 */
public interface TransitSourceConnector extends TransitConnector {
    @Override
    default boolean supportsManualPoll() {
        return true;
    }

    Batch poll();

    record Batch(List<NormalizedTransitEvent> events, String mode, String warning) {}
}
