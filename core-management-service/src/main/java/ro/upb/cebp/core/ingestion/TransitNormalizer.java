package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.*;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import java.time.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

@Component
public class TransitNormalizer {
    private String text(JsonNode n, String key) { return n.path(key).isNull() || n.path(key).isMissingNode() ? null : n.path(key).asText(); }
    private Integer integer(JsonNode n, String key) { return n.path(key).isNumber() ? n.path(key).intValue() : null; }
    private Double number(JsonNode n, String key) { return n.path(key).isNumber() ? n.path(key).doubleValue() : null; }
    private Instant time(String value) { return value == null ? null : OffsetDateTime.parse(value).toInstant(); }
    private String id(TransitSource source, JsonNode n) {
        return UUID.nameUUIDFromBytes((source + ":" + n).getBytes(StandardCharsets.UTF_8)).toString();
    }
    private TransportMode mode(String value) {
        if (value == null) return null;
        return switch (value.toLowerCase(Locale.ROOT)) {
            case "bus", "ubus", "robot" -> TransportMode.BUS;
            case "train", "rail", "overground", "elizabeth-line" -> TransportMode.TRAIN;
            case "metro", "tube", "dlr" -> TransportMode.METRO;
            case "tram", "light rail" -> TransportMode.TRAM;
            case "ferry" -> TransportMode.FERRY;
            default -> null;
        };
    }
    public List<NormalizedTransitEvent> tfl(JsonNode root, Instant now) {
        if (!root.isArray()) throw new IllegalArgumentException("TfL response must be an array");
        var result = new ArrayList<NormalizedTransitEvent>();
        for (var n : root) {
            if (text(n, "lineId") == null) throw new IllegalArgumentException("TfL lineId is missing");
            result.add(new NormalizedTransitEvent(id(TransitSource.TFL, n), TransitSource.TFL, now,
                    time(text(n, "timestamp")), mode(text(n, "modeName")), "TfL", text(n, "lineId"),
                    text(n, "lineName"), text(n, "direction"), text(n, "vehicleId"), text(n, "naptanId"),
                    text(n, "stationName"), null, null, null, null, null, integer(n, "timeToStation"),
                    time(text(n, "expectedArrival")), null, Map.of("towards", n.path("towards").asText(""))));
        }
        return result;
    }
    public List<NormalizedTransitEvent> tfnsw(JsonNode root, Instant now) {
        if (!root.path("stopEvents").isArray()) throw new IllegalArgumentException("TfNSW stopEvents is missing");
        var result = new ArrayList<NormalizedTransitEvent>();
        for (var n : root.path("stopEvents")) {
            var transport = n.path("transportation"); var location = n.path("location");
            String route = text(transport, "number");
            if (route == null) route = text(transport, "id");
            if (route == null) throw new IllegalArgumentException("TfNSW route is missing");
            Instant planned = time(text(n, "departureTimePlanned"));
            Instant estimated = time(text(n, "departureTimeEstimated"));
            Instant arrival = estimated != null ? estimated : planned;
            Integer delay = estimated != null && planned != null ? Math.toIntExact(Duration.between(planned, estimated).getSeconds()) : null;
            var coord = location.path("coord");
            Double lat = coord.isArray() && coord.size() >= 2 ? coord.get(0).asDouble() : null;
            Double lon = coord.isArray() && coord.size() >= 2 ? coord.get(1).asDouble() : null;
            String product = transport.path("product").path("class").asText();
            TransportMode mode = switch (product) {
                case "1" -> TransportMode.TRAIN; case "2" -> TransportMode.METRO;
                case "4" -> TransportMode.TRAM; case "5", "7", "11" -> TransportMode.BUS;
                case "9" -> TransportMode.FERRY; default -> mode(text(transport.path("product"), "name"));
            };
            result.add(new NormalizedTransitEvent(id(TransitSource.TFNSW, n), TransitSource.TFNSW, now, now,
                    mode, transport.path("operator").path("name").asText("TfNSW"), route, text(transport, "name"),
                    text(transport, "direction"), null, text(location, "id"), text(location, "name"),
                    lat, lon, null, null, delay, arrival == null ? null : (int) Math.max(0, Duration.between(now, arrival).getSeconds()),
                    arrival, null, Map.of("towards", transport.path("destination").path("name").asText(""))));
        }
        return result;
    }
    public NormalizedTransitEvent hsl(JsonNode root, String topic, Instant now) {
        var n = root.path("VP");
        if (!n.isObject() || text(n, "desi") == null || text(n, "tst") == null)
            throw new IllegalArgumentException("HSL VP, desi and tst are required");
        String[] parts = topic.split("/");
        Integer deviation = integer(n, "dl");
        return new NormalizedTransitEvent(id(TransitSource.HSL, n), TransitSource.HSL, now, time(text(n, "tst")),
                parts.length > 6 ? mode(parts[6]) : null, "HSL:" + n.path("oper").asText(""),
                n.path("route").asText(text(n, "desi")), text(n, "desi"), text(n, "dir"),
                n.path("oper").asText("") + ":" + n.path("veh").asText(""), text(n, "stop"), null,
                number(n, "lat"), number(n, "long"), number(n, "spd"), integer(n, "hdg"),
                deviation == null ? null : Math.negateExact(deviation), null, null, null, Map.of("mqttTopic", topic));
    }
}
