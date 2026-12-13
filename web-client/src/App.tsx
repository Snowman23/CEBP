import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Server, Sparkles, X } from 'lucide-react';
import { createCebpClient, HttpError } from './api/cebpClient';
import { SERVICE_METADATA } from './api/config';
import { clearSession, isAdmin as isAdminRole, loadSession } from './auth/authService';
import { LoginView } from './components/auth/LoginView';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { OfficialBanner } from './components/layout/OfficialBanner';
import { SidebarNav } from './components/layout/SidebarNav';
import { TopCommandBar } from './components/layout/TopCommandBar';
import { AiAgentMcpView } from './components/views/AiAgentMcpView';
import { IngestionSourcesView } from './components/views/IngestionSourcesView';
import { SimulationLabView } from './components/views/SimulationLabView';
import { TransitAnalyticsView } from './components/views/TransitAnalyticsView';
import { WorkerClusterView } from './components/views/WorkerClusterView';
import { useAnalyticsStream } from './hooks/useAnalyticsStream';
import { useClusterData } from './hooks/useClusterData';
import { useHashRoute } from './hooks/useHashRoute';
import { useToasts } from './hooks/useToasts';
import type {
  AuthSession,
  BurstResponse,
  DataMode,
  McpJsonRpcResponse,
  McpPrefillRequest,
  NavView,
  ProposalStatus,
  ThemeMode,
  TransitSource
} from './types/cebp';
import { sourceCityLabel } from './utils/formatters';

function getInitialDataMode(): DataMode {
  return import.meta.env.VITE_DEFAULT_DATA_MODE === 'mock' ? 'mock' : 'live';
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

const VIEW_LABELS: Record<NavView, string> = {
  analytics: 'Transit Analytics',
  ingestion: 'Ingestion & Feeds',
  workers: 'Workers & Scaling',
  agent: 'AI Agent & MCP',
  simulation: 'Simulation Lab'
};

export default function App() {
  const initialMode = useMemo(() => getInitialDataMode(), []);
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());
  const userIsAdmin = isAdminRole(session?.user.role);

  const { activeView, setActiveView } = useHashRoute(userIsAdmin);
  const [mode, setMode] = useState<DataMode>(initialMode);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(5000);
  const [ssePaused, setSsePaused] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [errorDetailsOpen, setErrorDetailsOpen] = useState<boolean>(false);

  const [lastBurst, setLastBurst] = useState<BurstResponse | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [reloginNotice, setReloginNotice] = useState<string | null>(null);
  const [reauthPrompt, setReauthPrompt] = useState<string | null>(null);
  const [mcpPrefill, setMcpPrefill] = useState<McpPrefillRequest | null>(null);

  const unauthorizedHandledRef = useRef(false);
  const { toasts, pushToast, dismissToast, pauseToast, resumeToast, clearToasts } = useToasts();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('transitops-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const handleUnauthorized = useCallback(() => {
    if (unauthorizedHandledRef.current) return;
    unauthorizedHandledRef.current = true;
    clearSession();
    setSession(null);
    setActiveView('analytics');
    setReauthPrompt(null);
    setReloginNotice('Your backend session expired or was rejected (401 Unauthorized). Please sign in again.');
    pushToast('Session Expired (401)', 'terracotta', 'Please re-authenticate against Core (:8081).');
  }, [pushToast, setActiveView]);

  const client = useMemo(
    () => createCebpClient(mode, { onUnauthorized: handleUnauthorized }),
    [mode, handleUnauthorized]
  );

  useEffect(() => {
    return () => {
      client.closeMcpSession();
    };
  }, [client]);

  const {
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
    effectivePollMs,
    hasLoadedOnce,
    refreshAll,
    resetForMode,
    syncClusterSnapshot,
    applyRouteUpdate,
    setOverview,
    setAnomalies
  } = useClusterData({
    enabled: Boolean(session),
    mode,
    client,
    pollIntervalMs
  });

  const { sseStatus, sseEventCount, lastSseRoute, resetStreamCounters } = useAnalyticsStream({
    enabled: Boolean(session),
    mode,
    client,
    ssePaused,
    onRouteUpdate: applyRouteUpdate,
    onOverviewUpdate: setOverview,
    onAnomaliesUpdate: setAnomalies
  });

  function handleModeChange(nextMode: DataMode) {
    if (nextMode === mode) return;
    resetForMode(nextMode);
    resetStreamCounters();
    setLastBurst(null);
    setReauthPrompt(null);
    setErrorDetailsOpen(false);
    setMode(nextMode);
    if (nextMode === 'live') {
      pushToast('Live Cluster Mode', 'citron', 'Polling microservices via proxy (:8081–:8091)');
    } else {
      pushToast('Mock Simulation Mode', 'moss', 'Interactive multi-city simulation active');
    }
  }

  async function runAction<T>(
    label: string,
    fn: () => Promise<T>,
    onSuccess: (res: T) => void,
    options?: { adminOnly?: boolean }
  ): Promise<boolean> {
    if (options?.adminOnly && !userIsAdmin) {
      pushToast('Admin Role Required', 'ochre', 'This simulation or chaos action is restricted to ADMIN.');
      return false;
    }
    setBusyAction(label);
    try {
      const res = await fn();
      onSuccess(res);
      await refreshAll({ manual: true });
      return true;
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
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  const handleToggleSource = (
    source: TransitSource,
    options?: { enabled?: boolean; rateLimit?: number }
  ): Promise<boolean> =>
    runAction(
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

  const handlePollSource = (source: TransitSource): Promise<boolean> =>
    runAction(
      'Poll Source',
      () => client.pollSource(source),
      () => {
        pushToast(`Polled ${source}`, 'moss', 'Triggered immediate connector poll on Core (:8081)');
      },
      { adminOnly: true }
    );

  const handleSimulateBurst = (
    count: number,
    targetSource: TransitSource | 'ALL' = 'ALL'
  ): Promise<boolean> =>
    runAction(
      'Simulate Burst',
      () => client.simulateBurst(count, targetSource),
      (res) => {
        setLastBurst(res);
        const label =
          targetSource === 'ALL' ? 'All Systems (Multi-city)' : sourceCityLabel(targetSource);
        pushToast(
          `Published ${res.publishedToKafka} events`,
          'citron',
          `${label} -> ${res.topic}`
        );
      },
      { adminOnly: true }
    );

  const handleDevInjectRawEvents = (count: number): Promise<boolean> =>
    runAction(
      'Dev Raw Inject',
      () => client.devInjectRawEvents(count),
      () => {
        pushToast(`Injected ${count} raw events`, 'moss', 'Sent to Worker Manager batcher');
      },
      { adminOnly: true }
    );

  const handleDevInjectJob = (routeId: string, source?: TransitSource): Promise<boolean> =>
    runAction(
      'Dev Direct Job',
      () => client.devInjectJob(routeId, source),
      () => {
        const targetLabel = source ? `${source}:${routeId}` : routeId;
        pushToast(`Executed direct job for ${targetLabel}`, 'moss', 'Analysis Worker (:8091)');
      },
      { adminOnly: true }
    );

  const handleScaleCluster = (target: number, reason: string): Promise<boolean> =>
    runAction('Scale Cluster', () => client.scaleCluster({ targetWorkerCount: target, reason }), () => {
      pushToast(`Scaled cluster to ${target} worker(s)`, 'moss', reason);
    });

  const handleToggleAutoscaler = (enabled: boolean): Promise<boolean> =>
    runAction('Toggle Autoscaler', () => client.setAutoscalerEnabled(enabled), () => {
      pushToast(enabled ? 'Autoscaler enabled' : 'Autoscaler paused (manual)', 'citron');
    });

  const handleScalePoolDirect = (target: number, reason: string): Promise<boolean> =>
    runAction(
      'Scale Pool Direct',
      () => client.scaleWorkerPoolDirect({ targetWorkerCount: target, reason }),
      () => {
        pushToast(`Pool :8091 scaled to ${target} worker(s)`, 'citron', reason);
      },
      { adminOnly: true }
    );

  const handleKillWorker = (workerId: string): Promise<boolean> =>
    runAction(
      'Kill Worker',
      () => client.killWorker(workerId),
      () => {
        pushToast(`Killed ${workerId}`, 'terracotta', 'Heartbeat stopped; watchdog & DLQ triggered');
      },
      { adminOnly: true }
    );

  const handleReplayFailedJobs = (jobIds: string[]): Promise<boolean> => {
    const uniqueIds = Array.from(new Set(jobIds));
    return runAction('Replay Failed Jobs', () => client.replayFailedJobs(uniqueIds), (res) => {
      const replayedList = Array.isArray(res?.replayedJobIds)
        ? (res.replayedJobIds as string[])
        : uniqueIds;
      pushToast(
        `Replayed ${replayedList.length} DLQ job(s)`,
        replayedList.length > 0 ? 'moss' : 'ochre',
        replayedList.length > 0 ? replayedList.join(', ') : 'No eligible un-replayed jobs matched'
      );
    });
  };

  const handleRunInvestigation = (): Promise<boolean> =>
    runAction('AI Investigation', () => client.triggerInvestigation(), (run) => {
      pushToast(
        `Investigation ${run.runId}`,
        'citron',
        `${run.proposalsCreated?.length ?? 0} proposal(s) generated`
      );
    });

  const handleUpdateProposalStatus = (proposalId: string, status: ProposalStatus): Promise<boolean> =>
    runAction('Proposal Status', () => client.updateProposalStatus(proposalId, status), (updated) => {
      pushToast(`Proposal ${updated.status}`, status === 'REJECTED' ? 'ochre' : 'moss', updated.title);
    });

  const handleCallMcpJsonRpc = async (payload: Record<string, unknown>): Promise<McpJsonRpcResponse> => {
    const res = await client.callMcpJsonRpc(payload);
    if (payload.method === 'tools/call') {
      await refreshAll({ manual: true });
    }
    return res;
  };

  const handlePrefillMcp = useCallback(
    (toolName: string, args: Record<string, string>) => {
      setMcpPrefill({ id: Date.now(), toolName, args });
      setActiveView('agent');
    },
    [setActiveView]
  );

  const liveDlqJobIds = useMemo(
    () => Array.from(new Set(failedJobs.filter((j) => !j.replayed).map((j) => j.jobId))),
    [failedJobs]
  );

  function handleLogout(nextNotice: string | null = null) {
    clearSession();
    setSession(null);
    setActiveView('analytics');
    setMobileNavOpen(false);
    setReauthPrompt(null);
    setReloginNotice(nextNotice);
    clearToasts();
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
            `Role: ${nextSession.user.role} · ${nextSession.authOrigin === 'backend' ? 'Live Core Auth' : 'Local Session'}`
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
  const isInitialLiveLoading = mode === 'live' && !hasLoadedOnce && isRefreshing;

  return (
    <div className="app-viewport">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <OfficialBanner />
      <div className="app-shell">
        <SidebarNav
          activeView={activeView}
          onSelectView={(v) => {
            setActiveView(v);
            setMobileNavOpen(false);
          }}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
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

          <TopCommandBar
            activeView={activeView}
            onOpenMobileMenu={() => setMobileNavOpen((v) => !v)}
            mode={mode}
            onModeChange={handleModeChange}
            theme={theme}
            onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            pollIntervalMs={pollIntervalMs}
            effectivePollMs={effectivePollMs}
            onTogglePolling={() => setPollIntervalMs((ms) => (ms > 0 ? 0 : 5000))}
            onManualRefresh={() => void refreshAll({ manual: true })}
            isRefreshing={isRefreshing}
            lastUpdatedAt={lastUpdatedAt}
          />

          <main id="main-content" className="workspace">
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
                <div style={{ flex: 1, minWidth: 240 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 13,
                      color: 'var(--terracotta-text)',
                      flexWrap: 'wrap'
                    }}
                  >
                    <AlertTriangle size={15} />
                    <span>
                      {failingServices.length}/{SERVICE_METADATA.length} services unreachable (
                      {failingServices.map((m) => `:${m.port}`).join(', ')})
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      onClick={() => setErrorDetailsOpen((v) => !v)}
                      aria-expanded={errorDetailsOpen}
                    >
                      {errorDetailsOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      {errorDetailsOpen ? 'Hide details' : 'Details'}
                    </button>
                  </div>
                  {errorDetailsOpen && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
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
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isRefreshing}
                    onClick={() => void refreshAll({ manual: true })}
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

            <ErrorBoundary key={activeView} viewLabel={VIEW_LABELS[activeView]}>
              {activeView === 'analytics' && (
                <TransitAnalyticsView
                  overview={overview}
                  routes={routes}
                  anomalies={anomalies}
                  sources={sources}
                  sseStatus={sseStatus}
                  sseEventCount={sseEventCount}
                  lastSseRoute={lastSseRoute}
                  ssePaused={ssePaused}
                  onToggleSsePaused={() => setSsePaused((v) => !v)}
                  onAskAiForAnomaly={(anom) =>
                    handlePrefillMcp('propose_transit_mitigation', {
                      source: anom.source,
                      route_id: anom.routeId,
                      reason: anom.description,
                      recommended_action: `Apply headway regulation hold near ${anom.stopName} for ${anom.source} ${anom.routeId}`
                    })
                  }
                  onPrefillMcp={handlePrefillMcp}
                  isOffline={mode === 'live' && serviceHealth.results.status === 'offline'}
                  isLoading={isInitialLiveLoading}
                />
              )}

              {activeView === 'ingestion' && (
                <IngestionSourcesView
                  sources={sources}
                  ingestStatus={ingestStatus}
                  sourceDiagnostics={sourceDiagnostics}
                  pendingOutbox={pendingOutbox}
                  isAdmin={userIsAdmin}
                  isOffline={mode === 'live' && serviceHealth.core.status === 'offline'}
                  isLoading={isInitialLiveLoading}
                  onToggleSource={handleToggleSource}
                  onPollSource={handlePollSource}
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
                  isOffline={mode === 'live' && serviceHealth.workerManager.status === 'offline'}
                  isLoading={isInitialLiveLoading}
                  onScaleCluster={handleScaleCluster}
                  onToggleAutoscaler={handleToggleAutoscaler}
                  onScalePoolDirect={handleScalePoolDirect}
                  onKillWorker={handleKillWorker}
                  onReplayFailedJobs={handleReplayFailedJobs}
                  busyAction={busyAction}
                />
              )}

              {activeView === 'agent' && (
                <AiAgentMcpView
                  mode={mode}
                  isOffline={mode === 'live' && serviceHealth.mcpAgent.status === 'offline'}
                  coreOffline={mode === 'live' && serviceHealth.core.status === 'offline'}
                  isLoading={isInitialLiveLoading}
                  liveDlqJobIds={liveDlqJobIds}
                  proposals={proposals}
                  agentRuns={agentRuns}
                  agentStatus={agentStatus}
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
                  serviceHealth={serviceHealth}
                  sources={sources}
                  overview={overview}
                  routesCount={routes.length}
                  pendingProposalsCount={pendingProposalsCount}
                  onSelectView={setActiveView}
                  onSimulateBurst={handleSimulateBurst}
                  onKillWorker={handleKillWorker}
                  onScalePoolDirect={handleScalePoolDirect}
                  onDevInjectRawEvents={handleDevInjectRawEvents}
                  onDevInjectJob={handleDevInjectJob}
                  onRunInvestigation={handleRunInvestigation}
                  onFetchClusterStatus={() => client.getClusterStatus()}
                  onSyncCluster={syncClusterSnapshot}
                  busyAction={busyAction}
                />
              )}
            </ErrorBoundary>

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
            <div
              key={toast.id}
              className={`toast-card ${toast.tone}`}
              onMouseEnter={() => pauseToast(toast.id)}
              onMouseLeave={() => resumeToast(toast.id)}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{toast.title}</div>
                {toast.detail && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{toast.detail}</div>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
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
