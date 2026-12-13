package ro.upb.cebp.core.ingestion;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.time.Instant;
import java.util.ArrayList;

@Component
public class MtaGtfsRtConnector implements TransitSourceConnector {
    private final TransitHttpClient http;
    private final TransitNormalizer normalizer;
    private final TransitSeedReplayGenerator replay;
    private final String base;
    private final String feeds;
    private final String apiKey;
    private final int maxEventsPerFeed;

    public MtaGtfsRtConnector(
            TransitHttpClient http,
            TransitNormalizer normalizer,
            TransitSeedReplayGenerator replay,
            @Value("${cebp.mta.base-url:https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds}") String base,
            @Value("${cebp.mta.feeds:nyct%2Fgtfs-ace,nyct%2Fgtfs,nyct%2Fgtfs-bdfm}") String feeds,
            @Value("${cebp.mta.api-key:}") String apiKey,
            @Value("${cebp.mta.max-events-per-feed:25}") int maxEventsPerFeed) {
        this.http = http;
        this.normalizer = normalizer;
        this.replay = replay;
        this.base = base != null && base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        this.feeds = feeds;
        this.apiKey = apiKey != null ? apiKey : "";
        this.maxEventsPerFeed = maxEventsPerFeed;
    }

    @Override
    public TransitSource source() {
        return TransitSource.MTA;
    }

    @Override
    public String displayName() {
        return "Metropolitan Transportation Authority (New York City)";
    }

    @Override
    public String endpointSummary() {
        return "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace";
    }

    @Override
    public String protocol() {
        return "HTTP_GTFS_RT";
    }

    @Override
    public Batch poll() {
        Instant now = Instant.now();
        try {
            var events = new ArrayList<NormalizedTransitEvent>();
            String headerName = apiKey.isBlank() ? null : "x-api-key";
            for (String rawFeed : feeds.split(",")) {
                String feed = rawFeed.trim();
                if (feed.isBlank()) {
                    continue;
                }
                String url = base + "/" + feed;
                byte[] payload = http.getBytes(url, headerName, apiKey);
                events.addAll(normalizer.gtfsRealtime(
                        TransitSource.MTA, "MTA-NYCT", TransportMode.METRO, payload, now, maxEventsPerFeed));
            }
            return new Batch(events, "LIVE", null);
        } catch (RuntimeException e) {
            // Avoid persisting exception messages that may contain request credentials.
            long slot = now.getEpochSecond() / 15;
            return new Batch(
                    replay.batch(TransitSource.MTA, 8, Instant.ofEpochSecond(slot * 15), "scheduled-" + slot),
                    "MOCK_FALLBACK",
                    "MTA live request failed (" + e.getClass().getSimpleName() + "); using replay");
        }
    }
}
