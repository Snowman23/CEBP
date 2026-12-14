import { useCallback, useEffect, useRef, useState } from 'react';
import { probeService, type CebpClient } from '../api/cebpClient';
import { SERVICE_METADATA } from '../api/config';
import type {
  AgentInvestigationRun,
  AgentStatusDto,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  IngestStatusDto,
  OperationalProposalDto,
  PendingOutboxEventDto,
  RouteAnalyticsSummaryDto,
  ServiceHealthItem,
  ServiceHealthMap,
  ServiceKey,
  SourceDiagnosticsDto,
  SourceStatusDto,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto
} from '../types/cebp';

const MAX_BACKOFF_MS = 30_000;

export function buildInitialHealth(mode: DataMode): ServiceHealthMap {
  const status = mode === 'mock' ? 'mock' : 'checking';
  const mockLatency: Record<ServiceKey, number> = {
    core: 4,
    workerManager: 3,
    results: 5,
    mcpAgent: 6,
    workerPool: 2
  };
  return Object.fromEntries(
    SERVICE_METADATA.map((meta) => [
      meta.key,
      {
        key: meta.key,
        label: meta.label,
        port: meta.port,
        status,
        latencyMs: mode === 'mock' ? mockLatency[meta.key] : null
      } satisfies ServiceHealthItem
    ])
  ) as ServiceHealthMap;
}

function extractErrorSummary(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason);
  return raw.length > 110 ? `${raw.slice(0, 107)}...` : raw;
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; latencyMs: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, latencyMs: Math.max(1, Math.round(performance.now() - start)) };
}

function makeHealthItem(
  key: ServiceKey,
  mode: DataMode,
  ok: boolean,
  latencyMs: number | null
): ServiceHealthItem {
  const meta = SERVICE_METADATA.find((m) => m.key === key) ?? SERVICE_METADATA[0];
  if (mode === 'mock') {
    return { key: meta.key, label: meta.label, port: meta.port, status: 'mock', latencyMs: latencyMs ?? 4 };
  }
  return {
    key: meta.key,
    label: meta.label,
    port: meta.port,
    status: ok ? 'online' : 'offline',
    latencyMs: ok ? latencyMs : null
  };
}

interface UseClusterDataOptions {
  enabled: boolean;
  mode: DataMode;
  client: CebpClient;
  pollIntervalMs: number;
}

export function useClusterData({ enabled, mode, client, pollIntervalMs }: UseClusterDataOptions) {
  const [sources, setSources] = useState<SourceStatusDto[]>([]);
  const [ingestStatus, setIngestStatus] = useState<IngestStatusDto | null>(null);
  const [sourceDiagnostics, setSourceDiagnostics] = useState<Partial<Record<TransitSource, SourceDiagnosticsDto>>>({});
  const [pendingOutbox, setPendingOutbox] = useState<PendingOutboxEventDto[]>([]);
  const [cluster, setCluster] = useState<WorkerClusterStatusDto | null>(null);
  const [failedJobs, setFailedJobs] = useState<FailedJobDto[]>([]);
  const [overview, setOverview] = useState<TransitOverviewDto | null>(null);
  const [routes, setRoutes] = useState<RouteAnalyticsSummaryDto[]>([]);
  const [anomalies, setAnomalies] = useState<TransitAnomalyDto[]>([]);
  const [proposals, setProposals] = useState<OperationalProposalDto[]>([]);
  const [agentRuns, setAgentRuns] = useState<AgentInvestigationRun[]>([]);
  const [agentStatus, setAgentStatus] = useState<AgentStatusDto | null>(null);
  const [metricHistory, setMetricHistory] = useState<ClusterMetricSample[]>([]);
  const [serviceHealth, setServiceHealth] = useState<ServiceHealthMap>(() => buildInitialHealth(mode));
  const [liveServiceErrors, setLiveServiceErrors] = useState<Partial<Record<ServiceKey, string>>>({});
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(mode === 'mock');
  const [offlineBackoffCount, setOfflineBackoffCount] = useState<number>(0);

  const requestSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    requestSeqRef.current += 1;
  }, []);

  const resetForMode = useCallback(
    (nextMode: DataMode) => {
      cancelInFlight();
      setOfflineBackoffCount(0);
      setHasLoadedOnce(nextMode === 'mock');
      setLiveServiceErrors({});
      setServiceHealth(buildInitialHealth(nextMode));
      if (nextMode === 'live') {
        setSources([]);
        setIngestStatus(null);
        setSourceDiagnostics({});
        setPendingOutbox([]);
        setCluster(null);
        setFailedJobs([]);
        setOverview(null);
        setRoutes([]);
        setAnomalies([]);
        setProposals([]);
        setAgentRuns([]);
        setAgentStatus(null);
        setMetricHistory([]);
      }
    },
    [cancelInFlight]
  );

  const syncClusterSnapshot = useCallback((snapshot: WorkerClusterStatusDto) => {
    setCluster(snapshot);
    setMetricHistory((prev) => [
      ...prev.slice(-23),
      {
        timestamp: snapshot.updatedAt || new Date().toISOString(),
        p50: Math.round(snapshot.p50ProcessingTimeMs ?? 0),
        p95: Math.round(snapshot.p95ProcessingTimeMs ?? 0),
        p99: Math.round(snapshot.p99ProcessingTimeMs ?? 0),
        waitingTasks: snapshot.waitingTasksCount ?? 0,
        throughput: Number((snapshot.throughputTasksPerSec ?? 0).toFixed(1)),
        activeWorkers: snapshot.activeWorkersCount ?? 0
      }
    ]);
  }, []);

  const applyRouteUpdate = useCallback((updatedRoute: RouteAnalyticsSummaryDto) => {
    setRoutes((prev) => {
      const idx = prev.findIndex(
        (r) => r.source === updatedRoute.source && r.routeId === updatedRoute.routeId
      );
      if (idx === -1) return [updatedRoute, ...prev];
      const copy = [...prev];
      copy[idx] = updatedRoute;
      return copy;
    });
  }, []);

  const refreshAll = useCallback(
    async (opts?: { manual?: boolean }) => {
      if (opts?.manual) {
        setOfflineBackoffCount(0);
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;

      setIsRefreshing(true);
      try {
        const signal = controller.signal;
        const [
          srcRes,
          ingestRes,
          clusterRes,
          failedRes,
          overviewRes,
          routesRes,
          anomaliesRes,
          proposalsRes,
          runsRes,
          agentStatusRes,
          poolHealthRes
        ] = await Promise.allSettled([
          timed(() => client.getSources(signal)),
          client.getIngestStatus(signal),
          timed(() => client.getClusterStatus(signal)),
          client.getFailedJobs(signal),
          timed(() => client.getOverview(signal)),
          client.getRoutes(undefined, signal),
          client.getAnomalies(undefined, undefined, signal),
          client.getProposals(signal),
          timed(() => client.getInvestigationRuns(signal)),
          client.getAgentStatus(signal),
          probeService('workerPool', mode, signal)
        ]);

        if (seq !== requestSeqRef.current || signal.aborted) {
          return;
        }

        if (srcRes.status === 'fulfilled') setSources(srcRes.value.value);
        if (ingestRes.status === 'fulfilled') setIngestStatus(ingestRes.value);

        if (clusterRes.status === 'fulfilled') {
          const nextCluster = clusterRes.value.value;
          setCluster(nextCluster);
          if (mode === 'mock') {
            const hist = await client.getMockMetricHistory();
            if (seq === requestSeqRef.current && !signal.aborted) {
              setMetricHistory(hist);
            }
          } else {
            setMetricHistory((prev) => [
              ...prev.slice(-23),
              {
                timestamp: nextCluster.updatedAt || new Date().toISOString(),
                p50: Math.round(nextCluster.p50ProcessingTimeMs ?? 0),
                p95: Math.round(nextCluster.p95ProcessingTimeMs ?? 0),
                p99: Math.round(nextCluster.p99ProcessingTimeMs ?? 0),
                waitingTasks: nextCluster.waitingTasksCount ?? 0,
                throughput: Number((nextCluster.throughputTasksPerSec ?? 0).toFixed(1)),
                activeWorkers: nextCluster.activeWorkersCount ?? 0
              }
            ]);
          }
        }

        if (failedRes.status === 'fulfilled') setFailedJobs(failedRes.value);
        if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value.value);
        if (routesRes.status === 'fulfilled') setRoutes(routesRes.value);
        if (anomaliesRes.status === 'fulfilled') setAnomalies(anomaliesRes.value);
        if (proposalsRes.status === 'fulfilled') setProposals(proposalsRes.value);
        if (runsRes.status === 'fulfilled') setAgentRuns(runsRes.value.value);
        if (agentStatusRes.status === 'fulfilled') setAgentStatus(agentStatusRes.value);

        // Fetch Member 1 source diagnostics & pending outbox only when Core responded
        if (srcRes.status === 'fulfilled') {
          const diagnosticSources = srcRes.value.value
            .filter((s) => s.source !== 'SIMULATOR' && s.toggleable !== false)
            .map((s) => s.source);
          const shouldFetchPending =
            ingestRes.status === 'fulfilled' && (ingestRes.value?.pending ?? 0) > 0;
          const [diagEntries, pendingRes] = await Promise.all([
            Promise.all(
              diagnosticSources.map(async (source) => {
                const diag = await client.getSourceDiagnostics(source, signal);
                return [source, diag] as const;
              })
            ),
            shouldFetchPending ? client.getPendingOutbox(signal) : Promise.resolve([])
          ]);

          if (seq === requestSeqRef.current && !signal.aborted) {
            const nextDiag: Partial<Record<TransitSource, SourceDiagnosticsDto>> = {};
            for (const [source, diag] of diagEntries) {
              if (diag) nextDiag[source] = diag;
            }
            setSourceDiagnostics(nextDiag);
            setPendingOutbox(pendingRes);
          }
        }

        const workerPoolHealth =
          poolHealthRes.status === 'fulfilled'
            ? poolHealthRes.value
            : makeHealthItem('workerPool', mode, false, null);

        const coreOk = srcRes.status === 'fulfilled' && proposalsRes.status === 'fulfilled';
        const wmOk = clusterRes.status === 'fulfilled' && failedRes.status === 'fulfilled';
        const resultsOk =
          overviewRes.status === 'fulfilled' &&
          routesRes.status === 'fulfilled' &&
          anomaliesRes.status === 'fulfilled';
        const mcpOk = runsRes.status === 'fulfilled';
        const poolOk = workerPoolHealth.status === 'online';

        const nextHealth: ServiceHealthMap = {
          core: makeHealthItem(
            'core',
            mode,
            coreOk,
            srcRes.status === 'fulfilled' ? srcRes.value.latencyMs : null
          ),
          workerManager: makeHealthItem(
            'workerManager',
            mode,
            wmOk,
            clusterRes.status === 'fulfilled' ? clusterRes.value.latencyMs : null
          ),
          results: makeHealthItem(
            'results',
            mode,
            resultsOk,
            overviewRes.status === 'fulfilled' ? overviewRes.value.latencyMs : null
          ),
          mcpAgent: makeHealthItem(
            'mcpAgent',
            mode,
            mcpOk,
            runsRes.status === 'fulfilled' ? runsRes.value.latencyMs : null
          ),
          workerPool: workerPoolHealth
        };
        setServiceHealth(nextHealth);

        if (mode === 'live') {
          const nextErrors: Partial<Record<ServiceKey, string>> = {};
          if (!coreOk) {
            const reason = srcRes.status === 'rejected' ? srcRes.reason : (proposalsRes as PromiseRejectedResult).reason;
            nextErrors.core = extractErrorSummary(reason);
          }

          if (!wmOk) {
            const reason = clusterRes.status === 'rejected' ? clusterRes.reason : (failedRes as PromiseRejectedResult).reason;
            nextErrors.workerManager = extractErrorSummary(reason);
          }

          if (!resultsOk) {
            const reason =
              overviewRes.status === 'rejected'
                ? overviewRes.reason
                : routesRes.status === 'rejected'
                  ? routesRes.reason
                  : (anomaliesRes as PromiseRejectedResult).reason;
            nextErrors.results = extractErrorSummary(reason);
          }

          if (!mcpOk) {
            nextErrors.mcpAgent = extractErrorSummary((runsRes as PromiseRejectedResult).reason);
          }

          if (!poolOk) {
            nextErrors.workerPool = 'Worker Pool probe unreachable on :8091';
          }
          setLiveServiceErrors(nextErrors);

          const onlineCount = Object.values(nextHealth).filter((s) => s.status === 'online').length;
          setOfflineBackoffCount((prev) => (onlineCount === 0 ? Math.min(prev + 1, 4) : 0));
        } else {
          setLiveServiceErrors({});
          setOfflineBackoffCount(0);
        }

        setLastUpdatedAt(new Date().toISOString());
      } finally {
        if (seq === requestSeqRef.current) {
          setIsRefreshing(false);
          if (!controller.signal.aborted) {
            setHasLoadedOnce(true);
          }
        }
      }
    },
    [client, mode]
  );

  // Initial fetch on enable / mode / client change
  useEffect(() => {
    if (!enabled) {
      cancelInFlight();
      return undefined;
    }
    void refreshAll();
    return () => {
      cancelInFlight();
    };
  }, [enabled, refreshAll, cancelInFlight]);

  // Adaptive polling with visibility pause & offline backoff
  const effectivePollMs =
    pollIntervalMs <= 0
      ? 0
      : mode === 'live' && offlineBackoffCount > 0
        ? Math.min(MAX_BACKOFF_MS, pollIntervalMs * Math.pow(2, offlineBackoffCount))
        : pollIntervalMs;

  useEffect(() => {
    if (!enabled || effectivePollMs <= 0) return undefined;

    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden) {
          void refreshAll();
        }
        schedule();
      }, effectivePollMs);
    };
    schedule();

    const onVisibility = () => {
      if (!document.hidden) {
        void refreshAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, effectivePollMs, refreshAll]);

  return {
    sources,
    ingestStatus,
    sourceDiagnostics,
    pendingOutbox,
    cluster,
    failedJobs,
    overview,
    routes,
    anomalies,
    proposals,
    agentRuns,
    agentStatus,
    metricHistory,
    serviceHealth,
    liveServiceErrors,
    lastUpdatedAt,
    isRefreshing,
    hasLoadedOnce,
    effectivePollMs,
    refreshAll,
    resetForMode,
    syncClusterSnapshot,
    applyRouteUpdate,
    setOverview,
    setAnomalies
  };
}
