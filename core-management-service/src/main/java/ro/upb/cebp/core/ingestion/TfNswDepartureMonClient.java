package ro.upb.cebp.core.ingestion;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;

import java.time.Instant;
import java.util.ArrayList;

@Component
public class TfNswDepartureMonClient implements TransitSourceConnector {
    private final TransitHttpClient http;
    private final TransitNormalizer normalizer;
    private final TfNswReplayFallback replay;
    private final String base;
    private final String key;
    private final String stops;

    public TfNswDepartureMonClient(TransitHttpClient http, TransitNormalizer normalizer, TfNswReplayFallback replay,
            @Value("${cebp.tfnsw.base-url}") String base, @Value("${cebp.tfnsw.api-key:}") String key,
            @Value("${cebp.tfnsw.stops:200060,200020,215010}") String stops) {
        this.http = http;
        this.normalizer = normalizer;
        this.replay = replay;
        this.base = base;
        this.key = key;
        this.stops = stops;
    }

    @Override
    public TransitSource source() {
        return TransitSource.TFNSW;
    }

    @Override
    public String displayName() {
        return "Transport for NSW (Sydney)";
    }

    @Override
    public String endpointSummary() {
        return "https://api.transport.nsw.gov.au/v1/tp/departure_mon";
    }

    @Override
    public String protocol() {
        return "HTTP_JSON";
    }

    @Override
    public Batch poll() {
        Instant now = Instant.now();
        if (key.isBlank()) {
            return fallback(now, null);
        }
        try {
            var events = new ArrayList<ro.upb.cebp.common.events.NormalizedTransitEvent>();
            for (String stop : stops.split(",")) {
                if (!stop.trim().matches("[0-9]+")) {
                    throw new IllegalArgumentException("Invalid configured TfNSW stop");
                }
                events.addAll(normalizer.tfnsw(http.get(base
                        + "/tp/departure_mon?outputFormat=rapidJSON&coordOutputFormat=EPSG:4326&mode=direct&type_dm=stop&name_dm="
                        + stop.trim() + "&departureMonitorMacro=true&TfNSWDM=true&version=10.2.1.42", key), now));
            }
            return new Batch(events, "LIVE", null);
        } catch (RuntimeException e) {
            // Avoid persisting exception messages that may contain request credentials.
            return fallback(now, "TfNSW live request failed (" + e.getClass().getSimpleName() + "); using replay");
        }
    }

    private Batch fallback(Instant now, String warning) {
        long slot = now.getEpochSecond() / 15;
        return new Batch(replay.batch(8, Instant.ofEpochSecond(slot * 15), "scheduled-" + slot), "MOCK_FALLBACK", warning);
    }
}
