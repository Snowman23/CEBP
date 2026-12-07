package ro.upb.cebp.core.domain;

import jakarta.persistence.*;
import ro.upb.cebp.common.enums.TransitSource;
import java.time.Instant;

@Entity
@Table(name = "monitored_sources")
public class MonitoredSourceEntity {
    @Id @Enumerated(EnumType.STRING) public TransitSource source;
    public boolean enabled;
    public int rateLimit = 50;
    public String mode = "READY";
    public String displayName;
    public String endpointSummary;
    public long ingestedEventsCount;
    public Instant lastEventAt;
    public Instant lastAttemptAt;
    public Instant nextAttemptAt;
    public int consecutiveFailures;
    @Column(columnDefinition = "text") public String lastError;
    @Version public Long version;
    protected MonitoredSourceEntity() {}
    public MonitoredSourceEntity(TransitSource source, boolean enabled, String name, String endpoint) {
        this.source = source; this.enabled = enabled; displayName = name; endpointSummary = endpoint;
        mode = enabled ? "READY" : "PAUSED";
    }
}
