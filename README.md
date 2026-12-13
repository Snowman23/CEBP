# CEBP — Distributed Public Transit Data Analytics Platform with Dynamic Worker Management

A distributed event-driven software application built on the **Java 21 & Spring Boot** platform using **Apache Kafka (Redpanda)**, **PostgreSQL**, **OpenAPI 3**, **Docker Compose**, and a **Remote Model Context Protocol (MCP) Server + Autonomous AI Operations Agent**.

---

## Documentation & Agent Onboarding

- **[`AGENTS.md`](./AGENTS.md)** — General Scope, Academic Requirements, Public Transit Data Sources (4 Equal Systems: TfNSW, TfL, HSL, MTA — Extensible Connector SPI), Canonical Event Schema, and Multi-Agent Coordination Guide.
- **[`docs/IMPLEMENTATION_PLAN.md`](./docs/IMPLEMENTATION_PLAN.md)** — Master Phased Implementation Plan, Project Directory Structure, Kafka Topic Contracts, OpenAPI Endpoints, Worker Manager Scaling Protocol, and Remote MCP Server Tools.

---

## System Architecture (6 Components)

| # | Component | Port | Responsibility |
| :-: | :--- | :-: | :--- |
| **1** | **`core-management-service`** | `8081` | **Single Source of Truth (SSOT)**. Owns `core_db` (PostgreSQL), ingests 4 equal public transit feeds (**Sydney TfNSW**, **London TfL**, **Helsinki HSL**, **NYC MTA**) via a pluggable `TransitConnector` SPI, stores canonical events & operational proposals, and publishes raw business events to Kafka (`transit.events.raw`). |
| **2** | **`worker-manager-service`** | `8082` | Registers workers, monitors 5s heartbeats (`worker.heartbeats`), groups raw events into analytical jobs (`analytics.jobs`), tracks waiting tasks & p50/p95/p99 latency, detects dead workers, dynamically scales workers, and retries failed tasks (`analytics.jobs.dlq`). |
| **3** | **`analysis-worker`** (`1..N`) | `8091+` | Horizontally scalable worker nodes consuming `analytics.jobs`, executing concurrent route delay, vehicle bunching, and speed anomaly analyses, and publishing results to `analytics.results`. |
| **4** | **`analytics-results-service`** | `8083` | Consumes `analytics.results` from Kafka, builds an isolated read-optimized projection store (`results_db`), and exposes OpenAPI-documented HTTP REST & SSE streaming APIs. |
| **5** | **`web-client`** | `3000` | React + TypeScript dashboard displaying real-time transit analytics, worker cluster health, Kafka throughput/lag, and AI agent operational proposals. |
| **6** | **`mcp-agent-service`** | `8084` | Exposes a **Remote MCP Server** (`/mcp/sse`) with 7 tools (read anomalies/worker lag + propose worker scaling/job replay/transit mitigations) and runs an **Autonomous Transit & Operations AI Agent**. |

---

## Real-Time Public Transit Data Sources

Selected from [`conduktor/public-streaming-api` (Transportation / Public Transit)](https://github.com/conduktor/public-streaming-api#development--testing), all **4 public transit systems** operate on an **equal footing** via the pluggable `TransitConnector` SPI, each supporting live ingestion plus deterministic seed replay fallback (`TransitSeedReplayGenerator`):

1. **[Transport for NSW (TfNSW) Open Data](https://opendata.transport.nsw.gov.au/developers/api-basics)** (Sydney, Australia)
   - Base URL: `https://api.transport.nsw.gov.au/v1/` (`Authorization: apikey <TFNSW_API_KEY>`)
   - Feeds: Trip Planner Departure Monitor JSON (`/v1/tp/departure_mon`) & GTFS-Realtime Protobuf feeds, with built-in deterministic seed replay fallback when offline or unauthenticated.
2. **[Transport for London (TfL) API](https://tfl.gov.uk/info-for/open-data-users/our-open-data)** (London, UK)
   - Endpoint: `https://api.tfl.gov.uk/StopPoint/{id}/Arrivals` (Keyless JSON arrival predictions), with deterministic seed replay fallback when offline or rate-limited.
3. **[Helsinki Regional Transport (HSL)](https://digitransit.fi/en/developers/)** (Helsinki, Finland)
   - Broker: `mqtt://mqtt.hsl.fi:1883` (`/hfp/v2/journey/ongoing/vp/#` — Keyless 1 Hz real-time MQTT JSON vehicle telemetry), with rate limiting and deterministic seed replay fallback when offline.
4. **[MTA Real-Time Data Feeds](https://new.mta.info/developers)** (New York City, USA)
   - Endpoint: `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/...` (Keyless GTFS-Realtime Protobuf subway feeds), with deterministic seed replay fallback when offline or unreachable.

## Extending to Additional Transit Systems

- **Backend (`core-management-service`)**: Implement a new `TransitConnector` SPI bean normalizing upstream messages into `NormalizedTransitEvent` (and optionally register a deterministic seed dataset in `TransitSeedReplayGenerator`).
- **Discovery & Control**: Connectors are auto-discovered and exposed dynamically via `GET /api/v1/sources` (`SourceStatusDto` capabilities) and `POST /api/v1/ingest/simulate-burst?eventCount=50[&source=...]`.
- **Analytics & Web UI**: Downstream Kafka topics, `analysis-worker`, `analytics-results-service`, `mcp-agent-service`, and `web-client` process and render any registered `source` dynamically without hardcoded city branches.
