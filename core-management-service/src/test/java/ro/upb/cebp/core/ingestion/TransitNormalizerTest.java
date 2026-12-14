package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.transit.realtime.GtfsRealtime;
import org.junit.jupiter.api.Test;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;

import java.time.Instant;

import static org.assertj.core.api.Assertions.*;

class TransitNormalizerTest {
    final ObjectMapper mapper = new ObjectMapper();
    final TransitNormalizer normalizer = new TransitNormalizer();
    final Instant now = Instant.parse("2026-11-15T10:00:00Z");

    @Test
    void normalizesSydneyEstimatedDelayAndCoordinates() throws Exception {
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

    @Test
    void tflDoesNotInventDelayOrSpeedAndDeduplicatesObservation() throws Exception {
        var json = mapper.readTree("""
                [{"lineId":"victoria","modeName":"tube","vehicleId":"001","timeToStation":90,
                "expectedArrival":"2026-11-15T10:01:30Z","timestamp":"2026-11-15T10:00:00Z"}]
                """);
        var event = normalizer.tfl(json, now).getFirst();
        assertThat(event.delaySeconds()).isNull();
        assertThat(event.speedMps()).isNull();
        assertThat(event.transportMode()).isEqualTo(TransportMode.METRO);
        assertThat(normalizer.tfl(json, now.plusSeconds(15)).getFirst().eventId()).isEqualTo(event.eventId());
    }

    @Test
    void hslInvertsScheduleDeviationAndPreservesMissingCoordinates() throws Exception {
        var event = normalizer.hsl(mapper.readTree("""
                {"VP":{"desi":"550","oper":12,"veh":5,"tst":"2026-11-15T10:00:00Z",
                "dl":-120,"lat":null,"long":24.8,"spd":12.5}}
                """), "/hfp/v2/journey/ongoing/vp/bus/0012/00005/#", now);
        assertThat(event.delaySeconds()).isEqualTo(120);
        assertThat(event.latitude()).isNull();
        assertThat(event.speedMps()).isEqualTo(12.5);
        assertThat(event.vehicleId()).isEqualTo("12:5");
        assertThat(event.transportMode()).isEqualTo(TransportMode.BUS);
    }

    @Test
    void gtfsRealtimeNormalizesTripUpdatesVehiclesSkipsBlankRoutesAndCapsMaxEvents() {
        long arrivalEpoch = now.plusSeconds(180).getEpochSecond();
        var feed = GtfsRealtime.FeedMessage.newBuilder()
                .setHeader(GtfsRealtime.FeedHeader.newBuilder()
                        .setGtfsRealtimeVersion("2.0")
                        .setTimestamp(now.getEpochSecond()))
                .addEntity(GtfsRealtime.FeedEntity.newBuilder()
                        .setId("tu-1")
                        .setTripUpdate(GtfsRealtime.TripUpdate.newBuilder()
                                .setTrip(GtfsRealtime.TripDescriptor.newBuilder()
                                        .setRouteId("A")
                                        .setDirectionId(1))
                                .setVehicle(GtfsRealtime.VehicleDescriptor.newBuilder().setId("train-42"))
                                .addStopTimeUpdate(GtfsRealtime.TripUpdate.StopTimeUpdate.newBuilder()
                                        .setStopId("A31S")
                                        .setArrival(GtfsRealtime.TripUpdate.StopTimeEvent.newBuilder()
                                                .setDelay(95)
                                                .setTime(arrivalEpoch)))))
                .addEntity(GtfsRealtime.FeedEntity.newBuilder()
                        .setId("vp-1")
                        .setVehicle(GtfsRealtime.VehiclePosition.newBuilder()
                                .setTrip(GtfsRealtime.TripDescriptor.newBuilder().setRouteId("C"))
                                .setVehicle(GtfsRealtime.VehicleDescriptor.newBuilder().setId("train-99"))
                                .setStopId("A27S")
                                .setPosition(GtfsRealtime.Position.newBuilder()
                                        .setLatitude(40.7573f)
                                        .setLongitude(-73.9897f)
                                        .setSpeed(11.5f)
                                        .setBearing(180.4f))
                                .setOccupancyStatus(GtfsRealtime.VehiclePosition.OccupancyStatus.FEW_SEATS_AVAILABLE)
                                .setTimestamp(now.getEpochSecond())))
                .addEntity(GtfsRealtime.FeedEntity.newBuilder()
                        .setId("skip-blank")
                        .setTripUpdate(GtfsRealtime.TripUpdate.newBuilder()
                                .setTrip(GtfsRealtime.TripDescriptor.newBuilder().setRouteId(""))))
                .build();

        var events = normalizer.gtfsRealtime(
                TransitSource.MTA, "MTA-NYCT", TransportMode.METRO, feed.toByteArray(), now, 10);
        assertThat(events).hasSize(2);

        var tu = events.get(0);
        assertThat(tu.source()).isEqualTo(TransitSource.MTA);
        assertThat(tu.routeId()).isEqualTo("A");
        assertThat(tu.directionId()).isEqualTo("1");
        assertThat(tu.vehicleId()).isEqualTo("train-42");
        assertThat(tu.stopId()).isEqualTo("A31S");
        assertThat(tu.delaySeconds()).isEqualTo(95);
        assertThat(tu.timeToStationSeconds()).isEqualTo(180);
        assertThat(tu.expectedArrival()).isEqualTo(Instant.ofEpochSecond(arrivalEpoch));

        var vp = events.get(1);
        assertThat(vp.routeId()).isEqualTo("C");
        assertThat(vp.vehicleId()).isEqualTo("train-99");
        assertThat(vp.stopId()).isEqualTo("A27S");
        assertThat(vp.latitude()).isCloseTo(40.7573, within(0.001));
        assertThat(vp.longitude()).isCloseTo(-73.9897, within(0.001));
        assertThat(vp.speedMps()).isCloseTo(11.5, within(0.01));
        assertThat(vp.heading()).isEqualTo(180);
        assertThat(vp.occupancyStatus()).isEqualTo("FEW_SEATS_AVAILABLE");

        var capped = normalizer.gtfsRealtime(
                TransitSource.MTA, "MTA-NYCT", TransportMode.METRO, feed.toByteArray(), now, 1);
        assertThat(capped).hasSize(1);
        assertThat(capped.getFirst().eventId()).isEqualTo(tu.eventId());
    }

    @Test
    void replayIsDeterministicAndCoversAllFourSystemsSymmetrically() {
        var replay = new TfNswReplayFallback();
        assertThat(replay.batch(16, now, "run-1")).isEqualTo(replay.batch(16, now, "run-1"));
        assertThat(replay.batch(8, now, "run-1")).extracting(e -> e.routeId())
                .containsExactly("T1", "T2", "T4", "T8", "333", "380", "M52", "F1");

        var generator = new TransitSeedReplayGenerator();
        assertThat(generator.batch(TransitSource.TFL, 8, now, "run-1")).extracting(e -> e.routeId())
                .containsExactly("victoria", "central", "piccadilly", "elizabeth", "148", "24", "dlr", "RB1");
        assertThat(generator.batch(TransitSource.HSL, 8, now, "run-1")).extracting(e -> e.routeId())
                .containsExactly("550", "TRAM-4", "1040", "M1", "I", "600", "TRAM-9", "FERRY-19");
        assertThat(generator.batch(TransitSource.MTA, 8, now, "run-1")).extracting(e -> e.routeId())
                .containsExactly("A", "C", "E", "1", "F", "Q", "M15", "SI-FERRY");

        var balanced = generator.balancedBatch(12, now, "bal-1");
        assertThat(balanced).hasSize(12);
        assertThat(balanced).extracting(e -> e.source())
                .containsExactly(
                        TransitSource.TFNSW, TransitSource.TFL, TransitSource.HSL, TransitSource.MTA,
                        TransitSource.TFNSW, TransitSource.TFL, TransitSource.HSL, TransitSource.MTA,
                        TransitSource.TFNSW, TransitSource.TFL, TransitSource.HSL, TransitSource.MTA);
    }

    @Test
    void limitsMqttTrafficAndResetsEachSecond() {
        var limiter = new FixedWindowRateLimiter();
        assertThat(limiter.allow(100, 2)).isTrue();
        assertThat(limiter.allow(100, 2)).isTrue();
        assertThat(limiter.allow(100, 2)).isFalse();
        assertThat(limiter.allow(101, 2)).isTrue();
    }

    @Test
    void rejectsMalformedPayloads() throws Exception {
        var json = mapper.readTree("{}");
        assertThatThrownBy(() -> normalizer.tfnsw(json, now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.tfl(json, now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.hsl(json, "invalid", now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.gtfsRealtime(TransitSource.MTA, "MTA", TransportMode.METRO, null, now, 10))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.gtfsRealtime(TransitSource.MTA, "MTA", TransportMode.METRO, new byte[0], now, 10))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> normalizer.gtfsRealtime(TransitSource.MTA, "MTA", TransportMode.METRO,
                new byte[]{0x01, 0x02, (byte) 0xFF}, now, 10)).isInstanceOf(IllegalArgumentException.class);
    }
}
