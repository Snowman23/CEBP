package ro.upb.cebp.core.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ro.upb.cebp.common.dto.CreateProposalRequest;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.topics.KafkaTopics;
import ro.upb.cebp.core.domain.MonitoredSourceEntity;
import ro.upb.cebp.core.ingestion.HslMqttStreamingConnector;
import ro.upb.cebp.core.ingestion.TfNswReplayFallback;
import ro.upb.cebp.core.ingestion.TransitSeedReplayGenerator;
import ro.upb.cebp.core.ingestion.TransitSourceConnector;
import ro.upb.cebp.core.repository.IngestedTransitEventRepository;
import ro.upb.cebp.core.repository.MonitoredSourceRepository;
import ro.upb.cebp.core.repository.OperationalProposalRepository;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "cebp.background.enabled=false",
        "spring.kafka.admin.auto-create=false",
        "spring.datasource.url=jdbc:h2:mem:integration;MODE=PostgreSQL;DB_CLOSE_DELAY=-1"
})
@AutoConfigureMockMvc
class CoreIntegrationTest {
    @Autowired SourceService sources;
    @Autowired TransitEventStore store;
    @Autowired TransitEventPublisher publisher;
    @Autowired IngestedTransitEventRepository events;
    @Autowired MonitoredSourceRepository sourceRepository;
    @Autowired OperationalProposalService proposals;
    @Autowired ProposalExecutionService execution;
    @Autowired OperationalProposalRepository proposalRepository;
    @Autowired IngestionService ingestion;
    @Autowired HslMqttStreamingConnector hsl;
    @Autowired MockMvc mvc;
    @MockitoBean KafkaTemplate<String, Object> kafka;
    @MockitoBean WorkerManagerClient worker;

    @BeforeEach
    void resetData() {
        events.deleteAll();
        proposalRepository.deleteAll();
        sourceRepository.deleteAll();
        sources.initialize();
    }

    @Test
    void eventAndCounterAreDurableAndDuplicateIsIgnored() {
        var event = new TfNswReplayFallback().batch(1, Instant.now(), "dedupe").getFirst();
        assertThat(store.save(event)).isTrue();
        assertThat(store.save(event)).isFalse();
        assertThat(events.findById(event.eventId()).orElseThrow().payload).contains("Central Station");
        assertThat(sources.get(TransitSource.TFNSW).ingestedEventsCount).isEqualTo(1);
        assertThat(store.status()).containsEntry("pending", 1L);
    }

    @Test
    void kafkaFailureIsRetainedThenConfirmedRetryPublishes() {
        var event = new TfNswReplayFallback().batch(1, Instant.now(), "retry").getFirst();
        store.save(event);
        when(kafka.send(eq(KafkaTopics.TRANSIT_EVENTS_RAW), eq(event.partitionKey()), any()))
                .thenReturn(CompletableFuture.failedFuture(new RuntimeException("offline")));
        assertThat(publisher.publish(event.eventId())).isFalse();
        var row = events.findById(event.eventId()).orElseThrow();
        assertThat(row.deliveryAttempts).isEqualTo(1);
        assertThat(row.deliveryStatus).isEqualTo("PENDING");
        assertThat(row.lastError).contains("not confirmed");
        assertThat(publisher.publish(event.eventId())).isFalse();
        verify(kafka, times(1)).send(anyString(), anyString(), any());
        row.nextAttemptAt = Instant.EPOCH;
        events.save(row);
        when(kafka.send(anyString(), anyString(), any()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));
        assertThat(publisher.publish(event.eventId())).isTrue();
        assertThat(publisher.publish(event.eventId())).isTrue();
        verify(kafka, times(2)).send(anyString(), anyString(), any());
        assertThat(events.findById(event.eventId()).orElseThrow().publishedAt).isNotNull();
    }

    @Test
    void burstSupportsBalancedAllAndSingleSourceAndKeepsEventsWhenOffline() {
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.failedFuture(new RuntimeException()));
        var balanced = ingestion.burst(8, null);
        assertThat(balanced)
                .containsEntry("status", "PENDING_DELIVERY")
                .containsEntry("targetSource", "ALL")
                .containsEntry("publishedToKafka", 0);
        assertThat(balanced.get("sourceDistribution"))
                .isEqualTo(java.util.Map.of("TFNSW", 2L, "TFL", 2L, "HSL", 2L, "MTA", 2L));
        assertThat(events.count()).isEqualTo(8);

        var mtaOnly = ingestion.burst(4, TransitSource.MTA);
        assertThat(mtaOnly).containsEntry("targetSource", "MTA");
        assertThat(mtaOnly.get("sourceDistribution")).isEqualTo(java.util.Map.of("MTA", 4L));
        assertThat(events.count()).isEqualTo(12);

        assertThatThrownBy(() -> ingestion.burst(0, TransitSource.TFNSW)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void sourceTogglePersistsAndMqttHonorsRateAndPause() {
        sources.toggle(TransitSource.HSL, true, 1);
        byte[] payload = "{\"VP\":{\"desi\":\"550\",\"tst\":\"2026-11-15T10:00:00Z\"}}".getBytes();
        hsl.accept("/hfp/v2/journey/ongoing/vp/bus/#", payload);
        sources.toggle(TransitSource.HSL, false, null);
        hsl.accept("/hfp/v2/journey/ongoing/vp/bus/#", payload);
        assertThat(events.count()).isEqualTo(1);
        assertThat(sources.get(TransitSource.HSL).enabled).isFalse();
        assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(1);
        assertThatThrownBy(() -> sources.toggle(TransitSource.HSL, true, 501)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void allFourOperationalSourcesAutoDiscoveredEqualAndLegacyRowUpgraded() {
        var list = sources.list();
        assertThat(list).hasSize(5);
        for (TransitSource op : TransitSource.operationalSources()) {
            var dto = list.stream().filter(s -> s.source() == op).findFirst().orElseThrow();
            assertThat(dto.enabled()).isTrue();
            assertThat(dto.toggleable()).isTrue();
            assertThat(dto.protocol()).isNotBlank();
            assertThat(dto.supportsManualPoll()).isEqualTo(op != TransitSource.HSL);
            assertThat(dto.supportsRateLimit()).isEqualTo(op == TransitSource.HSL);
            if (op == TransitSource.HSL) {
                assertThat(dto.rateLimitPerSecond()).isEqualTo(50);
            } else {
                assertThat(dto.rateLimitPerSecond()).isNull();
            }
        }
        var sim = list.stream().filter(s -> s.source() == TransitSource.SIMULATOR).findFirst().orElseThrow();
        assertThat(sim.enabled()).isFalse();
        assertThat(sim.toggleable()).isFalse();
        assertThatThrownBy(() -> sources.toggle(TransitSource.SIMULATOR, true, null))
                .isInstanceOf(IllegalArgumentException.class);

        // MTA is toggleable just like TFNSW/TFL/HSL
        assertThat(sources.toggle(TransitSource.MTA, false, null).enabled()).isFalse();
        assertThat(sources.toggle(TransitSource.MTA, true, null).enabled()).isTrue();

        // Legacy "not implemented" row is upgraded on initialize()
        sourceRepository.deleteById(TransitSource.MTA);
        sourceRepository.save(new MonitoredSourceEntity(
                TransitSource.MTA, false, "NYC MTA (optional)", "GTFS-RT: optional, not implemented"));
        sources.initialize();
        var upgraded = sources.get(TransitSource.MTA);
        assertThat(upgraded.enabled).isTrue();
        assertThat(upgraded.endpointSummary).doesNotContain("not implemented");
    }

    @Test
    void explicitEnabledValueAppliesWithOrWithoutRateLimit() {
        for (Integer rate : new Integer[] {null, 100}) {
            for (boolean enabled : new boolean[] {false, false, true, true}) {
                sources.toggle(TransitSource.HSL, enabled, rate);
                assertThat(sources.get(TransitSource.HSL).enabled).isEqualTo(enabled);
                if (rate != null) {
                    assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(rate);
                }
            }
        }
    }

    @Test
    void rateOnlyUpdatePreservesEnabledAndDisabledStates() {
        sources.toggle(TransitSource.HSL, null, 100);
        assertThat(sources.get(TransitSource.HSL).enabled).isTrue();
        assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(100);

        sources.toggle(TransitSource.HSL, false, null);
        sources.toggle(TransitSource.HSL, null, 200);
        assertThat(sources.get(TransitSource.HSL).enabled).isFalse();
        assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(200);
    }

    @Test
    void omittedParametersToggleEnabledStateAndPreserveRateLimit() {
        sources.toggle(TransitSource.HSL, true, 100);
        sources.toggle(TransitSource.HSL, null, null);
        assertThat(sources.get(TransitSource.HSL).enabled).isFalse();
        assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(100);

        sources.toggle(TransitSource.HSL, null, null);
        assertThat(sources.get(TransitSource.HSL).enabled).isTrue();
        assertThat(sources.get(TransitSource.HSL).rateLimit).isEqualTo(100);
    }

    private CreateProposalRequest request(ProposalType type) {
        return new CreateProposalRequest(
                type, TransitSource.TFNSW, "T1", 3, List.of("job-1"), "Action", "Queue delay", "Investigate", "test");
    }

    @Test
    void approvedScalingExecutesOnceAndCannotBeRejectedAfterward() {
        var p = proposals.createProposal(request(ProposalType.SCALE_WORKERS));
        proposals.updateProposalStatus(p.proposalId(), ProposalStatus.APPROVED);
        assertThat(execution.execute(p.proposalId()).status()).isEqualTo(ProposalStatus.EXECUTED);
        execution.execute(p.proposalId());
        verify(worker, times(1)).execute(any());
        assertThatThrownBy(() -> proposals.updateProposalStatus(p.proposalId(), ProposalStatus.REJECTED))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void failedScalingStaysApprovedAndCanRetryButReplayIsNotBlindlyRepeated() {
        doThrow(new IllegalStateException("unavailable")).when(worker).execute(any());
        var p = proposals.createProposal(request(ProposalType.SCALE_WORKERS));
        proposals.updateProposalStatus(p.proposalId(), ProposalStatus.APPROVED);
        assertThat(execution.execute(p.proposalId()).status()).isEqualTo(ProposalStatus.APPROVED);
        assertThat(execution.status(p.proposalId()).get("lastError")).isNotNull();
        var row = proposalRepository.findById(p.proposalId()).orElseThrow();
        row.nextExecutionAt = Instant.EPOCH;
        proposalRepository.save(row);
        doNothing().when(worker).execute(any());
        execution.retryScaling();
        assertThat(proposals.listProposals().getFirst().status()).isEqualTo(ProposalStatus.EXECUTED);
        doThrow(new IllegalStateException("timeout")).when(worker).execute(any());
        var replay = proposals.createProposal(request(ProposalType.REPLAY_FAILED_JOBS));
        proposals.updateProposalStatus(replay.proposalId(), ProposalStatus.APPROVED);
        execution.execute(replay.proposalId());
        execution.execute(replay.proposalId());
        assertThat(execution.status(replay.proposalId())).containsEntry("attempts", 1);
    }

    @Test
    void connectorFailureBackoffAndPausePreventPolling() {
        var connector = mock(TransitSourceConnector.class);
        when(connector.source()).thenReturn(TransitSource.TFL);
        when(connector.poll()).thenThrow(new IllegalStateException("upstream down"));
        var runner = new IngestionService(
                List.of(connector), sources, store, publisher, new TransitSeedReplayGenerator());
        runner.poll(TransitSource.TFL);
        runner.poll(TransitSource.TFL);
        verify(connector, times(1)).poll();
        assertThat(sources.get(TransitSource.TFL).consecutiveFailures).isEqualTo(1);
        assertThat(sources.get(TransitSource.TFL).nextAttemptAt).isAfter(Instant.now());
        sources.toggle(TransitSource.TFL, false, null);
        runner.poll(TransitSource.TFL);
        verify(connector, times(1)).poll();
    }

    @Test
    void restPathsValidationBurstParametersAndDiagnosticsWork() throws Exception {
        mvc.perform(get("/api/v1/sources"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(5))
                .andExpect(jsonPath("$[0].protocol").exists());

        mvc.perform(get("/api/v1/sources/HSL/diagnostics"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rateLimit").value(50))
                .andExpect(jsonPath("$.mqttDroppedThisProcess").value(0));

        mvc.perform(get("/api/v1/sources/MTA/diagnostics"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rateLimit").isEmpty())
                .andExpect(jsonPath("$.mqttDroppedThisProcess").isEmpty());

        mvc.perform(post("/api/v1/ingest/simulate-burst").param("eventCount", "8"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetSource").value("ALL"))
                .andExpect(jsonPath("$.sourceDistribution.TFNSW").value(2))
                .andExpect(jsonPath("$.sourceDistribution.TFL").value(2))
                .andExpect(jsonPath("$.sourceDistribution.HSL").value(2))
                .andExpect(jsonPath("$.sourceDistribution.MTA").value(2));

        mvc.perform(post("/api/v1/ingest/simulate-burst").param("eventCount", "4").param("source", "MTA"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetSource").value("MTA"))
                .andExpect(jsonPath("$.sourceDistribution.MTA").value(4));

        mvc.perform(post("/api/v1/ingest/simulate-burst").param("eventCount", "3").param("sydneyOnly", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetSource").value("TFNSW"))
                .andExpect(jsonPath("$.sourceDistribution.TFNSW").value(3));

        mvc.perform(post("/api/v1/ingest/simulate-burst").param("eventCount", "0")).andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/proposals/missing/approve")).andExpect(status().isNotFound());
        var p = proposals.createProposal(request(ProposalType.ROUTE_MITIGATION_ALERT));
        mvc.perform(post("/api/v1/proposals/" + p.proposalId() + "/status").param("status", "REJECTED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REJECTED"));
        mvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/v1/proposals/{proposalId}/approve']").exists());
    }
}
