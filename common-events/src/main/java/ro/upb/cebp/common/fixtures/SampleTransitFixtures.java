package ro.upb.cebp.common.fixtures;

import ro.upb.cebp.common.enums.AnomalySeverity;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.enums.TransportMode;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

/**
 * Deterministic & realistic sample data generator placing all 4 built-in public transit networks
 * (Sydney TfNSW, London TfL, Helsinki HSL, NYC MTA) on an equal footing.
 *
 * Easily extensible: additional {@link TransitSource} feeds can be plugged in via {@link #generateForSource}.
 */
public final class SampleTransitFixtures {

    private record RouteSeed(
            String routeId,
            String routeName,
            TransportMode mode,
            String agencyId,
            String stopId,
            String stopName,
            double latitude,
            double longitude,
            String towards
    ) {
    }

    private static final List<RouteSeed> TFNSW_SEEDS = List.of(
            new RouteSeed("T1", "T1 North Shore & Western Line", TransportMode.TRAIN, "TfNSW-Sydney", "200060", "Central Station", -33.8830, 151.2070, "Berowra"),
            new RouteSeed("T4", "T4 Eastern Suburbs & Illawarra", TransportMode.TRAIN, "TfNSW-Sydney", "200080", "Town Hall Station", -33.8731, 151.2071, "Cronulla"),
            new RouteSeed("333", "333 Circular Quay to North Bondi", TransportMode.BUS, "TfNSW-Sydney", "202618", "Bondi Beach, Campbell Pde", -33.8908, 151.2743, "North Bondi"),
            new RouteSeed("F1", "F1 Manly to Circular Quay", TransportMode.FERRY, "TfNSW-Sydney", "200020", "Circular Quay Wharf 3", -33.8610, 151.2108, "Manly"),
            new RouteSeed("L2", "L2 Randwick Line", TransportMode.TRAM, "TfNSW-Sydney", "200065", "Chalmers St Light Rail", -33.8842, 151.2091, "Randwick")
    );

    private static final List<RouteSeed> TFL_SEEDS = List.of(
            new RouteSeed("victoria", "Victoria Line", TransportMode.METRO, "TfL-London", "940GZZLUOXC", "Oxford Circus Underground Station", 51.5152, -0.1419, "Brixton"),
            new RouteSeed("central", "Central Line", TransportMode.METRO, "TfL-London", "940GZZLULVT", "Liverpool Street Station", 51.5178, -0.0823, "Ealing Broadway"),
            new RouteSeed("148", "TfL Bus 148 Camberwell Green to White City", TransportMode.BUS, "TfL-London", "490000248N", "Victoria Station", 51.4965, -0.1447, "White City"),
            new RouteSeed("piccadilly", "Piccadilly Line", TransportMode.METRO, "TfL-London", "940GZZLUKCX", "King's Cross St. Pancras", 51.5308, -0.1238, "Heathrow"),
            new RouteSeed("elizabeth", "Elizabeth Line", TransportMode.TRAIN, "TfL-London", "910GPADTLL", "Paddington Station", 51.5154, -0.1755, "Abbey Wood")
    );

    private static final List<RouteSeed> HSL_SEEDS = List.of(
            new RouteSeed("550", "HSL Trunk Line 550 Itakeskus - Westend", TransportMode.BUS, "HSL-Helsinki", "HSL:2222204", "Leppävaara", 60.2192, 24.8135, "Westendinasema"),
            new RouteSeed("TRAM-4", "HSL Tram 4 Katajanokka - Munkkiniemi", TransportMode.TRAM, "HSL-Helsinki", "HSL:1020411", "Lasipalatsi", 60.1704, 24.9369, "Munkkiniemi"),
            new RouteSeed("1040", "Route 40 Elielinaukio - Kannelmaki", TransportMode.BUS, "HSL-Helsinki", "HSL:10401", "Kamppi", 60.1685, 24.9324, "Kannelmäki"),
            new RouteSeed("M1", "Helsinki Metro M1 Matinkyla - Vuosaari", TransportMode.METRO, "HSL-Helsinki", "HSL:1000002", "Rautatientori", 60.1712, 24.9415, "Vuosaari"),
            new RouteSeed("I", "Commuter Train I Ring Rail Line", TransportMode.TRAIN, "HSL-Helsinki", "HSL:1000001", "Helsinki Central", 60.1719, 24.9414, "Airport")
    );

    private static final List<RouteSeed> MTA_SEEDS = List.of(
            new RouteSeed("A", "NYC Subway A Eighth Avenue Express", TransportMode.METRO, "MTA-NYCT", "A31S", "14 St - 8 Av", 40.7409, -74.0017, "Far Rockaway"),
            new RouteSeed("C", "NYC Subway C Eighth Avenue Local", TransportMode.METRO, "MTA-NYCT", "A27S", "Times Sq - 42 St", 40.7573, -73.9897, "Euclid Av"),
            new RouteSeed("E", "NYC Subway E Queens Blvd Express", TransportMode.METRO, "MTA-NYCT", "E01S", "World Trade Center", 40.7126, -74.0099, "Jamaica Center"),
            new RouteSeed("1", "NYC Subway 1 Broadway-7 Av Local", TransportMode.METRO, "MTA-NYCT", "137S", "South Ferry", 40.7021, -74.0137, "Van Cortlandt Park"),
            new RouteSeed("F", "NYC Subway F Queens Blvd / 6 Av", TransportMode.METRO, "MTA-NYCT", "D17S", "34 St - Herald Sq", 40.7497, -73.9878, "Coney Island"),
            new RouteSeed("Q", "NYC Subway Q Broadway Express", TransportMode.METRO, "MTA-NYCT", "R30S", "Atlantic Av - Barclays Ctr", 40.6844, -73.9788, "96 St")
    );

    private SampleTransitFixtures() {
    }

    public static List<NormalizedTransitEvent> generateTfNswBatch(int count) {
        return generateBatch(TransitSource.TFNSW, TFNSW_SEEDS, count);
    }

    public static List<NormalizedTransitEvent> generateTfNswSydneyBatch(int count) {
        return generateTfNswBatch(count);
    }

    public static List<NormalizedTransitEvent> generateTflBatch(int count) {
        return generateBatch(TransitSource.TFL, TFL_SEEDS, count);
    }

    public static List<NormalizedTransitEvent> generateHslBatch(int count) {
        return generateBatch(TransitSource.HSL, HSL_SEEDS, count);
    }

    public static List<NormalizedTransitEvent> generateMtaBatch(int count) {
        return generateBatch(TransitSource.MTA, MTA_SEEDS, count);
    }

    public static List<NormalizedTransitEvent> generateForSource(TransitSource source, int count) {
        if (count <= 0) {
            return List.of();
        }
        if (source == null || !source.isOperationalFeed()) {
            return generateBalancedMultiSystemBatch(count);
        }
        return switch (source) {
            case TFNSW -> generateTfNswBatch(count);
            case TFL -> generateTflBatch(count);
            case HSL -> generateHslBatch(count);
            case MTA -> generateMtaBatch(count);
            case SIMULATOR -> generateBalancedMultiSystemBatch(count);
        };
    }

    /**
     * Generates an equal round-robin mix across all configured operational transit systems.
     */
    public static List<NormalizedTransitEvent> generateBalancedMultiSystemBatch(int count) {
        if (count <= 0) {
            return List.of();
        }
        List<TransitSource> operational = TransitSource.operationalSources();
        int sourceCount = operational.size();
        int baseShare = count / sourceCount;
        int remainder = count % sourceCount;

        List<List<NormalizedTransitEvent>> perSource = new ArrayList<>(sourceCount);
        for (int s = 0; s < sourceCount; s++) {
            int n = baseShare + (s < remainder ? 1 : 0);
            perSource.add(generateForSource(operational.get(s), n));
        }

        List<NormalizedTransitEvent> result = new ArrayList<>(count);
        int maxRows = baseShare + (remainder > 0 ? 1 : 0);
        for (int row = 0; row < maxRows; row++) {
            for (List<NormalizedTransitEvent> bucket : perSource) {
                if (row < bucket.size()) {
                    result.add(bucket.get(row));
                }
            }
        }
        return result;
    }

    public static List<NormalizedTransitEvent> generateMultiCityMixBatch(int count) {
        return generateBalancedMultiSystemBatch(count);
    }

    public static String defaultRouteFor(TransitSource source) {
        if (source == null) {
            return "T1";
        }
        return switch (source) {
            case TFNSW -> "T1";
            case TFL -> "victoria";
            case HSL -> "550";
            case MTA -> "A";
            case SIMULATOR -> "T1";
        };
    }

    public static AnalyticalJobMessage sampleAnalyticalJob(TransitSource source, String routeId) {
        TransitSource effective = (source != null && source.isOperationalFeed())
                ? source
                : TransitSource.operationalSources().getFirst();
        String effectiveRoute = (routeId == null || routeId.isBlank()) ? defaultRouteFor(effective) : routeId.trim();
        List<NormalizedTransitEvent> events = generateForSource(effective, 12);
        return new AnalyticalJobMessage(
                "job-" + UUID.randomUUID().toString().substring(0, 8),
                JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                effective,
                effectiveRoute,
                effective.name() + " Route " + effectiveRoute,
                1,
                Instant.now(),
                events
        );
    }

    public static List<AnalyticalResultMessage> sampleAnalyticalResults(String workerId) {
        return TransitSource.operationalSources().stream()
                .map(src -> sampleAnalyticalResult(src, workerId))
                .toList();
    }

    public static AnalyticalResultMessage sampleAnalyticalResult(String workerId) {
        return sampleAnalyticalResult(TransitSource.TFNSW, workerId);
    }

    public static AnalyticalResultMessage sampleAnalyticalResult(TransitSource source, String workerId) {
        TransitSource effective = (source != null && source.isOperationalFeed())
                ? source
                : TransitSource.operationalSources().getFirst();
        Instant now = Instant.now();
        return switch (effective) {
            case TFL -> new AnalyticalResultMessage(
                    "res-" + UUID.randomUUID().toString().substring(0, 8),
                    "job-demo-tfl",
                    workerId,
                    JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.TFL,
                    TransportMode.METRO,
                    "central",
                    "London Underground Central Line",
                    25,
                    142.0,
                    295.0,
                    360.0,
                    81.5,
                    1,
                    0,
                    12.1,
                    76L,
                    now,
                    List.of(new AnalyticalResultMessage.DetectedAnomaly(
                            "anom-" + UUID.randomUUID().toString().substring(0, 8),
                            "VEHICLE_BUNCHING",
                            AnomalySeverity.MEDIUM,
                            "TFL-CEN-204",
                            "Oxford Circus Underground Station",
                            "Two Central Line trains separated by 75s headway approaching Oxford Circus",
                            75.0,
                            now
                    ))
            );
            case HSL -> new AnalyticalResultMessage(
                    "res-" + UUID.randomUUID().toString().substring(0, 8),
                    "job-demo-hsl",
                    workerId,
                    JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.HSL,
                    TransportMode.BUS,
                    "550",
                    "HSL Trunk Line 550 Itakeskus - Westend",
                    25,
                    78.4,
                    175.0,
                    245.0,
                    91.2,
                    1,
                    0,
                    10.6,
                    68L,
                    now,
                    List.of(new AnalyticalResultMessage.DetectedAnomaly(
                            "anom-" + UUID.randomUUID().toString().substring(0, 8),
                            "VEHICLE_BUNCHING",
                            AnomalySeverity.LOW,
                            "HSL-1284",
                            "Kamppi",
                            "Trunk Line 550 buses within 82s headway near Leppavaara",
                            82.0,
                            now
                    ))
            );
            case MTA -> new AnalyticalResultMessage(
                    "res-" + UUID.randomUUID().toString().substring(0, 8),
                    "job-demo-mta",
                    workerId,
                    JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.MTA,
                    TransportMode.METRO,
                    "A",
                    "NYC Subway A Eighth Avenue Express",
                    25,
                    192.0,
                    380.0,
                    455.0,
                    73.1,
                    1,
                    0,
                    13.4,
                    81L,
                    now,
                    List.of(new AnalyticalResultMessage.DetectedAnomaly(
                            "anom-" + UUID.randomUUID().toString().substring(0, 8),
                            "SEVERE_DELAY",
                            AnomalySeverity.HIGH,
                            "MTA-A-4102",
                            "14 St - 8 Av",
                            "NYC Subway A service delayed by 455s approaching 14 St - 8 Av",
                            455.0,
                            now
                    ))
            );
            default -> new AnalyticalResultMessage(
                    "res-" + UUID.randomUUID().toString().substring(0, 8),
                    "job-demo-tfnsw",
                    workerId,
                    JobType.COMPREHENSIVE_ROUTE_ANALYSIS,
                    TransitSource.TFNSW,
                    TransportMode.TRAIN,
                    "T1",
                    "T1 North Shore & Western Line",
                    25,
                    245.0,
                    490.0,
                    610.0,
                    64.0,
                    2,
                    1,
                    9.8,
                    84L,
                    now,
                    List.of(
                            new AnalyticalResultMessage.DetectedAnomaly(
                                    "anom-" + UUID.randomUUID().toString().substring(0, 8),
                                    "SEVERE_DELAY",
                                    AnomalySeverity.HIGH,
                                    "TFNSW-T1-104",
                                    "Central Station",
                                    "Sydney Trains T1 service delayed by 610s approaching Central Station",
                                    610.0,
                                    now
                            )
                    )
            );
        };
    }

    private static List<NormalizedTransitEvent> generateBatch(
            TransitSource source,
            List<RouteSeed> seeds,
            int count
    ) {
        if (count <= 0) {
            return List.of();
        }
        List<NormalizedTransitEvent> list = new ArrayList<>(count);
        Instant now = Instant.now();
        ThreadLocalRandom rng = ThreadLocalRandom.current();

        for (int i = 0; i < count; i++) {
            RouteSeed seed = seeds.get(i % seeds.size());
            int delaySec = (i % 5 == 0) ? rng.nextInt(320, 620) : rng.nextInt(-30, 180);
            int ttsSec = rng.nextInt(30, 600);
            double lat = seed.latitude() + rng.nextDouble(-0.012, 0.012);
            double lon = seed.longitude() + rng.nextDouble(-0.012, 0.012);
            double speed = (delaySec > 400) ? rng.nextDouble(0.0, 0.4) : rng.nextDouble(5.5, 18.5);

            list.add(new NormalizedTransitEvent(
                    UUID.randomUUID().toString(),
                    source,
                    now,
                    now.minusSeconds(rng.nextInt(1, 5)),
                    seed.mode(),
                    seed.agencyId(),
                    seed.routeId(),
                    seed.routeName(),
                    (i % 2 == 0) ? "1" : "2",
                    source.name() + "-" + seed.routeId() + "-" + (100 + (i % 20)),
                    seed.stopId(),
                    seed.stopName(),
                    lat,
                    lon,
                    speed,
                    rng.nextInt(0, 360),
                    delaySec,
                    ttsSec,
                    now.plusSeconds(ttsSec),
                    (delaySec > 300) ? "STANDING_ROOM_ONLY" : "MANY_SEATS_AVAILABLE",
                    Map.of("towards", seed.towards(), "mode", "FIXTURE")
            ));
        }
        return list;
    }
}
