import type {
  AgentInvestigationRun,
  AnomalySeverity,
  BurstResponse,
  ClusterMetricSample,
  FailedJobDto,
  IngestStatusDto,
  McpJsonRpcResponse,
  McpToolDefinition,
  OperationalProposalDto,
  ProposalExecutionDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  SourceStatusDto,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto,
  WorkerNodeDto,
  WorkerPoolSnapshot,
  WorkerStatus
} from '../types/cebp';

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

export const MOCK_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'get_transit_anomalies',
    description:
      '[READ TOOL] Fetch recent public transit delays, vehicle bunching, and speed anomalies from Analytics Results Service',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Optional: TFNSW, TFL, HSL, MTA' },
        severity: { type: 'string', description: 'Optional: LOW, MEDIUM, HIGH, CRITICAL' },
        since_minutes: { type: 'integer', description: 'Lookback window in minutes (default 30)' }
      }
    }
  },
  {
    name: 'get_route_performance',
    description:
      '[READ TOOL] Fetch detailed punctuality, mean/p95 delay, vehicle count, and health status for a specific route',
    inputSchema: {
      type: 'object',
      required: ['source', 'route_id'],
      properties: {
        source: { type: 'string', description: 'TFNSW, TFL, HSL, or MTA' },
        route_id: { type: 'string', description: 'e.g., T1, 333, Central, TRAM-4' }
      }
    }
  },
  {
    name: 'get_worker_cluster_status',
    description:
      '[READ TOOL] Fetch active/dead workers, waiting task queue depth, p50/p95/p99 latency, and throughput from Worker Manager',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'list_failed_analytical_jobs',
    description:
      '[READ TOOL] List failed/DLQ analytical jobs with error reasons and attempt counts from Worker Manager',
    inputSchema: {
      type: 'object',
      properties: {
        since_minutes: { type: 'integer', description: 'Lookback window in minutes' }
      }
    }
  },
  {
    name: 'propose_worker_scaling',
    description:
      '[PROPOSE CHANGE TOOL] Propose scaling the Analysis Worker pool up or down based on queue lag or p95 latency',
    inputSchema: {
      type: 'object',
      required: ['target_workers', 'reason'],
      properties: {
        target_workers: { type: 'integer', description: 'Target number of virtual workers (1..8)' },
        reason: { type: 'string', description: 'Justification citing queue depth or latency' }
      }
    }
  },
  {
    name: 'propose_failed_jobs_replay',
    description: '[PROPOSE CHANGE TOOL] Propose replaying failed analytical jobs from the Dead-Letter Queue',
    inputSchema: {
      type: 'object',
      required: ['job_ids', 'reason'],
      properties: {
        job_ids: { type: 'array', description: 'Comma-separated or JSON array of DLQ job IDs' },
        reason: { type: 'string', description: 'Operational reason for replay' }
      }
    }
  },
  {
    name: 'propose_transit_mitigation',
    description:
      '[PROPOSE CHANGE TOOL] Propose an operational transit mitigation (headway hold or express dispatch on delayed routes)',
    inputSchema: {
      type: 'object',
      required: ['source', 'route_id', 'recommended_action', 'reason'],
      properties: {
        source: { type: 'string', description: 'TFNSW, TFL, HSL, or MTA' },
        route_id: { type: 'string', description: 'Affected route identifier (e.g. T1, 333)' },
        recommended_action: { type: 'string', description: 'Mitigation measure to apply' },
        reason: { type: 'string', description: 'Observed delay or bunching evidence' }
      }
    }
  }
];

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
        displayName: 'Transport for NSW Open Data (Sydney - Initial Scope)',
        enabled: true,
        mode: 'REPLAY_READY / API_BASICS_V1',
        ingestedEventsCount: 1840,
        lastEventAt: secondsAgoIso(3),
        endpointSummary: 'https://api.transport.nsw.gov.au/v1/tp/departure_mon'
      },
      {
        source: 'TFL',
        displayName: 'Transport for London Unified API (StopPoint Arrivals)',
        enabled: true,
        mode: 'LIVE_KEYLESS_JSON',
        ingestedEventsCount: 920,
        lastEventAt: secondsAgoIso(7),
        endpointSummary: 'https://api.tfl.gov.uk/StopPoint/{id}/Arrivals'
      },
      {
        source: 'HSL',
        displayName: 'Helsinki Regional Transport (HFP v2 MQTT Stream)',
        enabled: true,
        mode: 'LIVE_KEYLESS_MQTT',
        ingestedEventsCount: 2415,
        lastEventAt: secondsAgoIso(1),
        endpointSummary: 'mqtt://mqtt.hsl.fi:1883 (/hfp/v2/journey/ongoing/vp/#)',
        rateLimitPerSecond: this.hslRateLimit
      },
      {
        source: 'MTA',
        displayName: 'NYC MTA Real-Time GTFS-RT Feeds',
        enabled: false,
        mode: 'OPTIONAL_STRETCH',
        ingestedEventsCount: 165,
        lastEventAt: minutesAgoIso(18),
        endpointSummary: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace'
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
        transportMode: 'TRAIN',
        routeId: 'T4',
        routeName: 'T4 Eastern Suburbs & Illawarra Line',
        analyzedEventsCount: 325,
        averageDelaySeconds: 92.6,
        p95DelaySeconds: 185.0,
        maxDelaySeconds: 240.0,
        onTimePercentage: 89.4,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 16.4,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(8)
      },
      {
        source: 'TFNSW',
        transportMode: 'FERRY',
        routeId: 'F1',
        routeName: 'F1 Manly to Circular Quay',
        analyzedEventsCount: 165,
        averageDelaySeconds: 64.2,
        p95DelaySeconds: 140.0,
        maxDelaySeconds: 175.0,
        onTimePercentage: 94.1,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 11.2,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(11)
      },
      {
        source: 'TFNSW',
        transportMode: 'BUS',
        routeId: '380',
        routeName: '380 Circular Quay to Watsons Bay',
        analyzedEventsCount: 220,
        averageDelaySeconds: 176.5,
        p95DelaySeconds: 315.0,
        maxDelaySeconds: 390.0,
        onTimePercentage: 74.8,
        bunchedVehiclesCount: 2,
        speedAnomaliesCount: 0,
        averageSpeedMps: 7.4,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(9)
      },
      {
        source: 'TFL',
        transportMode: 'METRO',
        routeId: 'Central',
        routeName: 'London Underground Central Line',
        analyzedEventsCount: 390,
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
        analyzedEventsCount: 260,
        averageDelaySeconds: 245.5,
        p95DelaySeconds: 470.0,
        maxDelaySeconds: 540.0,
        onTimePercentage: 65.0,
        bunchedVehiclesCount: 2,
        speedAnomaliesCount: 1,
        averageSpeedMps: 5.2,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: secondsAgoIso(12)
      },
      {
        source: 'HSL',
        transportMode: 'TRAM',
        routeId: 'TRAM-4',
        routeName: 'HSL Tram 4 Katajanokka - Munkkiniemi',
        analyzedEventsCount: 720,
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
        analyzedEventsCount: 890,
        averageDelaySeconds: 78.4,
        p95DelaySeconds: 175.0,
        maxDelaySeconds: 245.0,
        onTimePercentage: 91.2,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 10.6,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: secondsAgoIso(3)
      },
      {
        source: 'MTA',
        transportMode: 'METRO',
        routeId: 'A',
        routeName: 'NYC Subway A Eighth Avenue Express',
        analyzedEventsCount: 165,
        averageDelaySeconds: 192.0,
        p95DelaySeconds: 380.0,
        maxDelaySeconds: 455.0,
        onTimePercentage: 73.1,
        bunchedVehiclesCount: 1,
        speedAnomaliesCount: 0,
        averageSpeedMps: 13.4,
        healthStatus: 'MODERATE_DELAY',
        lastUpdatedAt: minutesAgoIso(18)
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
        anomalyId: 'anom-333-412',
        source: 'TFNSW',
        routeId: '333',
        routeName: '333 Circular Quay to North Bondi',
        anomalyType: 'VEHICLE_BUNCHING',
        severity: 'HIGH',
        vehicleId: 'NSW-BUS-333-19',
        stopName: 'Bondi Junction Interchange',
        description: '3 bus pairs bunched within 65s headway along Oxford St corridor.',
        metricValue: 65.0,
        detectedAt: minutesAgoIso(4)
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
        detectedAt: minutesAgoIso(7)
      },
      {
        anomalyId: 'anom-tfnsw-380',
        source: 'TFNSW',
        routeId: '380',
        routeName: '380 Circular Quay to Watsons Bay',
        anomalyType: 'VEHICLE_BUNCHING',
        severity: 'MEDIUM',
        vehicleId: 'NSW-BUS-380-04',
        stopName: 'Bondi Beach Campbell Pde',
        description: 'Two consecutive outbound services separated by 145m near Bondi Pavilion.',
        metricValue: 145.0,
        detectedAt: minutesAgoIso(11)
      },
      {
        anomalyId: 'anom-mta-a',
        source: 'MTA',
        routeId: 'A',
        routeName: 'NYC Subway A Eighth Avenue Express',
        anomalyType: 'SEVERE_DELAY',
        severity: 'MEDIUM',
        vehicleId: 'MTA-A-4102',
        stopName: '14 St - 8 Av',
        description: 'Signal hold caused 455s cumulative delay on southbound express run.',
        metricValue: 455.0,
        detectedAt: minutesAgoIso(19)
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
        targetSource: 'HSL',
        targetRouteId: null,
        requestedWorkerCount: 3,
        targetJobIds: null,
        title: 'Scale Analysis Worker Pool to 3 instances',
        reason: 'HSL MQTT 1 Hz stream burst pushed p95 latency above 1400ms during peak window.',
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
        anomaliesInspected: 5,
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
        ]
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
        const inc =
          src.source === 'HSL'
            ? Math.max(3, Math.round(this.hslRateLimit / 5))
            : src.source === 'TFNSW'
              ? 6
              : 3;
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
      if (source === 'HSL' && options?.rateLimit !== undefined && Number.isFinite(options.rateLimit)) {
        this.hslRateLimit = Math.max(1, Math.min(500, Math.round(options.rateLimit)));
        found.rateLimitPerSecond = this.hslRateLimit;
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

  simulateBurst(eventCount: number, sydneyOnly: boolean): BurstResponse {
    const count = Math.max(1, Math.min(5000, eventCount));
    const now = new Date().toISOString();

    if (sydneyOnly) {
      const tfnsw = this.sources.find((s) => s.source === 'TFNSW');
      if (tfnsw) {
        tfnsw.ingestedEventsCount += count;
        tfnsw.lastEventAt = now;
      }
    } else {
      const share = Math.max(1, Math.floor(count / 4));
      for (const s of this.sources) {
        s.ingestedEventsCount += share;
        s.lastEventAt = now;
      }
    }

    const newJobs = Math.max(2, Math.ceil(count / 12));
    this.clusterMeta.waitingTasksCount += newJobs;
    this.clusterMeta.p95 = Math.min(4400, this.clusterMeta.p95 + newJobs * 48);
    this.clusterMeta.p99 = Math.min(6200, Math.round(this.clusterMeta.p95 * 1.55));
    this.clusterMeta.lastScalingDecision =
      this.clusterMeta.waitingTasksCount > this.workers.filter((w) => w.status !== 'DEAD').length * 10
        ? `BURST_DETECTED: waitingTasks=${this.clusterMeta.waitingTasksCount} exceeds capacity; autoscaler recommends scaling up`
        : `Absorbing burst of ${count} events (${newJobs} micro-batch jobs queued)`;

    if (count >= 100) {
      const route = sydneyOnly ? this.routes[0] : this.routes[Math.floor(Math.random() * 4)];
      route.averageDelaySeconds = Number((route.averageDelaySeconds + 42).toFixed(1));
      route.healthStatus = computeHealthStatus(route.averageDelaySeconds);
      route.lastUpdatedAt = now;

      this.anomalies.unshift({
        anomalyId: shortId('anom-burst'),
        source: route.source,
        routeId: route.routeId,
        routeName: route.routeName,
        anomalyType: count >= 250 ? 'SEVERE_DELAY' : 'VEHICLE_BUNCHING',
        severity: count >= 250 ? 'CRITICAL' : 'HIGH',
        vehicleId: route.source === 'TFNSW' ? 'NSW-T1-B19' : `${route.source}-V44`,
        stopName: route.source === 'TFNSW' ? 'Town Hall Station' : 'Central Hub',
        description: `Traffic burst (${count} events) surfaced elevated delay & headway compression on ${route.routeId}.`,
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
      sampleEvent: {
        eventId: shortId('evt'),
        source: sydneyOnly ? 'TFNSW' : 'HSL',
        ingestedAt: now,
        eventTimestamp: now,
        transportMode: sydneyOnly ? 'TRAIN' : 'TRAM',
        agencyId: sydneyOnly ? 'SydneyTrains' : 'HSL',
        routeId: sydneyOnly ? 'T1' : 'TRAM-4',
        routeName: sydneyOnly ? 'T1 North Shore & Western Line' : 'HSL Tram 4 Katajanokka',
        directionId: '1',
        vehicleId: sydneyOnly ? 'NSW-T1-A42' : 'HSL-TRAM-014',
        stopId: sydneyOnly ? '200060' : 'HSL-1020411',
        stopName: sydneyOnly ? 'Central Station' : 'Lasipalatsi',
        latitude: sydneyOnly ? -33.883 : 60.1704,
        longitude: sydneyOnly ? 151.207 : 24.9369,
        speedMps: 12.4,
        heading: 180,
        delaySeconds: sydneyOnly ? 340 : 45,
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
      const interruptedJob = target.currentJobId || shortId('job-t1');
      target.status = 'DEAD';
      target.failedJobsCount += 1;
      target.currentJobId = null;

      this.clusterMeta.failedTasksTotal += 1;
      this.clusterMeta.waitingTasksCount += 3;
      this.clusterMeta.lastScalingDecision = `WATCHDOG_ALERT: ${workerId} missed >15s heartbeat; marked DEAD and re-queued ${interruptedJob}`;

      this.failedJobs.unshift({
        jobId: interruptedJob,
        jobType: 'COMPREHENSIVE_ROUTE_ANALYSIS',
        source: 'TFNSW',
        routeId: 'T1',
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

  injectDirectJob(routeId: string): RouteAnalyticsSummaryDto {
    const found = this.routes.find((r) => r.routeId.toLowerCase() === routeId.toLowerCase()) || this.routes[0];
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

    const bySource: Record<string, number> = {};
    for (const sourceKey of ['TFNSW', 'TFL', 'HSL', 'MTA'] as const) {
      const matching = this.routes.filter((r) => r.source === sourceKey);
      if (matching.length > 0) {
        const sourceAvg =
          matching.reduce((sum, r) => sum + r.averageDelaySeconds, 0) / matching.length;
        bySource[sourceKey] = Number(sourceAvg.toFixed(1));
      }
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
        targetSource: 'TFNSW',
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
      reasoningSteps
    };
    this.agentRuns.unshift(run);
    this.agentRuns = this.agentRuns.slice(0, 15);
    return { ...run };
  }

  getInvestigationRuns(): AgentInvestigationRun[] {
    return this.agentRuns.map((r) => ({ ...r }));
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
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(toolResult, null, 2) }],
          structuredContent: toolResult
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
          targetSource: 'TFNSW',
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
        const reason = String(args.reason ?? 'Transient failure cleared');
        const created: OperationalProposalDto = {
          proposalId: shortId('prop'),
          proposalType: 'REPLAY_FAILED_JOBS',
          status: 'PENDING',
          targetSource: 'TFNSW',
          targetRouteId: null,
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
