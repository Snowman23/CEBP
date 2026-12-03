package ro.upb.cebp.core.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import ro.upb.cebp.core.domain.MonitoredSourceEntity;
import ro.upb.cebp.core.repository.MonitoredSourceRepository;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.dto.SourceStatusDto;
import java.time.Instant;
import java.util.*;

@Service
@Transactional
public class SourceService {
    private final MonitoredSourceRepository repository;
    public SourceService(MonitoredSourceRepository repository) { this.repository = repository; }
    @EventListener(ApplicationReadyEvent.class)
    public void initialize() {
        seed(TransitSource.TFNSW, true, "Transport for NSW (Sydney)", "https://api.transport.nsw.gov.au/v1/tp/departure_mon");
        seed(TransitSource.TFL, true, "Transport for London", "https://api.tfl.gov.uk/StopPoint/{id}/Arrivals");
        seed(TransitSource.HSL, true, "Helsinki Regional Transport", "mqtt.hsl.fi /hfp/v2/journey/ongoing/vp/#");
        seed(TransitSource.MTA, false, "NYC MTA (optional)", "GTFS-RT: optional, not implemented");
        seed(TransitSource.SIMULATOR, false, "Burst simulator", "POST /api/v1/ingest/simulate-burst");
    }
    private void seed(TransitSource source, boolean enabled, String name, String endpoint) {
        if (!repository.existsById(source)) repository.save(new MonitoredSourceEntity(source, enabled, name, endpoint));
    }
    public MonitoredSourceEntity get(TransitSource source) {
        return repository.findById(source).orElseThrow(() -> new NoSuchElementException("Source not found: " + source));
    }
    public List<SourceStatusDto> list() { return repository.findAll().stream().map(this::dto).toList(); }
    public SourceStatusDto dto(MonitoredSourceEntity s) {
        return new SourceStatusDto(s.source, s.displayName, s.enabled, s.mode, s.ingestedEventsCount, s.lastEventAt, s.endpointSummary);
    }
    public SourceStatusDto toggle(TransitSource source, Boolean enabled, Integer rate) {
        var s = repository.lock(source).orElseThrow(() -> new NoSuchElementException("Source not found"));
        if (source == TransitSource.MTA || source == TransitSource.SIMULATOR)
            throw new IllegalArgumentException("This source has no live connector");
        if (rate != null && (rate < 1 || rate > 500)) throw new IllegalArgumentException("rateLimit must be 1..500");
        if (enabled != null) s.enabled = enabled;
        else if (rate == null) s.enabled = !s.enabled;
        if (rate != null) s.rateLimit = rate;
        s.mode = s.enabled ? "READY" : "PAUSED";
        s.nextAttemptAt = null;
        return dto(s);
    }
    public void report(TransitSource source, String mode, String error) {
        var s = repository.lock(source).orElseThrow();
        s.lastAttemptAt = Instant.now(); s.mode = s.enabled ? mode : "PAUSED"; s.lastError = error;
        s.consecutiveFailures = error == null ? 0 : s.consecutiveFailures + 1;
        s.nextAttemptAt = error == null ? null : Instant.now().plusSeconds(Math.min(300, 5L << Math.min(6, s.consecutiveFailures - 1)));
    }
}
