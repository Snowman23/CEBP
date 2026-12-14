import { MOCK_MCP_TOOLS } from './mcpToolDefaults';
import type {
  AgentInvestigationRun,
  AgentStatusDto,
  AnomalySeverity,
  BurstResponse,
  ClusterMetricSample,
  FailedJobDto,
  IngestStatusDto,
  McpJsonRpcResponse,
  OperationalProposalDto,
  PendingOutboxEventDto,
  ProposalExecutionDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  SourceDiagnosticsDto,
  SourceStatusDto,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto,
  WorkerNodeDto,
  WorkerPoolSnapshot,
  WorkerStatus
} from '../types/cebp';

export { MOCK_MCP_TOOLS };

function minutesAgoIso(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function secondsAgoIso(seconds: number): string {
  return new Date(Date.now() - seconds * 1_000).toISOString();
}

function shortId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 8)}`;
}

function computeHealthStatus(avgDelay: number): string {
  if (avgDelay > 300) return 'CRITICAL_DELAY';
  if (avgDelay > 150) return 'MODERATE_DELAY';
  return 'HEALTHY';
}

class MockSimulationEngine {
  private sources: SourceStatusDto[];
  private workers: WorkerNodeDto[];
  private clusterMeta: {
    waitingTasksCount: number;
    completedTasksTotal: number;
    failedTasksTotal: number;
    throughputTasksPerSec: number;
    p50: number;
    p95: number;
    p99: number;
    autoScalingEnabled: boolean;
    lastScalingDecision: string;
  };
  private failedJobs: FailedJobDto[];
  private routes: RouteAnalyticsSummaryDto[];
  private anomalies: TransitAnomalyDto[];
  private proposals: OperationalProposalDto[];
  private agentRuns: AgentInvestigationRun[];
  private metricHistory: ClusterMetricSample[];
  private totalBatchesAnalyzed = 48;
  private hslRateLimit = 50;
  private sseListeners = new Set<(route: RouteAnalyticsSummaryDto) => void>();

  constructor() {
    this.sources = [
      {
        source: 'TFNSW',
        displayName: 'Transport for NSW Open Data (Sydney)',
        enabled: true,
        mode: 'LIVE_REST_JSON',
        ingestedEventsCount: 1420,
        lastEventAt: secondsAgoIso(3),
        endpointSummary: 'https://api.transport.nsw.gov.au/v1/tp/departure_mon',
        protocol: 'REST_JSON',
        toggleable: true,
        supportsManualPoll: true,
        supportsRateLimit: false
      },
      {
        source: 'TFL',
        displayName: 'Transport for London Unified API (StopPoint Arrivals)',
        enabled: true,
        mode: 'LIVE_KEYLESS_JSON',
        ingestedEventsCount: 1280,
        lastEventAt: secondsAgoIso(4),
        endpointSummary: 'https://api.tfl.gov.uk/StopPoint/{id}/Arrivals',
        protocol: 'REST_JSON',
        toggleable: true,
        supportsManualPoll: true,
        supportsRateLimit: false
      },
      {
        source: 'HSL',
        displayName: 'Helsinki Regional Transport (HFP v2 MQTT Stream)',
        enabled: true,
        mode: 'LIVE_KEYLESS_MQTT',
        ingestedEventsCount: 1960,
        lastEventAt: secondsAgoIso(2),
        endpointSummary: 'mqtt://mqtt.hsl.fi:1883 (/hfp/v2/journey/ongoing/vp/#)',
        rateLimitPerSecond: this.hslRateLimit,
        protocol: 'MQTT',
        toggleable: true,
        supportsManualPoll: false,
        supportsRateLimit: true
      },
      {
        source: 'MTA',
        displayName: 'NYC MTA Real-Time GTFS-RT Feeds',
        enabled: true,
        mode: 'LIVE_GTFS_RT',
        ingestedEventsCount: 1310,
        lastEventAt: secondsAgoIso(4),
        endpointSummary: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace',
        protocol: 'GTFS_RT',
        toggleable: true,
        supportsManualPoll: true,
        supportsRateLimit: false
      }
    ];

    this.workers = [
      {
        workerId: 'worker-1',
        status: 'ACTIVE',
        currentJobId: 'job-tfnsw-t1-891',
        processedJobsCount: 38,
        failedJobsCount: 1,
        lastHeartbeatAt: secondsAgoIso(2)
      },
      {
        workerId: 'worker-2',
        status: 'BUSY',
        currentJobId: 'job-hsl-550-214',
        processedJobsCount: 34,
        failedJobsCount: 0,
        lastHeartbeatAt: secondsAgoIso(1)
      },
      {
        workerId: 'worker-3',
        status: 'ACTIVE',
        currentJobId: null,
        processedJobsCount: 29,
        failedJobsCount: 0,
        lastHeartbeatAt: secondsAgoIso(3)
      }
    ];

    this.clusterMeta = {
      waitingTasksCount: 4,
      completedTasksTotal: 101,
      failedTasksTotal: 2,
      throughputTasksPerSec: 4.8,
      p50: 84,
      p95: 312,
      p99: 640,
      autoScalingEnabled: true,
      lastScalingDecision: 'Steady at 3 active virtual workers (waitingTasks=4 <= threshold 30)'
    };

    this.failedJobs = [
      {
        jobId: 'job-dlq-7741',
        jobType: 'HEADWAY_BUNCHING',
        source: 'TFNSW',
        routeId: '333',
        attemptCount: 3,
        lastWorkerId: 'worker-1',
        errorMessage: 'Transient worker timeout after 30000ms processing Bondi Junction headway window',
        failedAt: minutesAgoIso(6),
        replayed: false
      }
    ];

    this.routes = [
      {
        source: 'TFNSW',
        transportMode: 'TRAIN',
        routeId: 'T1',
        routeName: 'T1 North Shore & Western Line',
        analyzedEventsCount: 540,
        averageDelaySeconds: 328.4,
        p95DelaySeconds: 610.0,
        maxDelaySeconds: 745.0,
        onTimePercentage: 58.2,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 14.8,
        healthStatus: 'CRITICAL_DELAY',
        lastUpdatedAt: secondsAgoIso(4)
      },
      {
        source: 'TFNSW',
        transportMode: 'BUS',
        routeId: '333',
        routeName: '333 Circular Quay to North Bondi',
        analyzedEventsCount: 410,
        averageDelaySeconds: 214.0,
        p95DelaySeconds: 420.0,
        maxDelaySeconds: 495.0,
        onTimePercentage: 69.5,
        bunchedVehiclesCount: 3,
        speedAnomaliesCount: 1,
        averageSpeedMps: 6.9,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(6)
      },
      {
        source: 'TFNSW',
        transportMode: 'FERRY',
        routeId: 'F1',
        routeName: 'F1 Manly to Circular Quay',
        analyzedEventsCount: 285,
        averageDelaySeconds: 64.2,
        p95DelaySeconds: 140.0,
        maxDelaySeconds: 175.0,
        onTimePercentage: 94.1,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 11.2,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(5)
      },
      {
        source: 'TFL',
        transportMode: 'METRO',
        routeId: 'Central',
        routeName: 'London Underground Central Line',
        analyzedEventsCount: 420,
        averageDelaySeconds: 138.0,
        p95DelaySeconds: 295.0,
        maxDelaySeconds: 360.0,
        onTimePercentage: 82.3,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 12.1,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(5)
      },
      {
        source: 'TFL',
        transportMode: 'BUS',
        routeId: '148',
        routeName: 'TfL Bus 148 Camberwell Green to White City',
        analyzedEventsCount: 360,
        averageDelaySeconds: 245.5,
        p95DelaySeconds: 470.0,
        maxDelaySeconds: 540.0,
        onTimePercentage: 65.0,
        bunchedVehiclesCount: 2,
        speedAnomaliesCount: 1,
        averageSpeedMps: 5.2,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(6)
      },
      {
        source: 'TFL',
        transportMode: 'METRO',
        routeId: 'victoria',
        routeName: 'London Underground Victoria Line',
        analyzedEventsCount: 495,
        averageDelaySeconds: 86.0,
        p95DelaySeconds: 185.0,
        maxDelaySeconds: 240.0,
        onTimePercentage: 90.4,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 13.8,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(4)
      },
      {
        source: 'HSL',
        transportMode: 'TRAM',
        routeId: 'TRAM-4',
        routeName: 'HSL Tram 4 Katajanokka - Munkkiniemi',
        analyzedEventsCount: 620,
        averageDelaySeconds: 48.3,
        p95DelaySeconds: 112.0,
        maxDelaySeconds: 158.0,
        onTimePercentage: 95.6,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 8.7,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(2)
      },
      {
        source: 'HSL',
        transportMode: 'BUS',
        routeId: '550',
        routeName: 'HSL Trunk Line 550 Itäkeskus - Westend',
        analyzedEventsCount: 690,
        averageDelaySeconds: 168.4,
        p95DelaySeconds: 325.0,
        maxDelaySeconds: 410.0,
        onTimePercentage: 78.2,
        bunchedVehiclesCount: 2,
        speedAnomaliesCount: 0,
        averageSpeedMps: 10.1,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(3)
      },
      {
        source: 'HSL',
        transportMode: 'METRO',
        routeId: 'M1',
        routeName: 'HSL Metro M1 Vuosaari - Matinkylä',
        analyzedEventsCount: 510,
        averageDelaySeconds: 52.0,
        p95DelaySeconds: 120.0,
        maxDelaySeconds: 165.0,
        onTimePercentage: 94.8,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 15.2,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(4)
      },
      {
        source: 'MTA',
        transportMode: 'METRO',
        routeId: 'A',
        routeName: 'NYC Subway A Eighth Avenue Express',
        analyzedEventsCount: 445,
        averageDelaySeconds: 192.0,
        p95DelaySeconds: 380.0,
        maxDelaySeconds: 455.0,
        onTimePercentage: 73.1,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 13.4,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(5)
      },
      {
        source: 'MTA',
        transportMode: 'METRO',
        routeId: '7',
        routeName: 'NYC Subway 7 Flushing Express',
        analyzedEventsCount: 410,
        averageDelaySeconds: 112.5,
        p95DelaySeconds: 235.0,
        maxDelaySeconds: 295.0,
        onTimePercentage: 85.4,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 12.9,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(6)
      },
      {
        source: 'MTA',
        transportMode: 'BUS',
        routeId: 'M15-SBS',
        routeName: 'NYC Bus M15 Select Bus Service',
        analyzedEventsCount: 380,
        averageDelaySeconds: 256.0,
        p95DelaySeconds: 490.0,
        maxDelaySeconds: 580.0,
        onTimePercentage: 64.2,
        bunchedVehiclesCount: 2,
        speedAnomaliesCount: 1,
        averageSpeedMps: 5.8,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(7)
      }
    ];

    this.anomalies = [
      {
        anomalyId: 'anom-t1-901',
        source: 'TFNSW',
        routeId: 'T1',
        routeName: 'T1 North Shore & Western Line',
        anomalyType: 'SEVERE_DELAY',
        severity: 'CRITICAL',
        vehicleId: 'NSW-T1-A42',
        stopName: 'Central Station Platform 16',
        description: 'Mean route delay reached 328s; train NSW-T1-A42 delayed 745s approaching Central Station.',
        metricValue: 745.0,
        detectedAt: minutesAgoIso(2)
      },
      {
        anomalyId: 'anom-tfl-148',
        source: 'TFL',
        routeId: '148',
        routeName: 'TfL Bus 148 Camberwell Green to White City',
        anomalyType: 'STALLED_VEHICLE',
        severity: 'HIGH',
        vehicleId: 'LTZ-148-08',
        stopName: 'Victoria Station / Grosvenor Gardens',
        description: 'Vehicle speed dropped below 0.4 m/s outside stop geofence for 190s.',
        metricValue: 0.3,
        detectedAt: minutesAgoIso(4)
      },
      {
        anomalyId: 'anom-hsl-550',
        source: 'HSL',
        routeId: '550',
        routeName: 'HSL Trunk Line 550 Itäkeskus - Westend',
        anomalyType: 'VEHICLE_BUNCHING',
        severity: 'HIGH',
        vehicleId: 'HSL-550-214',
        stopName: 'Leppävaara Station',
        description: 'Trunk bus pair bunched within 58s headway along Kehä I westbound corridor.',
        metricValue: 58.0,
        detectedAt: minutesAgoIso(5)
      },
      {
        anomalyId: 'anom-mta-a',
        source: 'MTA',
        routeId: 'A',
        routeName: 'NYC Subway A Eighth Avenue Express',
        anomalyType: 'SEVERE_DELAY',
        severity: 'HIGH',
        vehicleId: 'MTA-A-4102',
        stopName: '14 St - 8 Av',
        description: 'Signal hold caused 455s cumulative delay on southbound express run.',
        metricValue: 455.0,
        detectedAt: minutesAgoIso(6)
      },
      {
        anomalyId: 'anom-333-412',
        source: 'TFNSW',
        routeId: '333',
        routeName: '333 Circular Quay to North Bondi',
        anomalyType: 'VEHICLE_BUNCHING',
        severity: 'MEDIUM',
        vehicleId: 'NSW-BUS-333-19',
        stopName: 'Bondi Junction Interchange',
        description: '3 bus pairs bunched within 65s headway along Oxford St corridor.',
        metricValue: 65.0,
        detectedAt: minutesAgoIso(8)
      },
      {
        anomalyId: 'anom-mta-m15',
        source: 'MTA',
        routeId: 'M15-SBS',
        routeName: 'NYC Bus M15 Select Bus Service',
        anomalyType: 'VEHICLE_BUNCHING',
        severity: 'MEDIUM',
        vehicleId: 'MTA-M15-6118',
        stopName: '2 Av / E 42 St',
        description: 'Two southbound buses bunched within 72s headway approaching Midtown.',
        metricValue: 72.0,
        detectedAt: minutesAgoIso(10)
      }
    ];

    this.proposals = [
      {
        proposalId: 'prop-syd-t1-01',
        proposalType: 'ROUTE_MITIGATION_ALERT',
        status: 'PENDING',
        targetSource: 'TFNSW',
        targetRouteId: 'T1',
        requestedWorkerCount: null,
        targetJobIds: null,
        title: 'Mitigate SEVERE_DELAY on Sydney Trains T1',
        reason: 'Route T1 average delay exceeded 300s SLA (328.4s avg, 745s max near Central Station Platform 16).',
        recommendedAction:
          'Insert 90s dwell buffer at Town Hall & Redfern and prioritize TFNSW:T1 Kafka partition processing.',
        createdByAgent: 'AutonomousTransitOpsAgent (via MCP)',
        createdAt: minutesAgoIso(2),
        resolvedAt: null
      },
      {
        proposalId: 'prop-scale-00',
        proposalType: 'SCALE_WORKERS',
        status: 'EXECUTED',
        targetSource: null,
        targetRouteId: null,
        requestedWorkerCount: 3,
        targetJobIds: null,
        title: 'Scale Analysis Worker Pool to 3 instances',
        reason: 'Multi-city peak traffic pushed p95 latency above 1400ms during peak window.',
        recommendedAction: 'Invoke POST /api/v1/worker-pool/scale with targetWorkerCount=3',
        createdByAgent: 'AutonomousTransitOpsAgent (via MCP)',
        createdAt: minutesAgoIso(14),
        resolvedAt: minutesAgoIso(13)
      }
    ];

    this.agentRuns = [
      {
        runId: 'run-init-82f1',
        timestamp: minutesAgoIso(2),
        mcpToolsInvoked: [
          'get_worker_cluster_status',
          'list_failed_analytical_jobs',
          'get_transit_anomalies',
          'get_route_performance',
          'propose_transit_mitigation'
        ],
        anomaliesInspected: 6,
        workerQueueDepthInspected: 4,
        proposalsCreated: [this.proposals[0]],
        summary:
          'Cluster latency healthy (p95=312ms), 1 DLQ job noted on Route 333, and critical delay detected on TfNSW T1 (745s max). Submitted Route Mitigation proposal.',
        reasoningSteps: [
          'Read worker cluster status via get_worker_cluster_status() -> 3 ACTIVE, 4 waiting tasks.',
          'Checked DLQ via list_failed_analytical_jobs() -> 1 failed job (job-dlq-7741).',
          'Queried high-severity anomalies -> TfNSW T1 CRITICAL delay (745s) & Route 333 bunching.',
          'Inspected TfNSW T1 via get_route_performance("TFNSW", "T1") -> 58.2% on-time.',
          'Called propose_transit_mitigation() to create operational proposal prop-syd-t1-01.'
        ],
        engineUsed: 'DETERMINISTIC_FALLBACK',
        triggerType: 'SCHEDULED',
        durationMs: 42
      }
    ];

    this.metricHistory = Array.from({ length: 14 }, (_, idx) => {
      const minutesBack = (13 - idx) * 0.5;
      const wave = Math.sin(idx * 0.7) * 45;
      return {
        timestamp: new Date(Date.now() - minutesBack * 60_000).toISOString(),
        p50: Math.round(78 + wave * 0.35),
        p95: Math.round(285 + wave * 1.4),
        p99: Math.round(590 + wave * 2.1),
        waitingTasks: Math.max(0, Math.round(5 + Math.cos(idx * 0.8) * 4)),
        throughput: Number((4.4 + Math.sin(idx * 0.5) * 1.2).toFixed(1)),
        activeWorkers: 3
      };
    });
  }

  subscribeSse(listener: (route: RouteAnalyticsSummaryDto) => void): () => void {
    this.sseListeners.add(listener);
    return () => {
      this.sseListeners.delete(listener);
    };
  }

  tick(): void {
    const now = new Date().toISOString();

    for (const src of this.sources) {
      if (src.enabled) {
        const inc = src.supportsRateLimit
          ? Math.max(3, Math.round((src.rateLimitPerSecond ?? this.hslRateLimit) / 5))
          : 5;
        src.ingestedEventsCount += inc;
        src.lastEventAt = now;
      }
    }

    const activeWorkers = this.workers.filter((w) => w.status !== 'DEAD' && w.status !== 'DRAINING');
    const drained = Math.min(this.clusterMeta.waitingTasksCount, Math.max(1, activeWorkers.length * 2));

    for (const w of this.workers) {
      if (w.status === 'DEAD') continue;
      w.lastHeartbeatAt = now;
      if (this.clusterMeta.waitingTasksCount > 0 || Math.random() > 0.35) {
        w.processedJobsCount += 1;
        w.status = this.clusterMeta.waitingTasksCount > 8 ? 'BUSY' : 'ACTIVE';
        const pickRoute = this.routes[Math.floor(Math.random() * this.routes.length)];
        w.currentJobId = `job-${pickRoute.source.toLowerCase()}-${pickRoute.routeId.toLowerCase()}-${Math.floor(100 + Math.random() * 899)}`;
      } else {
        w.status = 'ACTIVE';
        w.currentJobId = null;
      }
    }

    this.clusterMeta.waitingTasksCount = Math.max(
      0,
      this.clusterMeta.waitingTasksCount - drained + (Math.random() > 0.45 ? 2 : 0)
    );
    this.clusterMeta.completedTasksTotal += Math.max(1, activeWorkers.length);
    this.totalBatchesAnalyzed += 1;

    const loadFactor = activeWorkers.length > 0 ? this.clusterMeta.waitingTasksCount / activeWorkers.length : 12;
    this.clusterMeta.p50 = Math.max(35, Math.round(68 + loadFactor * 9 + (Math.random() - 0.5) * 16));
    this.clusterMeta.p95 = Math.max(110, Math.round(240 + loadFactor * 65 + (Math.random() - 0.5) * 40));
    this.clusterMeta.p99 = Math.max(190, Math.round(this.clusterMeta.p95 * 1.85 + (Math.random() - 0.5) * 65));
    this.clusterMeta.throughputTasksPerSec = Number(
      Math.max(0.8, activeWorkers.length * 1.65 + (Math.random() - 0.5) * 0.7).toFixed(1)
    );

    this.metricHistory = [
      ...this.metricHistory.slice(-23),
      {
        timestamp: now,
        p50: this.clusterMeta.p50,
        p95: this.clusterMeta.p95,
        p99: this.clusterMeta.p99,
        waitingTasks: this.clusterMeta.waitingTasksCount,
        throughput: this.clusterMeta.throughputTasksPerSec,
        activeWorkers: activeWorkers.length
      }
    ];

    const routeIdx = Math.floor(Math.random() * this.routes.length);
    const route = this.routes[routeIdx];
    const jitter = (Math.random() - 0.48) * 18;
    const nextAvg = Math.max(18, Number((route.averageDelaySeconds + jitter).toFixed(1)));
    const nextOnTime = Math.min(99.2, Math.max(42.0, Number((route.onTimePercentage - jitter * 0.06).toFixed(1))));
    const updatedRoute: RouteAnalyticsSummaryDto = {
      ...route,
      analyzedEventsCount: route.analyzedEventsCount + 8,
      averageDelaySeconds: nextAvg,
      p95DelaySeconds: Number(Math.max(nextAvg * 1.4, route.p95DelaySeconds + jitter * 0.8).toFixed(1)),
      onTimePercentage: nextOnTime,
      healthStatus: computeHealthStatus(nextAvg),
      lastUpdatedAt: now
    };
    this.routes[routeIdx] = updatedRoute;

    for (const listener of this.sseListeners) {
      listener(updatedRoute);
    }
  }

  getSources(): SourceStatusDto[] {
    return this.sources.map((s) => ({ ...s }));
  }

  toggleSource(
    source: TransitSource,
    options?: { enabled?: boolean; rateLimit?: number }
  ): SourceStatusDto {
    const found = this.sources.find((s) => s.source === source);
    if (found) {
      found.enabled = options?.enabled !== undefined ? options.enabled : !found.enabled;
      if ((found.supportsRateLimit || source === 'HSL') && options?.rateLimit !== undefined && Number.isFinite(options.rateLimit)) {
        const clamped = Math.max(1, Math.min(500, Math.round(options.rateLimit)));
        if (source === 'HSL') {
          this.hslRateLimit = clamped;
        }
        found.rateLimitPerSecond = clamped;
      }
      found.lastEventAt = new Date().toISOString();
      return { ...found };
    }
    return this.sources[0];
  }

  getIngestStatus(): IngestStatusDto {
    const totalIngested = this.sources.reduce((sum, s) => sum + s.ingestedEventsCount, 0);
    return {
      stored: totalIngested,
      published: totalIngested,
      pending: 0,
      hslRateLimit: this.hslRateLimit
    };
  }

  getSourceDiagnostics(source: TransitSource): SourceDiagnosticsDto {
    const src = this.sources.find((s) => s.source === source);
    const isRateLimited = Boolean(src?.supportsRateLimit ?? source === 'HSL');
    const activeLimit = src?.rateLimitPerSecond ?? this.hslRateLimit;
    const ratePerSec = !src?.enabled
      ? 0
      : isRateLimited
        ? Number(Math.min(activeLimit, Math.max(1.2, activeLimit * 0.42)).toFixed(1))
        : 1.5;
    return {
      source,
      lastError: null,
      lastAttemptAt: src?.lastEventAt ?? new Date().toISOString(),
      nextAttemptAt: null,
      consecutiveFailures: 0,
      eventsPerSecondLastMinute: ratePerSec,
      rateLimit: isRateLimited ? activeLimit : null,
      mqttDroppedThisProcess: isRateLimited ? 0 : null
    };
  }

  pollSource(source: TransitSource): SourceStatusDto[] {
    const found = this.sources.find((s) => s.source === source);
    if (found && found.enabled) {
      found.ingestedEventsCount += 15;
      found.lastEventAt = new Date().toISOString();
    }
    return this.getSources();
  }

  getPendingOutbox(): PendingOutboxEventDto[] {
    return [];
  }

  getProposalExecution(proposalId: string): ProposalExecutionDto | null {
    const target = this.proposals.find((p) => p.proposalId === proposalId);
    if (!target || (target.status !== 'APPROVED' && target.status !== 'EXECUTED')) {
      return null;
    }
    return {
      proposalId: target.proposalId,
      status: target.status,
      attempts: 1,
      maxAttempts: 3,
      nextAttemptAt: null,
      lastError: null,
      executedAt: target.resolvedAt,
      updatedAt: target.resolvedAt
    };
  }

  simulateBurst(eventCount: number, targetSource: TransitSource | 'ALL' = 'ALL'): BurstResponse {
    const count = Math.max(1, Math.min(5000, eventCount));
    const now = new Date().toISOString();
    const distribution: Record<string, number> = {};

    if (targetSource === 'ALL') {
      const activeSources = this.sources.filter((s) => s.source !== 'SIMULATOR');
      const divisor = Math.max(1, activeSources.length);
      const baseShare = Math.floor(count / divisor);
      const remainder = count % divisor;
      activeSources.forEach((s, idx) => {
        const share = baseShare + (idx < remainder ? 1 : 0);
        if (share > 0) {
          s.ingestedEventsCount += share;
          s.lastEventAt = now;
          distribution[s.source] = share;
        }
      });
    } else {
      const target = this.sources.find((s) => s.source === targetSource);
      if (target) {
        target.ingestedEventsCount += count;
        target.lastEventAt = now;
      }
      distribution[targetSource] = count;
    }

    const newJobs = Math.max(2, Math.ceil(count / 12));
    this.clusterMeta.waitingTasksCount += newJobs;
    this.clusterMeta.p95 = Math.min(4400, this.clusterMeta.p95 + newJobs * 48);
    this.clusterMeta.p99 = Math.min(6200, Math.round(this.clusterMeta.p95 * 1.55));
    this.clusterMeta.lastScalingDecision =
      this.clusterMeta.waitingTasksCount > this.workers.filter((w) => w.status !== 'DEAD').length * 10
        ? `BURST_DETECTED: waitingTasks=${this.clusterMeta.waitingTasksCount} exceeds capacity; autoscaler recommends scaling up`
        : `Absorbing burst of ${count} events (${newJobs} micro-batch jobs queued)`;

    const candidateRoutes =
      targetSource === 'ALL'
        ? this.routes
        : this.routes.filter((r) => r.source === targetSource);
    const sampleRoute =
      candidateRoutes[Math.floor(Math.random() * Math.max(1, candidateRoutes.length))] ??
      this.routes[0];

    if (count >= 100 && sampleRoute) {
      sampleRoute.averageDelaySeconds = Number((sampleRoute.averageDelaySeconds + 42).toFixed(1));
      sampleRoute.healthStatus = computeHealthStatus(sampleRoute.averageDelaySeconds);
      sampleRoute.lastUpdatedAt = now;

      this.anomalies.unshift({
        anomalyId: shortId('anom-burst'),
        source: sampleRoute.source,
        routeId: sampleRoute.routeId,
        routeName: sampleRoute.routeName,
        anomalyType: count >= 250 ? 'SEVERE_DELAY' : 'VEHICLE_BUNCHING',
        severity: count >= 250 ? 'CRITICAL' : 'HIGH',
        vehicleId: `${sampleRoute.source}-${sampleRoute.routeId}-V44`,
        stopName: `${sampleRoute.routeId} Central Hub`,
        description: `Traffic burst (${count} events) surfaced elevated delay & headway compression on ${sampleRoute.routeId}.`,
        metricValue: count >= 250 ? 520 : 72,
        detectedAt: now
      });
      this.anomalies = this.anomalies.slice(0, 24);
    }

    this.metricHistory = [
      ...this.metricHistory.slice(-23),
      {
        timestamp: now,
        p50: this.clusterMeta.p50,
        p95: this.clusterMeta.p95,
        p99: this.clusterMeta.p99,
        waitingTasks: this.clusterMeta.waitingTasksCount,
        throughput: this.clusterMeta.throughputTasksPerSec,
        activeWorkers: this.workers.filter((w) => w.status !== 'DEAD').length
      }
    ];

    return {
      status: 'PUBLISHED',
      topic: 'transit.events.raw',
      requestedCount: count,
      publishedToKafka: count,
      targetSource,
      sourceDistribution: distribution,
      sampleEvent: {
        eventId: shortId('evt'),
        source: sampleRoute?.source ?? (targetSource === 'ALL' ? 'TFNSW' : targetSource),
        ingestedAt: now,
        eventTimestamp: now,
        transportMode: sampleRoute?.transportMode ?? 'TRAIN',
        agencyId: sampleRoute?.source ?? 'TFNSW',
        routeId: sampleRoute?.routeId ?? 'T1',
        routeName: sampleRoute?.routeName ?? 'Transit Route',
        directionId: '1',
        vehicleId: `${sampleRoute?.source ?? 'TRANSIT'}-VEH-042`,
        stopId: `${sampleRoute?.source ?? 'STOP'}-101`,
        stopName: 'Central Interchange',
        latitude: -33.883,
        longitude: 151.207,
        speedMps: sampleRoute?.averageSpeedMps ?? 12.4,
        heading: 180,
        delaySeconds: Math.round(sampleRoute?.averageDelaySeconds ?? 120),
        timeToStationSeconds: 95,
        expectedArrival: now,
        occupancyStatus: 'MANY_SEATS_AVAILABLE'
      }
    };
  }

  getClusterStatus(): WorkerClusterStatusDto {
    const activeCount = this.workers.filter((w) => w.status === 'ACTIVE' || w.status === 'BUSY').length;
    const deadCount = this.workers.filter((w) => w.status === 'DEAD').length;
    return {
      activeWorkersCount: activeCount,
      deadWorkersCount: deadCount,
      waitingTasksCount: this.clusterMeta.waitingTasksCount,
      completedTasksTotal: this.clusterMeta.completedTasksTotal,
      failedTasksTotal: this.clusterMeta.failedTasksTotal,
      throughputTasksPerSec: this.clusterMeta.throughputTasksPerSec,
      p50ProcessingTimeMs: this.clusterMeta.p50,
      p95ProcessingTimeMs: this.clusterMeta.p95,
      p99ProcessingTimeMs: this.clusterMeta.p99,
      autoScalingEnabled: this.clusterMeta.autoScalingEnabled,
      lastScalingDecision: this.clusterMeta.lastScalingDecision,
      updatedAt: new Date().toISOString(),
      workers: this.workers.map((w) => ({ ...w }))
    };
  }

  getWorkerPool(): WorkerPoolSnapshot {
    const map: Record<string, WorkerStatus> = {};
    for (const w of this.workers) {
      map[w.workerId] = w.status;
    }
    return {
      workers: map,
      timestamp: new Date().toISOString()
    };
  }

  getMetricHistory(): ClusterMetricSample[] {
    return [...this.metricHistory];
  }

  setAutoscalerEnabled(enabled: boolean): Record<string, unknown> {
    this.clusterMeta.autoScalingEnabled = enabled;
    this.clusterMeta.lastScalingDecision = enabled
      ? 'Autoscaler enabled'
      : 'Autoscaler paused (manual mode)';
    return {
      autoScalingEnabled: this.clusterMeta.autoScalingEnabled,
      decision: this.clusterMeta.lastScalingDecision,
      timestamp: new Date().toISOString()
    };
  }

  scaleCluster(targetWorkerCount: number, reason: string): Record<string, unknown> {
    const target = Math.max(1, Math.min(8, Math.round(targetWorkerCount)));
    const now = new Date().toISOString();
    const existingById = new Map(this.workers.map((w) => [w.workerId, w]));
    const nextWorkers: WorkerNodeDto[] = [];

    for (let i = 1; i <= target; i++) {
      const id = `worker-${i}`;
      const existing = existingById.get(id);
      nextWorkers.push({
        workerId: id,
        status: 'ACTIVE',
        currentJobId: existing?.status === 'DEAD' ? null : existing?.currentJobId ?? null,
        processedJobsCount: existing?.processedJobsCount ?? 0,
        failedJobsCount: existing?.failedJobsCount ?? 0,
        lastHeartbeatAt: now
      });
    }

    this.workers = nextWorkers;
    this.clusterMeta.waitingTasksCount = Math.max(0, Math.floor(this.clusterMeta.waitingTasksCount * 0.4));
    this.clusterMeta.p95 = Math.max(115, Math.round(this.clusterMeta.p95 * 0.55));
    this.clusterMeta.p99 = Math.max(210, Math.round(this.clusterMeta.p99 * 0.55));
    this.clusterMeta.lastScalingDecision = `Scaled pool to ${target} active worker(s): ${reason || 'Manual operator scale'}`;

    return {
      status: `Scaled to ${target} workers`,
      targetWorkerCount: target,
      activeWorkers: nextWorkers.map((w) => w.workerId),
      reason
    };
  }

  killWorker(workerId: string): Record<string, unknown> {
    const target = this.workers.find((w) => w.workerId === workerId);
    if (target) {
      const matchedRoute = target.currentJobId
        ? this.routes.find((r) =>
            target.currentJobId!.toLowerCase().includes(`job-${r.source.toLowerCase()}-${r.routeId.toLowerCase()}`)
          )
        : undefined;
      const inferredRoute =
        matchedRoute ??
        this.routes[Math.floor(Math.random() * Math.max(1, this.routes.length))];
      const inferredSource: TransitSource = inferredRoute?.source ?? 'TFNSW';
      const inferredRouteId = inferredRoute?.routeId ?? 'T1';
      const interruptedJob =
        target.currentJobId ||
        shortId(`job-${inferredSource.toLowerCase()}-${inferredRouteId.toLowerCase()}`);
      target.status = 'DEAD';
      target.failedJobsCount += 1;
      target.currentJobId = null;

      this.clusterMeta.failedTasksTotal += 1;
      this.clusterMeta.waitingTasksCount += 3;
      this.clusterMeta.lastScalingDecision = `WATCHDOG_ALERT: ${workerId} missed >15s heartbeat; marked DEAD and re-queued ${interruptedJob}`;

      this.failedJobs.unshift({
        jobId: interruptedJob,
        jobType: 'COMPREHENSIVE_ROUTE_ANALYSIS',
        source: inferredSource,
        routeId: inferredRouteId,
        attemptCount: 3,
        lastWorkerId: workerId,
        errorMessage: `Worker ${workerId} heartbeat timeout (>15s); exceeded maxRetries=3`,
        failedAt: new Date().toISOString(),
        replayed: false
      });
    }
    return { workerId, status: 'DEAD' };
  }

  getFailedJobs(): FailedJobDto[] {
    return this.failedJobs.map((j) => ({ ...j }));
  }

  replayFailedJobs(jobIds: string[]): Record<string, unknown> {
    const set = new Set(jobIds);
    const replayedIds: string[] = [];
    for (const job of this.failedJobs) {
      if (set.has(job.jobId) && !job.replayed) {
        job.replayed = true;
        replayedIds.push(job.jobId);
      }
    }
    this.clusterMeta.waitingTasksCount += replayedIds.length;
    this.clusterMeta.lastScalingDecision = `Replayed ${replayedIds.length} DLQ job(s) back to analytics.jobs`;
    return {
      replayedJobIds: replayedIds,
      status: 'REQUEUED_TO_KAFKA'
    };
  }

  injectRawEvents(count: number): Record<string, unknown> {
    const addedJobs = Math.max(1, Math.ceil(count / 10));
    this.clusterMeta.waitingTasksCount += addedJobs;
    return {
      injectedEvents: count,
      waitingJobsNow: this.clusterMeta.waitingTasksCount
    };
  }

  injectDirectJob(routeId: string, source?: TransitSource): RouteAnalyticsSummaryDto {
    const found =
      (source
        ? this.routes.find(
            (r) => r.source === source && r.routeId.toLowerCase() === routeId.toLowerCase()
          )
        : undefined) ??
      this.routes.find((r) => r.routeId.toLowerCase() === routeId.toLowerCase()) ??
      (source ? this.routes.find((r) => r.source === source) : undefined) ??
      this.routes[0];
    found.analyzedEventsCount += 12;
    found.lastUpdatedAt = new Date().toISOString();
    this.totalBatchesAnalyzed += 1;
    for (const listener of this.sseListeners) {
      listener({ ...found });
    }
    return { ...found };
  }

  getOverview(): TransitOverviewDto {
    const avgDelay =
      this.routes.reduce((sum, r) => sum + r.averageDelaySeconds, 0) / Math.max(1, this.routes.length);
    const avgOnTime =
      this.routes.reduce((sum, r) => sum + r.onTimePercentage, 0) / Math.max(1, this.routes.length);
    const totalEvents = this.routes.reduce((sum, r) => sum + r.analyzedEventsCount, 0);
    const highCount = this.anomalies.filter(
      (a) => a.severity === 'HIGH' || a.severity === 'CRITICAL'
    ).length;

    const grouped = new Map<string, number[]>();
    for (const r of this.routes) {
      const list = grouped.get(r.source);
      if (list) list.push(r.averageDelaySeconds);
      else grouped.set(r.source, [r.averageDelaySeconds]);
    }
    const bySource: Record<string, number> = {};
    for (const [sourceKey, delays] of grouped.entries()) {
      const sourceAvg = delays.reduce((sum, d) => sum + d, 0) / delays.length;
      bySource[sourceKey] = Number(sourceAvg.toFixed(1));
    }

    return {
      totalBatchesAnalyzed: this.totalBatchesAnalyzed,
      totalEventsAnalyzed: totalEvents,
      activeRoutesTracked: this.routes.length,
      globalAverageDelaySeconds: Number(avgDelay.toFixed(1)),
      globalOnTimePercentage: Number(avgOnTime.toFixed(1)),
      activeHighSeverityAnomalies: highCount,
      averageDelayBySource: bySource,
      updatedAt: new Date().toISOString()
    };
  }

  getRoutes(source?: TransitSource): RouteAnalyticsSummaryDto[] {
    return this.routes
      .filter((r) => !source || r.source === source)
      .map((r) => ({ ...r }));
  }

  getAnomalies(source?: TransitSource, severity?: AnomalySeverity): TransitAnomalyDto[] {
    return this.anomalies
      .filter((a) => (!source || a.source === source) && (!severity || a.severity === severity))
      .map((a) => ({ ...a }));
  }

  getProposals(): OperationalProposalDto[] {
    return this.proposals.map((p) => ({ ...p }));
  }

  updateProposalStatus(proposalId: string, status: ProposalStatus): OperationalProposalDto {
    const target = this.proposals.find((p) => p.proposalId === proposalId);
    if (!target) {
      throw new Error(`Proposal not found: ${proposalId}`);
    }
    const now = new Date().toISOString();
    if (status === 'APPROVED') {
      if (target.proposalType === 'SCALE_WORKERS' && target.requestedWorkerCount) {
        this.scaleCluster(target.requestedWorkerCount, `Executed via approved proposal ${target.proposalId}`);
        target.status = 'EXECUTED';
      } else if (target.proposalType === 'REPLAY_FAILED_JOBS' && target.targetJobIds?.length) {
        this.replayFailedJobs(target.targetJobIds);
        target.status = 'EXECUTED';
      } else {
        target.status = 'APPROVED';
      }
    } else {
      target.status = status;
    }
    target.resolvedAt = now;
    return { ...target };
  }

  triggerInvestigation(): AgentInvestigationRun {
    const now = new Date().toISOString();
    const cluster = this.getClusterStatus();
    const highAnomalies = this.anomalies.filter((a) => a.severity === 'HIGH' || a.severity === 'CRITICAL');
    const unReplayed = this.failedJobs.filter((j) => !j.replayed);
    const createdProposals: OperationalProposalDto[] = [];
    const toolsInvoked = [
      'get_worker_cluster_status',
      'list_failed_analytical_jobs',
      'get_transit_anomalies'
    ];
    const reasoningSteps: string[] = [
      `Cluster scan: ${cluster.activeWorkersCount} active, ${cluster.deadWorkersCount} dead, ${cluster.waitingTasksCount} waiting tasks (p95=${cluster.p95ProcessingTimeMs}ms).`,
      `DLQ scan: ${unReplayed.length} un-replayed failed analytical job(s).`,
      `Anomaly scan: ${highAnomalies.length} HIGH/CRITICAL transit incidents across TFNSW/TFL/HSL/MTA.`
    ];

    if (highAnomalies.length > 0) {
      const top = highAnomalies[0];
      toolsInvoked.push('get_route_performance', 'propose_transit_mitigation');
      const mitigation: OperationalProposalDto = {
        proposalId: shortId('prop'),
        proposalType: 'ROUTE_MITIGATION_ALERT',
        status: 'PENDING',
        targetSource: top.source,
        targetRouteId: top.routeId,
        requestedWorkerCount: null,
        targetJobIds: null,
        title: `Mitigate ${top.anomalyType} on ${top.source} Route ${top.routeId}`,
        reason: top.description,
        recommendedAction: `Apply headway regulation hold near ${top.stopName} and prioritize ${top.source}:${top.routeId} partition.`,
        createdByAgent: 'AutonomousTransitOpsAgent (via MCP)',
        createdAt: now,
        resolvedAt: null
      };
      this.proposals.unshift(mitigation);
      createdProposals.push(mitigation);
      reasoningSteps.push(`Proposed route mitigation (${mitigation.proposalId}) for ${top.source} ${top.routeId}.`);
    }

    if (cluster.waitingTasksCount > 8 || cluster.deadWorkersCount > 0 || cluster.p95ProcessingTimeMs > 1800) {
      const targetWorkers = Math.min(8, Math.max(4, cluster.activeWorkersCount + 2));
      toolsInvoked.push('propose_worker_scaling');
      const scaleProp: OperationalProposalDto = {
        proposalId: shortId('prop'),
        proposalType: 'SCALE_WORKERS',
        status: 'PENDING',
        targetSource: null,
        targetRouteId: null,
        requestedWorkerCount: targetWorkers,
        targetJobIds: null,
        title: `Scale Analysis Worker Pool to ${targetWorkers} Workers`,
        reason: `Observed ${cluster.waitingTasksCount} waiting jobs, ${cluster.deadWorkersCount} dead worker(s), and p95 latency ${cluster.p95ProcessingTimeMs}ms.`,
        recommendedAction: `Scale virtual worker pool to ${targetWorkers} instances and rebalance Kafka consumer group.`,
        createdByAgent: 'AutonomousTransitOpsAgent (via MCP)',
        createdAt: now,
        resolvedAt: null
      };
      this.proposals.unshift(scaleProp);
      createdProposals.push(scaleProp);
      reasoningSteps.push(`Proposed worker pool scaling (${scaleProp.proposalId}) -> ${targetWorkers} workers.`);
    }

    if (unReplayed.length > 0) {
      const jobIds = unReplayed.map((j) => j.jobId);
      toolsInvoked.push('propose_failed_jobs_replay');
      const replayProp: OperationalProposalDto = {
        proposalId: shortId('prop'),
        proposalType: 'REPLAY_FAILED_JOBS',
        status: 'PENDING',
        targetSource: unReplayed[0].source,
        targetRouteId: unReplayed[0].routeId,
        requestedWorkerCount: null,
        targetJobIds: jobIds,
        title: `Replay ${jobIds.length} Failed DLQ Job(s)`,
        reason: `Jobs [${jobIds.join(', ')}] exhausted retries following transient worker timeout.`,
        recommendedAction: `Re-publish DLQ job(s) back to Kafka topic analytics.jobs.`,
        createdByAgent: 'AutonomousTransitOpsAgent (via MCP)',
        createdAt: now,
        resolvedAt: null
      };
      this.proposals.unshift(replayProp);
      createdProposals.push(replayProp);
      reasoningSteps.push(`Proposed DLQ replay (${replayProp.proposalId}) for ${jobIds.join(', ')}.`);
    }

    const run: AgentInvestigationRun = {
      runId: shortId('run'),
      timestamp: now,
      mcpToolsInvoked: toolsInvoked,
      anomaliesInspected: this.anomalies.length,
      workerQueueDepthInspected: cluster.waitingTasksCount,
      proposalsCreated: createdProposals,
      summary: `Completed autonomous MCP inspection (${createdProposals.length} proposal(s) generated).`,
      reasoningSteps,
      engineUsed: 'DETERMINISTIC_FALLBACK',
      triggerType: 'MANUAL',
      durationMs: 38
    };
    this.agentRuns.unshift(run);
    this.agentRuns = this.agentRuns.slice(0, 15);
    return { ...run };
  }

  getInvestigationRuns(): AgentInvestigationRun[] {
    return this.agentRuns.map((r) => ({ ...r }));
  }

  getAgentStatus(): AgentStatusDto {
    return {
      activeEngine: 'DETERMINISTIC_FALLBACK',
      geminiConfigured: false,
      geminiModel: 'gemini-2.5-flash',
      scheduleEnabled: true,
      intervalMs: 120000,
      investigationInProgress: false,
      recordedRunsCount: this.agentRuns.length,
      lastRunAt: this.agentRuns[0]?.timestamp ?? null,
      activeMcpSseSessions: 0,
      registeredMcpToolsCount: MOCK_MCP_TOOLS.length
    };
  }

  callMcpJsonRpc(rpcRequest: Record<string, unknown>): McpJsonRpcResponse {
    const id = (rpcRequest.id as string | number) ?? 1;
    const method = String(rpcRequest.method ?? 'tools/list');

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'transitops-mcp-server (mock)', version: '0.2.0' },
          capabilities: { tools: {} }
        }
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MOCK_MCP_TOOLS }
      };
    }

    if (method === 'tools/call') {
      const params = (rpcRequest.params as Record<string, unknown>) ?? {};
      const toolName = String(params.name ?? '');
      const args = (params.arguments as Record<string, unknown>) ?? {};

      const toolResult = this.executeMcpTool(toolName, args);
      const isError = Boolean(
        toolResult && typeof toolResult === 'object' && 'error' in (toolResult as Record<string, unknown>)
      );
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(toolResult, null, 2) }],
          structuredContent: toolResult,
          isError
        }
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      result: { status: 'OK' }
    };
  }

  private executeMcpTool(toolName: string, args: Record<string, unknown>): unknown {
    switch (toolName) {
      case 'get_transit_anomalies': {
        const source = args.source ? (String(args.source).toUpperCase() as TransitSource) : undefined;
        const severity = args.severity ? (String(args.severity).toUpperCase() as AnomalySeverity) : undefined;
        return this.getAnomalies(source, severity);
      }
      case 'get_route_performance': {
        const source = args.source ? String(args.source).toUpperCase() : 'TFNSW';
        const routeId = args.route_id ? String(args.route_id) : 'T1';
        return (
          this.routes.find(
            (r) => r.source === source && r.routeId.toLowerCase() === routeId.toLowerCase()
          ) ?? { error: `Route ${source}:${routeId} not found` }
        );
      }
      case 'get_worker_cluster_status':
        return this.getClusterStatus();
      case 'list_failed_analytical_jobs':
        return this.getFailedJobs();
      case 'propose_worker_scaling': {
        const target = Number(args.target_workers ?? 4);
        const reason = String(args.reason ?? 'Elevated queue depth via MCP tool call');
        const created: OperationalProposalDto = {
          proposalId: shortId('prop'),
          proposalType: 'SCALE_WORKERS',
          status: 'PENDING',
          targetSource: null,
          targetRouteId: null,
          requestedWorkerCount: target,
          targetJobIds: null,
          title: `Scale Analysis Worker Pool to ${target} instances`,
          reason,
          recommendedAction: `POST /api/v1/worker-pool/scale targetWorkerCount=${target}`,
          createdByAgent: 'MCP Playground Operator',
          createdAt: new Date().toISOString(),
          resolvedAt: null
        };
        this.proposals.unshift(created);
        return created;
      }
      case 'propose_failed_jobs_replay': {
        const rawIds = args.job_ids;
        const jobIds = Array.isArray(rawIds)
          ? rawIds.map(String)
          : String(rawIds ?? 'job-dlq-7741')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
        const matchedJob = this.failedJobs.find((j) => jobIds.includes(j.jobId));
        const reason = String(args.reason ?? 'Transient failure cleared');
        const created: OperationalProposalDto = {
          proposalId: shortId('prop'),
          proposalType: 'REPLAY_FAILED_JOBS',
          status: 'PENDING',
          targetSource: matchedJob?.source ?? null,
          targetRouteId: matchedJob?.routeId ?? null,
          requestedWorkerCount: null,
          targetJobIds: jobIds,
          title: `Replay ${jobIds.length} Failed DLQ Job(s)`,
          reason,
          recommendedAction: 'Re-publish failed jobs to Kafka topic analytics.jobs',
          createdByAgent: 'MCP Playground Operator',
          createdAt: new Date().toISOString(),
          resolvedAt: null
        };
        this.proposals.unshift(created);
        return created;
      }
      case 'propose_transit_mitigation': {
        const source = (String(args.source ?? 'TFNSW').toUpperCase() as TransitSource) || 'TFNSW';
        const routeId = String(args.route_id ?? 'T1');
        const created: OperationalProposalDto = {
          proposalId: shortId('prop'),
          proposalType: 'ROUTE_MITIGATION_ALERT',
          status: 'PENDING',
          targetSource: source,
          targetRouteId: routeId,
          requestedWorkerCount: null,
          targetJobIds: null,
          title: `Operational Mitigation for ${source} Route ${routeId}`,
          reason: String(args.reason ?? 'Severe route delay detected'),
          recommendedAction: String(args.recommended_action ?? 'Apply headway spacing regulation'),
          createdByAgent: 'MCP Playground Operator',
          createdAt: new Date().toISOString(),
          resolvedAt: null
        };
        this.proposals.unshift(created);
        return created;
      }
      default:
        return { error: `Unknown MCP tool: ${toolName}` };
    }
  }
}

export const mockEngine = new MockSimulationEngine();
