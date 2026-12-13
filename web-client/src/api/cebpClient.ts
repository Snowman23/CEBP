import { clearSession, getBackendAuthToken, loadSession } from '../auth/authService';
import { API_BASE_URLS, SERVICE_METADATA } from './config';
import type {
  AgentInvestigationRun,
  AgentStatusDto,
  AnomalySeverity,
  BurstResponse,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  IngestStatusDto,
  McpJsonRpcResponse,
  OperationalProposalDto,
  PendingOutboxEventDto,
  ProposalExecutionDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  ScaleWorkerPoolRequest,
  ServiceHealthItem,
  ServiceHealthMap,
  ServiceKey,
  SourceDiagnosticsDto,
  SourceStatusDto,
  SseStatus,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto,
  WorkerPoolSnapshot
} from '../types/cebp';

const POLL_TIMEOUT_MS = 5000;
const ACTION_TIMEOUT_MS = 15000;
const AGENT_TIMEOUT_MS = 90000;
const MCP_SSE_HANDSHAKE_TIMEOUT_MS = 3000;
const MCP_RPC_RESPONSE_TIMEOUT_MS = 30000;

type MockEngineInstance = typeof import('./mockEngine')['mockEngine'];
let mockEnginePromise: Promise<MockEngineInstance> | null = null;

export function loadMockEngine(): Promise<MockEngineInstance> {
  if (!mockEnginePromise) {
    mockEnginePromise = import('./mockEngine').then((m) => m.mockEngine);
  }
  return mockEnginePromise;
}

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
    onUnauthorized?.();
  }
  throw new HttpError(401, 'HTTP 401 Unauthorized: Session expired or invalid. Please sign in again.');
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = POLL_TIMEOUT_MS,
  onUnauthorized?: () => void,
  externalSignal?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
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
  } catch (err) {
    if (timedOut && !(externalSignal?.aborted)) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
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
          reject(
            new Error(
              `Timed out after ${Math.round(MCP_RPC_RESPONSE_TIMEOUT_MS / 1000)}s waiting for MCP SSE response (id=${key})`
            )
          );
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

function normalizeSourceDiagnostics(
  source: TransitSource,
  raw: Record<string, unknown>
): SourceDiagnosticsDto {
  return {
    source,
    lastError: typeof raw.lastError === 'string' && raw.lastError.trim() ? raw.lastError : null,
    lastAttemptAt: typeof raw.lastAttemptAt === 'string' ? raw.lastAttemptAt : null,
    nextAttemptAt: typeof raw.nextAttemptAt === 'string' ? raw.nextAttemptAt : null,
    consecutiveFailures: asFiniteNumber(raw.consecutiveFailures) ?? 0,
    eventsPerSecondLastMinute: asFiniteNumber(raw.eventsPerSecondLastMinute) ?? 0,
    rateLimit: asFiniteNumber(raw.rateLimit ?? raw.rateLimitPerSecond),
    mqttDroppedThisProcess: asFiniteNumber(raw.mqttDroppedThisProcess)
  };
}

function normalizePendingOutbox(raw: unknown): PendingOutboxEventDto[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    .map((row) => ({
      eventId: typeof row.eventId === 'string' ? row.eventId : String(row.eventId ?? 'unknown'),
      attempts: asFiniteNumber(row.attempts ?? row.deliveryAttempts) ?? 0,
      nextAttemptAt: typeof row.nextAttemptAt === 'string' ? row.nextAttemptAt : null,
      lastError: typeof row.lastError === 'string' ? row.lastError : null
    }));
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

const SCALING_FAILURE_RE = /fail|error|unreachable|unavailable|reject|timeout/i;

function assertScalingSucceeded(res: Record<string, unknown>): Record<string, unknown> {
  const statusStr = typeof res.status === 'string' ? res.status.trim() : '';
  const decisionStr = typeof res.decision === 'string' ? res.decision.trim() : '';
  const errorStr =
    typeof res.error === 'string'
      ? res.error.trim()
      : typeof res.errorMessage === 'string'
        ? res.errorMessage.trim()
        : '';

  if (errorStr) {
    throw new Error(errorStr);
  }
  if (statusStr.toUpperCase() === 'SCALED' || decisionStr.startsWith('Scaled to ')) {
    return res;
  }
  if (
    SCALING_FAILURE_RE.test(statusStr) ||
    (!statusStr && SCALING_FAILURE_RE.test(decisionStr))
  ) {
    throw new Error(decisionStr || statusStr || 'Worker pool scaling request was rejected by backend');
  }
  return res;
}

export async function probeService(
  key: ServiceKey,
  mode: DataMode,
  signal?: AbortSignal
): Promise<ServiceHealthItem> {
  const meta = SERVICE_METADATA.find((m) => m.key === key) ?? SERVICE_METADATA[0];
  if (mode === 'mock') {
    const mockLatency: Record<ServiceKey, number> = {
      core: 4,
      workerManager: 3,
      results: 5,
      mcpAgent: 6,
      workerPool: 2
    };
    return { key: meta.key, label: meta.label, port: meta.port, status: 'mock', latencyMs: mockLatency[meta.key] };
  }

  const headers = buildAuthHeaders();
  const start = performance.now();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${API_BASE_URLS[meta.key]}${meta.probePath}`, {
      signal: controller.signal,
      headers
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return {
      key: meta.key,
      label: meta.label,
      port: meta.port,
      status: res.ok ? 'online' : 'offline',
      latencyMs: res.ok ? latencyMs : null
    };
  } catch {
    return {
      key: meta.key,
      label: meta.label,
      port: meta.port,
      status: 'offline',
      latencyMs: null
    };
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function probeAllServices(mode: DataMode, signal?: AbortSignal): Promise<ServiceHealthMap> {
  const entries = await Promise.all(
    SERVICE_METADATA.map(async (meta) => [meta.key, await probeService(meta.key, mode, signal)] as const)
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

    async getSources(signal?: AbortSignal): Promise<SourceStatusDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getSources();
      return fetchJson<SourceStatusDto[]>(
        `${API_BASE_URLS.core}/api/v1/sources`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getIngestStatus(signal?: AbortSignal): Promise<IngestStatusDto | null> {
      if (mode === 'mock') return (await loadMockEngine()).getIngestStatus();
      try {
        const raw = await fetchJson<Record<string, unknown>>(
          `${API_BASE_URLS.core}/api/v1/ingest/status`,
          undefined,
          POLL_TIMEOUT_MS,
          onUnauthorized,
          signal
        );
        return normalizeIngestStatus(raw);
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        return null;
      }
    },

    async getSourceDiagnostics(
      source: TransitSource,
      signal?: AbortSignal
    ): Promise<SourceDiagnosticsDto | null> {
      if (mode === 'mock') return (await loadMockEngine()).getSourceDiagnostics(source);
      try {
        const raw = await fetchJson<Record<string, unknown>>(
          `${API_BASE_URLS.core}/api/v1/sources/${encodeURIComponent(source)}/diagnostics`,
          undefined,
          POLL_TIMEOUT_MS,
          onUnauthorized,
          signal
        );
        return normalizeSourceDiagnostics(source, raw);
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        return null;
      }
    },

    async getPendingOutbox(signal?: AbortSignal): Promise<PendingOutboxEventDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getPendingOutbox();
      try {
        const raw = await fetchJson<unknown>(
          `${API_BASE_URLS.core}/api/v1/ingest/pending`,
          undefined,
          POLL_TIMEOUT_MS,
          onUnauthorized,
          signal
        );
        return normalizePendingOutbox(raw);
      } catch {
        return [];
      }
    },

    async pollSource(source: TransitSource): Promise<SourceStatusDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).pollSource(source);
      try {
        return await fetchJson<SourceStatusDto[]>(
          `${API_BASE_URLS.core}/api/v1/sources/${encodeURIComponent(source)}/poll`,
          { method: 'POST' },
          ACTION_TIMEOUT_MS,
          onUnauthorized
        );
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          throw new Error(
            `POST /api/v1/sources/${source}/poll is not available on :8081 yet (endpoint not exposed by the running Core service).`
          );
        }
        throw err;
      }
    },

    async toggleSource(
      source: TransitSource,
      toggleOpts?: { enabled?: boolean; rateLimit?: number }
    ): Promise<SourceStatusDto | null> {
      if (mode === 'mock') return (await loadMockEngine()).toggleSource(source, toggleOpts);
      const params = new URLSearchParams();
      if (toggleOpts?.enabled !== undefined) params.set('enabled', String(toggleOpts.enabled));
      if (toggleOpts?.rateLimit !== undefined) params.set('rateLimit', String(toggleOpts.rateLimit));
      const qs = params.toString() ? `?${params.toString()}` : '';
      try {
        return await fetchJson<SourceStatusDto>(
          `${API_BASE_URLS.core}/api/v1/sources/${encodeURIComponent(source)}/toggle${qs}`,
          { method: 'POST' },
          ACTION_TIMEOUT_MS,
          onUnauthorized
        );
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          throw new Error(
            `POST /api/v1/sources/${source}/toggle is not available on :8081 yet (endpoint not exposed by the running Core service).`
          );
        }
        throw err;
      }
    },

    async simulateBurst(
      eventCount: number,
      targetSource: TransitSource | 'ALL' = 'ALL'
    ): Promise<BurstResponse> {
      if (mode === 'mock') return (await loadMockEngine()).simulateBurst(eventCount, targetSource);
      const sourceParam =
        targetSource && targetSource !== 'ALL' ? `&source=${encodeURIComponent(targetSource)}` : '';
      return fetchJson<BurstResponse>(
        `${API_BASE_URLS.core}/api/v1/ingest/simulate-burst?eventCount=${encodeURIComponent(eventCount)}${sourceParam}`,
        { method: 'POST' },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getProposals(signal?: AbortSignal): Promise<OperationalProposalDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getProposals();
      return fetchJson<OperationalProposalDto[]>(
        `${API_BASE_URLS.core}/api/v1/proposals`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getProposalExecution(proposalId: string): Promise<ProposalExecutionDto | null> {
      if (mode === 'mock') return (await loadMockEngine()).getProposalExecution(proposalId);
      try {
        const raw = await fetchJson<Record<string, unknown>>(
          `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/execution`,
          undefined,
          POLL_TIMEOUT_MS,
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
      if (mode === 'mock') return (await loadMockEngine()).updateProposalStatus(proposalId, status);
      try {
        return await fetchJson<OperationalProposalDto>(
          `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/status?status=${status}`,
          { method: 'POST' },
          ACTION_TIMEOUT_MS,
          onUnauthorized
        );
      } catch (err) {
        const suffix = status === 'APPROVED' ? 'approve' : 'reject';
        if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
          return fetchJson<OperationalProposalDto>(
            `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/${suffix}`,
            { method: 'POST' },
            ACTION_TIMEOUT_MS,
            onUnauthorized
          );
        }
        throw err;
      }
    },

    async getClusterStatus(signal?: AbortSignal): Promise<WorkerClusterStatusDto> {
      if (mode === 'mock') return (await loadMockEngine()).getClusterStatus();
      return fetchJson<WorkerClusterStatusDto>(
        `${API_BASE_URLS.workerManager}/api/v1/workers/status`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getFailedJobs(signal?: AbortSignal): Promise<FailedJobDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getFailedJobs();
      return fetchJson<FailedJobDto[]>(
        `${API_BASE_URLS.workerManager}/api/v1/jobs/failed`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async replayFailedJobs(jobIds: string[]): Promise<Record<string, unknown>> {
      const uniqueIds = Array.from(new Set(jobIds));
      if (mode === 'mock') return (await loadMockEngine()).replayFailedJobs(uniqueIds);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/jobs/replay`,
        {
          method: 'POST',
          body: JSON.stringify(uniqueIds)
        },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async scaleCluster(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return (await loadMockEngine()).scaleCluster(req.targetWorkerCount, req.reason);
      const res = await fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/scaling/trigger`,
        {
          method: 'POST',
          body: JSON.stringify(req)
        },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
      return assertScalingSucceeded(res);
    },

    async setAutoscalerEnabled(enabled: boolean): Promise<Record<string, unknown>> {
      if (mode === 'mock') return (await loadMockEngine()).setAutoscalerEnabled(enabled);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/scaling/autoscaler?enabled=${enabled}`,
        { method: 'POST' },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async devInjectRawEvents(count: number): Promise<Record<string, unknown>> {
      if (mode === 'mock') return (await loadMockEngine()).injectRawEvents(count);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/dev/inject-raw-events?count=${encodeURIComponent(count)}`,
        { method: 'POST' },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getWorkerPool(signal?: AbortSignal): Promise<WorkerPoolSnapshot> {
      if (mode === 'mock') return (await loadMockEngine()).getWorkerPool();
      return fetchJson<WorkerPoolSnapshot>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async scaleWorkerPoolDirect(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return (await loadMockEngine()).scaleCluster(req.targetWorkerCount, req.reason);
      const res = await fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool/scale`,
        {
          method: 'POST',
          body: JSON.stringify(req)
        },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
      return assertScalingSucceeded(res);
    },

    async killWorker(workerId: string): Promise<Record<string, unknown>> {
      if (mode === 'mock') return (await loadMockEngine()).killWorker(workerId);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool/${encodeURIComponent(workerId)}/kill`,
        { method: 'POST' },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async devInjectJob(routeId: string, source?: TransitSource): Promise<Record<string, unknown>> {
      if (mode === 'mock') {
        const res = (await loadMockEngine()).injectDirectJob(routeId, source);
        return res as unknown as Record<string, unknown>;
      }
      const sourceParam = source ? `&source=${encodeURIComponent(source)}` : '';
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/dev/inject-job?routeId=${encodeURIComponent(routeId)}${sourceParam}`,
        { method: 'POST' },
        ACTION_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getOverview(signal?: AbortSignal): Promise<TransitOverviewDto> {
      if (mode === 'mock') return (await loadMockEngine()).getOverview();
      return fetchJson<TransitOverviewDto>(
        `${API_BASE_URLS.results}/api/v1/analytics/overview`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getRoutes(source?: TransitSource, signal?: AbortSignal): Promise<RouteAnalyticsSummaryDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getRoutes(source);
      const query = source ? `?source=${encodeURIComponent(source)}` : '';
      return fetchJson<RouteAnalyticsSummaryDto[]>(
        `${API_BASE_URLS.results}/api/v1/analytics/routes${query}`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getAnomalies(
      source?: TransitSource,
      severity?: AnomalySeverity,
      signal?: AbortSignal
    ): Promise<TransitAnomalyDto[]> {
      if (mode === 'mock') return (await loadMockEngine()).getAnomalies(source, severity);
      const params = new URLSearchParams();
      if (source) params.set('source', source);
      if (severity) params.set('severity', severity);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return fetchJson<TransitAnomalyDto[]>(
        `${API_BASE_URLS.results}/api/v1/analytics/anomalies${qs}`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    subscribeAnalyticsStream(
      onResult: (summary: RouteAnalyticsSummaryDto) => void,
      onStatusChange: (status: SseStatus) => void
    ): () => void {
      if (mode === 'mock') {
        onStatusChange('simulated');
        let unsub: (() => void) | null = null;
        let disposed = false;
        void loadMockEngine().then((eng) => {
          if (disposed) return;
          unsub = eng.subscribeSse(onResult);
        });
        return () => {
          disposed = true;
          unsub?.();
        };
      }

      let disposed = false;
      let es: EventSource | null = null;
      let reconnectTimer: number | null = null;
      let attempt = 0;

      const handleRouteMessage = (ev: Event) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent<string>).data) as RouteAnalyticsSummaryDto;
          if (parsed && typeof parsed.routeId === 'string' && typeof parsed.source === 'string') {
            onResult(parsed);
          }
        } catch {
          // ignore malformed SSE payloads
        }
      };

      const scheduleReconnect = () => {
        if (disposed || document.hidden) return;
        const delayMs = Math.min(30_000, 3000 * Math.pow(2, attempt));
        attempt += 1;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delayMs);
      };

      const connect = () => {
        if (disposed) return;
        if (es) {
          es.close();
          es = null;
        }
        onStatusChange('connecting');
        const nextEs = new EventSource(`${API_BASE_URLS.results}/api/v1/analytics/stream`);
        es = nextEs;

        nextEs.onopen = () => {
          if (disposed || es !== nextEs) return;
          attempt = 0;
          onStatusChange('connected');
        };

        nextEs.onerror = () => {
          if (es === nextEs) {
            nextEs.close();
            es = null;
          }
          if (disposed) return;
          onStatusChange('error');
          scheduleReconnect();
        };

        nextEs.addEventListener('analytical-result', handleRouteMessage);
        nextEs.addEventListener('message', handleRouteMessage);
      };

      const onVisibilityChange = () => {
        if (disposed || document.hidden) return;
        if (!es && reconnectTimer === null) {
          connect();
        }
      };

      document.addEventListener('visibilitychange', onVisibilityChange);
      connect();

      return () => {
        disposed = true;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        if (es) {
          es.close();
          es = null;
        }
      };
    },

    async triggerInvestigation(): Promise<AgentInvestigationRun> {
      if (mode === 'mock') return (await loadMockEngine()).triggerInvestigation();
      return fetchJson<AgentInvestigationRun>(
        `${API_BASE_URLS.mcpAgent}/api/v1/agent/investigate`,
        { method: 'POST' },
        AGENT_TIMEOUT_MS,
        onUnauthorized
      );
    },

    async getInvestigationRuns(signal?: AbortSignal): Promise<AgentInvestigationRun[]> {
      if (mode === 'mock') return (await loadMockEngine()).getInvestigationRuns();
      return fetchJson<AgentInvestigationRun[]>(
        `${API_BASE_URLS.mcpAgent}/api/v1/agent/runs`,
        undefined,
        POLL_TIMEOUT_MS,
        onUnauthorized,
        signal
      );
    },

    async getAgentStatus(signal?: AbortSignal): Promise<AgentStatusDto | null> {
      if (mode === 'mock') return (await loadMockEngine()).getAgentStatus();
      try {
        return await fetchJson<AgentStatusDto>(
          `${API_BASE_URLS.mcpAgent}/api/v1/agent/status`,
          undefined,
          POLL_TIMEOUT_MS,
          onUnauthorized,
          signal
        );
      } catch {
        return null;
      }
    },

    async callMcpJsonRpc(payload: Record<string, unknown>): Promise<McpJsonRpcResponse> {
      if (mode === 'mock') return (await loadMockEngine()).callMcpJsonRpc(payload);
      return mcpSession.send(payload);
    },

    async getMockMetricHistory(): Promise<ClusterMetricSample[]> {
      return (await loadMockEngine()).getMetricHistory();
    }
  };
}

export type CebpClient = ReturnType<typeof createCebpClient>;
