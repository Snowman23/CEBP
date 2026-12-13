package ro.upb.cebp.core.service;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ro.upb.cebp.common.dto.SourceStatusDto;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.core.domain.MonitoredSourceEntity;
import ro.upb.cebp.core.ingestion.TransitConnector;
import ro.upb.cebp.core.repository.MonitoredSourceRepository;

import java.time.Instant;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;

@Service
@Transactional
public class SourceService {
    private final MonitoredSourceRepository repository;
    private final ObjectProvider<TransitConnector> connectorProvider;

    public SourceService(MonitoredSourceRepository repository, ObjectProvider<TransitConnector> connectorProvider) {
        this.repository = repository;
        this.connectorProvider = connectorProvider;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void initialize() {
        connectorProvider.orderedStream().forEach(c -> repository.findById(c.source()).ifPresentOrElse(existing -> {
            if (existing.endpointSummary != null && existing.endpointSummary.contains("not implemented")) {
                existing.displayName = c.displayName();
                existing.endpointSummary = c.endpointSummary();
                existing.enabled = c.enabledByDefault();
                existing.mode = c.enabledByDefault() ? "READY" : "PAUSED";
            }
        }, () -> repository.save(
                new MonitoredSourceEntity(c.source(), c.enabledByDefault(), c.displayName(), c.endpointSummary()))));

        if (!repository.existsById(TransitSource.SIMULATOR)) {
            repository.save(new MonitoredSourceEntity(
                    TransitSource.SIMULATOR, false, "Burst simulator", "POST /api/v1/ingest/simulate-burst"));
        }
    }

    public Optional<TransitConnector> connectorFor(TransitSource source) {
        return connectorProvider.orderedStream().filter(c -> c.source() == source).findFirst();
    }

    public MonitoredSourceEntity get(TransitSource source) {
        return repository.findById(source).orElseThrow(() -> new NoSuchElementException("Source not found: " + source));
    }

    public List<SourceStatusDto> list() {
        return repository.findAll().stream().map(this::dto).toList();
    }

    public SourceStatusDto dto(MonitoredSourceEntity s) {
        var connector = connectorFor(s.source);
        boolean toggleable = connector.isPresent();
        boolean supportsManualPoll = connector.map(TransitConnector::supportsManualPoll).orElse(false);
        boolean supportsRateLimit = connector.map(TransitConnector::supportsRateLimit).orElse(false);
        String protocol = connector.map(TransitConnector::protocol).orElse(null);
        return new SourceStatusDto(
                s.source,
                s.displayName,
                s.enabled,
                s.mode,
                s.ingestedEventsCount,
                s.lastEventAt,
                s.endpointSummary,
                protocol,
                toggleable,
                supportsManualPoll,
                supportsRateLimit,
                supportsRateLimit ? s.rateLimit : null);
    }

    public SourceStatusDto toggle(TransitSource source, Boolean enabled, Integer rate) {
        var s = repository.lock(source).orElseThrow(() -> new NoSuchElementException("Source not found"));
        if (connectorFor(source).isEmpty()) {
            throw new IllegalArgumentException("This source has no live connector");
        }
        if (rate != null && (rate < 1 || rate > 500)) {
            throw new IllegalArgumentException("rateLimit must be 1..500");
        }
        if (enabled != null) {
            s.enabled = enabled;
        } else if (rate == null) {
            s.enabled = !s.enabled;
        }
        if (rate != null) {
            s.rateLimit = rate;
        }
        s.mode = s.enabled ? "READY" : "PAUSED";
        s.nextAttemptAt = null;
        return dto(s);
    }

    public void report(TransitSource source, String mode, String error) {
        var s = repository.lock(source).orElseThrow();
        s.lastAttemptAt = Instant.now();
        s.mode = s.enabled ? mode : "PAUSED";
        s.lastError = error;
        s.consecutiveFailures = error == null ? 0 : s.consecutiveFailures + 1;
        s.nextAttemptAt = error == null
                ? null
                : Instant.now().plusSeconds(Math.min(300, 5L << Math.min(6, s.consecutiveFailures - 1)));
    }
}
