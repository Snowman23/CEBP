package ro.upb.cebp.core.service;

import org.springframework.stereotype.Service;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.core.ingestion.TransitSeedReplayGenerator;
import ro.upb.cebp.core.ingestion.TransitSourceConnector;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class IngestionService {
    private final List<TransitSourceConnector> connectors;
    private final SourceService sources;
    private final TransitEventStore store;
    private final TransitEventPublisher publisher;
    private final TransitSeedReplayGenerator replay;

    public IngestionService(
            List<TransitSourceConnector> connectors,
            SourceService sources,
            TransitEventStore store,
            TransitEventPublisher publisher,
            TransitSeedReplayGenerator replay) {
        this.connectors = connectors;
        this.sources = sources;
        this.store = store;
        this.publisher = publisher;
        this.replay = replay;
    }

    public synchronized void poll(TransitSource source) {
        var state = sources.get(source);
        if (!state.enabled || state.nextAttemptAt != null && state.nextAttemptAt.isAfter(Instant.now())) {
            return;
        }
        var connector = connectors.stream().filter(c -> c.source() == source).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("No polling connector for " + source));
        try {
            var batch = connector.poll();
            for (var event : batch.events()) {
                if (!sources.get(source).enabled) {
                    break;
                }
                store.save(event);
            }
            sources.report(source, batch.mode(), batch.warning());
        } catch (RuntimeException e) {
            sources.report(source, "ERROR", "Ingestion failed: " + e.getClass().getSimpleName());
        }
    }

    public Map<String, Object> burst(int count, TransitSource targetSource) {
        if (count < 1 || count > 10000) {
            throw new IllegalArgumentException("eventCount must be 1..10000");
        }
        String runId = UUID.randomUUID().toString();
        Instant now = Instant.now();
        boolean allSources = targetSource == null || !targetSource.isOperationalFeed();
        List<NormalizedTransitEvent> batch = allSources
                ? replay.balancedBatch(count, now, runId)
                : replay.batch(targetSource, count, now, runId);
        batch.forEach(store::save);

        int published = 0;
        // Stop synchronous delivery after the first failure; the durable background queue retries the rest.
        for (var event : batch) {
            if (!publisher.publish(event.eventId())) {
                break;
            }
            published++;
        }

        Map<String, Long> sourceDistribution = new LinkedHashMap<>();
        for (var event : batch) {
            sourceDistribution.merge(event.source().name(), 1L, Long::sum);
        }

        return Map.of(
                "status", published == count ? "PUBLISHED" : "PENDING_DELIVERY",
                "topic", KafkaTopics.TRANSIT_EVENTS_RAW,
                "targetSource", allSources ? "ALL" : targetSource.name(),
                "requestedCount", count,
                "publishedToKafka", published,
                "sourceDistribution", sourceDistribution,
                "sampleEvent", batch.getFirst());
    }
}
