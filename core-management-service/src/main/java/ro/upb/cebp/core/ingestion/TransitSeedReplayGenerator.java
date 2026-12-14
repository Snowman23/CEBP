package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Symmetric, deterministic seed-replay generator for all operational transit networks.
 * Loads {@code /sample-data/{source}-seed-events.json} lazily and caches per {@link TransitSource}.
 */
@Component
public class TransitSeedReplayGenerator {
    record Seed(String route, TransportMode mode, String agency, String stop, String name,
                double latitude, double longitude, String towards) {}

    private final ObjectMapper mapper = new ObjectMapper();
    private final Map<TransitSource, Seed[]> cache = new ConcurrentHashMap<>();

    private Seed[] seedsFor(TransitSource source) {
        if (source == null || !source.isOperationalFeed()) {
            throw new IllegalArgumentException("Operational TransitSource is required, got: " + source);
        }
        return cache.computeIfAbsent(source, this::loadSeeds);
    }

    private Seed[] loadSeeds(TransitSource source) {
        String path = "/sample-data/" + source.name().toLowerCase(Locale.ROOT) + "-seed-events.json";
        try (var input = getClass().getResourceAsStream(path)) {
            if (input == null) {
                throw new IllegalStateException("Seed resource is missing: " + path);
            }
            return mapper.readValue(input, Seed[].class);
        } catch (IOException e) {
            throw new IllegalStateException("Cannot load seed data from " + path, e);
        }
    }

    private static String cityPrefix(TransitSource source) {
        return switch (source) {
            case TFNSW -> "Sydney";
            case TFL -> "London";
            case HSL -> "Helsinki";
            case MTA -> "NYC";
            case SIMULATOR -> "Simulator";
        };
    }

    public List<NormalizedTransitEvent> batch(TransitSource source, int count, Instant start, String runId) {
        if (count <= 0) {
            return List.of();
        }
        Seed[] seeds = seedsFor(source);
        var result = new ArrayList<NormalizedTransitEvent>(count);
        String prefix = cityPrefix(source);
        for (int i = 0; i < count; i++) {
            Seed seed = seeds[i % seeds.length];
            int delay = (i * 97) % 720 - 60;
            Instant at = start.plusSeconds(i / seeds.length);
            String idSeed = source == TransitSource.TFNSW
                    ? runId + ":" + i
                    : source.name() + ":" + runId + ":" + i;
            String id = UUID.nameUUIDFromBytes(idSeed.getBytes(StandardCharsets.UTF_8)).toString();
            result.add(new NormalizedTransitEvent(
                    id, source, start, at, seed.mode(), seed.agency(), seed.route(),
                    prefix + " " + seed.route(), "1", "replay-" + i, seed.stop(), seed.name(),
                    seed.latitude(), seed.longitude(), 8.0 + i % 12, 180, delay, 120 + i * 10,
                    at.plusSeconds(120 + i * 10), "MANY_SEATS_AVAILABLE",
                    Map.of("mode", "SYNTHETIC_REPLAY", "towards", seed.towards())));
        }
        return result;
    }

    public List<NormalizedTransitEvent> balancedBatch(int count, Instant start, String runId) {
        if (count <= 0) {
            return List.of();
        }
        List<TransitSource> operational = TransitSource.operationalSources();
        int sourceCount = operational.size();
        int baseShare = count / sourceCount;
        int remainder = count % sourceCount;

        List<List<NormalizedTransitEvent>> perSource = new ArrayList<>(sourceCount);
        for (int s = 0; s < sourceCount; s++) {
            int n = baseShare + (s < remainder ? 1 : 0);
            perSource.add(batch(operational.get(s), n, start, runId));
        }

        var result = new ArrayList<NormalizedTransitEvent>(count);
        int maxRows = baseShare + (remainder > 0 ? 1 : 0);
        for (int row = 0; row < maxRows; row++) {
            for (var bucket : perSource) {
                if (row < bucket.size()) {
                    result.add(bucket.get(row));
                }
            }
        }
        return result;
    }
}
