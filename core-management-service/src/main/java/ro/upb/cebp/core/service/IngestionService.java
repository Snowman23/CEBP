package ro.upb.cebp.core.service;

import org.springframework.stereotype.Service;
import ro.upb.cebp.core.ingestion.*;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.common.topics.KafkaTopics;
import java.time.Instant;
import java.util.*;

@Service
public class IngestionService {
    private final List<TransitSourceConnector> connectors;
    private final SourceService sources; private final TransitEventStore store;
    private final TransitEventPublisher publisher; private final TfNswReplayFallback replay;
    public IngestionService(List<TransitSourceConnector> connectors, SourceService sources, TransitEventStore store,
            TransitEventPublisher publisher, TfNswReplayFallback replay) {
        this.connectors = connectors; this.sources = sources; this.store = store; this.publisher = publisher; this.replay = replay;
    }
    public synchronized void poll(TransitSource source) {
        var state = sources.get(source);
        if (!state.enabled || state.nextAttemptAt != null && state.nextAttemptAt.isAfter(Instant.now())) return;
        var connector = connectors.stream().filter(c -> c.source() == source).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("No polling connector for " + source));
        try {
            var batch = connector.poll();
            for (var event : batch.events()) {
                if (!sources.get(source).enabled) break;
                store.save(event);
            }
            sources.report(source, batch.mode(), batch.warning());
        } catch (RuntimeException e) {
            sources.report(source, "ERROR", "Ingestion failed: " + e.getClass().getSimpleName());
        }
    }
    public Map<String, Object> burst(int count, boolean sydneyOnly) {
        if (count < 1 || count > 10000) throw new IllegalArgumentException("eventCount must be 1..10000");
        List<NormalizedTransitEvent> batch = sydneyOnly ? replay.batch(count, Instant.now(), UUID.randomUUID().toString())
                : SampleTransitFixtures.generateMultiCityMixBatch(count);
        batch.forEach(store::save);
        int published = 0;
        // Stop synchronous delivery after the first failure; the durable background queue retries the rest.
        for (var event : batch) { if (!publisher.publish(event.eventId())) break; published++; }
        return Map.of("status", published == count ? "PUBLISHED" : "PENDING_DELIVERY", "topic", KafkaTopics.TRANSIT_EVENTS_RAW,
                "requestedCount", count, "publishedToKafka", published, "sampleEvent", batch.getFirst());
    }
}
