package ro.upb.cebp.core.ingestion;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import ro.upb.cebp.core.service.WorkerManagerClient;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;

class HttpConnectorsTest {
    HttpServer server; String base;
    @BeforeEach void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start(); base = "http://127.0.0.1:" + server.getAddress().getPort();
    }
    @AfterEach void stop() { server.stop(0); }
    void respond(String path, int status, String body, AtomicReference<String> auth) {
        server.createContext(path, exchange -> {
            if (auth != null) auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length); exchange.getResponseBody().write(bytes); exchange.close();
        });
    }
    @Test void tfnswSendsApiKeyAndFallsBackOnQuotaResponse() {
        var auth = new AtomicReference<String>(); respond("/tp/departure_mon", 429, "{}", auth);
        var connector = new TfNswDepartureMonClient(new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "test-key", "200060");
        var batch = connector.poll();
        assertThat(auth.get()).isEqualTo("apikey test-key"); assertThat(batch.mode()).isEqualTo("MOCK_FALLBACK");
        assertThat(batch.events()).hasSize(8); assertThat(batch.warning()).doesNotContain("test-key");
    }
    @Test void tfnswNoKeyUsesReplayWithoutHttpAndTflParsesLiveShape() {
        var connector = new TfNswDepartureMonClient(new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "", "200060");
        assertThat(connector.poll().mode()).isEqualTo("MOCK_FALLBACK");
        respond("/StopPoint/stop1/Arrivals", 200, "[{\"lineId\":\"24\",\"modeName\":\"bus\"}]", null);
        assertThat(new TflStopArrivalsConnector(new TransitHttpClient(), new TransitNormalizer(), base, "stop1").poll().events()).hasSize(1);
    }
    @Test void tfnswSuccessfulLiveResponseAndReplayRequestContract() {
        respond("/tp/departure_mon", 200, "{\"stopEvents\":[]}", null);
        var connector = new TfNswDepartureMonClient(new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "key", "200060");
        assertThat(connector.poll().mode()).isEqualTo("LIVE");
        var body = new AtomicReference<String>(); var id = new AtomicReference<String>();
        server.createContext("/api/v1/jobs/replay", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            id.set(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
            byte[] bytes = "{\"status\":\"REQUEUED_TO_KAFKA\",\"replayedJobIds\":[\"job-1\"]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length); exchange.getResponseBody().write(bytes); exchange.close();
        });
        var p = new OperationalProposalDto("prop-replay", ProposalType.REPLAY_FAILED_JOBS, ProposalStatus.APPROVED,
                TransitSource.TFNSW, null, null, List.of("job-1"), "replay", "failed", null, "test", Instant.now(), null);
        new WorkerManagerClient(base).execute(p);
        assertThat(body.get()).isEqualTo("[\"job-1\"]"); assertThat(id.get()).isEqualTo("prop-replay");
    }
    @Test void workerManagerHttp200DoesNotHideScalingFailure() {
        respond("/api/v1/scaling/trigger", 200, "{\"decision\":\"Requested 3 workers; pool endpoint unavailable\"}", null);
        var p = new OperationalProposalDto("prop-test", ProposalType.SCALE_WORKERS, ProposalStatus.APPROVED,
                TransitSource.TFNSW, null, 3, List.of(), "scale", "queue", null, "test", Instant.now(), null);
        assertThatThrownBy(() -> new WorkerManagerClient(base).execute(p)).isInstanceOf(IllegalStateException.class);
    }
    @Test void acceptsCurrentWorkerManagerScalingResponse() {
        respond("/api/v1/scaling/trigger", 200,
                "{\"targetWorkerCount\":3,\"decision\":\"Scaled/requested 3 workers: queue\"}", null);
        var p = new OperationalProposalDto("prop-scale", ProposalType.SCALE_WORKERS, ProposalStatus.APPROVED,
                TransitSource.TFNSW, null, 3, List.of(), "scale", "queue", null, "test", Instant.now(), null);
        assertThatCode(() -> new WorkerManagerClient(base).execute(p)).doesNotThrowAnyException();
    }

}
