package ro.upb.cebp.core.service;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.scheduling.annotation.Scheduled;
import ro.upb.cebp.core.ingestion.HslMqttStreamingConnector;
import ro.upb.cebp.core.repository.IngestedTransitEventRepository;
import ro.upb.cebp.common.enums.TransitSource;
import java.time.Instant;

@Component
@ConditionalOnProperty(name = "cebp.background.enabled", havingValue = "true", matchIfMissing = true)
public class CoreBackgroundTasks {
    private final IngestionService ingestion; private final HslMqttStreamingConnector hsl;
    private final IngestedTransitEventRepository events; private final TransitEventPublisher publisher;
    private final ProposalExecutionService execution;
    public CoreBackgroundTasks(IngestionService ingestion, HslMqttStreamingConnector hsl,
            IngestedTransitEventRepository events, TransitEventPublisher publisher, ProposalExecutionService execution) {
        this.ingestion = ingestion; this.hsl = hsl; this.events = events; this.publisher = publisher; this.execution = execution;
    }
    @Scheduled(initialDelay = 5000, fixedDelayString = "${cebp.ingestion.poll-ms:15000}")
    public void pollSydney() { ingestion.poll(TransitSource.TFNSW); }
    @Scheduled(initialDelay = 7000, fixedDelayString = "${cebp.ingestion.poll-ms:15000}")
    public void pollLondon() { ingestion.poll(TransitSource.TFL); }
    @Scheduled(initialDelay = 9000, fixedDelay = 5000)
    public void mqtt() { hsl.maintainConnection(); }
    @Scheduled(initialDelay = 5000, fixedDelay = 1000)
    public void deliver() {
        for (var event : events.findTop100ByDeliveryStatusAndNextAttemptAtLessThanEqualOrderByIngestedAtAsc("PENDING", Instant.now()))
            if (!publisher.publish(event.eventId)) break;
    }
    @Scheduled(initialDelay = 10000, fixedDelay = 5000)
    public void proposals() { execution.retryScaling(); }
}
