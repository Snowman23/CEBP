package ro.upb.cebp.core.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.core.domain.IngestedTransitEventEntity;
import ro.upb.cebp.core.repository.*;
import java.util.*;

@Service
public class TransitEventStore {
    private final IngestedTransitEventRepository events;
    private final MonitoredSourceRepository sources;
    private final ObjectMapper mapper;
    public TransitEventStore(IngestedTransitEventRepository events, MonitoredSourceRepository sources, ObjectMapper mapper) {
        this.events = events; this.sources = sources; this.mapper = mapper;
    }
    @Transactional
    public boolean save(NormalizedTransitEvent event) {
        if (event == null || event.eventId() == null || event.source() == null || event.routeId() == null)
            throw new IllegalArgumentException("Event ID, source and route are required");
        var source = sources.lock(event.source()).orElseThrow(() -> new IllegalStateException("Source not initialized"));
        if (events.existsById(event.eventId())) return false;
        try {
            events.save(new IngestedTransitEventEntity(event.eventId(), event.source(), event.ingestedAt(), mapper.writeValueAsString(event)));
        } catch (JsonProcessingException e) { throw new IllegalArgumentException("Cannot serialize event", e); }
        source.ingestedEventsCount++;
        source.lastEventAt = event.ingestedAt();
        return true;
    }
    public double rate(ro.upb.cebp.common.enums.TransitSource source) {
        return events.countBySourceAndIngestedAtAfter(source, java.time.Instant.now().minusSeconds(60)) / 60.0;
    }
    public List<Map<String, Object>> pending() {
        return events.findTop20ByDeliveryStatusOrderByIngestedAtAsc("PENDING").stream().map(row -> {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("eventId", row.eventId); result.put("attempts", row.deliveryAttempts);
            result.put("nextAttemptAt", row.nextAttemptAt); result.put("lastError", row.lastError);
            return result;
        }).toList();
    }
    public Map<String, Long> status() {
        return Map.of("stored", events.count(), "pending", events.countByDeliveryStatus("PENDING"),
                "published", events.countByDeliveryStatus("PUBLISHED"));
    }
}
