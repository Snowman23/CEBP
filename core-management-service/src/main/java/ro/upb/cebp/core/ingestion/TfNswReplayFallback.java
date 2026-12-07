package ro.upb.cebp.core.ingestion;

import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.enums.*;
import java.time.Instant;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Synthetic, deterministic Sydney fixtures; no claim that these are recorded live observations. */
@Component
public class TfNswReplayFallback {
    record Seed(String route, TransportMode mode, String agency, String stop, String name,
                double latitude, double longitude, String towards) {}
    private final Seed[] seeds;
    public TfNswReplayFallback() {
        try (var input = getClass().getResourceAsStream("/sample-data/tfnsw-seed-events.json")) {
            if (input == null) throw new IllegalStateException("Sydney seed resource is missing");
            seeds = new com.fasterxml.jackson.databind.ObjectMapper().readValue(input, Seed[].class);
        } catch (java.io.IOException e) { throw new IllegalStateException("Cannot load Sydney seed data", e); }
    }
    public List<NormalizedTransitEvent> batch(int count, Instant start, String runId) {
        var result = new ArrayList<NormalizedTransitEvent>();
        for (int i = 0; i < count; i++) {
            Seed seed = seeds[i % seeds.length];
            int delay = (i * 97) % 720 - 60;
            Instant at = start.plusSeconds(i / seeds.length);
            String id = UUID.nameUUIDFromBytes((runId + ":" + i).getBytes(StandardCharsets.UTF_8)).toString();
            result.add(new NormalizedTransitEvent(id, TransitSource.TFNSW, start, at,
                    seed.mode(), seed.agency(), seed.route(), "Sydney " + seed.route(),
                    "1", "replay-" + i, seed.stop(), seed.name(), seed.latitude(), seed.longitude(),
                    8.0 + i % 12, 180, delay, 120 + i * 10, at.plusSeconds(120 + i * 10),
                    "MANY_SEATS_AVAILABLE", Map.of("mode", "SYNTHETIC_REPLAY", "towards", seed.towards())));
        }
        return result;
    }
}
