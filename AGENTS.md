# CEBP Project — Agent Context, General Scope & Current Resources

> **Document Purpose**: This is the authoritative onboarding and coordination document for all AI agents and developers working on the **CEBP (Concurrent and Event-Based Programming)** project: **A Distributed Public Transit Data Analytics Platform with Dynamic Worker Management**.

---

## 1. Current Workspace & Repository Status

### 1.1 Existing Files & Resources
| Resource Path | Description | Current Status |
| :--- | :--- | :--- |
| `../CEBP-w7 tldr.pdf` | Official architectural specification: *"A Distributed Data Analytics Platform with Dynamic Worker Management"* defining the 6 components, Kafka event flow, and Worker Manager responsibilities. | Read & analyzed |
| `../project submission requirements.txt` | Official course grading requirements: Java platform, >=3 distinct remote components, OpenAPI documentation, Kafka/event streaming, Single Source of Truth (SSOT) database, Docker containerization, Remote MCP Server (>=3 tools: read + propose), and an autonomous Agentic AI workflow. | Read & analyzed |
| `./README.md` | Root README of the Git repository (`https://github.com/Snowman23/CEBP.git`, branch `main`). | Updated with architecture & links |
| `./AGENTS.md` | This document — general scope, data source specifications, architecture, and status tracker for multi-agent collaboration. | Active |
| `./docs/IMPLEMENTATION_PLAN.md` | End-to-end phased implementation plan, directory structure, API/Kafka schemas, and verification checklist. | Active |

### 1.2 Implementation Status Summary
- **Audit Date (2026-12-07) — Build & Test Status on `feature/mcp-ai-ui-member4`**: `mvn test -pl common-events,core-management-service,worker-manager-service,analysis-worker -am` **PASSES** (Core: 28 run / 0 failures / 2 opt-in skipped; Worker Manager: 24/24 passing including `@SpringBootTest` + `/v3/api-docs` smoke test), and `web-client` (`npx vitest run` 34/34 passing + `npm run build`) **PASSES**.
- **Per-Workstream Status**:
  - **Foundation (`common-events`, `docker-compose.yml`, `.dockerignore`)**: Locked and installed; `core-management-service` includes `WORKER_MANAGER_BASE_URL` in `docker-compose.yml`, and root `.dockerignore` added to keep `web-client/node_modules`, `.git`, `.env`, and `.pbix` out of Docker build contexts; full-profile `docker compose up --build` end-to-end verification across all 6 containers still pending Member 3 & 4 backend completion.
  - **Member 1 (`core-management-service` `:8081`)**: Merged into `feature/mcp-ai-ui-member4` (28 tests run, 0 failures, 2 opt-in smoke/real-infra tests skipped) and live-verified against PostgreSQL + Redpanda + Worker Manager (`SCALE_WORKERS` proposal execution -> `EXECUTED`).
  - **Member 2 (`worker-manager-service` `:8082`)**: **Fixed, polished & verified (24/24 tests passing)** including unit tests, `MockMvc` controller tests, `@SpringBootTest` `/v3/api-docs` OpenAPI smoke test, and live smoke test with Core & Analysis Worker. Includes 5-minute TTL sliding latency histogram, smooth 10s sliding throughput, `pending > 0` guard on latency-driven scale-up, `DEAD` worker `currentJobId` cleanup + `DRAINING` preservation, synchronized retry/DLQ state, non-blocking batcher dispatch + empty-key eviction, `ErrorHandlingDeserializer`, `transit.events.raw` topic bean, `auto.offset.reset=latest` on telemetry, typed OpenAPI response records + `@ApiResponses`, blank `workerId` validation (`400`), and `Idempotency-Key` support on `/scaling/trigger` (`200` only) and `/jobs/replay`.
  - **Member 3 (`analysis-worker` `:8091` + `analytics-results-service` `:8083`)**: Day-1 starter stubs (`analysis-worker` bridged with `JOB_STARTED`/`JOB_FAILED` telemetry and non-destructive `scalePool`); full virtual worker pool, 3 concurrent analyzers, and `results_db` projector still pending Agent B.
  - **Member 4 (`mcp-agent-service` `:8084` + `web-client` `:3000`)**:
    - `web-client` (`:3000`): **Implemented, hardened & verified (`npx vitest run` 41/41 passing, `npm run build` passing)** on `feature/mcp-ai-ui-member4`. Includes all 5 views (including Simulation Lab), dual-transport Remote MCP Playground with Live defaults, required-field validation, & `result.isError` alerts, `AgentStatusDto` + run engine/trigger/duration diagnostics (`90s` agent timeout), `assertScalingSucceeded` fix, `HSL`-scoped MQTT diagnostics, `IN DLQ`/`AUTO-RETRIED`/`REPLAYED` badges + worker/timestamp columns, `DRAINING` freshness handling, Core `:8081` offline/loading states in Proposals + in-flight button feedback, keyboard focus rings on table rows & charts, and 16.7 KB optimized logo asset (down from 621 KB).
    - `mcp-agent-service` (`:8084`): **Implemented, hardened & verified (13/13 tests passing)** on `feature/mcp-ai-ui-member4`. Includes spec-compliant dual-transport Remote MCP Server (`McpSessionRegistry` with Java 21 `ReentrantLock` virtual-thread safety, idle eviction & `maxSseSessions`, `McpJsonRpcDispatcher` with strict JSON-RPC 2.0 validation & version negotiation, session validation before dispatch), 7 strictly validated MCP tools (`TransitOperationsMcpTools` with dynamic source enums and DLQ ID verification), `LoopbackMcpClient`, SSOT-safe `UpstreamPlatformClient` (no phantom proposals; `offlineFallbackEnabled=false` default), `AutonomousTransitOpsAgent` (`409 Conflict` lock response, partial Gemini failover preservation, `PendingProposalIndex`, Member 2-aligned scaling/scale-down) with `GeminiFunctionCallingEngine` (`thought` filtering, per-run proposal caps, final synthesis turn) and `DeterministicOpsReasoningEngine` failover, configurable CORS (`cebp.security.allowed-origins`), `JdkClientHttpRequestFactory`, and OpenAPI-documented `AgentControlController` (`/api/v1/agent/{investigate,runs,status}`, `/mcp/**` excluded from `/v3/api-docs`).

---

## 2. General Scope & Academic Requirements Checklist

Every agent writing code for this repository **must** enforce the following constraints from `project submission requirements.txt` and `CEBP-w7 tldr.pdf`:

1. **Java Platform**: All backend services (`core-management-service`, `worker-manager-service`, `analysis-worker`, `analytics-results-service`, `mcp-agent-service`) must be built on the **Java platform** (Java 21 LTS + Spring Boot 3.4+, utilizing Virtual Threads and concurrent/event-driven idioms).
2. **6 Distinct Components Communicating Remotely** (exceeds the minimum 3 required):
   - **Core Management Service**: Owns the main database (SSOT), ingests live public transit streams, and publishes raw business events to Kafka.
   - **Worker Manager**: Tracks workers, monitors heartbeats, tracks waiting tasks & throughput/latency, detects dead workers, manages dynamic scaling, and triggers retries for failed tasks.
   - **Analysis Workers**: Horizontally scalable worker nodes that consume analytical jobs from Kafka, compute transit analytics (delays, bunching, speed anomalies), and publish results to Kafka.
   - **Analytics Results Service**: Consumes analytical results from Kafka, stores read-optimized projections in its own store, and exposes them via HTTP APIs.
   - **Web Client**: Dashboard displaying real-time transit analytics, worker cluster health, Kafka lag/throughput, and AI agent proposals.
   - **AI Agent + Remote MCP Server**: Exposes a remotely accessible MCP server (`SSE` / `Streamable HTTP`) with >=3 tools and runs an autonomous agentic loop that investigates operational/transit data and proposes concrete improvements.
3. **Event Streaming (Maximum Grade Requirement)**: Use **Apache Kafka** (or Redpanda Kafka-compatible broker) as the central nervous system for event distribution, job scheduling, worker heartbeats, and result aggregation.
4. **Single Source of Truth (SSOT)**:
   - **ONLY `core-management-service` writes to the Main Database (`core_db`)**.
   - All other services (`worker-manager-service`, `analytics-results-service`) build their local views/projections strictly from Kafka events, message queues, or remote API calls.
5. **OpenAPI Documentation**:
   - **All HTTP APIs (except the MCP protocol endpoint)** must be documented following **OpenAPI 3.0/3.1 standards** (`springdoc-openapi-starter-webmvc-ui` exposing `/v3/api-docs` and `/swagger-ui.html` on every HTTP microservice).
6. **Containerization**: Full system deployment via **Docker & Docker Compose** (`docker-compose.yml`).
7. **Agentic AI & Remote MCP Server**:
   - Remote MCP Server with **at least 3 tools** (including at least 1 read tool and 1 change-proposal tool).
   - Autonomous agentic component performing a concrete operational task (NOT a generic chatbot): periodically or event-driven investigating worker lag, failed tasks, and public transit anomalies to propose worker scaling, event replays, or transit schedule/alert mitigations.

---

## 3. 4 Equal Public Transit Systems & Extensible Connector SPI

The system's real-time operational data comes from **4 equal public transit systems** selected from [`conduktor/public-streaming-api` (Transportation / Public Transit)](https://github.com/conduktor/public-streaming-api#development--testing): **Sydney (TfNSW)**, **London (TfL)**, **Helsinki (HSL)**, and **New York City (MTA)**. All 4 connectors implement a pluggable **`TransitConnector` SPI**, normalize payloads into `NormalizedTransitEvent`, and provide **live ingestion + deterministic seed replay fallback** (`TransitSeedReplayGenerator`) so every city runs reliably online or offline.

### 3.1 Sydney — Transport for NSW (TfNSW) Open Data
- **Portal & API Basics**: [https://opendata.transport.nsw.gov.au/developers/api-basics](https://opendata.transport.nsw.gov.au/developers/api-basics)
- **Server & Base URL**: `https://api.transport.nsw.gov.au/v1/` (HTTPS over port `443`)
- **Authentication**: Header `Authorization: apikey <TFNSW_API_KEY>` (via `TFNSW_API_KEY`).
- **Target Endpoints**:
  1. **Trip Planner Departure Monitor & Stop Finder (JSON)**: `GET /v1/tp/stop_finder` and `GET /v1/tp/departure_mon` (scheduled vs. estimated departures, routes, transport modes, and alerts).
  2. **GTFS-Realtime (Protobuf / `.pb`)**: `GET /v1/gtfs/realtime/buses`, `GET /v1/gtfs/vehiclepos/buses`, `GET /v1/gtfs/alerts/all`.
- **Live + Deterministic Replay Fallback**: When `TFNSW_API_KEY` is unset or live requests fail (`401`/`429`/network error), `TransitSeedReplayGenerator` replays deterministic Sydney seed payloads (`tfnsw-seed-events.json`).

### 3.2 London — Transport for London (TfL) Unified API
- **Docs**: [https://tfl.gov.uk/info-for/open-data-users/our-open-data](https://tfl.gov.uk/info-for/open-data-users/our-open-data)
- **Endpoint**: `GET https://api.tfl.gov.uk/StopPoint/{id}/Arrivals` (e.g., `490000015K`, `940GZZLUOXC` Oxford Circus)
- **Auth**: **No API key required** for standard polling (optional `app_key` for high rate limits).
- **Format**: JSON array of `Tfl.Api.Presentation.Entities.Prediction` objects (`vehicleId`, `naptanId`, `stationName`, `lineId`, `lineName`, `modeName`, `timeToStation`, `expectedArrival`, `towards`, `currentLocation`).
- **Live + Deterministic Replay Fallback**: Falls back to deterministic London seed payloads (`tfl-seed-events.json`) via `TransitSeedReplayGenerator` when offline or unreachable.

### 3.3 Helsinki — Helsinki Regional Transport (HSL)
- **Docs**: [https://digitransit.fi/en/developers/](https://digitransit.fi/en/developers/)
- **Broker URL**: `mqtt://mqtt.hsl.fi:1883` (Eclipse Paho MQTT Client in Java)
- **Auth**: **No API key required** (Public anonymous MQTT subscription).
- **Topic Subscription**: `/hfp/v2/journey/ongoing/vp/#` (supports mode filtering such as `/hfp/v2/journey/ongoing/vp/bus/#`, `/hfp/v2/journey/ongoing/vp/tram/#`).
- **Format**: High-frequency (1 Hz) compact JSON payload with root key `"VP"` (`desi`, `veh`, `tst`, `lat`, `long`, `spd`, `hdg`, `dl` negated to positive `delaySeconds` for lateness, `stop`, `oday`), guarded by configurable rate limiting (1–500 events/sec).
- **Live + Deterministic Replay Fallback**: Falls back to deterministic Helsinki seed payloads (`hsl-seed-events.json`) via `TransitSeedReplayGenerator` when the broker is offline or unreachable.

### 3.4 New York City — MTA Real-Time Data Feeds
- **Docs**: [https://new.mta.info/developers](https://new.mta.info/developers)
- **Endpoints**:
  - Subway GTFS-RT (Keyless): `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace`, `nyct%2Fgtfs`, `nyct%2Fgtfs-bdfm`, `camsys%2Fsubway-alerts`
  - Bus Time API (optional): Requires `MTA_API_KEY` query parameter.
- **Format**: GTFS-Realtime Protocol Buffers (`com.google.transit:gtfs-realtime-bindings`) parsed by `MtaGtfsRtConnector`.
- **Live + Deterministic Replay Fallback**: Falls back to deterministic NYC seed payloads (`mta-seed-events.json`) via `TransitSeedReplayGenerator` when offline or unreachable.

### 3.5 Extensible `TransitConnector` SPI & Dynamic UI/Analytics Discovery
- **Pluggable Backend**: Adding a new transit system only requires implementing a `TransitConnector` Spring bean in `core-management-service` emitting `NormalizedTransitEvent` records (plus an optional deterministic seed dataset in `TransitSeedReplayGenerator`).
- **Capability Metadata**: `GET /api/v1/sources` returns `SourceStatusDto` entries describing each discovered connector's state, mode (`LIVE` vs `REPLAY`), ingestion metrics, and capabilities, while `POST /api/v1/ingest/simulate-burst?eventCount=50[&source=...]` supports all-source or single-source bursts.
- **Zero-Hardcoding Downstream**: Kafka topics, `worker-manager-service`, `analysis-worker`, `analytics-results-service`, `mcp-agent-service`, and `web-client` inspect `source` and `SourceStatusDto` dynamically rather than branching on hardcoded city names.

---

## 4. Canonical Event Schema (`NormalizedTransitEvent`)

Regardless of whether an event originates from **TfNSW (Sydney)**, **TfL (London)**, **HSL (Helsinki)**, or **MTA (NYC)**, `core-management-service` normalizes it into a single canonical schema before persisting to `core_db` and publishing to Kafka (`transit.events.raw`):

```json
{
  "eventId": "uuid-v4",
  "source": "TFNSW | TFL | HSL | MTA | SIMULATOR",
  "ingestedAt": "2026-11-15T15:40:00Z",
  "eventTimestamp": "2026-11-15T15:39:58Z",
  "transportMode": "TRAIN | METRO | BUS | TRAM | FERRY",
  "agencyId": "SydneyTrains",
  "routeId": "T1",
  "routeName": "T1 North Shore & Western Line",
  "directionId": "1",
  "vehicleId": "A42",
  "stopId": "200060",
  "stopName": "Central Station",
  "latitude": -33.8830,
  "longitude": 151.2070,
  "speedMps": 14.2,
  "heading": 180,
  "delaySeconds": 185,
  "timeToStationSeconds": 120,
  "expectedArrival": "2026-11-15T15:41:58Z",
  "occupancyStatus": "MANY_SEATS_AVAILABLE",
  "rawAttributes": {
    "platformName": "Platform 16",
    "towards": "Berowra"
  }
}
```

---

## 5. System Architecture & Kafka Event Flow (Per PDF Spec)

```mermaid
flowchart TB
    subgraph External["External Public Transit Streams"]
        TFNSW["Transport for NSW (Sydney)<br/>REST JSON & GTFS-RT"]
        TFL["Transport for London (TfL)<br/>REST /StopPoint/{id}/Arrivals"]
        HSL["Helsinki (HSL)<br/>MQTT mqtt://mqtt.hsl.fi:1883"]
        MTA["NYC MTA<br/>GTFS-RT Feeds"]
    end

    subgraph Core["1. Core Management Service (:8081)"]
        INGEST["Multi-Source Ingestion Adapters"]
        COREDB[("Main PostgreSQL DB<br/>(Single Source of Truth)")]
        COREAPI["OpenAPI REST Controller<br/>(Sources, Config, Proposals)"]
    end

    subgraph Kafka["Apache Kafka / Redpanda Cluster (:9092)"]
        T_RAW[["Topic: transit.events.raw"]]
        T_JOBS[["Topic: analytics.jobs"]]
        T_HB[["Topic: worker.heartbeats"]]
        T_STATUS[["Topic: analytics.job-status"]]
        T_RES[["Topic: analytics.results"]]
        T_DLQ[["Topic: analytics.jobs.dlq"]]
    end

    subgraph WM["2. Worker Manager (:8082)"]
        SCHED["Job Batcher & Dispatcher"]
        REG["Worker Registry & Heartbeat Monitor"]
        SCALER["Dynamic Autoscaler & Retry Engine"]
        WMAPI["OpenAPI REST Controller<br/>(Workers, Lag, Throughput, Retries)"]
    end

    subgraph Workers["3. Analysis Workers Pool (:8091..809N)"]
        W1["Analysis Worker #1"]
        W2["Analysis Worker #2"]
        WN["Analysis Worker #N (Dynamic)"]
    end

    subgraph Results["4. Analytics Results Service (:8083)"]
        RESCONS["Results Consumer & Projector"]
        RESDB[("Read Store / Projection DB<br/>(Derived strictly from Kafka)")]
        RESAPI["OpenAPI REST + SSE Controller<br/>(Delays, Bunching, Anomalies)"]
    end

    subgraph AI["6. AI Agent + Remote MCP Server (:8084)"]
        MCP["Remote MCP Server (SSE / HTTP)<br/>Tools: Read Metrics/Lag + Propose Actions"]
        AGENT["Autonomous Transit & Ops Agent<br/>(Scheduled / Event-Triggered Investigation)"]
    end

    subgraph UI["5. Web Client (:3000)"]
        DASH["React / TypeScript Dashboard<br/>Analytics, Worker Scaling & AI Proposals"]
    end

    TFNSW & TFL & HSL & MTA --> INGEST
    INGEST --> COREDB
    INGEST --> T_RAW

    T_RAW --> SCHED
    SCHED --> T_JOBS
    T_JOBS --> W1 & W2 & WN
    W1 & W2 & WN --> T_HB
    W1 & W2 & WN --> T_STATUS
    W1 & W2 & WN --> T_RES
    T_HB & T_STATUS --> REG
    REG --> SCALER
    SCALER -.->|"Spawn / Stop Workers & Retry"| Workers
    SCALER --> T_DLQ

    T_RES --> RESCONS
    RESCONS --> RESDB
    RESDB --> RESAPI

    MCP <-->|"HTTP Reads"| RESAPI & WMAPI & COREAPI
    MCP -->|"HTTP Proposals"| COREAPI & WMAPI
    AGENT <-->|"MCP Protocol"| MCP

    DASH <-->|"OpenAPI HTTP / SSE"| COREAPI & WMAPI & RESAPI
```

---

## 6. Architectural Simplifications (High Grade, Low Friction)

To maximize reliability during development and the live lab demonstration while staying 100% within the PDF and grading specs:
1. **Virtual Worker Pool (`analysis-worker`)**: Instead of slow/fragile Docker-in-Docker container spawning, `analysis-worker` hosts a **Dynamic Virtual Worker Pool** (using Java 21 Virtual Threads & isolated Kafka consumer instances `worker-1..N`). Scaling up/down via `POST /api/v1/worker-pool/scale` or killing a specific worker (`POST /api/v1/worker-pool/{id}/kill`) takes `<100ms` and works identically on Windows, macOS, and Linux.
2. **4 Equal Live + Deterministic Replay Connectors (JSON & GTFS-RT)**:
   - All 4 transit networks (**TfNSW** REST JSON, **TfL** REST JSON, **HSL** MQTT JSON, and **MTA** GTFS-RT Protobuf) implement the pluggable `TransitConnector` SPI with both **live ingestion** and **deterministic seed replay fallback** (`TransitSeedReplayGenerator`), ensuring continuous, repeatable traffic out-of-the-box online or offline.
3. **Strict & Simple Single Source of Truth (SSOT)**:
   - Only `core-management-service` uses the PostgreSQL container (`core_db`).
   - `worker-manager-service` and `analytics-results-service` use lightweight in-memory / H2 read projections rebuilt strictly from Kafka events.
4. **4 Consolidated Kafka Topics**:
   - `transit.events.raw` (Core -> Worker Manager)
   - `analytics.jobs` (Worker Manager -> Analysis Workers)
   - `worker.telemetry` (Analysis Workers -> Worker Manager: unified heartbeats + job status/latency)
   - `analytics.results` (Analysis Workers -> Analytics Results Service)

---

## 7. 4-Way Team Split (Parallel & Independent Workstreams)

Each team member owns isolated Maven modules / directories and communicates exclusively through the shared `common-events` DTOs and documented OpenAPI / Kafka contracts:

| Member | Owned Modules & Ports | Primary Responsibilities | Independent Testing Strategy |
| :--- | :--- | :--- | :--- |
| **Member 1**<br/>*(Ingestion & SSOT)* | `core-management-service` (`:8081`) + `core_db` (Postgres) | • Main DB schema (SSOT)<br/>• Pluggable `TransitConnector` SPI with 4 equal live + replay connectors (**TfNSW**, **TfL**, **HSL MQTT**, **MTA GTFS-RT**) + `TransitSeedReplayGenerator` & per-source Burst Generator<br/>• Publish `transit.events.raw`<br/>• Proposals CRUD API (`/api/v1/proposals`) | Run with Redpanda + Postgres; trigger `/api/v1/ingest/simulate-burst` and verify messages in Kafka UI. |
| **Member 2**<br/>*(Worker Manager)* | `worker-manager-service` (`:8082`) | • Consume `transit.events.raw` & batch into `analytics.jobs`<br/>• Track workers & 5s heartbeats from `worker.telemetry`<br/>• Track waiting tasks, p50/p95/p99 latency & throughput<br/>• Detect dead workers (>15s), trigger retries (max 3) & dynamic scaling | Built-in test generator publishes mock raw events & worker telemetry to verify scaling & retry logic standalone. |
| **Member 3**<br/>*(Workers & Results)* | `analysis-worker` (`:8091`) + `analytics-results-service` (`:8083`) | • Dynamic Virtual Worker Pool (spawn/kill worker instances, emit 5s heartbeats)<br/>• Delay, Bunching & Speed Anomaly processors<br/>• Publish `analytics.results`<br/>• Read projection store & OpenAPI + SSE APIs (`:8083`) | Publish fixture `AnalyticalJobMessage` to `analytics.jobs` and verify computed results on `:8083/swagger-ui.html`. |
| **Member 4**<br/>*(MCP, AI Agent & UI)* | `mcp-agent-service` (`:8084`) + `web-client` (`:3000`) | • **Remote MCP Server** (`/mcp/sse`) with Read & Propose tools<br/>• **Autonomous Ops AI Agent** (Gemini Free Tier + deterministic fallback)<br/>• **React + TS Dashboard** (Transit analytics, Worker cluster control, AI Proposals approval) | Develop against mock OpenAPI JSON fixtures first, then switch base URLs to `:8081`, `:8082`, `:8083`. |

---

## 8. Agent Coordination Rules & Conventions

When multiple agents or developers work on this repository:
1. **Work inside `CEBP/`**: All application code, `pom.xml`, and `docker-compose.yml` belong inside the Git repository directory `CEBP/`.
2. **Respect Single Source of Truth**: Never connect `worker-manager-service`, `analysis-worker`, or `analytics-results-service` directly to `core_db`. Only `core-management-service` connects to `core_db`.
3. **Maintain OpenAPI Annotations**: Every `@RestController` in every service (except the MCP protocol transport endpoint) must include `@Tag` and `@Operation` annotations from `io.swagger.v3.oas.annotations` so `/swagger-ui.html` and `/v3/api-docs` are always complete.
4. **Update Status**: Whenever a module or phase in `docs/IMPLEMENTATION_PLAN.md` is completed, update its status checkbox `[x]` in `docs/IMPLEMENTATION_PLAN.md` and `AGENTS.md`.
