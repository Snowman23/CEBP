package ro.upb.cebp.core.ingestion;

import com.google.transit.realtime.GtfsRealtime;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.core.service.WorkerManagerClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;

class HttpConnectorsTest {
    HttpServer server;
    String base;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    void respond(String path, int status, String body, AtomicReference<String> auth) {
        respondBytes(path, status, "application/json", body.getBytes(StandardCharsets.UTF_8), "Authorization", auth);
    }

    void respondBytes(String path, int status, String contentType, byte[] bytes,
            String captureHeader, AtomicReference<String> captured) {
        server.createContext(path, exchange -> {
            if (captured != null && captureHeader != null) {
                captured.set(exchange.getRequestHeaders().getFirst(captureHeader));
            }
            exchange.getResponseHeaders().set("Content-Type", contentType);
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
    }

    @Test
    void tfnswSendsApiKeyAndFallsBackOnQuotaResponse() {
        var auth = new AtomicReference<String>();
        respond("/tp/departure_mon", 429, "{}", auth);
        var connector = new TfNswDepartureMonClient(
                new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "test-key", "200060");
        var batch = connector.poll();
        assertThat(auth.get()).isEqualTo("apikey test-key");
        assertThat(batch.mode()).isEqualTo("MOCK_FALLBACK");
        assertThat(batch.events()).hasSize(8);
        assertThat(batch.warning()).doesNotContain("test-key");
    }

    @Test
    void tfnswNoKeyUsesReplayWithoutHttpAndTflParsesLiveShape() {
        var connector = new TfNswDepartureMonClient(
                new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "", "200060");
        assertThat(connector.poll().mode()).isEqualTo("MOCK_FALLBACK");
        respond("/StopPoint/stop1/Arrivals", 200, "[{\"lineId\":\"24\",\"modeName\":\"bus\"}]", null);
        assertThat(new TflStopArrivalsConnector(new TransitHttpClient(), new TransitNormalizer(), base, "stop1")
                .poll().events()).hasSize(1);
    }

    @Test
    void tflSendsAppKeyAndFallsBackWithSanitizedWarning() {
        var query = new AtomicReference<String>();
        server.createContext("/StopPoint/stop1/Arrivals", exchange -> {
            query.set(exchange.getRequestURI().getRawQuery());
            exchange.sendResponseHeaders(503, 0);
            exchange.close();
        });
        var connector = new TflStopArrivalsConnector(
                new TransitHttpClient(), new TransitNormalizer(), new TransitSeedReplayGenerator(),
                base, "stop1", "secret-tfl-key");
        var batch = connector.poll();
        assertThat(query.get()).isEqualTo("app_key=secret-tfl-key");
        assertThat(batch.mode()).isEqualTo("MOCK_FALLBACK");
        assertThat(batch.events()).hasSize(8).allSatisfy(e -> assertThat(e.source()).isEqualTo(TransitSource.TFL));
        assertThat(batch.warning()).doesNotContain("secret-tfl-key");
    }

    @Test
    void mtaParsesLiveGtfsRtSendsApiKeyAndFallsBackOnError() {
        var feed = GtfsRealtime.FeedMessage.newBuilder()
                .setHeader(GtfsRealtime.FeedHeader.newBuilder().setGtfsRealtimeVersion("2.0").setTimestamp(1700000000L))
                .addEntity(GtfsRealtime.FeedEntity.newBuilder()
                        .setId("e1")
                        .setTripUpdate(GtfsRealtime.TripUpdate.newBuilder()
                                .setTrip(GtfsRealtime.TripDescriptor.newBuilder().setRouteId("A"))
                                .addStopTimeUpdate(GtfsRealtime.TripUpdate.StopTimeUpdate.newBuilder()
                                        .setStopId("A31S")
                                        .setArrival(GtfsRealtime.TripUpdate.StopTimeEvent.newBuilder().setDelay(45)))))
                .build();
        var capturedKey = new AtomicReference<String>();
        respondBytes("/nyct%2Fgtfs-ace", 200, "application/x-protobuf", feed.toByteArray(), "x-api-key", capturedKey);

        var liveConnector = new MtaGtfsRtConnector(
                new TransitHttpClient(), new TransitNormalizer(), new TransitSeedReplayGenerator(),
                base, "nyct%2Fgtfs-ace", "mta-secret", 25);
        var liveBatch = liveConnector.poll();
        assertThat(capturedKey.get()).isEqualTo("mta-secret");
        assertThat(liveBatch.mode()).isEqualTo("LIVE");
        assertThat(liveBatch.events()).hasSize(1);
        assertThat(liveBatch.events().getFirst().source()).isEqualTo(TransitSource.MTA);
        assertThat(liveBatch.events().getFirst().routeId()).isEqualTo("A");

        respondBytes("/nyct%2Fgtfs-fail", 500, "text/plain", new byte[0], null, null);
        var fallbackConnector = new MtaGtfsRtConnector(
                new TransitHttpClient(), new TransitNormalizer(), new TransitSeedReplayGenerator(),
                base, "nyct%2Fgtfs-fail", "mta-secret", 25);
        var fallbackBatch = fallbackConnector.poll();
        assertThat(fallbackBatch.mode()).isEqualTo("MOCK_FALLBACK");
        assertThat(fallbackBatch.events()).hasSize(8)
                .allSatisfy(e -> assertThat(e.source()).isEqualTo(TransitSource.MTA));
        assertThat(fallbackBatch.warning()).doesNotContain("mta-secret");
    }

    @Test
    void tfnswSuccessfulLiveResponseAndReplayRequestContract() {
        respond("/tp/departure_mon", 200, "{\"stopEvents\":[]}", null);
        var connector = new TfNswDepartureMonClient(
                new TransitHttpClient(), new TransitNormalizer(), new TfNswReplayFallback(), base, "key", "200060");
        assertThat(connector.poll().mode()).isEqualTo("LIVE");
        var body = new AtomicReference<String>();
        var id = new AtomicReference<String>();
        server.createContext("/api/v1/jobs/replay", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            id.set(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
            byte[] bytes = "{\"status\":\"REQUEUED_TO_KAFKA\",\"replayedJobIds\":[\"job-1\"]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        var p = new OperationalProposalDto("prop-replay", ProposalType.REPLAY_FAILED_JOBS, ProposalStatus.APPROVED,
                TransitSource.TFNSW, null, null, List.of("job-1"), "replay", "failed", null, "test", Instant.now(), null);
        new WorkerManagerClient(base).execute(p);
        assertThat(body.get()).isEqualTo("[\"job-1\"]");
        assertThat(id.get()).isEqualTo("prop-replay");
    }

    @Test
    void workerManagerHttp200DoesNotHideScalingFailure() {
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
