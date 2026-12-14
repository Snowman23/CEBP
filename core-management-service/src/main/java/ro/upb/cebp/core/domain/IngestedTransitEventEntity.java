package ro.upb.cebp.core.domain;

import jakarta.persistence.*;
import ro.upb.cebp.common.enums.TransitSource;
import java.time.Instant;

/** The canonical event log also serves as a durable transactional outbox. */
@Entity
@Table(name = "ingested_transit_events", indexes = @Index(name = "event_delivery_due", columnList = "deliveryStatus,nextAttemptAt"))
public class IngestedTransitEventEntity {
    @Id public String eventId;
    @Enumerated(EnumType.STRING) public TransitSource source;
    public Instant ingestedAt;
    @Column(nullable = false, columnDefinition = "text") public String payload;
    public String deliveryStatus = "PENDING";
    public int deliveryAttempts;
    public Instant nextAttemptAt = Instant.EPOCH;
    public Instant publishedAt;
    @Column(columnDefinition = "text") public String lastError;
    @Version public Long version;
    protected IngestedTransitEventEntity() {}
    public IngestedTransitEventEntity(String id, TransitSource source, Instant at, String payload) {
        eventId = id; this.source = source; ingestedAt = at; this.payload = payload;
    }
}
