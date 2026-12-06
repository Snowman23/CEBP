import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { createCebpClient, probeAllServices } from './api/cebpClient';
import { mockEngine } from './api/mockEngine';
import { SidebarNav } from './components/layout/SidebarNav';
import { TopCommandBar } from './components/layout/TopCommandBar';
import { AiAgentMcpView } from './components/views/AiAgentMcpView';
import { CommandOverviewView } from './components/views/CommandOverviewView';
import { IngestionSourcesView } from './components/views/IngestionSourcesView';
import { TransitAnalyticsView } from './components/views/TransitAnalyticsView';
import { WorkerClusterView } from './components/views/WorkerClusterView';
import type {
  ActivityLogItem,
  AgentInvestigationRun,
  BurstResponse,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  McpJsonRpcResponse,
  NavView,
  OperationalProposalDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  ServiceHealthMap,
  SourceStatusDto,
  ToastNotice,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto,
  WorkerPoolSnapshot
} from './types/cebp';

const INITIAL_HEALTH: ServiceHealthMap = {
  core: { key: 'core', label: 'Core SSOT', port: 8081, status: 'mock', latencyMs: 4 },
  workerManager: { key: 'workerManager', label: 'Worker Mgr', port: 8082, status: 'mock', latencyMs: 3 },
  results: { key: 'results', label: 'Results', port: 8083, status: 'mock', latencyMs: 5 },
  mcpAgent: { key: 'mcpAgent', label: 'MCP / AI', port: 8084, status: 'mock', latencyMs: 6 },
  workerPool: { key: 'workerPool', label: 'Workers', port: 8091, status: 'mock', latencyMs: 2 }
};

export default function App() {
  const [activeView, setActiveView] = useState<NavView>('overview');
  const [mode, setMode] = useState<DataMode>('mock');
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(5000);
  const [ssePaused, setSsePaused] = useState<boolean>(false);

  const [sources, setSources] = useState<SourceStatusDto[]>([]);
  const [cluster, setCluster] = useState<WorkerClusterStatusDto | null>(null);
  const [workerPool, setWorkerPool] = useState<WorkerPoolSnapshot | null>(null);
  const [failedJobs, setFailedJobs] = useState<FailedJobDto[]>([]);
  const [overview, setOverview] = useState<TransitOverviewDto | null>(null);
  const [routes, setRoutes] = useState<RouteAnalyticsSummaryDto[]>([]);
  const [anomalies, setAnomalies] = useState<TransitAnomalyDto[]>([]);
  const [proposals, setProposals] = useState<OperationalProposalDto[]>([]);
  const [agentRuns, setAgentRuns] = useState<AgentInvestigationRun[]>([]);
  const [metricHistory, setMetricHistory] = useState<ClusterMetricSample[]>(() => mockEngine.getMetricHistory());

  const [lastBurst, setLastBurst] = useState<BurstResponse | null>(null);
  const [serviceHealth, setServiceHealth] = useState<ServiceHealthMap>(INITIAL_HEALTH);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [sseStatus, setSseStatus] = useState<'connected' | 'simulated' | 'paused' | 'error'>('simulated');
  const [sseEventCount, setSseEventCount] = useState<number>(0);
  const [lastSseRoute, setLastSseRoute] = useState<string | null>(null);

  const [activityLog, setActivityLog] = useState<ActivityLogItem[]>([
    {
      id: 'init-1',
      timestamp: new Date().toISOString(),
      component: 'Control Room',
      message: 'Initialized CEBP TransitOps dashboard in Mock Simulation mode. Switch to Live Cluster anytime.',
      tone: 'moss'
    }
  ]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const client = useMemo(() => createCebpClient(mode), [mode]);

  const pushToast = useCallback((title: string, tone: ToastNotice['tone'], detail?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, title, detail, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const appendActivity = useCallback((component: string, message: string, tone: ActivityLogItem['tone']) => {
    setActivityLog((prev) => [
      {
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        component,
        message,
        tone
      },
      ...prev.slice(0, 29)
    ]);
  }, []);

  const refreshAll = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [
        srcRes,
        clusterRes,
        poolRes,
        failedRes,
        overviewRes,
        routesRes,
        anomaliesRes,
        proposalsRes,
        runsRes,
        healthRes
      ] = await Promise.allSettled([
        client.getSources(),
        client.getClusterStatus(),
        client.getWorkerPool(),
        client.getFailedJobs(),
        client.getOverview(),
        client.getRoutes(),
        client.getAnomalies(),
        client.getProposals(),
        client.getInvestigationRuns(),
        probeAllServices(mode)
      ]);

      if (srcRes.status === 'fulfilled') setSources(srcRes.value);
      if (clusterRes.status === 'fulfilled') {
        const nextCluster = clusterRes.value;
        setCluster(nextCluster);
        if (mode === 'mock') {
          setMetricHistory(client.getMockMetricHistory());
        } else {
          setMetricHistory((prev) => [
            ...prev.slice(-23),
            {
              timestamp: nextCluster.updatedAt || new Date().toISOString(),
              p50: Math.round(nextCluster.p50ProcessingTimeMs),
              p95: Math.round(nextCluster.p95ProcessingTimeMs),
              p99: Math.round(nextCluster.p99ProcessingTimeMs),
              waitingTasks: nextCluster.waitingTasksCount,
              throughput: Number(nextCluster.throughputTasksPerSec.toFixed(1)),
              activeWorkers: nextCluster.activeWorkersCount
            }
          ]);
        }
      }
      if (poolRes.status === 'fulfilled') setWorkerPool(poolRes.value);
      if (failedRes.status === 'fulfilled') setFailedJobs(failedRes.value);
      if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value);
      if (routesRes.status === 'fulfilled') setRoutes(routesRes.value);
      if (anomaliesRes.status === 'fulfilled') setAnomalies(anomaliesRes.value);
      if (proposalsRes.status === 'fulfilled') setProposals(proposalsRes.value);
      if (runsRes.status === 'fulfilled') setAgentRuns(runsRes.value);
      if (healthRes.status === 'fulfilled') setServiceHealth(healthRes.value);

      setLastUpdatedAt(new Date().toISOString());
    } finally {
      setIsRefreshing(false);
    }
  }, [client, mode]);

  // Initial load and polling timer
  useEffect(() => {
    void refreshAll();
    if (pollIntervalMs <= 0) return undefined;
    const timer = window.setInterval(() => {
      void refreshAll();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [refreshAll, pollIntervalMs]);

  // Background mock simulation tick
  useEffect(() => {
    if (mode !== 'mock' || ssePaused) return undefined;
    const ticker = window.setInterval(() => {
      mockEngine.tick();
    }, 3500);
    return () => window.clearInterval(ticker);
  }, [mode, ssePaused]);

  // Real-time SSE subscription (live EventSource or mock SSE listener)
  useEffect(() => {
    if (ssePaused) {
      setSseStatus('paused');
      return undefined;
    }

    const unsubscribe = client.subscribeAnalyticsStream(
      (updatedRoute) => {
        setSseEventCount((c) => c + 1);
        setLastSseRoute(`${updatedRoute.source}:${updatedRoute.routeId} (${updatedRoute.averageDelaySeconds.toFixed(1)}s)`);
        setRoutes((prev) => {
          const idx = prev.findIndex(
            (r) => r.source === updatedRoute.source && r.routeId === updatedRoute.routeId
          );
          if (idx === -1) return [updatedRoute, ...prev];
          const copy = [...prev];
          copy[idx] = updatedRoute;
          return copy;
        });
      },
      (status) => setSseStatus(status)
    );

    return () => {
      unsubscribe();
    };
  }, [client, ssePaused]);

  function handleModeChange(nextMode: DataMode) {
    setMode(nextMode);
    if (nextMode === 'live') {
      setMetricHistory([]);
      appendActivity('Data Mode', 'Switched to Live Cluster proxy endpoints (:8081–:8091).', 'citron');
      pushToast('Live Cluster Mode Active', 'citron', 'Polling local/Docker microservices via Vite/Nginx proxies');
    } else {
      setMetricHistory(mockEngine.getMetricHistory());
      appendActivity('Data Mode', 'Switched to interactive Mock Simulation engine.', 'moss');
      pushToast('Mock Simulation Active', 'moss', 'Interactive multi-city telemetry & MCP tools enabled');
    }
  }

  async function runAction<T>(
    label: string,
    fn: () => Promise<T>,
    onSuccess: (res: T) => void
  ): Promise<T | null> {
    setBusyAction(label);
    try {
      const res = await fn();
      onSuccess(res);
      await refreshAll();
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast(`${label} failed`, 'terracotta', msg);
      appendActivity(label, `Error: ${msg}`, 'terracotta');
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  const handleToggleSource = async (source: TransitSource) => {
    await runAction('Toggle Source', () => client.toggleSource(source), (res) => {
      const stateText = res ? (res.enabled ? 'ENABLED' : 'PAUSED') : 'UPDATED';
      pushToast(`${source} ${stateText}`, 'moss');
      appendActivity('Ingestion (:8081)', `Connector ${source} set to ${stateText}.`, 'moss');
    });
  };

  const handleSimulateBurst = async (count: number, sydneyOnly: boolean) => {
    await runAction('Simulate Burst', () => client.simulateBurst(count, sydneyOnly), (res) => {
      setLastBurst(res);
      pushToast(
        `Published ${res.publishedToKafka} events`,
        'citron',
        `${sydneyOnly ? 'TfNSW Sydney' : 'Multi-city'} burst -> ${res.topic}`
      );
      appendActivity(
        'Core Ingestion (:8081)',
        `Published ${res.publishedToKafka} ${sydneyOnly ? 'TfNSW Sydney' : 'multi-city'} events to transit.events.raw.`,
        'citron'
      );
    });
  };

  const handleDevInjectRawEvents = async (count: number) => {
    await runAction('Dev Raw Inject', () => client.devInjectRawEvents(count), () => {
      pushToast(`Injected ${count} raw events`, 'moss', 'Sent directly to Worker Manager batcher');
      appendActivity('Worker Mgr (:8082)', `Dev injected ${count} raw events into batcher.`, 'moss');
    });
  };

  const handleDevInjectJob = async (routeId: string) => {
    await runAction('Dev Direct Job', () => client.devInjectJob(routeId), () => {
      pushToast(`Executed direct job for ${routeId}`, 'moss', 'Analysis Worker (:8091) processed test batch');
      appendActivity('Worker Pool (:8091)', `Executed standalone dev analytical job for route ${routeId}.`, 'moss');
    });
  };

  const handleScaleCluster = async (target: number, reason: string) => {
    await runAction('Scale Cluster', () => client.scaleCluster({ targetWorkerCount: target, reason }), () => {
      pushToast(`Scaled cluster to ${target} worker(s)`, 'moss', reason);
      appendActivity('Worker Mgr (:8082)', `Scaled worker pool to ${target} instance(s): ${reason}`, 'moss');
    });
  };

  const handleScalePoolDirect = async (target: number, reason: string) => {
    await runAction(
      'Scale Pool Direct',
      () => client.scaleWorkerPoolDirect({ targetWorkerCount: target, reason }),
      () => {
        pushToast(`Pool :8091 scaled to ${target} worker(s)`, 'citron', reason);
        appendActivity('Worker Pool (:8091)', `Direct virtual worker pool scale -> ${target} worker(s).`, 'citron');
      }
    );
  };

  const handleKillWorker = async (workerId: string) => {
    await runAction('Kill Worker', () => client.killWorker(workerId), () => {
      pushToast(`Simulated crash on ${workerId}`, 'terracotta', 'Heartbeat stopped; watchdog & DLQ triggered');
      appendActivity(
        'Fault Injection (:8091)',
        `Killed ${workerId}; heartbeat silenced for watchdog & retry demonstration.`,
        'terracotta'
      );
    });
  };

  const handleKillFirstActiveWorker = async () => {
    const active = cluster?.workers.find((w) => w.status === 'ACTIVE' || w.status === 'BUSY');
    if (!active) {
      pushToast('No active worker to kill', 'ochre', 'Scale up workers first');
      return;
    }
    await handleKillWorker(active.workerId);
  };

  const handleReplayFailedJobs = async (jobIds: string[]) => {
    await runAction('Replay Failed Jobs', () => client.replayFailedJobs(jobIds), () => {
      pushToast(`Replayed ${jobIds.length} DLQ job(s)`, 'moss', jobIds.join(', '));
      appendActivity('Worker Mgr (:8082)', `Re-queued ${jobIds.length} DLQ job(s) to analytics.jobs.`, 'moss');
    });
  };

  const handleRunInvestigation = async () => {
    await runAction('AI Investigation', () => client.triggerInvestigation(), (run) => {
      pushToast(
        `AI Investigation ${run.runId}`,
        'citron',
        `Created ${run.proposalsCreated?.length ?? 0} proposal(s) via MCP tools`
      );
      appendActivity(
        'AI Agent (:8084)',
        `Run ${run.runId} inspected ${run.anomaliesInspected} anomalies and submitted ${run.proposalsCreated?.length ?? 0} proposal(s).`,
        'citron'
      );
    });
  };

  const handleUpdateProposalStatus = async (proposalId: string, status: ProposalStatus) => {
    await runAction('Proposal Status', () => client.updateProposalStatus(proposalId, status), (updated) => {
      const tone = status === 'REJECTED' ? 'ochre' : 'moss';
      pushToast(`Proposal ${updated.proposalId}: ${updated.status}`, tone, updated.title);
      appendActivity('Proposals (:8081)', `${updated.proposalId} marked ${updated.status}.`, tone);
    });
  };

  const handleCallMcpJsonRpc = async (payload: Record<string, unknown>): Promise<McpJsonRpcResponse> => {
    const res = await client.callMcpJsonRpc(payload);
    await refreshAll();
    const method = String(payload.method ?? '');
    if (method === 'tools/call') {
      const params = payload.params as Record<string, unknown> | undefined;
      appendActivity('Remote MCP (:8084)', `Executed MCP tool "${String(params?.name ?? '')}".`, 'citron');
    }
    return res;
  };

  const pendingProposalsCount = proposals.filter((p) => p.status === 'PENDING').length;
  const highAnomaliesCount = anomalies.filter(
    (a) => a.severity === 'HIGH' || a.severity === 'CRITICAL'
  ).length;
  const deadWorkersCount = cluster?.deadWorkersCount ?? 0;

  return (
    <div className="app-shell">
      <SidebarNav
        activeView={activeView}
        onSelectView={setActiveView}
        pendingProposalsCount={pendingProposalsCount}
        highAnomaliesCount={highAnomaliesCount}
        deadWorkersCount={deadWorkersCount}
      />

      <div className="main-column">
        <TopCommandBar
          activeView={activeView}
          mode={mode}
          onModeChange={handleModeChange}
          pollIntervalMs={pollIntervalMs}
          onPollIntervalChange={setPollIntervalMs}
          onManualRefresh={() => void refreshAll()}
          isRefreshing={isRefreshing}
          lastUpdatedAt={lastUpdatedAt}
          serviceHealth={serviceHealth}
        />

        <main className="workspace">
          {activeView === 'overview' && (
            <CommandOverviewView
              sources={sources}
              cluster={cluster}
              overview={overview}
              routes={routes}
              proposals={proposals}
              activityLog={activityLog}
              onNavigate={setActiveView}
              onSimulateBurst={handleSimulateBurst}
              onKillFirstActiveWorker={handleKillFirstActiveWorker}
              onRunInvestigation={handleRunInvestigation}
              onScaleCluster={handleScaleCluster}
              onUpdateProposalStatus={handleUpdateProposalStatus}
              busyAction={busyAction}
            />
          )}

          {activeView === 'ingestion' && (
            <IngestionSourcesView
              sources={sources}
              lastBurst={lastBurst}
              onToggleSource={handleToggleSource}
              onSimulateBurst={handleSimulateBurst}
              onDevInjectRawEvents={handleDevInjectRawEvents}
              onDevInjectJob={handleDevInjectJob}
              busyAction={busyAction}
            />
          )}

          {activeView === 'workers' && (
            <WorkerClusterView
              cluster={cluster}
              workerPool={workerPool}
              failedJobs={failedJobs}
              metricHistory={metricHistory}
              onScaleCluster={handleScaleCluster}
              onScalePoolDirect={handleScalePoolDirect}
              onKillWorker={handleKillWorker}
              onReplayFailedJobs={handleReplayFailedJobs}
              busyAction={busyAction}
            />
          )}

          {activeView === 'analytics' && (
            <TransitAnalyticsView
              overview={overview}
              routes={routes}
              anomalies={anomalies}
              sseStatus={sseStatus}
              sseEventCount={sseEventCount}
              lastSseRoute={lastSseRoute}
              ssePaused={ssePaused}
              onToggleSsePaused={() => setSsePaused((v) => !v)}
              onInvestigateAnomaly={async () => {
                await handleRunInvestigation();
                setActiveView('agent');
              }}
              busyAction={busyAction}
            />
          )}

          {activeView === 'agent' && (
            <AiAgentMcpView
              proposals={proposals}
              agentRuns={agentRuns}
              onRunInvestigation={handleRunInvestigation}
              onUpdateProposalStatus={handleUpdateProposalStatus}
              onCallMcpJsonRpc={handleCallMcpJsonRpc}
              busyAction={busyAction}
            />
          )}
        </main>
      </div>

      {/* Floating Toast Stack */}
      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast-card ${toast.tone}`}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{toast.title}</div>
                {toast.detail && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{toast.detail}</div>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: 2
                }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
