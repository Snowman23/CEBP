package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.*;
import java.time.Instant;
import static org.assertj.core.api.Assertions.*;

class TransitNormalizerTest {
    final ObjectMapper mapper = new ObjectMapper();
    final TransitNormalizer normalizer = new TransitNormalizer();
    final Instant now = Instant.parse("2026-11-15T10:00:00Z");
    @Test void normalizesSydneyEstimatedDelayAndCoordinates() throws Exception {
        var event = normalizer.tfnsw(mapper.readTree("""
            {"stopEvents":[{"departureTimePlanned":"2026-11-15T21:01:00+11:00",
            "departureTimeEstimated":"2026-11-15T21:04:00+11:00",
            "transportation":{"number":"T1","product":{"class":1},"destination":{"name":"Berowra"}},
            "location":{"id":"200060","name":"Central","coord":[-33.883,151.207]}}]}
            """), now).getFirst();
        assertThat(event.delaySeconds()).isEqualTo(180);
        assertThat(event.timeToStationSeconds()).isEqualTo(240);
        assertThat(event.transportMode()).isEqualTo(TransportMode.TRAIN);
        assertThat(event.latitude()).isEqualTo(-33.883);
        assertThat(event.longitude()).isEqualTo(151.207);
        assertThat(event.partitionKey()).isEqualTo("TFNSW:T1");
    }
    @Test void tflDoesNotInventDelayOrSpeedAndDeduplicatesObservation() throws Exception {
        var json = mapper.readTree("""
            [{"lineId":"victoria","modeName":"tube","vehicleId":"001","timeToStation":90,
            "expectedArrival":"2026-11-15T10:01:30Z","timestamp":"2026-11-15T10:00:00Z"}]
            """);
        var event = normalizer.tfl(json, now).getFirst();
        assertThat(event.delaySeconds()).isNull(); assertThat(event.speedMps()).isNull();
        assertThat(event.transportMode()).isEqualTo(TransportMode.METRO);
        assertThat(normalizer.tfl(json, now.plusSeconds(15)).getFirst().eventId()).isEqualTo(event.eventId());
    }
    @Test void hslInvertsScheduleDeviationAndPreservesMissingCoordinates() throws Exception {
        var event = normalizer.hsl(mapper.readTree("""
            {"VP":{"desi":"550","oper":12,"veh":5,"tst":"2026-11-15T10:00:00Z",
            "dl":-120,"lat":null,"long":24.8,"spd":12.5}}
            """), "/hfp/v2/journey/ongoing/vp/bus/0012/00005/#", now);
        assertThat(event.delaySeconds()).isEqualTo(120); assertThat(event.latitude()).isNull();
        assertThat(event.speedMps()).isEqualTo(12.5); assertThat(event.vehicleId()).isEqualTo("12:5");
        assertThat(event.transportMode()).isEqualTo(TransportMode.BUS);
    }
    @Test void replayIsDeterministicAndCoversRequiredSydneyRoutes() {
        var replay = new TfNswReplayFallback();
        assertThat(replay.batch(16, now, "run-1")).isEqualTo(replay.batch(16, now, "run-1"));
        assertThat(replay.batch(8, now, "run-1")).extracting(e -> e.routeId())
                .containsExactly("T1", "T2", "T4", "T8", "333", "380", "M52", "F1");
    }
    @Test void limitsMqttTrafficAndResetsEachSecond() {
        var limiter = new FixedWindowRateLimiter();
        assertThat(limiter.allow(100, 2)).isTrue(); assertThat(limiter.allow(100, 2)).isTrue();
        assertThat(limiter.allow(100, 2)).isFalse(); assertThat(limiter.allow(101, 2)).isTrue();
    }
    @Test void rejectsMalformedPayloads() throws Exception {
        var json = mapper.readTree("{}");
        assertThatThrownBy(() -> normalizer.tfnsw(json, now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.tfl(json, now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.hsl(json, "invalid", now)).isInstanceOf(IllegalArgumentException.class);
    }
}
