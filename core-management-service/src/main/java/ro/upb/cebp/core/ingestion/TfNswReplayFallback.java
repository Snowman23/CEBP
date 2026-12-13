package ro.upb.cebp.core.ingestion;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.time.Instant;
import java.util.List;

/** Synthetic, deterministic Sydney fixtures; delegates to {@link TransitSeedReplayGenerator}. */
@Component
public class TfNswReplayFallback {
    private final TransitSeedReplayGenerator generator;

    public TfNswReplayFallback() {
        this(new TransitSeedReplayGenerator());
    }

    @Autowired
    public TfNswReplayFallback(TransitSeedReplayGenerator generator) {
        this.generator = generator;
    }

    public List<NormalizedTransitEvent> batch(int count, Instant start, String runId) {
        return generator.batch(TransitSource.TFNSW, count, start, runId);
    }
}
