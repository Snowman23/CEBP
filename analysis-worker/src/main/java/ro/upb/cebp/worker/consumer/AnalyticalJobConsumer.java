package ro.upb.cebp.worker.consumer;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

/**
 * Receives analytical jobs from the {@code analytics.jobs} topic and hands them to the processor.
 * It does no validation or processing itself: exceptions from the processor are deliberately not caught,
 * so they reach the Kafka listener container's error handling.
 */
@Component
public class AnalyticalJobConsumer {

    private final AnalyticalJobProcessor jobProcessor;

    public AnalyticalJobConsumer(AnalyticalJobProcessor jobProcessor) {
        this.jobProcessor = jobProcessor;
    }

    @KafkaListener(topics = KafkaTopics.ANALYTICS_JOBS, groupId = "analysis-workers-group")
    public void onAnalyticalJob(AnalyticalJobMessage job) {
        jobProcessor.process(job);
    }
}
