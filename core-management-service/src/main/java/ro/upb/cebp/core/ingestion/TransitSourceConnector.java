package ro.upb.cebp.core.ingestion;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import java.util.List;
public interface TransitSourceConnector {
    TransitSource source();
    Batch poll();
    record Batch(List<NormalizedTransitEvent> events, String mode, String warning) {}
}
