import { API_BASE_URLS, SERVICE_METADATA } from './config';
import { mockEngine } from './mockEngine';
import type {
  AgentInvestigationRun,
  AnomalySeverity,
  BurstResponse,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  McpJsonRpcResponse,
  OperationalProposalDto,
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

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {})
      }
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${res.statusText}${text ? `: ${text.slice(0, 140)}` : ''}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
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

  const entries = await Promise.all(
    SERVICE_METADATA.map(async (meta) => {
      const start = performance.now();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch(`${API_BASE_URLS[meta.key]}${meta.probePath}`, {
          signal: controller.signal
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

export function createCebpClient(mode: DataMode) {
  return {
    async getSources(): Promise<SourceStatusDto[]> {
      if (mode === 'mock') return mockEngine.getSources();
      return fetchJson<SourceStatusDto[]>(`${API_BASE_URLS.core}/api/v1/sources`);
    },

    async toggleSource(source: TransitSource): Promise<SourceStatusDto | null> {
      if (mode === 'mock') return mockEngine.toggleSource(source);
      return fetchJson<SourceStatusDto>(`${API_BASE_URLS.core}/api/v1/sources/${source}/toggle`, {
        method: 'POST'
      });
    },

    async simulateBurst(eventCount: number, sydneyOnly: boolean): Promise<BurstResponse> {
      if (mode === 'mock') return mockEngine.simulateBurst(eventCount, sydneyOnly);
      return fetchJson<BurstResponse>(
        `${API_BASE_URLS.core}/api/v1/ingest/simulate-burst?eventCount=${encodeURIComponent(eventCount)}&sydneyOnly=${sydneyOnly}`,
        { method: 'POST' }
      );
    },

    async getProposals(): Promise<OperationalProposalDto[]> {
      if (mode === 'mock') return mockEngine.getProposals();
      return fetchJson<OperationalProposalDto[]>(`${API_BASE_URLS.core}/api/v1/proposals`);
    },

    async updateProposalStatus(proposalId: string, status: ProposalStatus): Promise<OperationalProposalDto> {
      if (mode === 'mock') return mockEngine.updateProposalStatus(proposalId, status);
      try {
        return await fetchJson<OperationalProposalDto>(
          `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/status?status=${status}`,
          { method: 'POST' }
        );
      } catch (err) {
        const suffix = status === 'APPROVED' ? 'approve' : 'reject';
        if (String(err).includes('404') || String(err).includes('405')) {
          return fetchJson<OperationalProposalDto>(
            `${API_BASE_URLS.core}/api/v1/proposals/${encodeURIComponent(proposalId)}/${suffix}`,
            { method: 'POST' }
          );
        }
        throw err;
      }
    },

    async getClusterStatus(): Promise<WorkerClusterStatusDto> {
      if (mode === 'mock') return mockEngine.getClusterStatus();
      return fetchJson<WorkerClusterStatusDto>(`${API_BASE_URLS.workerManager}/api/v1/workers/status`);
    },

    async getFailedJobs(): Promise<FailedJobDto[]> {
      if (mode === 'mock') return mockEngine.getFailedJobs();
      return fetchJson<FailedJobDto[]>(`${API_BASE_URLS.workerManager}/api/v1/jobs/failed`);
    },

    async replayFailedJobs(jobIds: string[]): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.replayFailedJobs(jobIds);
      return fetchJson<Record<string, unknown>>(`${API_BASE_URLS.workerManager}/api/v1/jobs/replay`, {
        method: 'POST',
        body: JSON.stringify(jobIds)
      });
    },

    async scaleCluster(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.scaleCluster(req.targetWorkerCount, req.reason);
      return fetchJson<Record<string, unknown>>(`${API_BASE_URLS.workerManager}/api/v1/scaling/trigger`, {
        method: 'POST',
        body: JSON.stringify(req)
      });
    },

    async devInjectRawEvents(count: number): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.injectRawEvents(count);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerManager}/api/v1/dev/inject-raw-events?count=${encodeURIComponent(count)}`,
        { method: 'POST' }
      );
    },

    async getWorkerPool(): Promise<WorkerPoolSnapshot> {
      if (mode === 'mock') return mockEngine.getWorkerPool();
      return fetchJson<WorkerPoolSnapshot>(`${API_BASE_URLS.workerPool}/api/v1/worker-pool`);
    },

    async scaleWorkerPoolDirect(req: ScaleWorkerPoolRequest): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.scaleCluster(req.targetWorkerCount, req.reason);
      return fetchJson<Record<string, unknown>>(`${API_BASE_URLS.workerPool}/api/v1/worker-pool/scale`, {
        method: 'POST',
        body: JSON.stringify(req)
      });
    },

    async killWorker(workerId: string): Promise<Record<string, unknown>> {
      if (mode === 'mock') return mockEngine.killWorker(workerId);
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/worker-pool/${encodeURIComponent(workerId)}/kill`,
        { method: 'POST' }
      );
    },

    async devInjectJob(routeId: string): Promise<Record<string, unknown>> {
      if (mode === 'mock') {
        const res = mockEngine.injectDirectJob(routeId);
        return res as unknown as Record<string, unknown>;
      }
      return fetchJson<Record<string, unknown>>(
        `${API_BASE_URLS.workerPool}/api/v1/dev/inject-job?routeId=${encodeURIComponent(routeId)}`,
        { method: 'POST' }
      );
    },

    async getOverview(): Promise<TransitOverviewDto> {
      if (mode === 'mock') return mockEngine.getOverview();
      return fetchJson<TransitOverviewDto>(`${API_BASE_URLS.results}/api/v1/analytics/overview`);
    },

    async getRoutes(source?: TransitSource): Promise<RouteAnalyticsSummaryDto[]> {
      if (mode === 'mock') return mockEngine.getRoutes(source);
      const query = source ? `?source=${encodeURIComponent(source)}` : '';
      return fetchJson<RouteAnalyticsSummaryDto[]>(`${API_BASE_URLS.results}/api/v1/analytics/routes${query}`);
    },

    async getAnomalies(source?: TransitSource, severity?: AnomalySeverity): Promise<TransitAnomalyDto[]> {
      if (mode === 'mock') return mockEngine.getAnomalies(source, severity);
      const params = new URLSearchParams();
      if (source) params.set('source', source);
      if (severity) params.set('severity', severity);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return fetchJson<TransitAnomalyDto[]>(`${API_BASE_URLS.results}/api/v1/analytics/anomalies${qs}`);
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
      return fetchJson<AgentInvestigationRun>(`${API_BASE_URLS.mcpAgent}/api/v1/agent/investigate`, {
        method: 'POST'
      });
    },

    async getInvestigationRuns(): Promise<AgentInvestigationRun[]> {
      if (mode === 'mock') return mockEngine.getInvestigationRuns();
      return fetchJson<AgentInvestigationRun[]>(`${API_BASE_URLS.mcpAgent}/api/v1/agent/runs`);
    },

    async callMcpJsonRpc(payload: Record<string, unknown>): Promise<McpJsonRpcResponse> {
      if (mode === 'mock') return mockEngine.callMcpJsonRpc(payload);
      return fetchJson<McpJsonRpcResponse>(`${API_BASE_URLS.mcpAgent}/mcp/message`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    },

    getMockMetricHistory(): ClusterMetricSample[] {
      return mockEngine.getMetricHistory();
    }
  };
}
