package ro.upb.cebp.core.ingestion;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;

@Component
public class TflStopArrivalsConnector implements TransitSourceConnector {
    private final TransitHttpClient http;
    private final TransitNormalizer normalizer;
    private final TransitSeedReplayGenerator replay;
    private final String base;
    private final String stops;
    private final String appKey;

    public TflStopArrivalsConnector(TransitHttpClient http, TransitNormalizer normalizer,
            String base, String stops) {
        this(http, normalizer, new TransitSeedReplayGenerator(), base, stops, "");
    }

    @Autowired
    public TflStopArrivalsConnector(TransitHttpClient http, TransitNormalizer normalizer,
            TransitSeedReplayGenerator replay,
            @Value("${cebp.tfl.base-url}") String base,
            @Value("${cebp.tfl.stops:940GZZLUOXC,940GZZLUVIC,490000015K}") String stops,
            @Value("${cebp.tfl.app-key:}") String appKey) {
        this.http = http;
        this.normalizer = normalizer;
        this.replay = replay;
        this.base = base;
        this.stops = stops;
        this.appKey = appKey != null ? appKey : "";
    }

    @Override
    public TransitSource source() {
        return TransitSource.TFL;
    }

    @Override
    public String displayName() {
        return "Transport for London (London)";
    }

    @Override
    public String endpointSummary() {
        return "https://api.tfl.gov.uk/StopPoint/{id}/Arrivals";
    }

    @Override
    public String protocol() {
        return "HTTP_JSON";
    }

    @Override
    public Batch poll() {
        Instant now = Instant.now();
        try {
            var events = new ArrayList<NormalizedTransitEvent>();
            String query = appKey.isBlank()
                    ? ""
                    : "?app_key=" + URLEncoder.encode(appKey.trim(), StandardCharsets.UTF_8);
            for (String stop : stops.split(",")) {
                if (!stop.trim().matches("[a-zA-Z0-9]+")) {
                    throw new IllegalArgumentException("Invalid TfL stop");
                }
                events.addAll(normalizer.tfl(
                        http.get(base + "/StopPoint/" + stop.trim() + "/Arrivals" + query, null), now));
            }
            return new Batch(events, "LIVE", null);
        } catch (RuntimeException e) {
            // Avoid persisting exception messages that may contain request credentials.
            long slot = now.getEpochSecond() / 15;
            return new Batch(replay.batch(TransitSource.TFL, 8, Instant.ofEpochSecond(slot * 15), "scheduled-" + slot),
                    "MOCK_FALLBACK",
                    "TfL live request failed (" + e.getClass().getSimpleName() + "); using replay");
        }
    }
}
