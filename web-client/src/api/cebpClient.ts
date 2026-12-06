import { clearSession, getBackendAuthToken, loadSession } from '../auth/authService';
import { API_BASE_URLS, SERVICE_METADATA } from './config';
import { mockEngine } from './mockEngine';
import type {
  AgentInvestigationRun,
  AnomalySeverity,
  BurstResponse,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  IngestStatusDto,
  McpJsonRpcResponse,
  OperationalProposalDto,
  ProposalExecutionDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  ScaleWorkerPoolRequest,
  ServiceHealthMap,
  SourceStatusDto,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto,
  WorkerPoolSnapshot
} from '../types/cebp';

const REQUEST_TIMEOUT_MS = 5000;
const MCP_SSE_HANDSHAKE_TIMEOUT_MS = 3000;
const MCP_RPC_RESPONSE_TIMEOUT_MS = 10000;

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export interface CebpClientOptions {
  onUnauthorized?: () => void;
}

function buildAuthHeaders(): Record<string, string> {
  const token = getBackendAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function handleUnauthorizedResponse(onUnauthorized?: () => void): never {
  if (loadSession()?.authOrigin === 'backend') {
    clearSession();
  }
  onUnauthorized?.();
  throw new HttpError(401, 'HTTP 401 Unauthorized: Session expired or invalid. Please sign in again.');
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
  onUnauthorized?: () => void
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...buildAuthHeaders(),
        ...(init?.headers ?? {})
      }
    });
    if (res.status === 401) {
      handleUnauthorizedResponse(onUnauthorized);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new HttpError(res.status, `HTTP ${res.status} ${res.statusText}${text ? `: ${text.slice(0, 140)}` : ''}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

interface PendingRpcWaiter {
  resolve: (value: McpJsonRpcResponse) => void;
  reject: (reason: unknown) => void;
  timer: number;
}

class McpSessionClient {
  private eventSource: EventSource | null = null;
  private postEndpointUrl: string | null = null;
  private connectPromise: Promise<string> | null = null;
  private readonly pending = new Map<string, PendingRpcWaiter>();

  constructor(
    private readonly baseUrl: string,
    private readonly onUnauthorized?: () => void
  ) {}

  private normalizeBase(): string {
    return this.baseUrl.replace(/\/$/, '');
  }

  private resolveEndpointUrl(rawEndpoint: string): string {
    const base = this.normalizeBase();
    const trimmed = rawEndpoint.trim();
    if (!trimmed) return `${base}/mcp/message`;
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        return `${base}${parsed.pathname}${parsed.search}`;
      } catch {
        return `${base}/mcp/message`;
      }
    }
    return trimmed.startsWith('/') ? `${base}${trimmed}` : `${base}/${trimmed}`;
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      window.clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  close(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.postEndpointUrl = null;
    this.connectPromise = null;
    this.rejectAllPending(new Error('MCP SSE session closed'));
  }

  private ensureSseSession(): Promise<string> {
    if (this.postEndpointUrl && this.eventSource && this.eventSource.readyState !== EventSource.CLOSED) {
      return Promise.resolve(this.postEndpointUrl);
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const base = this.normalizeBase();
    this.connectPromise = new Promise<string>((resolve, reject) => {
      let settled = false;
      const es = new EventSource(`${base}/mcp/sse`);
      this.eventSource = es;

      const handshakeTimer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        this.connectPromise = null;
        if (this.eventSource === es) {
          es.close();
          this.eventSource = null;
          this.postEndpointUrl = null;
        }
        reject(new Error('Timed out waiting for MCP SSE endpoint event'));
      }, MCP_SSE_HANDSHAKE_TIMEOUT_MS);

      es.addEventListener('endpoint', (ev) => {
        const endpointPath = (ev as MessageEvent<string>).data;
        const resolved = this.resolveEndpointUrl(endpointPath);
        this.postEndpointUrl = resolved;
        if (!settled) {
          settled = true;
          window.clearTimeout(handshakeTimer);
          this.connectPromise = null;
          resolve(resolved);
        }
      });

      es.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent<string>).data) as McpJsonRpcResponse;
          if (parsed && parsed.id !== undefined && parsed.id !== null) {
            const key = String(parsed.id);
            const waiter = this.pending.get(key);
            if (waiter) {
              window.clearTimeout(waiter.timer);
              this.pending.delete(key);
              waiter.resolve(parsed);
            }
          }
        } catch {
          // ignore malformed SSE JSON-RPC frame
        }
      });

      es.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(handshakeTimer);
          this.connectPromise = null;
          es.close();
          if (this.eventSource === es) {
            this.eventSource = null;
            this.postEndpointUrl = null;
          }
          reject(new Error('MCP SSE connection failed'));
          return;
        }
        if (this.eventSource === es && es.readyState === EventSource.CLOSED) {
          this.eventSource = null;
          this.postEndpointUrl = null;
          this.rejectAllPending(new Error('MCP SSE stream disconnected before response arrived'));
        }
      };
    });

    return this.connectPromise;
  }

  private parseSseTextPayload(raw: string): McpJsonRpcResponse | null {
    const blocks = raw.split(/\r?\n\r?\n/);
    for (const block of blocks) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join('\n')) as McpJsonRpcResponse;
        if (parsed && (parsed.result !== undefined || parsed.error !== undefined || parsed.jsonrpc !== undefined)) {
          return parsed;
        }
      } catch {
        // continue scanning blocks
      }
    }
    return null;
  }

  async send(payload: Record<string, unknown>): Promise<McpJsonRpcResponse> {
    const rpcId = payload.id !== undefined && payload.id !== null ? payload.id : Date.now();
    const requestPayload = payload.id === undefined ? { ...payload, id: rpcId } : payload;
    const base = this.normalizeBase();

    let postUrl = `${base}/mcp/message`;
    let sseActive = false;

    try {
      postUrl = await this.ensureSseSession();
      sseActive = true;
    } catch {
      sseActive = false;
      postUrl = `${base}/mcp/message`;
    }

    const key = String(rpcId);
    let sseResponsePromise: Promise<McpJsonRpcResponse> | null = null;

    if (sseActive) {
      const existing = this.pending.get(key);
      if (existing) {
        window.clearTimeout(existing.timer);
        this.pending.delete(key);
      }
      sseResponsePromise = new Promise<McpJsonRpcResponse>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          this.pending.delete(key);
          reject(new Error(`Timed out after 10s waiting for MCP SSE response (id=${key})`));
        }, MCP_RPC_RESPONSE_TIMEOUT_MS);
        this.pending.set(key, { resolve, reject, timer });
      });
    }

    const cancelWaiter = () => {
      const waiter = this.pending.get(key);
      if (waiter) {
        window.clearTimeout(waiter.timer);
        this.pending.delete(key);
      }
    };

    const controller = new AbortController();
    const fetchTimer = window.setTimeout(() => controller.abort(), MCP_RPC_RESPONSE_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(postUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...buildAuthHeaders()
        },
        body: JSON.stringify(requestPayload)
      });
    } catch (err) {
      cancelWaiter();
      throw err;
    } finally {
      window.clearTimeout(fetchTimer);
    }

    if (res.status === 401) {
      cancelWaiter();
      handleUnauthorizedResponse(this.onUnauthorized);
    }

    if (!res.ok) {
      cancelWaiter();
      const text = await res.text().catch(() => '');
      throw new HttpError(
        res.status,
        `HTTP ${res.status} ${res.statusText}${text ? `: ${text.slice(0, 140)}` : ''}`
      );
    }

    if (res.status === 202 || res.status === 204) {
      if (sseResponsePromise) {
        return sseResponsePromise;
      }
      throw new Error('MCP server returned 202 Accepted without an active /mcp/sse session');
    }

    const contentType = res.headers.get('content-type') || '';
    const bodyText = await res.text();

    if (contentType.includes('text/event-stream')) {
      const parsedSse = this.parseSseTextPayload(bodyText);
      if (parsedSse) {
        cancelWaiter();
        return parsedSse;
      }
    }

    if (bodyText.trim()) {
      try {
        const parsed = JSON.parse(bodyText) as McpJsonRpcResponse;
        if (parsed && (parsed.result !== undefined || parsed.error !== undefined || parsed.jsonrpc !== undefined)) {
          cancelWaiter();
          return parsed;
        }
      } catch {
        // non-JSON body; fall through to SSE waiter if open
      }
    }

    if (sseResponsePromise) {
      return sseResponsePromise;
    }

    throw new Error('MCP server returned an empty or non-JSON-RPC response');
  }
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeIngestStatus(raw: Record<string, unknown>): IngestStatusDto {
  const outbox =
    typeof raw.outbox === 'object' && raw.outbox !== null
      ? (raw.outbox as Record<string, unknown>)
      : raw;
  const stored =
    asFiniteNumber(outbox.stored ?? outbox.totalStored ?? outbox.storedCount ?? raw.storedEvents) ?? 0;
  const published =
    asFiniteNumber(outbox.published ?? outbox.totalPublished ?? outbox.publishedCount ?? raw.publishedEvents) ?? 0;
  const pending =
    asFiniteNumber(outbox.pending ?? outbox.pendingCount ?? outbox.pendingOutbox ?? raw.pendingEvents) ??
    Math.max(0, stored - published);
  const hslRateLimit = asFiniteNumber(raw.hslRateLimit ?? raw.hslRateLimitPerSecond ?? raw.rateLimit);
  return { stored, published, pending, hslRateLimit };
}

function normalizeProposalExecution(
  proposalId: string,
  raw: Record<string, unknown>
): ProposalExecutionDto {
  return {
    proposalId: typeof raw.proposalId === 'string' ? raw.proposalId : proposalId,
    status: typeof raw.status === 'string' ? raw.status : undefined,
    attempts: asFiniteNumber(raw.attempts ?? raw.attemptCount) ?? 0,
    maxAttempts: asFiniteNumber(raw.maxAttempts),
    nextAttemptAt: typeof raw.nextAttemptAt === 'string' ? raw.nextAttemptAt : null,
    lastError: typeof (raw.lastError ?? raw.errorMessage) === 'string' ? String(raw.lastError ?? raw.errorMessage) : null,
    executedAt: typeof raw.executedAt === 'string' ? raw.executedAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null
  };
}

export async function probeAllServices(mode: DataMode): Promise<ServiceHealthMap> {
  if (mode === 'mock') {
    return {
      core: { key: 'core', label: 'Core SSOT', port: 8081, status: 'mock', latencyMs: 4 },
      workerManager: { key: 'workerManager', label: 'Worker Mgr', port: 8082, status: 'mock', latencyMs: 3 },
      results: { key: 'results', label: 'Results', port: 8083, status: 'mock', latencyMs: 5 },
      mcpAgent: { key: 'mcpAgent', label: 'MCP / AI', port: 8084, status: 'mock', latencyMs: 6 },
      workerPool: { key: 'workerPool', label: 'Workers', port: 8091, status: 'mock', latencyMs: 2 }
    };
  }

  const headers = buildAuthHeaders();
  const entries = await Promise.all(
    SERVICE_METADATA.map(async (meta) => {
      const start = performance.now();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch(`${API_BASE_URLS[meta.key]}${meta.probePath}`, {
          signal: controller.signal,
          headers
        });
        const latencyMs = Math.max(1, Math.round(performance.now() - start));
        return [
          meta.key,
          {
            key: meta.key,
            label: meta.label,
            port: meta.port,
            status: res.ok ? 'online' : 'offline',
            latencyMs: res.ok ? latencyMs : null
          }
        ] as const;
      } catch {
        return [
          meta.key,
          {
            key: meta.key,
            label: meta.label,
            port: meta.port,
            status: 'offline',
            latencyMs: null
          }
        ] as const;
      } finally {
        window.clearTimeout(timer);
      }
    })
  );

  return Object.fromEntries(entries) as ServiceHealthMap;
}

export function createCebpClient(mode: DataMode, options?: CebpClientOptions) {
  const onUnauthorized = options?.onUnauthorized;
  const mcpSession = new McpSessionClient(API_BASE_URLS.mcpAgent, onUnauthorized);

  return {
    closeMcpSession(): void {
      mcpSession.close();
    },

    async getSources(): Promise<SourceStatusDto[]> {
      if (mode === 'mock') return mockEngine.getSources();
      return fetchJson<SourceStatusDto[]>(`${API_BASE_URLS.core}/api/v1/sources`, undefined, REQUEST_TIMEOUT_MS, onUnauthorized);
    },

    async getIngestStatus(): Promise<IngestStatusDto | null> {
      if (mode === 'mock') return mockEngine.getIngestStatus();
      try {
        const raw = await fetchJson<Record<string, unknown>>(
          `${API_BASE_URLS.core}/api/v1/ingest/status`,
          undefined,
          REQUEST_TIMEOUT_MS,
          onUnauthorized
        );
        return normalizeIngestStatus(raw);
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        return null;
      }
    },

    async toggleSource(
      source: TransitSource,
      toggleOpts?: { enabled?: boolean; rateLimit?: number }
    ): Promise<SourceStatusDto | null> {
      if (mode === 'mock') return mockEngine.toggleSource(source, toggleOpts);
      const params = new URLSearchParams();
      if (toggleOpts?.enabled !== undefined) params.set('enabled', String(toggleOpts.enabled));
      if (toggleOpts?.rateLimit !== undefined) params.set('rateLimit', String(toggleOpts.rateLimit));
      const qs = params.toString() ? `?${params.toString()}` : '';
      try {
        return await fetchJson<SourceStatusDto>(
          `${API_BASE_URLS.core}/api/v1/sources/${encodeURIComponent(source)}/toggle${qs}`,
          { method: 'POST' },
          REQUEST_TIMEOUT_MS,
          onUnauthorized
        );
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          throw new Error(
            `POST /api/v1/sources/${source}/toggle is not available on :8081 yet (requires Member 1 branch to be merged).`
          );
        }
        throw err;
      }
    },

    async simulateBurst(eventCount: number, sydneyOnly: boolean): Promise<BurstResponse> {
      if (mode === 'mock') return mockEngine.simulateBurst(eventCount, sydneyOnly);
      return fetchJson<BurstResponse>(
        `${API_BASE_URLS.core}/api/v1/ingest/simulate-burst?eventCount=${encodeURIComponent(eventCount)}&sydneyOnly=${sydneyOnly}`,
        { method: 'POST' },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getProposals(): Promise<OperationalProposalDto[]> {
      if (mode === 'mock') return mockEngine.getProposals();
      return fetchJson<OperationalProposalDto[]>(
        `${API_BASE_URLS.core}/api/v1/proposals`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getProposalExecution(proposalId: string): Promise<ProposalExecutionDto | null> {
      if (mode === 'mock') return mockEngine.getProposalExecution(proposalId);
      try {
        const raw = await fetchJson<Record<string, unknown>>(
          `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/execution`,
          undefined,
          REQUEST_TIMEOUT_MS,
          onUnauthorized
        );
        return normalizeProposalExecution(proposalId, raw);
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        throw err;
      }
    },

    async updateProposalStatus(proposalId: string, status: ProposalStatus): Promise<OperationalProposalDto> {
      if (mode === 'mock') return mockEngine.updateProposalStatus(proposalId, status);
      try {
        return await fetchJson<OperationalProposalDto>(
          `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/status?status=${status}`,
          { method: 'POST' },
          REQUEST_TIMEOUT_MS,
          onUnauthorized
        );
      } catch (err) {
        const suffix = status === 'APPROVED' ? 'approve' : 'reject';
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return fetchJson<OperationalProposalDto>(
            `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/${suffix}`,
            { method: 'POST' },
            REQUEST_TIMEOUT_MS,
            onUnauthorized
          );
        }
        throw err;
      }
    },

    async getClusterStatus(): Promise<WorkerClusterStatusDto> {
      if (mode === 'mock') return mockEngine.getClusterStatus();
      return fetchJson<WorkerClusterStatusDto>(
        `${API_BASE_URLS.workerManager}/api/v1/workers/status`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getFailedJobs(): Promise<FailedJobDto[]> {
      if (mode === 'mock') return mockEngine.getFailedJobs();
      return fetchJson<FailedJobDto[]>(
        `${API_BASE_URLS.workerManager}/api/v1/jobs/failed`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async replayFailedJobs(jobIds: string[]): Promise<Record<string, unknown>> {
      const uniqueIds = Array.from(new Set(jobIds));
      if (mode === 'mock') return mockEngine.replayFailedJobs(uniqueIds);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/jobs/replay`,
        {
          method: 'POST',
          body: JSON.stringify(uniqueIds)
        },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async scaleCluster(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.scaleCluster(req.targetWorkerCount, req.reason);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/scaling/trigger`,
        {
          method: 'POST',
          body: JSON.stringify(req)
        },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async devInjectRawEvents(count: number): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.injectRawEvents(count);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/dev/inject-raw-events?count=${encodeURIComponent(count)}`,
        { method: 'POST' },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getWorkerPool(): Promise<WorkerPoolSnapshot> {
      if (mode === 'mock') return mockEngine.getWorkerPool();
      return fetchJson<WorkerPoolSnapshot>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async scaleWorkerPoolDirect(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.scaleCluster(req.targetWorkerCount, req.reason);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool/scale`,
        {
          method: 'POST',
          body: JSON.stringify(req)
        },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async killWorker(workerId: string): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.killWorker(workerId);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool/${encodeURIComponent(workerId)}/kill`,
        { method: 'POST' },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async devInjectJob(routeId: string): Promise<Record<string, unknown>> {
      if (mode === 'mock') {
        const res = mockEngine.injectDirectJob(routeId);
        return res as unknown as Record<string, unknown>;
      }
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/dev/inject-job?routeId=${encodeURIComponent(routeId)}`,
        { method: 'POST' },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getOverview(): Promise<TransitOverviewDto> {
      if (mode === 'mock') return mockEngine.getOverview();
      return fetchJson<TransitOverviewDto>(
        `${API_BASE_URLS.results}/api/v1/analytics/overview`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getRoutes(source?: TransitSource): Promise<RouteAnalyticsSummaryDto[]> {
      if (mode === 'mock') return mockEngine.getRoutes(source);
      const query = source ? `?source=${encodeURIComponent(source)}` : '';
      return fetchJson<RouteAnalyticsSummaryDto[]>(
        `${API_BASE_URLS.results}/api/v1/analytics/routes${query}`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getAnomalies(source?: TransitSource, severity?: AnomalySeverity): Promise<TransitAnomalyDto[]> {
      if (mode === 'mock') return mockEngine.getAnomalies(source, severity);
      const params = new URLSearchParams();
      if (source) params.set('source', source);
      if (severity) params.set('severity', severity);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return fetchJson<TransitAnomalyDto[]>(
        `${API_BASE_URLS.results}/api/v1/analytics/anomalies${qs}`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    subscribeAnalyticsStream(
      onResult: (summary: RouteAnalyticsSummaryDto) => void,
      onStatusChange: (status: 'connected' | 'simulated' | 'paused' | 'error') => void
    ): () => void {
      if (mode === 'mock') {
        onStatusChange('simulated');
        return mockEngine.subscribeSse(onResult);
      }

      const es = new EventSource(`${API_BASE_URLS.results}/api/v1/analytics/stream`);
      es.onopen = () => onStatusChange('connected');
      es.onerror = () => onStatusChange('error');
      es.addEventListener('analytical-result', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as RouteAnalyticsSummaryDto;
          onResult(parsed);
        } catch {
          // ignore malformed SSE payloads
        }
      });

      return () => {
        es.close();
      };
    },

    async triggerInvestigation(): Promise<AgentInvestigationRun> {
      if (mode === 'mock') return mockEngine.triggerInvestigation();
      return fetchJson<AgentInvestigationRun>(
        `${API_BASE_URLS.mcpAgent}/api/v1/agent/investigate`,
        { method: 'POST' },
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getInvestigationRuns(): Promise<AgentInvestigationRun[]> {
      if (mode === 'mock') return mockEngine.getInvestigationRuns();
      return fetchJson<AgentInvestigationRun[]>(
        `${API_BASE_URLS.mcpAgent}/api/v1/agent/runs`,
        undefined,
        REQUEST_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async callMcpJsonRpc(payload: Record<string, unknown>): Promise<McpJsonRpcResponse> {
      if (mode === 'mock') return mockEngine.callMcpJsonRpc(payload);
      return mcpSession.send(payload);
    },

    getMockMetricHistory(): ClusterMetricSample[] {
      return mockEngine.getMetricHistory();
    }
  };
}
