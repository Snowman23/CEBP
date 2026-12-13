package ro.upb.cebp.core.ingestion;

import ro.upb.cebp.common.enums.TransitSource;

/**
 * Service Provider Interface (SPI) for all pluggable public transit ingestion connectors.
 * Any Spring bean implementing this interface is automatically discovered by {@code SourceService}.
 */
public interface TransitConnector {
    TransitSource source();

    String displayName();

    String endpointSummary();

    String protocol();

    default boolean enabledByDefault() {
        return true;
    }

    default boolean supportsManualPoll() {
        return false;
    }

    default boolean supportsRateLimit() {
        return false;
    }

    default Long droppedMessages() {
        return null;
    }
}
