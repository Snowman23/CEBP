package ro.upb.cebp.core.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import ro.upb.cebp.core.ingestion.TfNswReplayFallback;
import ro.upb.cebp.core.repository.IngestedTransitEventRepository;
import ro.upb.cebp.common.topics.KafkaTopics;
import java.time.*;
import java.util.*;
import javax.sql.DataSource;
import static org.assertj.core.api.Assertions.*;

/** Opt-in against an existing disposable PostgreSQL + Kafka deployment. */
@EnabledIfEnvironmentVariable(named = "CEBP_REAL_INFRA", matches = "true")
@SpringBootTest(properties = {"cebp.background.enabled=false",
        "spring.datasource.url=${CEBP_TEST_POSTGRES_URL:jdbc:postgresql://localhost:5432/core_db}",
        "spring.kafka.bootstrap-servers=${CEBP_TEST_KAFKA:localhost:9092}"})
class RealInfrastructureTest {
    @Autowired TransitEventStore store; @Autowired TransitEventPublisher publisher;
    @Autowired IngestedTransitEventRepository events; @Autowired DataSource dataSource;
    @Test void persistsInPostgresAndReceivesConfirmedKafkaEvent() throws Exception {
        try (var connection = dataSource.getConnection()) {
            assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("PostgreSQL");
        }
        var event = new TfNswReplayFallback().batch(1, Instant.now(), UUID.randomUUID().toString()).getFirst();
        store.save(event);
        assertThat(publisher.publish(event.eventId())).isTrue();
        assertThat(events.findById(event.eventId()).orElseThrow().deliveryStatus).isEqualTo("PUBLISHED");
        var props = new Properties();
        props.put("bootstrap.servers", System.getenv().getOrDefault("CEBP_TEST_KAFKA", "localhost:9092"));
        props.put("group.id", "core-verification-" + UUID.randomUUID()); props.put("auto.offset.reset", "earliest");
        props.put("enable.auto.commit", "false");
        try (var consumer = new KafkaConsumer<String, String>(props, new StringDeserializer(), new StringDeserializer())) {
            consumer.subscribe(List.of(KafkaTopics.TRANSIT_EVENTS_RAW));
            Instant deadline = Instant.now().plusSeconds(30); boolean found = false;
            while (!found && Instant.now().isBefore(deadline)) {
                for (var record : consumer.poll(Duration.ofSeconds(1))) {
                    if (record.value().contains(event.eventId())) { assertThat(record.key()).isEqualTo(event.partitionKey()); found = true; }
                }
            }
            assertThat(found).as("Persisted event received from Kafka").isTrue();
        }
    }
}
