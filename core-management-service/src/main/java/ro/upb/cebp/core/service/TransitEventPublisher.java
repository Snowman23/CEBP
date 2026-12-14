package ro.upb.cebp.core.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.annotation.Transactional;
import ro.upb.cebp.core.repository.IngestedTransitEventRepository;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.topics.KafkaTopics;
import java.time.Instant;
import java.util.concurrent.TimeUnit;

@Service
public class TransitEventPublisher {
    private final IngestedTransitEventRepository events;
    private final KafkaTemplate<String, Object> kafka;
    private final ObjectMapper mapper;
    private final long timeout;
    public TransitEventPublisher(IngestedTransitEventRepository events, KafkaTemplate<String, Object> kafka,
            ObjectMapper mapper, @Value("${cebp.kafka.confirm-timeout-seconds:12}") long timeout) {
        this.events = events; this.kafka = kafka; this.mapper = mapper; this.timeout = timeout;
    }
    @Transactional
    public boolean publish(String id) {
        var row = events.lock(id).orElseThrow();
        if ("PUBLISHED".equals(row.deliveryStatus)) return true;
        if (row.nextAttemptAt.isAfter(Instant.now())) return false;
        row.deliveryAttempts++;
        try {
            var event = mapper.readValue(row.payload, NormalizedTransitEvent.class);
            kafka.send(KafkaTopics.TRANSIT_EVENTS_RAW, event.partitionKey(), event).get(timeout, TimeUnit.SECONDS);
            row.deliveryStatus = "PUBLISHED"; row.publishedAt = Instant.now(); row.lastError = null;
            return true;
        } catch (Exception e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            row.lastError = e.getClass().getSimpleName() + ": Kafka delivery not confirmed";
            row.nextAttemptAt = Instant.now().plusSeconds(Math.min(300, 2L << Math.min(row.deliveryAttempts, 7)));
            return false;
        }
    }
}
