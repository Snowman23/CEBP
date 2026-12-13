# Member 1: Core Management Service

Core owns the system's authoritative database. It normalizes transit observations, stores them before Kafka delivery, and records operator decisions about AI proposals. No other service's database or source code is changed by this implementation.

## Run and demonstrate

From the repository root, build with Java 21+ and Maven:

```sh
mvn -pl core-management-service -am package
```

The existing Compose configuration supplies PostgreSQL credentials and Kafka addresses. Standalone configuration retains the starter's H2 in-memory fallback; **H2 data does not survive a process restart**. For durable local operation set:

```sh
export SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5432/core_db
export SPRING_DATASOURCE_USERNAME=cebp
export SPRING_DATASOURCE_PASSWORD=cebp_secret
export SPRING_KAFKA_BOOTSTRAP_SERVERS=localhost:9092
export WORKER_MANAGER_BASE_URL=http://localhost:8082
java -jar core-management-service/target/core-management-service-0.1.0-SNAPSHOT.jar
```

The default Worker Manager hostname is `worker-manager-service` for Compose. `TFNSW_API_KEY` enables authenticated Sydney (TfNSW) live requests, while TfL, HSL, and MTA GTFS-RT ingest keylessly; whenever credentials are absent or live endpoints are offline/unreachable, each connector falls back to deterministic synthetic seed replay (`TransitSeedReplayGenerator`). `CORE_BACKGROUND_ENABLED=false` disables scheduled polling, MQTT connection management, delivery retries and scaling retries for controlled tests. Manual endpoints still work.

Open `http://localhost:8081/swagger-ui.html` or `/v3/api-docs`. Try:

1. `GET /api/v1/sources` to see real persisted source state and `SourceStatusDto` connector capabilities.
2. `POST /api/v1/ingest/simulate-burst?eventCount=50[&source=TFNSW|TFL|HSL|MTA]` (omit `source` for a balanced multi-network burst, or target a specific source).
3. `GET /api/v1/ingest/status` and `/api/v1/ingest/pending` to inspect confirmed deliveries and outstanding retries.
4. `POST /api/v1/sources/HSL/toggle?enabled=true&rateLimit=50` to set MQTT admission rate (1–500 events/sec).
5. Create a proposal using the existing shared request DTO, then POST its `/approve` or `/reject` endpoint. The existing `/status?status=APPROVED` endpoint is also preserved.
6. `GET /api/v1/proposals/{proposalId}/execution` explains action delivery attempts/errors.

## Persistence and delivery

- `monitored_sources`: enabled state, MQTT rate limit, actual ingestion count/time, connection mode, failure history and retry deadline.
- `ingested_transit_events`: immutable canonical JSON payload and event ID, plus delivery status, attempts, last error, retry deadline and confirmation time. This table doubles as a transactional outbox.
- `operational_proposals` and `operational_proposal_job_ids`: complete shared proposal DTO, ordered job IDs, optimistic version and action-delivery metadata.
- The existing `ddl-auto: update` creates these tables. This is the project's allowed DDL initialization approach, not a versioned Flyway migration system.
- Event insertion and source-counter update share one transaction. Repeated event IDs do not increment counters or create new rows.
- Kafka uses `acks=all` and producer idempotence. Delivery is marked PUBLISHED only after the send future succeeds. Failures stay PENDING, with exponential retry delay capped at five minutes. Retries survive PostgreSQL-backed restarts.
- A burst persists all events first; after the first Kafka error it returns PENDING_DELIVERY rather than blocking once per remaining event. Background delivery continues later.
- This is **at-least-once** delivery: a crash after broker acknowledgement but before database commit can resend the same event ID. Downstream consumers should deduplicate by event ID. There is no claim of exactly-once delivery across PostgreSQL and Kafka.

## Connectors and normalization

- **Pluggable `TransitConnector` SPI**: All 4 equal transit connectors (`TFNSW`, `TFL`, `HSL`, `MTA`) implement `TransitConnector` and advertise metadata/capabilities via `SourceStatusDto` on `GET /api/v1/sources`. Adding another transit system only requires registering a new `TransitConnector` Spring bean (and optional seed dataset) without modifying downstream services or UI code.
- **TfNSW (`TFNSW`)**: Polls configurable stops (`cebp.tfnsw.stops`) through the JSON Departure Monitor with the documented authorization header. Missing credentials or HTTP/parsing failures (including 401/429) activate deterministic seed replay and record a sanitized warning with backoff.
- **TfL (`TFL`)**: Polls configurable stops (`cebp.tfl.stops`) every 15 seconds, falling back to deterministic seed replay when offline or unreachable. Predictions without a published timetable do not imply known delays: delay and GPS/speed remain null when unavailable.
- **HSL (`HSL`)**: Uses Paho MQTT with configurable broker URL (`HSL_MQTT_BROKER_URL`), reconnect backoff, subscription to `/hfp/v2/journey/ongoing/vp/#`, and configurable rate limiting (1–500 events/sec), falling back to deterministic seed replay when offline. Excess messages are counted and dropped before persistence; MQTT QoS 0 is not lossless ingestion, while persisted events still have durable Kafka retries.
- **HSL `dl` normalization**: HSL's documented `dl` sign is opposite to the project notes: negative means late. Normalization negates it so CEBP `delaySeconds` is positive for lateness. Unknown telemetry remains null.
- **MTA (`MTA` — `MtaGtfsRtConnector`)**: Polls keyless MTA GTFS-Realtime Protobuf subway feeds (`com.google.transit:gtfs-realtime-bindings`), normalizing trip updates/vehicle positions into `NormalizedTransitEvent` and falling back to deterministic seed replay when offline or unreachable.
- **Deterministic Seed Replay (`TransitSeedReplayGenerator`)**: Authored synthetic seed datasets cover all 4 networks under `sample-data/` (`tfnsw-seed-events.json`, `tfl-seed-events.json`, `hsl-seed-events.json`, `mta-seed-events.json`)—not recordings of live operations. The same start time, run ID, source, and count produce identical events, and scheduled batches use deterministic 15-second time slots.
- **Source Lifecycle**: Sources can be paused; paused HTTP sources stop polling and MQTT messages are ignored. The MQTT connection closes on the next maintenance tick. An already in-flight event can finish while a pause is requested.

References: [TfNSW Departure Monitor](https://opendata.transport.nsw.gov.au/developers/api-basics), [TfL example requests](https://content.tfl.gov.uk/example-api-requests.pdf), [HSL HFP fields and MQTT protocol](https://digitransit.fi/en/developers/apis/5-realtime-api/vehicle-positions/high-frequency-positioning/), [MTA Real-Time Data Feeds](https://new.mta.info/developers).

## Proposal workflow and integration limits

Only PENDING proposals can be approved/rejected. Repeating the same decision is safe; changing a resolved decision or directly setting EXECUTED is rejected. Proposal DTOs and existing endpoint paths are unchanged. Validation rejects missing type/title/reason, invalid scaling targets and replay requests without job IDs.

Approval calls the existing Worker Manager contracts:

- `POST /api/v1/scaling/trigger` with `ScaleWorkerPoolRequest`.
- `POST /api/v1/jobs/replay` with the JSON job-ID array.

Core checks the scaling `decision` because the current Worker Manager can return HTTP 200 while its worker pool is unavailable. Scaling retries are bounded to three attempts with backoff. Replay success means Worker Manager acknowledged acceptance, not independently verified completion of every analytical job. The current Worker Manager replay implementation does not prove broker acknowledgement or reject all unknown IDs.

An `Idempotency-Key` header carries the proposal ID, but Worker Manager does not yet implement that protocol. Therefore replay failures are retained as APPROVED with an error and **are not blindly retried**. Inspect the receiver before creating another replay proposal. A process/database failure after the remote action but before local commit remains ambiguous; receiver-side idempotency is required to close that gap. No teammate service was modified.

Route mitigation proposals remain approved operator advisories. There is no external transit-dispatch API in the project, so Core does not falsely mark an advisory as physically executed.

## Verification

Run all repository Maven tests with `mvn test`, or Core and its dependency with `mvn -pl core-management-service -am test`.

Tests cover database round trips and null/empty job lists; event deduplication and source counts; Kafka failure/backoff/confirmed retry using a mocked producer; source pause/backoff; proposal validation/state/execution; OpenAPI and existing REST routes; all three payload formats; deterministic replay; actual Paho MQTT transport against a local miniature broker; HTTP authorization, quota fallback and Worker Manager request/response behavior against local HTTP servers.

Live TfL smoke test (network access required):

```sh
CEBP_LIVE_TFL=true mvn -pl core-management-service -am test
```

Real PostgreSQL and Kafka test (requires an existing disposable deployment; creates a test event and publishes it):

```sh
CEBP_REAL_INFRA=true \
CEBP_TEST_POSTGRES_URL=jdbc:postgresql://localhost:5432/core_db \
CEBP_TEST_KAFKA=localhost:9092 \
mvn -pl core-management-service -am test
```

The real infrastructure test checks the database product, persists an event, confirms Kafka delivery and receives the matching event using a Kafka consumer. It is skipped unless explicitly enabled. No production database cleanup is performed.

Verification limits in this workspace: Docker CLI/Desktop are absent; no TfNSW API key is configured. PostgreSQL/Kafka integration, authenticated TfNSW live ingestion, full Worker Manager/worker-pool operation, and live HSL broker traffic therefore remain separate integration checks. Local transport and contract tests do not establish availability of those external systems.

The root AGENTS.md and implementation-plan checkboxes have intentionally not been changed: edits are restricted to this module, and infrastructure verification remains outstanding.

Latest workspace verification: full reactor `CEBP_LIVE_TFL=true mvn package` succeeded (Java 25 runtime, compiler release 21). 25 tests were discovered: 24 passed, zero failures/errors, and the real PostgreSQL/Kafka test was skipped. The live TfL normalization test and local MQTT transport test passed. Offline packaging initially lacked Maven plugin dependencies; an online rerun resolved them. The JVM emitted dynamic-agent warnings and Hikari reported a clock-leap/thread-starvation warning during the run; neither caused test failures. Runtime testing on Java 21 and Docker remains outstanding.
