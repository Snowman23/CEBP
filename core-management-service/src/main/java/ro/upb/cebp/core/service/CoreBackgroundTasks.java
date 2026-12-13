package ro.upb.cebp.core.service;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ro.upb.cebp.core.ingestion.StreamingTransitConnector;
import ro.upb.cebp.core.ingestion.TransitSourceConnector;
import ro.upb.cebp.core.repository.IngestedTransitEventRepository;

import java.time.Instant;
import java.util.List;

@Component
@ConditionalOnProperty(name = "cebp.background.enabled", havingValue = "true", matchIfMissing = true)
public class CoreBackgroundTasks {
    private final IngestionService ingestion;
    private final List<TransitSourceConnector> pollingConnectors;
    private final List<StreamingTransitConnector> streamingConnectors;
    private final IngestedTransitEventRepository events;
    private final TransitEventPublisher publisher;
    private final ProposalExecutionService execution;

    public CoreBackgroundTasks(
            IngestionService ingestion,
            List<TransitSourceConnector> pollingConnectors,
            List<StreamingTransitConnector> streamingConnectors,
            IngestedTransitEventRepository events,
            TransitEventPublisher publisher,
            ProposalExecutionService execution) {
        this.ingestion = ingestion;
        this.pollingConnectors = pollingConnectors;
        this.streamingConnectors = streamingConnectors;
        this.events = events;
        this.publisher = publisher;
        this.execution = execution;
    }

    @Scheduled(initialDelay = 5000, fixedDelayString = "${cebp.ingestion.poll-ms:15000}")
    public void pollAllSources() {
        for (var connector : pollingConnectors) {
            ingestion.poll(connector.source());
        }
    }

    @Scheduled(initialDelay = 9000, fixedDelay = 5000)
    public void maintainStreams() {
        for (var connector : streamingConnectors) {
            connector.maintainConnection();
        }
    }

    @Scheduled(initialDelay = 5000, fixedDelay = 1000)
    public void deliver() {
        for (var event : events.findTop100ByDeliveryStatusAndNextAttemptAtLessThanEqualOrderByIngestedAtAsc(
                "PENDING", Instant.now())) {
            if (!publisher.publish(event.eventId)) {
                break;
            }
        }
    }

    @Scheduled(initialDelay = 10000, fixedDelay = 5000)
    public void proposals() {
        execution.retryScaling();
    }
}
