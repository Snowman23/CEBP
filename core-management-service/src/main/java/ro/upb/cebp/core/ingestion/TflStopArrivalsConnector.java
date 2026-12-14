package ro.upb.cebp.core.ingestion;
import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Value;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import java.time.Instant;
import java.util.ArrayList;
@Component
public class TflStopArrivalsConnector implements TransitSourceConnector {
    private final TransitHttpClient http; private final TransitNormalizer normalizer;
    private final String base; private final String stops;
    public TflStopArrivalsConnector(TransitHttpClient http, TransitNormalizer normalizer,
            @Value("${cebp.tfl.base-url}") String base, @Value("${cebp.tfl.stops:940GZZLUOXC,940GZZLUVIC,490000015K}") String stops) {
        this.http = http; this.normalizer = normalizer; this.base = base; this.stops = stops;
    }
    public TransitSource source() { return TransitSource.TFL; }
    public Batch poll() {
        var events = new ArrayList<NormalizedTransitEvent>();
        for (String stop : stops.split(",")) {
            if (!stop.trim().matches("[a-zA-Z0-9]+")) throw new IllegalArgumentException("Invalid TfL stop");
            events.addAll(normalizer.tfl(http.get(base + "/StopPoint/" + stop.trim() + "/Arrivals", null), Instant.now()));
        }
        return new Batch(events, "LIVE", null);
    }
}
