import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  Minus,
  Play,
  Plus,
  Send,
  Skull,
  Wrench,
  X,
  Zap
} from 'lucide-react';
import type {
  BurstResponse,
  DataMode,
  NavView,
  ServiceHealthMap,
  SourceStatusDto,
  TransitOverviewDto,
  TransitSource,
  WorkerClusterStatusDto
} from '../../types/cebp';
import { sourceCityLabel } from '../../utils/formatters';
import { ConfirmActionButton } from '../common/ConfirmActionButton';
import { PipelineStatusStrip } from './PipelineStatusStrip';

interface SimulationLabViewProps {
  mode: DataMode;
  cluster: WorkerClusterStatusDto | null;
  lastBurst: BurstResponse | null;
  serviceHealth?: ServiceHealthMap;
  sources?: SourceStatusDto[];
  overview?: TransitOverviewDto | null;
  routesCount?: number;
  pendingProposalsCount?: number;
  onSelectView?: (view: NavView) => void;
  onSimulateBurst: (eventCount: number, targetSource: TransitSource | 'ALL') => Promise<boolean | void>;
  onKillWorker: (workerId: string) => Promise<boolean | void>;
  onScalePoolDirect: (target: number, reason: string) => Promise<boolean | void>;
  onDevInjectRawEvents: (count: number) => Promise<boolean | void>;
  onDevInjectJob: (routeId: string, source?: TransitSource) => Promise<boolean | void>;
  onRunInvestigation: () => Promise<boolean | void>;
  onFetchClusterStatus: () => Promise<WorkerClusterStatusDto>;
  onSyncCluster?: (snapshot: WorkerClusterStatusDto) => void;
  busyAction: string | null;
}

const PRESET_BURST_SIZES = [50, 200, 500, 1000];
const BUILT_IN_SOURCES: TransitSource[] = ['TFNSW', 'TFL', 'HSL', 'MTA'];
const SUGGESTED_ROUTES: Record<string, string> = {
  TFNSW: 'T1',
  TFL: 'victoria',
  HSL: '550',
  MTA: 'A'
};

export const SimulationLabView: React.FC<SimulationLabViewProps> = ({
  mode,
  cluster,
  lastBurst,
  serviceHealth,
  sources,
  overview = null,
  routesCount = 0,
  pendingProposalsCount,
  onSelectView,
  onSimulateBurst,
  onKillWorker,
  onScalePoolDirect,
  onDevInjectRawEvents,
  onDevInjectJob,
  onRunInvestigation,
  onFetchClusterStatus,
  onSyncCluster,
  busyAction
}) => {
  const [eventCount, setEventCount] = useState<number>(200);
  const [targetSource, setTargetSource] = useState<TransitSource | 'ALL'>('ALL');
  const [showSampleJson, setShowSampleJson] = useState<boolean>(false);
  const [directTarget, setDirectTarget] = useState<number>(4);
  const [devRawCount, setDevRawCount] = useState<number>(40);
  const [devJobSource, setDevJobSource] = useState<TransitSource>('TFNSW');
  const [devRouteId, setDevRouteId] = useState<string>('T1');
  const [scenarioRunning, setScenarioRunning] = useState<string | null>(null);
  const [scenarioProgress, setScenarioProgress] = useState<string | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const targetSyncedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!targetSyncedRef.current && cluster) {
      const clamped = Math.max(1, Math.min(8, Math.round(cluster.activeWorkersCount || 1)));
      setDirectTarget(clamped);
      targetSyncedRef.current = true;
    }
  }, [cluster]);

  const activeWorkers = (cluster?.workers ?? []).filter(
    (w) => w.status === 'ACTIVE' || w.status === 'BUSY'
  );
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const workerToKill =
    activeWorkers.find((w) => w.workerId === selectedWorkerId)?.workerId ??
    activeWorkers[0]?.workerId ??
    '';

  const availableSources = useMemo(() => {
    const displayNameBySource = new Map<string, string>();
    for (const s of sources ?? []) {
      if (s.source && s.source !== 'SIMULATOR') {
        displayNameBySource.set(s.source, s.displayName);
      }
    }
    const ids: string[] = [...BUILT_IN_SOURCES];
    const seen = new Set<string>(ids);
    for (const s of sources ?? []) {
      if (s.source && s.source !== 'SIMULATOR' && !seen.has(s.source)) {
        seen.add(s.source);
        ids.push(s.source);
      }
    }
    return ids.map((id) => ({
      id: id as TransitSource,
      label: sourceCityLabel(id, displayNameBySource.get(id))
    }));
  }, [sources]);

  function handleDevJobSourceChange(nextSource: TransitSource) {
    setDevJobSource(nextSource);
    const suggested = SUGGESTED_ROUTES[nextSource];
    if (suggested) {
      setDevRouteId(suggested);
    }
  }

  const isBusy = busyAction !== null || scenarioRunning !== null;

  async function waitForWorkerDead(targetWorkerId: string, stepPrefix: string): Promise<void> {
    if (mode === 'mock') return;
    const baselineDead = cluster?.deadWorkersCount ?? 0;
    const timeoutMs = 20_000;
    const intervalMs = 1_500;
    const startedAt = Date.now();

    while (mountedRef.current) {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      setScenarioProgress(
        `${stepPrefix}: Waiting for 15s HeartbeatWatchdog (${targetWorkerId} -> DEAD, ${elapsedSec}s / 20s)...`
      );
      try {
        const snapshot = await onFetchClusterStatus();
        if (!mountedRef.current) return;
        onSyncCluster?.(snapshot);
        const killedNode = snapshot.workers.find((w) => w.workerId === targetWorkerId);
        if (killedNode?.status === 'DEAD' || snapshot.deadWorkersCount > baselineDead) {
          setScenarioProgress(`${stepPrefix}: Watchdog marked ${targetWorkerId} DEAD.`);
          return;
        }
      } catch {
        // continue polling until timeout
      }
      if (Date.now() - startedAt >= timeoutMs) {
        setScenarioProgress(`${stepPrefix}: 20s watchdog wait elapsed; continuing scenario.`);
        return;
      }
      await new Promise((r) => window.setTimeout(r, intervalMs));
    }
  }

  async function runRushHourScenario() {
    setScenarioError(null);
    setScenarioRunning('Rush Hour Spike');
    setScenarioProgress('Step 1/1: Publishing 500 balanced multi-system events...');
    try {
      const ok = await onSimulateBurst(500, 'ALL');
      if (ok === false) {
        if (mountedRef.current) {
          setScenarioError('Aborted at Step 1/1 — check notification for details');
        }
        return;
      }
    } finally {
      if (mountedRef.current) {
        setScenarioRunning(null);
        setScenarioProgress(null);
      }
    }
  }

  async function runCrashRecoveryScenario() {
    const targetWorker = workerToKill;
    setScenarioError(null);
    setScenarioRunning('Worker Crash Recovery');
    try {
      setScenarioProgress('Step 1/3: Publishing 200 balanced multi-system events...');
      const burstOk = await onSimulateBurst(200, 'ALL');
      if (burstOk === false) {
        if (mountedRef.current) {
          setScenarioError('Aborted at Step 1/3 — check notification for details');
        }
        return;
      }
      if (!mountedRef.current) return;

      setScenarioProgress('Step 1/3: Waiting 1s before killing worker...');
      await new Promise((r) => window.setTimeout(r, 1000));
      if (!mountedRef.current) return;

      if (targetWorker) {
        setScenarioProgress(`Step 2/3: Killing ${targetWorker} on :8091...`);
        const killOk = await onKillWorker(targetWorker);
        if (killOk === false) {
          if (mountedRef.current) {
            setScenarioError('Aborted at Step 2/3 — check notification for details');
          }
          return;
        }
        if (!mountedRef.current) return;
        await waitForWorkerDead(targetWorker, 'Step 3/3');
      }
    } finally {
      if (mountedRef.current) {
        setScenarioRunning(null);
        setScenarioProgress(null);
      }
    }
  }

  async function runDlqAiScenario() {
    const targetWorker = workerToKill;
    setScenarioError(null);
    setScenarioRunning('DLQ & AI Agent Recovery');
    try {
      setScenarioProgress('Step 1/3: Injecting 40 raw events into Worker Manager (:8082)...');
      const injectOk = await onDevInjectRawEvents(40);
      if (injectOk === false) {
        if (mountedRef.current) {
          setScenarioError('Aborted at Step 1/3 — check notification for details');
        }
        return;
      }
      if (!mountedRef.current) return;

      if (targetWorker) {
        setScenarioProgress(`Step 2/3: Silencing ${targetWorker} (:8091)...`);
        const killOk = await onKillWorker(targetWorker);
        if (killOk === false) {
          if (mountedRef.current) {
            setScenarioError('Aborted at Step 2/3 — check notification for details');
          }
          return;
        }
        if (!mountedRef.current) return;
        await waitForWorkerDead(targetWorker, 'Step 2/3');
        if (!mountedRef.current) return;
      } else {
        setScenarioProgress('Step 2/3: No active worker to silence; skipping Step 2 kill...');
      }

      setScenarioProgress('Step 3/3: Invoking MCP AI Agent (:8084) for recovery proposals...');
      const aiOk = await onRunInvestigation();
      if (aiOk === false) {
        if (mountedRef.current) {
          setScenarioError('Aborted at Step 3/3 — check notification for details');
        }
        return;
      }
    } finally {
      if (mountedRef.current) {
        setScenarioRunning(null);
        setScenarioProgress(null);
      }
    }
  }

  return (
    <>
      <PipelineStatusStrip
        serviceHealth={serviceHealth}
        sources={sources}
        cluster={cluster}
        overview={overview}
        routesCount={routesCount}
        pendingProposalsCount={pendingProposalsCount}
        onSelectView={onSelectView}
      />

      {/* 1-Click Demo Scenarios */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Zap size={16} color="var(--citron-text)" /> 1-Click Demo Scenarios
            </div>
            <div className="card-desc">
              Orchestrated Admin workflows to demonstrate Kafka bursts, watchdog failover, and MCP agent recovery.
            </div>
          </div>
          <span className="badge badge-citron">ADMIN ONLY</span>
        </div>

        {scenarioProgress && (
          <div
            role="status"
            style={{
              marginBottom: 12,
              padding: '9px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--citron-dim)',
              border: '1px solid var(--citron-border)',
              color: 'var(--citron-text)',
              fontSize: 12.5,
              fontWeight: 600
            }}
            className="mono"
          >
            {scenarioProgress}
          </div>
        )}

        {scenarioError && (
          <div
            className="auth-error"
            role="alert"
            style={{ marginBottom: 12, justifyContent: 'space-between', alignItems: 'center' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span className="mono" style={{ fontWeight: 600 }}>
                {scenarioError}
              </span>
            </div>
            <button
              type="button"
              className="icon-btn"
              style={{ padding: '2px 5px', border: 'none', background: 'transparent', color: 'inherit' }}
              aria-label="Dismiss scenario error"
              onClick={() => setScenarioError(null)}
            >
              <X size={13} />
            </button>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
          <div
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: 13,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>1. Rush Hour Spike (500 Events)</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Publishes 500 balanced multi-system events to <code className="mono">transit.events.raw</code> to build queue lag and trigger autoscaling.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isBusy}
              onClick={() => void runRushHourScenario()}
            >
              <Play size={13} /> {scenarioRunning === 'Rush Hour Spike' ? 'Running...' : 'Run Rush Hour Spike'}
            </button>
          </div>

          <div
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: 13,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>2. Worker Crash Recovery</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Sends 200 balanced multi-system events, waits 1s, then kills an active worker on <code className="mono">:8091</code> to trigger 15s watchdog &amp; retries.
              </div>
            </div>
            <ConfirmActionButton
              label={
                <>
                  <Skull size={13} /> {scenarioRunning === 'Worker Crash Recovery' ? 'Running...' : 'Run Crash Recovery'}
                </>
              }
              confirmLabel={
                <>
                  <Skull size={13} /> Confirm Crash ({workerToKill})?
                </>
              }
              className="btn btn-danger btn-sm"
              confirmClassName="btn btn-primary btn-sm"
              disabled={isBusy || !workerToKill}
              title={workerToKill ? `Burst 200 events and kill ${workerToKill}` : 'No active worker available'}
              onConfirm={() => runCrashRecoveryScenario()}
            />
          </div>

          <div
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: 13,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>3. DLQ Fault + Autonomous AI Agent Recovery</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Injects raw events (:8082), silences a worker (:8091) to populate the DLQ, then invokes the MCP AI Agent (:8084) to propose scaling &amp; replay.
              </div>
            </div>
            <ConfirmActionButton
              label={
                <>
                  <Bot size={13} /> {scenarioRunning === 'DLQ & AI Agent Recovery' ? 'Running...' : 'Run DLQ & AI Recovery'}
                </>
              }
              confirmLabel={
                workerToKill ? (
                  <>
                    <Bot size={13} /> Confirm DLQ + Kill ({workerToKill})?
                  </>
                ) : (
                  <>
                    <Bot size={13} /> Confirm DLQ &amp; AI Recovery?
                  </>
                )
              }
              className="btn btn-moss btn-sm"
              confirmClassName="btn btn-primary btn-sm"
              disabled={isBusy}
              title={
                workerToKill
                  ? `Inject 40 raw events, silence ${workerToKill}, and invoke MCP AI Agent`
                  : 'No active worker to silence; skipping Step 2 kill — inject 40 raw events and invoke MCP AI Agent'
              }
              onConfirm={() => runDlqAiScenario()}
            />
          </div>
        </div>
      </section>

      {/* Traffic Burst Generator */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Flame size={16} color="var(--citron-text)" /> Kafka Traffic Burst Generator (:8081)
            </div>
            <div className="card-desc">
              Publishes canonical <code className="mono">NormalizedTransitEvent</code> batches to{' '}
              <code className="mono">POST /api/v1/ingest/simulate-burst</code>.
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '10px 12px',
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="pill-row">
              {PRESET_BURST_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={eventCount === size}
                  className={`pill-btn mono ${eventCount === size ? 'active' : ''}`}
                  onClick={() => setEventCount(size)}
                >
                  {size}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={5000}
              className="input mono"
              style={{ width: 84 }}
              value={eventCount}
              onChange={(e) => setEventCount(Math.min(5000, Math.max(1, Number(e.target.value) || 1)))}
              aria-label="Custom burst event count"
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <select
              className="select"
              aria-label="Target burst source"
              value={targetSource}
              onChange={(e) => setTargetSource(e.target.value as TransitSource | 'ALL')}
            >
              <option value="ALL">All Systems</option>
              {availableSources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-primary"
              disabled={isBusy}
              onClick={() => void onSimulateBurst(eventCount, targetSource)}
            >
              <Send size={14} /> Send Burst
            </button>
          </div>
        </div>

        {lastBurst && (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className={`badge ${lastBurst.status === 'PUBLISHED' ? 'badge-moss' : 'badge-ochre'}`}>
                  {lastBurst.status}
                </span>
                <span className="mono" style={{ fontSize: 12.5 }}>
                  Published <strong>{lastBurst.publishedToKafka}</strong> / {lastBurst.requestedCount} to{' '}
                  <span style={{ color: 'var(--text-muted)' }}>{lastBurst.topic}</span>
                </span>
              </div>
              {lastBurst.sampleEvent && (
                <button type="button" className="btn btn-sm" onClick={() => setShowSampleJson((v) => !v)}>
                  {showSampleJson ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  {showSampleJson ? 'Hide Sample JSON' : 'Show Sample JSON'}
                </button>
              )}
            </div>
            {showSampleJson && lastBurst.sampleEvent && (
              <pre className="json-box" style={{ marginTop: 8 }}>
                {JSON.stringify(lastBurst.sampleEvent, null, 2)}
              </pre>
            )}
          </div>
        )}
      </section>

      {/* Chaos & Direct Pool Bypass + Low-Level Dev Injectors */}
      <section className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">
                <Skull size={16} color="var(--terracotta-text)" /> Chaos &amp; Direct Pool Controls (:8091)
              </div>
              <div className="card-desc">Bypass Worker Manager autoscaler or crash an active virtual worker</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select mono"
                style={{ flex: 1, minWidth: 150 }}
                value={workerToKill}
                onChange={(e) => setSelectedWorkerId(e.target.value)}
                disabled={activeWorkers.length === 0}
                aria-label="Select worker to kill"
              >
                {activeWorkers.length === 0 ? (
                  <option value="">No active workers</option>
                ) : (
                  activeWorkers.map((w) => (
                    <option key={w.workerId} value={w.workerId}>
                      {w.workerId} ({w.status})
                    </option>
                  ))
                )}
              </select>
              <ConfirmActionButton
                label={
                  <>
                    <Skull size={13} /> Kill Worker
                  </>
                }
                confirmLabel={
                  <>
                    <Skull size={13} /> Confirm Kill?
                  </>
                }
                className="btn btn-danger btn-sm"
                confirmClassName="btn btn-primary btn-sm"
                disabled={isBusy || !workerToKill}
                title={workerToKill ? `Stop heartbeats on ${workerToKill}` : 'No active worker available'}
                onConfirm={() => onKillWorker(workerToKill)}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 600 }}>Direct Pool:</span>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={directTarget <= 1 || isBusy}
                  onClick={() => setDirectTarget((v) => Math.max(1, v - 1))}
                  aria-label="Decrease direct pool target"
                >
                  <Minus size={12} />
                </button>
                <span className="mono" style={{ minWidth: 24, textAlign: 'center', fontWeight: 700, color: 'var(--citron-text)' }}>
                  {directTarget}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={directTarget >= 8 || isBusy}
                  onClick={() => setDirectTarget((v) => Math.min(8, v + 1))}
                  aria-label="Increase direct pool target"
                >
                  <Plus size={12} />
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={isBusy}
                onClick={() => void onScalePoolDirect(directTarget, 'Admin direct pool bypass scale')}
              >
                <Cpu size={13} /> Direct Scale (:8091)
              </button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">
                <Wrench size={16} color="var(--lichen)" /> Low-Level Dev Injectors (:8082 / :8091)
              </div>
              <div className="card-desc">Inject synthetic raw batches or standalone analytical jobs</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px auto', alignItems: 'center', gap: 8 }}>
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>:8082 Raw Batch:</span>
            <input
              type="number"
              min={1}
              max={1000}
              className="input mono"
              style={{ width: '100%' }}
              aria-label="Raw event batch count"
              value={devRawCount}
              onChange={(e) => setDevRawCount(Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
            />
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={isBusy}
              onClick={() => void onDevInjectRawEvents(devRawCount)}
            >
              Inject Raw Events
            </button>

            <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>:8091 Direct Job:</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <select
                className="select mono"
                aria-label="Direct test job source"
                value={devJobSource}
                onChange={(e) => handleDevJobSourceChange(e.target.value as TransitSource)}
                style={{ width: 92 }}
              >
                {availableSources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.id}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="input mono"
                style={{ width: 84 }}
                aria-label="Direct test job route ID"
                value={devRouteId}
                onChange={(e) => setDevRouteId(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={isBusy || devRouteId.trim() === ''}
              onClick={() => void onDevInjectJob(devRouteId.trim(), devJobSource)}
            >
              Run Test Job
            </button>
          </div>
        </div>
      </section>
    </>
  );
};
