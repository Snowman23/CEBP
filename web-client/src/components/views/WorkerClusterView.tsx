import React, { useState } from 'react';
import { Cpu, Minus, Plus, RotateCcw, Skull } from 'lucide-react';
import type {
  ClusterMetricSample,
  FailedJobDto,
  WorkerClusterStatusDto
} from '../../types/cebp';
import {
  formatNumber,
  formatRelativeAge,
  secondsSince,
  workerStatusBadgeClass
} from '../../utils/formatters';
import { LatencyTrendChart, QueueThroughputSpark } from '../charts/TelemetryCharts';

interface WorkerClusterViewProps {
  cluster: WorkerClusterStatusDto | null;
  failedJobs: FailedJobDto[];
  metricHistory: ClusterMetricSample[];
  isAdmin: boolean;
  onScaleCluster: (target: number, reason: string) => Promise<void>;
  onScalePoolDirect: (target: number, reason: string) => Promise<void>;
  onKillWorker: (workerId: string) => Promise<void>;
  onReplayFailedJobs: (jobIds: string[]) => Promise<void>;
  busyAction: string | null;
}

export const WorkerClusterView: React.FC<WorkerClusterViewProps> = ({
  cluster,
  failedJobs,
  metricHistory,
  isAdmin,
  onScaleCluster,
  onScalePoolDirect,
  onKillWorker,
  onReplayFailedJobs,
  busyAction
}) => {
  const [targetWorkers, setTargetWorkers] = useState<number>(4);
  const [scaleReason, setScaleReason] = useState<string>('Operator capacity adjustment');
  const [chartTab, setChartTab] = useState<'latency' | 'queue'>('latency');
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);

  const workers = cluster?.workers ?? [];
  const unReplayedJobs = failedJobs.filter((j) => !j.replayed);
  const uniqueUnReplayedJobIds = Array.from(new Set(unReplayedJobs.map((j) => j.jobId)));
  const uniqueSelectedJobIds = Array.from(
    new Set(selectedJobIds.filter((id) => uniqueUnReplayedJobIds.includes(id)))
  );

  function toggleJobSelection(jobId: string) {
    setSelectedJobIds((prev) =>
      prev.includes(jobId) ? prev.filter((id) => id !== jobId) : Array.from(new Set([...prev, jobId]))
    );
  }

  return (
    <>
      {/* 4 Singular Cluster KPIs */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Active / Dead Workers</div>
          <div className="kpi-value">
            <span style={{ color: 'var(--moss-text)' }}>{cluster?.activeWorkersCount ?? 0}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 17 }}> / </span>
            <span style={{ color: (cluster?.deadWorkersCount ?? 0) > 0 ? 'var(--terracotta-text)' : 'var(--text-muted)' }}>
              {cluster?.deadWorkersCount ?? 0}
            </span>
          </div>
          <div className="kpi-sub">
            Autoscaler: <span className="mono">{cluster?.autoScalingEnabled ? 'ENABLED' : 'MANUAL'}</span>
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">Waiting Queue</div>
          <div className="kpi-value" style={{ color: 'var(--citron-text)' }}>
            {cluster?.waitingTasksCount ?? 0}
          </div>
          <div className="kpi-sub">
            <span className="mono">{formatNumber(cluster?.completedTasksTotal ?? 0)}</span> completed total
          </div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">p95 Latency</div>
          <div className="kpi-value">
            {Math.round(cluster?.p95ProcessingTimeMs ?? 0)}
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}> ms</span>
          </div>
          <div className="kpi-sub">
            p50 {Math.round(cluster?.p50ProcessingTimeMs ?? 0)}ms · p99 {Math.round(cluster?.p99ProcessingTimeMs ?? 0)}ms
          </div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">Throughput</div>
          <div className="kpi-value">{(cluster?.throughputTasksPerSec ?? 0).toFixed(1)}/s</div>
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
              <Cpu size={13} /> Scale Cluster ({targetWorkers})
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
      </section>

      {/* Single Tabbed Telemetry Chart */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Cluster Telemetry</div>
          <div className="subtabs">
            <button
              type="button"
              className={`subtab-btn ${chartTab === 'latency' ? 'active' : ''}`}
              onClick={() => setChartTab('latency')}
            >
              Latency (p50 / p95 / p99)
            </button>
            <button
              type="button"
              className={`subtab-btn ${chartTab === 'queue' ? 'active' : ''}`}
              onClick={() => setChartTab('queue')}
            >
              Queue &amp; Throughput
            </button>
          </div>
        </div>
        {chartTab === 'latency' ? (
          <LatencyTrendChart samples={metricHistory} />
        ) : (
          <QueueThroughputSpark samples={metricHistory} />
        )}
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
              {workers.map((w) => {
                const ageSec = secondsSince(w.lastHeartbeatAt);
                const freshnessPct = w.status === 'DEAD' ? 0 : Math.max(0, Math.min(100, 100 - (ageSec / 15) * 100));
                const barColor =
                  w.status === 'DEAD'
                    ? 'var(--terracotta)'
                    : ageSec > 10
                      ? 'var(--ochre)'
                      : 'var(--moss)';

                return (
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
                    <td style={{ minWidth: 170 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                        <span className="mono">{formatRelativeAge(w.lastHeartbeatAt)}</span>
                        <span className="mono" style={{ color: 'var(--text-muted)' }}>
                          {w.status === 'DEAD' ? 'TIMEOUT' : `${Math.round(freshnessPct)}%`}
                        </span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${freshnessPct}%`, background: barColor }} />
                      </div>
                    </td>
                    {isAdmin && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={w.status === 'DEAD' || busyAction !== null}
                          onClick={() => void onKillWorker(w.workerId)}
                        >
                          <Skull size={13} /> Kill
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {workers.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No workers registered.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dead-Letter Queue */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Dead-Letter Queue (DLQ)</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={uniqueSelectedJobIds.length === 0 || busyAction !== null}
              onClick={() => {
                void onReplayFailedJobs(Array.from(new Set(uniqueSelectedJobIds)));
                setSelectedJobIds([]);
              }}
            >
              <RotateCcw size={13} /> Replay Selected ({uniqueSelectedJobIds.length})
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={uniqueUnReplayedJobIds.length === 0 || busyAction !== null}
              onClick={() => {
                void onReplayFailedJobs(Array.from(new Set(uniqueUnReplayedJobIds)));
                setSelectedJobIds([]);
              }}
            >
              <RotateCcw size={13} /> Replay All ({uniqueUnReplayedJobIds.length})
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Job ID</th>
                <th>Route</th>
                <th>Attempts</th>
                <th>Error</th>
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
                  <td className="mono">{job.attemptCount}/3</td>
                  <td style={{ maxWidth: 340, fontSize: 12, color: 'var(--text-secondary)' }}>{job.errorMessage}</td>
                  <td>
                    {job.replayed ? (
                      <span className="badge badge-moss">REPLAYED</span>
                    ) : (
                      <span className="badge badge-ochre">IN DLQ</span>
                    )}
                  </td>
                </tr>
              ))}
              {failedJobs.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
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
