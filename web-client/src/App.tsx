import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Server, Sparkles, X } from 'lucide-react';
import { createCebpClient, HttpError, probeAllServices } from './api/cebpClient';
import { SERVICE_METADATA } from './api/config';
import { mockEngine } from './api/mockEngine';
import { clearSession, isAdmin as isAdminRole, loadSession } from './auth/authService';
import { LoginView } from './components/auth/LoginView';
import { OfficialBanner } from './components/layout/OfficialBanner';
import { SidebarNav } from './components/layout/SidebarNav';
import { TopCommandBar } from './components/layout/TopCommandBar';
import { AiAgentMcpView } from './components/views/AiAgentMcpView';
import { IngestionSourcesView } from './components/views/IngestionSourcesView';
import { SimulationLabView } from './components/views/SimulationLabView';
import { TransitAnalyticsView } from './components/views/TransitAnalyticsView';
import { WorkerClusterView } from './components/views/WorkerClusterView';
import type {
  AgentInvestigationRun,
  AuthSession,
  BurstResponse,
  ClusterMetricSample,
  DataMode,
  FailedJobDto,
  IngestStatusDto,
  McpJsonRpcResponse,
  McpPrefillRequest,
  NavView,
  OperationalProposalDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  ServiceHealthMap,
  ServiceKey,
  SourceStatusDto,
  ThemeMode,
  ToastNotice,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto
} from './types/cebp';

function getInitialDataMode(): DataMode {
  return import.meta.env.VITE_DEFAULT_DATA_MODE === 'mock' ? 'mock' : 'live';
}

function buildInitialHealth(mode: DataMode): ServiceHealthMap {
  const status = mode === 'mock' ? 'mock' : 'offline';
  return {
    core: { key: 'core', label: 'Core SSOT', port: 8081, status, latencyMs: mode === 'mock' ? 4 : null },
    workerManager: {
      key: 'workerManager',
      label: 'Worker Mgr',
      port: 8082,
      status,
      latencyMs: mode === 'mock' ? 3 : null
    },
    results: { key: 'results', label: 'Results', port: 8083, status, latencyMs: mode === 'mock' ? 5 : null },
    mcpAgent: { key: 'mcpAgent', label: 'MCP / AI', port: 8084, status, latencyMs: mode === 'mock' ? 6 : null },
    workerPool: { key: 'workerPool', label: 'Workers', port: 8091, status, latencyMs: mode === 'mock' ? 2 : null }
  };
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem('transitops-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage access issues
  }
  return 'dark';
}

function extractErrorSummary(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason);
  return raw.length > 110 ? `${raw.slice(0, 107)}...` : raw;
}

export default function App() {
  const initialMode = useMemo(() => getInitialDataMode(), []);
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());
  const [activeView, setActiveView] = useState<NavView>('analytics');
  const [mode, setMode] = useState<DataMode>(initialMode);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(5000);
  const [ssePaused, setSsePaused] = useState<boolean>(false);

  const [sources, setSources] = useState<SourceStatusDto[]>([]);
  const [ingestStatus, setIngestStatus] = useState<IngestStatusDto | null>(null);
  const [cluster, setCluster] = useState<WorkerClusterStatusDto | null>(null);
  const [failedJobs, setFailedJobs] = useState<FailedJobDto[]>([]);
  const [overview, setOverview] = useState<TransitOverviewDto | null>(null);
  const [routes, setRoutes] = useState<RouteAnalyticsSummaryDto[]>([]);
  const [anomalies, setAnomalies] = useState<TransitAnomalyDto[]>([]);
  const [proposals, setProposals] = useState<OperationalProposalDto[]>([]);
  const [agentRuns, setAgentRuns] = useState<AgentInvestigationRun[]>([]);
  const [metricHistory, setMetricHistory] = useState<ClusterMetricSample[]>(() =>
    initialMode === 'mock' ? mockEngine.getMetricHistory() : []
  );

  const [lastBurst, setLastBurst] = useState<BurstResponse | null>(null);
  const [serviceHealth, setServiceHealth] = useState<ServiceHealthMap>(() => buildInitialHealth(initialMode));
  const [liveServiceErrors, setLiveServiceErrors] = useState<Partial<Record<ServiceKey, string>>>({});
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [reloginNotice, setReloginNotice] = useState<string | null>(null);
  const [reauthPrompt, setReauthPrompt] = useState<string | null>(null);
  const [mcpPrefill, setMcpPrefill] = useState<McpPrefillRequest | null>(null);

  const [sseStatus, setSseStatus] = useState<'connected' | 'simulated' | 'paused' | 'error'>(
    initialMode === 'mock' ? 'simulated' : 'paused'
  );
  const [sseEventCount, setSseEventCount] = useState<number>(0);
  const [lastSseRoute, setLastSseRoute] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const unauthorizedHandledRef = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('transitops-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const pushToast = useCallback((title: string, tone: ToastNotice['tone'], detail?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, title, detail, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const handleUnauthorized = useCallback(() => {
    if (unauthorizedHandledRef.current) return;
    unauthorizedHandledRef.current = true;
    clearSession();
    setSession(null);
    setActiveView('analytics');
    setReauthPrompt(null);
    setReloginNotice('Your backend session expired or was rejected (401 Unauthorized). Please sign in again.');
    pushToast('Session Expired (401)', 'terracotta', 'Please re-authenticate against Core (:8081).');
  }, [pushToast]);

  const client = useMemo(
    () => createCebpClient(mode, { onUnauthorized: handleUnauthorized }),
    [mode, handleUnauthorized]
  );

  useEffect(() => {
    return () => {
      client.closeMcpSession();
    };
  }, [client]);

  const refreshAll = useCallback(async () => {
    setIsRefreshing(true);
    try {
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
        healthRes
      ] = await Promise.allSettled([
        client.getSources(),
        client.getIngestStatus(),
        client.getClusterStatus(),
        client.getFailedJobs(),
        client.getOverview(),
        client.getRoutes(),
        client.getAnomalies(),
        client.getProposals(),
        client.getInvestigationRuns(),
        probeAllServices(mode)
      ]);

      if (srcRes.status === 'fulfilled') setSources(srcRes.value);
      if (ingestRes.status === 'fulfilled') setIngestStatus(ingestRes.value);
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
      if (failedRes.status === 'fulfilled') setFailedJobs(failedRes.value);
      if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value);
      if (routesRes.status === 'fulfilled') setRoutes(routesRes.value);
      if (anomaliesRes.status === 'fulfilled') setAnomalies(anomaliesRes.value);
      if (proposalsRes.status === 'fulfilled') setProposals(proposalsRes.value);
      if (runsRes.status === 'fulfilled') setAgentRuns(runsRes.value);
      if (healthRes.status === 'fulfilled') setServiceHealth(healthRes.value);

      if (mode === 'live') {
        const nextErrors: Partial<Record<ServiceKey, string>> = {};
        if (srcRes.status === 'rejected') nextErrors.core = extractErrorSummary(srcRes.reason);
        else if (proposalsRes.status === 'rejected') nextErrors.core = extractErrorSummary(proposalsRes.reason);

        if (clusterRes.status === 'rejected') nextErrors.workerManager = extractErrorSummary(clusterRes.reason);
        else if (failedRes.status === 'rejected') nextErrors.workerManager = extractErrorSummary(failedRes.reason);

        if (overviewRes.status === 'rejected') nextErrors.results = extractErrorSummary(overviewRes.reason);
        else if (routesRes.status === 'rejected') nextErrors.results = extractErrorSummary(routesRes.reason);
        else if (anomaliesRes.status === 'rejected') nextErrors.results = extractErrorSummary(anomaliesRes.reason);

        if (runsRes.status === 'rejected') nextErrors.mcpAgent = extractErrorSummary(runsRes.reason);

        if (healthRes.status === 'fulfilled' && healthRes.value.workerPool.status === 'offline') {
          nextErrors.workerPool = 'Worker Pool probe unreachable on :8091';
        }
        setLiveServiceErrors(nextErrors);
      } else {
        setLiveServiceErrors({});
      }

      setLastUpdatedAt(new Date().toISOString());
    } finally {
      setIsRefreshing(false);
    }
  }, [client, mode]);

  useEffect(() => {
    if (!session) return undefined;
    void refreshAll();
    if (pollIntervalMs <= 0) return undefined;
    const timer = window.setInterval(() => {
      void refreshAll();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [session, refreshAll, pollIntervalMs]);

  useEffect(() => {
    if (!session || mode !== 'mock' || ssePaused) return undefined;
    const ticker = window.setInterval(() => {
      mockEngine.tick();
    }, 3500);
    return () => window.clearInterval(ticker);
  }, [session, mode, ssePaused]);

  useEffect(() => {
    if (!session) return undefined;
    if (ssePaused) {
      setSseStatus('paused');
      return undefined;
    }

    let syncTimer: number | null = null;
    let lastSyncAt = 0;
    let disposed = false;

    const triggerDebouncedOverviewSync = () => {
      const runSync = async () => {
        lastSyncAt = Date.now();
        syncTimer = null;
        const [ovRes, anomRes] = await Promise.allSettled([client.getOverview(), client.getAnomalies()]);
        if (disposed) return;
        if (ovRes.status === 'fulfilled') setOverview(ovRes.value);
        if (anomRes.status === 'fulfilled') setAnomalies(anomRes.value);
      };

      const elapsed = Date.now() - lastSyncAt;
      if (elapsed >= 2000 && syncTimer === null) {
        void runSync();
      } else if (syncTimer === null) {
        syncTimer = window.setTimeout(() => {
          void runSync();
        }, Math.max(250, 2000 - elapsed));
      }
    };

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
        triggerDebouncedOverviewSync();
      },
      (status) => setSseStatus(status)
    );

    return () => {
      disposed = true;
      if (syncTimer !== null) {
        window.clearTimeout(syncTimer);
      }
      unsubscribe();
    };
  }, [session, client, ssePaused]);

  const userIsAdmin = isAdminRole(session?.user.role);

  useEffect(() => {
    if (!userIsAdmin && activeView === 'simulation') {
      setActiveView('analytics');
    }
  }, [userIsAdmin, activeView]);

  function handleModeChange(nextMode: DataMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (nextMode === 'live') {
      setSources([]);
      setIngestStatus(null);
      setCluster(null);
      setFailedJobs([]);
      setOverview(null);
      setRoutes([]);
      setAnomalies([]);
      setProposals([]);
      setAgentRuns([]);
      setLastBurst(null);
      setMetricHistory([]);
      setLastSseRoute(null);
      setSseEventCount(0);
      setLiveServiceErrors({});
      setReauthPrompt(null);
      setServiceHealth(buildInitialHealth('live'));
      pushToast('Live Cluster Mode', 'citron', 'Polling microservices via proxy (:8081–:8091)');
    } else {
      setLiveServiceErrors({});
      setReauthPrompt(null);
      setMetricHistory(mockEngine.getMetricHistory());
      setServiceHealth(buildInitialHealth('mock'));
      pushToast('Mock Simulation Mode', 'moss', 'Interactive multi-city simulation active');
    }
  }

  async function runAction<T>(
    label: string,
    fn: () => Promise<T>,
    onSuccess: (res: T) => void,
    options?: { adminOnly?: boolean }
  ): Promise<T | null> {
    if (options?.adminOnly && !userIsAdmin) {
      pushToast('Admin Role Required', 'ochre', 'This simulation or chaos action is restricted to ADMIN.');
      return null;
    }
    setBusyAction(label);
    try {
      const res = await fn();
      onSuccess(res);
      await refreshAll();
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        mode === 'live' &&
        session?.authOrigin === 'local-mock' &&
        err instanceof HttpError &&
        (err.status === 401 || err.status === 403)
      ) {
        const promptMsg = `Backend rejected "${label}" (${err.status}). Sign in against live Core (:8081) to continue.`;
        setReauthPrompt(promptMsg);
        pushToast('Live Core Authentication Required', 'ochre', promptMsg);
      } else {
        pushToast(`${label} failed`, 'terracotta', msg);
      }
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  const handleToggleSource = async (
    source: TransitSource,
    options?: { enabled?: boolean; rateLimit?: number }
  ) => {
    await runAction(
      'Toggle Source',
      () => client.toggleSource(source, options),
      (res) => {
        const rateNote =
          options?.rateLimit !== undefined ? ` (rate limit ${options.rateLimit} ev/s)` : '';
        const stateText = res ? (res.enabled ? 'ENABLED' : 'PAUSED') : 'UPDATED';
        pushToast(`${source} ${stateText}${rateNote}`, 'moss');
      },
      { adminOnly: true }
    );
  };

  const handleSimulateBurst = async (count: number, sydneyOnly: boolean) => {
    await runAction(
      'Simulate Burst',
      () => client.simulateBurst(count, sydneyOnly),
      (res) => {
        setLastBurst(res);
        pushToast(
          `Published ${res.publishedToKafka} events`,
          'citron',
          `${sydneyOnly ? 'TfNSW Sydney' : 'Multi-city'} -> ${res.topic}`
        );
      },
      { adminOnly: true }
    );
  };

  const handleDevInjectRawEvents = async (count: number) => {
    await runAction(
      'Dev Raw Inject',
      () => client.devInjectRawEvents(count),
      () => {
        pushToast(`Injected ${count} raw events`, 'moss', 'Sent to Worker Manager batcher');
      },
      { adminOnly: true }
    );
  };

  const handleDevInjectJob = async (routeId: string) => {
    await runAction(
      'Dev Direct Job',
      () => client.devInjectJob(routeId),
      () => {
        pushToast(`Executed direct job for ${routeId}`, 'moss', 'Analysis Worker (:8091)');
      },
      { adminOnly: true }
    );
  };

  const handleScaleCluster = async (target: number, reason: string) => {
    await runAction('Scale Cluster', () => client.scaleCluster({ targetWorkerCount: target, reason }), () => {
      pushToast(`Scaled cluster to ${target} worker(s)`, 'moss', reason);
    });
  };

  const handleScalePoolDirect = async (target: number, reason: string) => {
    await runAction(
      'Scale Pool Direct',
      () => client.scaleWorkerPoolDirect({ targetWorkerCount: target, reason }),
      () => {
        pushToast(`Pool :8091 scaled to ${target} worker(s)`, 'citron', reason);
      },
      { adminOnly: true }
    );
  };

  const handleKillWorker = async (workerId: string) => {
    await runAction(
      'Kill Worker',
      () => client.killWorker(workerId),
      () => {
        pushToast(`Killed ${workerId}`, 'terracotta', 'Heartbeat stopped; watchdog & DLQ triggered');
      },
      { adminOnly: true }
    );
  };

  const handleReplayFailedJobs = async (jobIds: string[]) => {
    const uniqueIds = Array.from(new Set(jobIds));
    await runAction('Replay Failed Jobs', () => client.replayFailedJobs(uniqueIds), () => {
      pushToast(`Replayed ${uniqueIds.length} DLQ job(s)`, 'moss', uniqueIds.join(', '));
    });
  };

  const handleRunInvestigation = async () => {
    await runAction('AI Investigation', () => client.triggerInvestigation(), (run) => {
      pushToast(
        `Investigation ${run.runId}`,
        'citron',
        `${run.proposalsCreated?.length ?? 0} proposal(s) generated`
      );
    });
  };

  const handleUpdateProposalStatus = async (proposalId: string, status: ProposalStatus) => {
    await runAction('Proposal Status', () => client.updateProposalStatus(proposalId, status), (updated) => {
      pushToast(`Proposal ${updated.status}`, status === 'REJECTED' ? 'ochre' : 'moss', updated.title);
    });
  };

  const handleCallMcpJsonRpc = async (payload: Record<string, unknown>): Promise<McpJsonRpcResponse> => {
    const res = await client.callMcpJsonRpc(payload);
    await refreshAll();
    return res;
  };

  function handleLogout(nextNotice: string | null = null) {
    clearSession();
    setSession(null);
    setActiveView('analytics');
    setReauthPrompt(null);
    setReloginNotice(nextNotice);
    setToasts([]);
  }

  if (!session) {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        notice={reloginNotice}
        onAuthenticated={(nextSession) => {
          unauthorizedHandledRef.current = false;
          setReloginNotice(null);
          setReauthPrompt(null);
          setSession(nextSession);
          pushToast(
            `Signed in as ${nextSession.user.displayName}`,
            'moss',
            `Role: ${nextSession.user.role} · ${nextSession.authOrigin === 'backend' ? 'Live Core Auth' : 'Offline Local Session'}`
          );
        }}
      />
    );
  }

  const pendingProposalsCount = proposals.filter((p) => p.status === 'PENDING').length;
  const highAnomaliesCount = anomalies.filter(
    (a) => a.severity === 'HIGH' || a.severity === 'CRITICAL'
  ).length;
  const deadWorkersCount = cluster?.deadWorkersCount ?? 0;

  const failingServices = SERVICE_METADATA.filter((meta) => Boolean(liveServiceErrors[meta.key]));

  return (
    <>
      <OfficialBanner />
      {mode === 'mock' && (
        <div className="mock-warning-strip" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            <span>SIMULATED DATA — NOT CONNECTED TO LIVE CLUSTER</span>
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleModeChange('live')}
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--ochre-border)',
              color: 'var(--ochre-text)'
            }}
          >
            <Server size={12} /> Switch to Live Cluster
          </button>
        </div>
      )}
      <div className="app-shell">
        <SidebarNav
          activeView={activeView}
          onSelectView={setActiveView}
          user={session.user}
          authOrigin={session.authOrigin}
          isAdmin={userIsAdmin}
          onLogout={() => handleLogout(null)}
          mode={mode}
          serviceHealth={serviceHealth}
          pendingProposalsCount={pendingProposalsCount}
          highAnomaliesCount={highAnomaliesCount}
          deadWorkersCount={deadWorkersCount}
        />

        <div className="main-column">
          <TopCommandBar
            activeView={activeView}
            mode={mode}
            onModeChange={handleModeChange}
            theme={theme}
            onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            pollIntervalMs={pollIntervalMs}
            onTogglePolling={() => setPollIntervalMs((ms) => (ms > 0 ? 0 : 5000))}
            onManualRefresh={() => void refreshAll()}
            isRefreshing={isRefreshing}
            lastUpdatedAt={lastUpdatedAt}
          />

          <main className="workspace">
            {reauthPrompt && (
              <div className="reauth-banner" role="alert">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <AlertTriangle size={16} color="var(--ochre-text)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ochre-text)' }}>
                      Live Core Authentication Required
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {reauthPrompt}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      handleLogout('Sign in against live Core (:8081) to obtain a backend token for Admin actions.')
                    }
                  >
                    Re-authenticate (:8081)
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setReauthPrompt(null)}
                    aria-label="Dismiss re-authentication notice"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}

            {mode === 'live' && failingServices.length > 0 && (
              <div className="live-error-banner" role="status">
                <div style={{ flex: 1, minWidth: 260 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13, color: 'var(--terracotta-text)' }}>
                    <AlertTriangle size={15} />
                    <span>
                      Live Cluster Connectivity Issue ({failingServices.length} service
                      {failingServices.length > 1 ? 's' : ''} unreachable or returning errors)
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                    {failingServices.map((meta) => (
                      <span
                        key={meta.key}
                        className="mono"
                        style={{
                          fontSize: 11.5,
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-inset)',
                          border: '1px solid var(--terracotta-border)',
                          color: 'var(--text-secondary)'
                        }}
                        title={liveServiceErrors[meta.key]}
                      >
                        {meta.label} (:{meta.port}): {liveServiceErrors[meta.key]}
                      </span>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isRefreshing}
                    onClick={() => void refreshAll()}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                  <button
                    type="button"
                    className="btn btn-moss btn-sm"
                    onClick={() => handleModeChange('mock')}
                  >
                    <Sparkles size={12} /> Switch to Mock
                  </button>
                </div>
              </div>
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
                onAskAiForAnomaly={(anom) => {
                  setMcpPrefill({
                    id: Date.now(),
                    toolName: 'propose_transit_mitigation',
                    args: {
                      source: anom.source,
                      route_id: anom.routeId,
                      reason: anom.description,
                      recommended_action: `Apply headway regulation hold near ${anom.stopName} for ${anom.source} ${anom.routeId}`
                    }
                  });
                  setActiveView('agent');
                }}
                busyAction={busyAction}
              />
            )}

            {activeView === 'ingestion' && (
              <IngestionSourcesView
                sources={sources}
                ingestStatus={ingestStatus}
                isAdmin={userIsAdmin}
                onToggleSource={handleToggleSource}
                onOpenSimulationLab={() => setActiveView('simulation')}
                busyAction={busyAction}
              />
            )}

            {activeView === 'workers' && (
              <WorkerClusterView
                cluster={cluster}
                failedJobs={failedJobs}
                metricHistory={metricHistory}
                isAdmin={userIsAdmin}
                onScaleCluster={handleScaleCluster}
                onScalePoolDirect={handleScalePoolDirect}
                onKillWorker={handleKillWorker}
                onReplayFailedJobs={handleReplayFailedJobs}
                busyAction={busyAction}
              />
            )}

            {activeView === 'agent' && (
              <AiAgentMcpView
                proposals={proposals}
                agentRuns={agentRuns}
                onRunInvestigation={handleRunInvestigation}
                onUpdateProposalStatus={handleUpdateProposalStatus}
                onFetchProposalExecution={(proposalId) => client.getProposalExecution(proposalId)}
                onCallMcpJsonRpc={handleCallMcpJsonRpc}
                mcpPrefill={mcpPrefill}
                busyAction={busyAction}
              />
            )}

            {activeView === 'simulation' && userIsAdmin && (
              <SimulationLabView
                mode={mode}
                cluster={cluster}
                lastBurst={lastBurst}
                onSimulateBurst={handleSimulateBurst}
                onKillWorker={handleKillWorker}
                onScalePoolDirect={handleScalePoolDirect}
                onDevInjectRawEvents={handleDevInjectRawEvents}
                onDevInjectJob={handleDevInjectJob}
                onRunInvestigation={handleRunInvestigation}
                onFetchClusterStatus={() => client.getClusterStatus()}
                busyAction={busyAction}
              />
            )}

            <footer className="gov-footer">
              <span>TransitOps · Distributed Public Transit Analytics &amp; Operations Console</span>
              <span className="mono">SSOT: core_db (:8081) · MCP SSE (:8084)</span>
            </footer>
          </main>
        </div>
      </div>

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
    </>
  );
}
