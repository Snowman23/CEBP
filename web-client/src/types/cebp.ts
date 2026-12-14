export type KnownTransitSource = 'TFNSW' | 'TFL' | 'HSL' | 'MTA' | 'SIMULATOR';

export type TransitSource = KnownTransitSource | (string & {});

export type TransportMode = 'TRAIN' | 'METRO' | 'BUS' | 'TRAM' | 'FERRY';

export type WorkerStatus = 'ACTIVE' | 'BUSY' | 'STALE' | 'DEAD' | 'DRAINING';

export type AnomalySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXECUTED';

export type ProposalType = 'SCALE_WORKERS' | 'REPLAY_FAILED_JOBS' | 'ROUTE_MITIGATION_ALERT';

export type JobType =
  | 'DELAY_ANALYSIS'
  | 'HEADWAY_BUNCHING'
  | 'SPEED_ANOMALY'
  | 'COMPREHENSIVE_ROUTE_ANALYSIS';

export interface SourceStatusDto {
  source: TransitSource;
  displayName: string;
  enabled: boolean;
  mode: string;
  ingestedEventsCount: number;
  lastEventAt: string | null;
  endpointSummary: string;
  rateLimitPerSecond?: number | null;
  protocol?: string | null;
  toggleable?: boolean;
  supportsManualPoll?: boolean;
  supportsRateLimit?: boolean;
}

export interface IngestStatusDto {
  stored: number;
  published: number;
  pending: number;
  hslRateLimit?: number | null;
}

export interface SourceDiagnosticsDto {
  source: TransitSource;
  lastError: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  consecutiveFailures: number;
  eventsPerSecondLastMinute: number;
  rateLimit: number | null;
  mqttDroppedThisProcess: number | null;
}

export interface PendingOutboxEventDto {
  eventId: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
}

export interface ProposalExecutionDto {
  proposalId: string;
  status?: string;
  attempts: number;
  maxAttempts?: number | null;
  nextAttemptAt?: string | null;
  lastError?: string | null;
  executedAt?: string | null;
  updatedAt?: string | null;
}

export interface McpPrefillRequest {
  id: number;
  toolName: string;
  args: Record<string, string>;
}

export interface OperationalProposalDto {
  proposalId: string;
  proposalType: ProposalType;
  status: ProposalStatus;
  targetSource: TransitSource | null;
  targetRouteId: string | null;
  requestedWorkerCount: number | null;
  targetJobIds: string[] | null;
  title: string;
  reason: string;
  recommendedAction: string;
  createdByAgent: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CreateProposalRequest {
  proposalType: ProposalType;
  targetSource: TransitSource | null;
  targetRouteId: string | null;
  requestedWorkerCount: number | null;
  targetJobIds: string[] | null;
  title: string;
  reason: string;
  recommendedAction: string;
  createdByAgent: string;
}

export interface WorkerNodeDto {
  workerId: string;
  status: WorkerStatus;
  currentJobId: string | null;
  processedJobsCount: number;
  failedJobsCount: number;
  lastHeartbeatAt: string | null;
}

export interface WorkerClusterStatusDto {
  activeWorkersCount: number;
  deadWorkersCount: number;
  waitingTasksCount: number;
  completedTasksTotal: number;
  failedTasksTotal: number;
  throughputTasksPerSec: number;
  p50ProcessingTimeMs: number;
  p95ProcessingTimeMs: number;
  p99ProcessingTimeMs: number;
  autoScalingEnabled: boolean;
  lastScalingDecision: string;
  updatedAt: string;
  workers: WorkerNodeDto[];
}

export interface FailedJobDto {
  jobId: string;
  jobType: JobType;
  source: TransitSource;
  routeId: string;
  attemptCount: number;
  lastWorkerId: string;
  errorMessage: string;
  failedAt: string;
  replayed: boolean;
}

export interface ScaleWorkerPoolRequest {
  targetWorkerCount: number;
  reason: string;
}

export interface TransitOverviewDto {
  totalBatchesAnalyzed: number;
  totalEventsAnalyzed: number;
  activeRoutesTracked: number;
  globalAverageDelaySeconds: number;
  globalOnTimePercentage: number;
  activeHighSeverityAnomalies: number;
  averageDelayBySource: Record<string, number>;
  updatedAt: string;
}

export interface RouteAnalyticsSummaryDto {
  source: TransitSource;
  transportMode: TransportMode;
  routeId: string;
  routeName: string;
  analyzedEventsCount: number;
  averageDelaySeconds: number;
  p95DelaySeconds: number;
  maxDelaySeconds: number;
  onTimePercentage: number;
  bunchedVehiclesCount: number;
  speedAnomaliesCount: number;
  averageSpeedMps: number;
  healthStatus: string;
  lastUpdatedAt: string;
}

export interface TransitAnomalyDto {
  anomalyId: string;
  source: TransitSource;
  routeId: string;
  routeName: string;
  anomalyType: string;
  severity: AnomalySeverity;
  vehicleId: string;
  stopName: string;
  description: string;
  metricValue: number;
  detectedAt: string;
}

export interface WorkerPoolSnapshot {
  workers: Record<string, WorkerStatus>;
  timestamp: string;
}

export interface BurstResponse {
  status: string;
  topic: string;
  requestedCount: number;
  publishedToKafka: number;
  targetSource?: string;
  sourceDistribution?: Record<string, number>;
  sampleEvent?: Record<string, unknown>;
}

export interface AgentInvestigationRun {
  runId: string;
  timestamp: string;
  mcpToolsInvoked: string[];
  anomaliesInspected: number;
  workerQueueDepthInspected: number;
  proposalsCreated: OperationalProposalDto[];
  summary?: string;
  reasoningSteps?: string[];
  engineUsed?: string;
  triggerType?: string;
  durationMs?: number;
}

export interface AgentStatusDto {
  activeEngine: string;
  geminiConfigured: boolean;
  geminiModel: string;
  scheduleEnabled: boolean;
  intervalMs: number;
  investigationInProgress: boolean;
  recordedRunsCount: number;
  lastRunAt: string | null;
  activeMcpSseSessions: number;
  registeredMcpToolsCount: number;
}

export interface McpToolProperty {
  type: string;
  description?: string;
  enum?: string[];
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    required?: string[];
    properties?: Record<string, McpToolProperty>;
  };
}

export interface McpJsonRpcResponse {
  jsonrpc: string;
  id: string | number;
  result?: Record<string, unknown>;
  error?: Record<string, unknown>;
}

export type NavView = 'analytics' | 'ingestion' | 'workers' | 'agent' | 'simulation';

export type DataMode = 'mock' | 'live';

export type ThemeMode = 'dark' | 'light';

export type UserRole = 'ADMIN' | 'OPERATOR';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
}

export type AuthOrigin = 'backend' | 'local-mock';

export interface AuthSession {
  user: AuthUser;
  token: string;
  issuedAt: string;
  expiresAt: string;
  remember: boolean;
  authOrigin: AuthOrigin;
}

export type ServiceKey = 'core' | 'workerManager' | 'results' | 'mcpAgent' | 'workerPool';

export type SseStatus = 'connected' | 'connecting' | 'simulated' | 'paused' | 'error';

export interface ServiceHealthItem {
  key: ServiceKey;
  label: string;
  port: number;
  status: 'online' | 'offline' | 'mock' | 'checking';
  latencyMs: number | null;
}

export type ServiceHealthMap = Record<ServiceKey, ServiceHealthItem>;

export interface ClusterMetricSample {
  timestamp: string;
  p50: number;
  p95: number;
  p99: number;
  waitingTasks: number;
  throughput: number;
  activeWorkers: number;
}

export interface ToastNotice {
  id: string;
  title: string;
  detail?: string;
  tone: 'moss' | 'citron' | 'ochre' | 'terracotta';
}
