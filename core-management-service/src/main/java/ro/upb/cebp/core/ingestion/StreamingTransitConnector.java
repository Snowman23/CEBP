package ro.upb.cebp.core.ingestion;

/**
 * Streaming-based transit connector (e.g. MQTT, WebSocket) with connection lifecycle and rate limiting.
 */
public interface StreamingTransitConnector extends TransitConnector {
    void maintainConnection();

    @Override
    default boolean supportsRateLimit() {
        return true;
    }
}
