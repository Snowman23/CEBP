package ro.upb.cebp.common.enums;

import java.util.Arrays;
import java.util.List;

/**
 * Supported public transit data sources on an equal footing, plus synthetic simulation.
 * Additional transit networks can be appended here and wired via a Spring {@code TransitConnector} bean.
 */
public enum TransitSource {
    /** Transport for NSW Open Data (Sydney, Australia) */
    TFNSW,
    /** Transport for London Unified API (London, UK) */
    TFL,
    /** Helsinki Regional Transport High-Frequency Positioning MQTT (Helsinki, Finland) */
    HSL,
    /** Metropolitan Transportation Authority GTFS-RT (New York City, USA) */
    MTA,
    /** Synthetic burst / replay simulator for dynamic scaling & fault tolerance testing */
    SIMULATOR;

    public boolean isOperationalFeed() {
        return this != SIMULATOR;
    }

    public static List<TransitSource> operationalSources() {
        return Arrays.stream(values()).filter(TransitSource::isOperationalFeed).toList();
    }
}
