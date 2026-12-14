import React, { useEffect, useRef, useState } from 'react';
import { Cpu, Minus, Plus, RotateCcw, Skull } from 'lucide-react';
import { useClockTick } from '../../hooks/useClockTick';
import type {
  ClusterMetricSample,
  FailedJobDto,
  WorkerClusterStatusDto,
  WorkerStatus
} from '../../types/cebp';
import {
  formatNumber,
  formatRelativeAge,
  safeFixed,
  secondsSince,
  workerStatusBadgeClass
} from '../../utils/formatters';
import { LatencyTrendChart, QueueThroughputSpark } from '../charts/TelemetryCharts';
import { ConfirmActionButton } from '../common/ConfirmActionButton';
import { RelativeAge } from '../common/RelativeAge';

interface WorkerClusterViewProps {
  cluster: WorkerClusterStatusDto | null;
  failedJobs: FailedJobDto[];
  metricHistory: ClusterMetricSample[];
  isAdmin: boolean;
  isOffline?: boolean;
  isLoading?: boolean;
  nowMs?: number;
  onScaleCluster: (target: number, reason: string) => Promise<boolean | void>;
  onToggleAutoscaler?: (enabled: boolean) => Promise<boolean | void>;
  onScalePoolDirect: (target: number, reason: string) => Promise<boolean | void>;
  onKillWorker: (workerId: string) => Promise<boolean | void>;
  onReplayFailedJobs: (jobIds: string[]) => Promise<boolean | void>;
  busyAction: string | null;
}

interface HeartbeatFreshnessCellProps {
  status: WorkerStatus;
  lastHeartbeatAt: string | null;
  nowMs?: number;
}

const HeartbeatFreshnessCell: React.FC<HeartbeatFreshnessCellProps> = ({
  status,
  lastHeartbeatAt,
  nowMs
}) => {
  const isStaticState = status === 'DEAD' || status === 'DRAINING';
  const tickedNow = useClockTick(!isStaticState && nowMs === undefined, 1000);
  const effectiveNow = nowMs ?? tickedNow;
  const ageSec = secondsSince(lastHeartbeatAt, effectiveNow);
  const freshnessPct =
    status === 'DEAD'
      ? 0
      : status === 'DRAINING'
        ? 100
        : Math.max(0, Math.min(100, 100 - (ageSec / 15) * 100));
  const barColor =
    status === 'DEAD'
      ? 'var(--terracotta)'
      : status === 'DRAINING' || ageSec > 10
        ? 'var(--ochre)'
        : 'var(--moss)';
  const statusLabel =
    status === 'DEAD'
      ? 'TIMEOUT'
      : status === 'DRAINING'
        ? 'DRAINING'
        : `${Math.round(freshnessPct)}%`;

  return (
    <td style={{ minWidth: 170 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
        <span className="mono">{formatRelativeAge(lastHeartbeatAt, effectiveNow)}</span>
        <span
          className="mono"
          style={{ color: status === 'DRAINING' ? 'var(--ochre-text)' : 'var(--text-muted)' }}
        >
          {statusLabel}
        </span>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${freshnessPct}%`, background: barColor }} />
      </div>
    </td>
  );
};

export const WorkerClusterView: React.FC<WorkerClusterViewProps> = ({
  cluster,
  failedJobs,
  metricHistory,
  isAdmin,
  isOffline = false,
  isLoading = false,
  nowMs,
  onScaleCluster,
  onToggleAutoscaler,
  onScalePoolDirect,
  onKillWorker,
  onReplayFailedJobs,
  busyAction
}) => {
  const [targetWorkers, setTargetWorkers] = useState<number>(4);
  const [scaleReason, setScaleReason] = useState<string>('Operator capacity adjustment');
  const [chartTab, setChartTab] = useState<'latency' | 'queue'>('latency');
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const targetSyncedRef = useRef<boolean>(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!targetSyncedRef.current && cluster) {
      const clamped = Math.max(1, Math.min(8, Math.round(cluster.activeWorkersCount || 1)));
      setTargetWorkers(clamped);
      targetSyncedRef.current = true;
    }
  }, [cluster]);

  const connectingEmpty = isLoading && !cluster;
  const offlineEmpty = isOffline && !isLoading && !cluster;
  const kpiMuted = connectingEmpty || offlineEmpty;
  const workers = cluster?.workers ?? [];
  const unReplayedJobs = failedJobs.filter((j) => !j.replayed);
  const uniqueUnReplayedJobIds = Array.from(new Set(unReplayedJobs.map((j) => j.jobId)));
  const uniqueSelectedJobIds = Array.from(
    new Set(selectedJobIds.filter((id) => uniqueUnReplayedJobIds.includes(id)))
  );
  const allUnReplayedSelected =
    uniqueUnReplayedJobIds.length > 0 && uniqueSelectedJobIds.length === uniqueUnReplayedJobIds.length;
  const someUnReplayedSelected = uniqueSelectedJobIds.length > 0 && !allUnReplayedSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someUnReplayedSelected;
    }
  }, [someUnReplayedSelected]);

  function toggleJobSelection(jobId: string) {
    setSelectedJobIds((prev) =>
      prev.includes(jobId) ? prev.filter((id) => id !== jobId) : Array.from(new Set([...prev, jobId]))
    );
  }

  async function handleReplay(jobIds: string[]) {
    const uniqueIds = Array.from(new Set(jobIds));
    if (uniqueIds.length === 0) return;
    const succeeded = await onReplayFailedJobs(uniqueIds);
    if (succeeded === true) {
      setSelectedJobIds([]);
    }
  }

  return (
    <>
      {/* 4 Singular Cluster KPIs */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Active / Dead Workers</div>
          <div className="kpi-value" style={{ color: kpiMuted ? 'var(--text-muted)' : undefined }}>
            {connectingEmpty ? (
              '…'
            ) : offlineEmpty ? (
              '—'
            ) : (
              <>
                <span style={{ color: 'var(--moss-text)' }}>{cluster?.activeWorkersCount ?? 0}</span>
                <span style={{ color: 'var(--text-muted)', fontSize: 17 }}> / </span>
                <span style={{ color: (cluster?.deadWorkersCount ?? 0) > 0 ? 'var(--terracotta-text)' : 'var(--text-muted)' }}>
                  {cluster?.deadWorkersCount ?? 0}
                </span>
              </>
            )}
          </div>
          <div className="kpi-sub">
            {connectingEmpty ? (
              'Connecting to :8082…'
            ) : offlineEmpty ? (
              'Worker Manager (:8082) offline'
            ) : (
              <>
                Autoscaler: <span className="mono">{cluster?.autoScalingEnabled ? 'ENABLED' : 'MANUAL'}</span>
                {onToggleAutoscaler && cluster && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginLeft: 8, padding: '1px 7px', fontSize: 11 }}
                    disabled={busyAction !== null}
                    onClick={() => void onToggleAutoscaler(!cluster.autoScalingEnabled)}
                  >
                    {cluster.autoScalingEnabled ? 'Pause' : 'Enable'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">Waiting Queue</div>
          <div
            className="kpi-value"
            style={{ color: kpiMuted ? 'var(--text-muted)' : 'var(--citron-text)' }}
          >
            {connectingEmpty ? '…' : offlineEmpty ? '—' : (cluster?.waitingTasksCount ?? 0)}
          </div>
          <div className="kpi-sub">
            {connectingEmpty ? (
              'Connecting to :8082…'
            ) : offlineEmpty ? (
              'Awaiting live cluster telemetry'
            ) : (
              <>
                <span className="mono">{formatNumber(cluster?.completedTasksTotal ?? 0)}</span> completed total
              </>
            )}
          </div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">p95 Latency</div>
          <div className="kpi-value" style={{ color: kpiMuted ? 'var(--text-muted)' : undefined }}>
            {connectingEmpty ? (
              '…'
            ) : offlineEmpty ? (
              '—'
            ) : (
              <>
                {Math.round(cluster?.p95ProcessingTimeMs ?? 0)}
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}> ms</span>
              </>
            )}
          </div>
          <div className="kpi-sub">
            {connectingEmpty
              ? 'Connecting to :8082…'
              : offlineEmpty
                ? 'p50 — · p99 —'
                : `p50 ${Math.round(cluster?.p50ProcessingTimeMs ?? 0)}ms · p99 ${Math.round(cluster?.p99ProcessingTimeMs ?? 0)}ms`}
          </div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">Throughput</div>
          <div className="kpi-value" style={{ color: kpiMuted ? 'var(--text-muted)' : undefined }}>
            {connectingEmpty ? '…' : offlineEmpty ? '—' : `${safeFixed(cluster?.throughputTasksPerSec, 1, '0.0')}/s`}
          </div>
          <div className="kpi-sub">
            <span className="mono">{uniqueUnReplayedJobIds.length}</span> job(s) in DLQ
          </div>
        </div>
      </section>

      {/* Compact Scaling Bar */}
      <section className="card" style={{ padding: '13px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>Target Pool:</span>
            <button
              type="button"
              className="icon-btn"
              disabled={targetWorkers <= 1 || busyAction !== null}
              onClick={() => setTargetWorkers((v) => Math.max(1, v - 1))}
              aria-label="Decrease target workers"
            >
              <Minus size={13} />
            </button>
            <span className="mono" style={{ minWidth: 26, textAlign: 'center', fontSize: 16, fontWeight: 700, color: 'var(--citron-text)' }}>
              {targetWorkers}
            </span>
            <button
              type="button"
              className="icon-btn"
              disabled={targetWorkers >= 8 || busyAction !== null}
              onClick={() => setTargetWorkers((v) => Math.min(8, v + 1))}
              aria-label="Increase target workers"
            >
              <Plus size={13} />
            </button>
          </div>

          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            value={scaleReason}
            onChange={(e) => setScaleReason(e.target.value)}
            placeholder="Reason for scaling"
          />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busyAction !== null}
              onClick={() => void onScaleCluster(targetWorkers, scaleReason)}
            >
              <Cpu size={13} /> {busyAction === 'Scale Cluster' ? 'Scaling...' : `Scale Cluster (${targetWorkers})`}
            </button>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyAction !== null}
                onClick={() => void onScalePoolDirect(targetWorkers, scaleReason)}
              >
                Direct :8091
              </button>
            )}
          </div>
        </div>
        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 8 }}>
          Decision: {cluster?.lastScalingDecision || 'No scaling events recorded yet'}
        </div>
        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
          Scale up: waiting &gt; active×10 or p95 &gt; 2500ms · Scale down: idle &ge; 60s
        </div>
      </section>

      {/* Single Tabbed Telemetry Chart */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Cluster Telemetry</div>
          <div className="subtabs" role="tablist" aria-label="Cluster telemetry chart">
            <button
              type="button"
              role="tab"
              id="telemetry-tab-latency"
              aria-selected={chartTab === 'latency'}
              aria-controls="telemetry-chart-panel"
              className={`subtab-btn ${chartTab === 'latency' ? 'active' : ''}`}
              onClick={() => setChartTab('latency')}
            >
              Latency (p50 / p95 / p99)
            </button>
            <button
              type="button"
              role="tab"
              id="telemetry-tab-queue"
              aria-selected={chartTab === 'queue'}
              aria-controls="telemetry-chart-panel"
              className={`subtab-btn ${chartTab === 'queue' ? 'active' : ''}`}
              onClick={() => setChartTab('queue')}
            >
              Queue &amp; Throughput
            </button>
          </div>
        </div>
        <div
          id="telemetry-chart-panel"
          role="tabpanel"
          aria-labelledby={chartTab === 'latency' ? 'telemetry-tab-latency' : 'telemetry-tab-queue'}
        >
          {chartTab === 'latency' ? (
            <LatencyTrendChart samples={metricHistory} />
          ) : (
            <QueueThroughputSpark samples={metricHistory} />
          )}
        </div>
      </section>

      {/* Worker Nodes Registry */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Registered Analysis Workers (15s Heartbeat Watchdog)</div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Worker ID</th>
                <th>Status</th>
                <th>Current Job</th>
                <th>Processed</th>
                <th>Failed</th>
                <th>Heartbeat Freshness</th>
                {isAdmin && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {workers.map((w) => (
                <tr key={w.workerId}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {w.workerId}
                  </td>
                  <td>
                    <span className={workerStatusBadgeClass(w.status)}>{w.status}</span>
                  </td>
                  <td className="mono" style={{ fontSize: 12, color: w.currentJobId ? 'var(--citron-text)' : 'var(--text-muted)' }}>
                    {w.currentJobId || 'idle'}
                  </td>
                  <td className="mono">{formatNumber(w.processedJobsCount)}</td>
                  <td
                    className="mono"
                    style={{
                      color: w.failedJobsCount > 0 ? 'var(--terracotta-text)' : 'var(--text-muted)',
                      fontWeight: w.failedJobsCount > 0 ? 600 : 400
                    }}
                  >
                    {formatNumber(w.failedJobsCount)}
                  </td>
                  <HeartbeatFreshnessCell
                    status={w.status}
                    lastHeartbeatAt={w.lastHeartbeatAt}
                    nowMs={nowMs}
                  />
                  {isAdmin && (
                    <td>
                      <ConfirmActionButton
                        label={
                          <>
                            <Skull size={13} /> Kill
                          </>
                        }
                        confirmLabel="Confirm Kill?"
                        className="btn btn-danger btn-sm"
                        confirmClassName="btn btn-primary btn-sm"
                        disabled={w.status === 'DEAD' || busyAction !== null}
                        ariaLabel={`Kill worker ${w.workerId}`}
                        confirmAriaLabel={`Confirm kill worker ${w.workerId}`}
                        onConfirm={() => onKillWorker(w.workerId)}
                      />
                    </td>
                  )}
                </tr>
              ))}
              {workers.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    {isLoading
                      ? 'Connecting to Worker Manager (:8082)...'
                      : isOffline
                        ? 'Worker Manager (:8082) is offline — unable to list registered workers.'
                        : 'No workers registered.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Failed Jobs & Dead-Letter Queue */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Failed Jobs &amp; Dead-Letter Queue (DLQ)</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={uniqueSelectedJobIds.length === 0 || busyAction !== null}
              onClick={() => void handleReplay(uniqueSelectedJobIds)}
            >
              <RotateCcw size={13} /> Replay Selected ({uniqueSelectedJobIds.length})
            </button>
            <ConfirmActionButton
              label={
                <>
                  <RotateCcw size={13} /> Replay All ({uniqueUnReplayedJobIds.length})
                </>
              }
              confirmLabel={`Confirm Replay (${uniqueUnReplayedJobIds.length})?`}
              className="btn btn-primary btn-sm"
              confirmClassName="btn btn-moss btn-sm"
              disabled={uniqueUnReplayedJobIds.length === 0 || busyAction !== null}
              ariaLabel={`Replay all ${uniqueUnReplayedJobIds.length} failed jobs`}
              onConfirm={() => handleReplay(uniqueUnReplayedJobIds)}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    disabled={uniqueUnReplayedJobIds.length === 0}
                    checked={allUnReplayedSelected}
                    onChange={() =>
                      setSelectedJobIds(allUnReplayedSelected ? [] : [...uniqueUnReplayedJobIds])
                    }
                    aria-label="Select all un-replayed DLQ jobs"
                  />
                </th>
                <th>Job ID</th>
                <th>Route</th>
                <th>Worker</th>
                <th>Attempts</th>
                <th>Error</th>
                <th>Failed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {failedJobs.map((job) => (
                <tr key={`${job.jobId}-${job.attemptCount}-${job.failedAt}`}>
                  <td>
                    <input
                      type="checkbox"
                      disabled={job.replayed}
                      checked={uniqueSelectedJobIds.includes(job.jobId)}
                      onChange={() => toggleJobSelection(job.jobId)}
                      aria-label={`Select ${job.jobId}`}
                    />
                  </td>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {job.jobId}
                  </td>
                  <td>
                    <span className="badge">{job.source}</span>{' '}
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {job.routeId}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                    {job.lastWorkerId || '—'}
                  </td>
                  <td className="mono">{job.attemptCount}x</td>
                  <td style={{ maxWidth: 340, fontSize: 12, color: 'var(--text-secondary)' }}>{job.errorMessage}</td>
                  <td className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    <RelativeAge iso={job.failedAt} nowMs={nowMs} />
                  </td>
                  <td>
                    {!job.replayed ? (
                      <span className="badge badge-ochre">IN DLQ</span>
                    ) : job.attemptCount < 3 ? (
                      <span className="badge badge-citron">AUTO-RETRIED</span>
                    ) : (
                      <span className="badge badge-moss">REPLAYED</span>
                    )}
                  </td>
                </tr>
              ))}
              {failedJobs.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No failed jobs in the Dead-Letter Queue.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
};
