import React, { useState } from 'react';
import { Cpu, RotateCcw, Skull, Sliders, Zap } from 'lucide-react';
import type {
  ClusterMetricSample,
  FailedJobDto,
  WorkerClusterStatusDto,
  WorkerPoolSnapshot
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
  workerPool: WorkerPoolSnapshot | null;
  failedJobs: FailedJobDto[];
  metricHistory: ClusterMetricSample[];
  onScaleCluster: (target: number, reason: string) => Promise<void>;
  onScalePoolDirect: (target: number, reason: string) => Promise<void>;
  onKillWorker: (workerId: string) => Promise<void>;
  onReplayFailedJobs: (jobIds: string[]) => Promise<void>;
  busyAction: string | null;
}

const TARGET_WORKER_PRESETS = [1, 2, 3, 4, 6, 8];

export const WorkerClusterView: React.FC<WorkerClusterViewProps> = ({
  cluster,
  workerPool,
  failedJobs,
  metricHistory,
  onScaleCluster,
  onScalePoolDirect,
  onKillWorker,
  onReplayFailedJobs,
  busyAction
}) => {
  const [targetWorkers, setTargetWorkers] = useState<number>(4);
  const [scaleReason, setScaleReason] = useState<string>('Operator capacity adjustment via CEBP dashboard');
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);

  const workers = cluster?.workers ?? [];
  const unReplayedJobs = failedJobs.filter((j) => !j.replayed);

  function toggleJobSelection(jobId: string) {
    setSelectedJobIds((prev) => (prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [...prev, jobId]));
  }

  return (
    <>
      {/* Cluster Metric Strip */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Active / Dead Workers</div>
          <div className="kpi-value">
            <span style={{ color: 'var(--moss-bright)' }}>{cluster?.activeWorkersCount ?? 0}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 18 }}> / </span>
            <span style={{ color: (cluster?.deadWorkersCount ?? 0) > 0 ? 'var(--terracotta)' : 'var(--text-muted)' }}>
              {cluster?.deadWorkersCount ?? 0}
            </span>
          </div>
          <div className="kpi-sub">
            Autoscaler:{' '}
            <span style={{ color: cluster?.autoScalingEnabled ? 'var(--moss-bright)' : 'var(--ochre)' }}>
              {cluster?.autoScalingEnabled ? 'ENABLED' : 'MANUAL'}
            </span>
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">Waiting Tasks Queue</div>
          <div className="kpi-value">{cluster?.waitingTasksCount ?? 0}</div>
          <div className="kpi-sub">
            Throughput <span className="mono">{(cluster?.throughputTasksPerSec ?? 0).toFixed(1)} jobs/s</span>
          </div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">Latency (p50 / p95 / p99)</div>
          <div className="kpi-value" style={{ fontSize: 21 }}>
            {Math.round(cluster?.p50ProcessingTimeMs ?? 0)} /{' '}
            <span style={{ color: 'var(--citron-bright)' }}>{Math.round(cluster?.p95ProcessingTimeMs ?? 0)}</span> /{' '}
            {Math.round(cluster?.p99ProcessingTimeMs ?? 0)}
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}> ms</span>
          </div>
          <div className="kpi-sub">Scale-up trigger when p95 &gt; 2500ms</div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">Completed / Failed Jobs</div>
          <div className="kpi-value">
            {formatNumber(cluster?.completedTasksTotal ?? 0)}
            <span style={{ color: 'var(--text-muted)', fontSize: 18 }}> / </span>
            <span style={{ color: (cluster?.failedTasksTotal ?? 0) > 0 ? 'var(--ochre)' : 'var(--text-secondary)' }}>
              {formatNumber(cluster?.failedTasksTotal ?? 0)}
            </span>
          </div>
          <div className="kpi-sub">
            <span className="mono">{unReplayedJobs.length}</span> awaiting DLQ replay
          </div>
        </div>
      </section>

      {/* Autoscaler Decision Banner */}
      <div
        className="card-elevated"
        style={{
          padding: '11px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Zap size={16} color="var(--citron)" />
          <div>
            <span style={{ fontSize: 11.5, textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600 }}>
              Last Autoscaler Decision:{' '}
            </span>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
              {cluster?.lastScalingDecision || 'No scaling events recorded yet'}
            </span>
          </div>
        </div>
        {workerPool && (
          <span className="badge badge-moss">
            Pool :8091 reports {Object.keys(workerPool.workers).length} virtual worker(s)
          </span>
        )}
      </div>

      {/* Charts Row */}
      <section className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Processing Latency Trend</div>
              <div className="card-desc">Sliding window p50, p95, and p99 latency vs 2500ms autoscaling threshold</div>
            </div>
          </div>
          <LatencyTrendChart samples={metricHistory} />
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Queue Depth &amp; Throughput</div>
              <div className="card-desc">Waiting tasks backlog overlaid with completed jobs per second</div>
            </div>
          </div>
          <QueueThroughputSpark samples={metricHistory} />
        </div>
      </section>

      {/* Dynamic Scaling Control Panel */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Sliders size={16} color="var(--citron)" /> Dynamic Virtual Worker Pool Scaling
            </div>
            <div className="card-desc">
              Scale via Worker Manager (<code className="mono">POST /api/v1/scaling/trigger</code>) or directly on the Virtual Worker Pool (<code className="mono">:8091</code>).
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 600 }}>Target Workers:</span>
            <div className="pill-row">
              {TARGET_WORKER_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pill-btn mono ${targetWorkers === n ? 'active' : ''}`}
                  onClick={() => setTargetWorkers(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={scaleReason}
            onChange={(e) => setScaleReason(e.target.value)}
            placeholder="Reason for scaling decision"
          />

          <button
            type="button"
            className="btn btn-primary"
            disabled={busyAction !== null}
            onClick={() => void onScaleCluster(targetWorkers, scaleReason)}
          >
            <Cpu size={14} /> Scale via Manager ({targetWorkers})
          </button>

          <button
            type="button"
            className="btn btn-moss"
            disabled={busyAction !== null}
            onClick={() => void onScalePoolDirect(targetWorkers, scaleReason)}
          >
            Scale Pool Direct (:8091)
          </button>
        </div>
      </section>

      {/* Worker Nodes Registry */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Registered Analysis Worker Nodes</div>
            <div className="card-desc">
              5-second Kafka heartbeats on <code className="mono">worker.telemetry</code>; HeartbeatWatchdog marks silent nodes DEAD after 15s.
            </div>
          </div>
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
                <th>Heartbeat Freshness (15s TTL)</th>
                <th>Fault Injection</th>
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
                    <td className="mono" style={{ fontSize: 12, color: w.currentJobId ? 'var(--citron-bright)' : 'var(--text-muted)' }}>
                      {w.currentJobId || 'idle'}
                    </td>
                    <td className="mono">{formatNumber(w.processedJobsCount)}</td>
                    <td className="mono" style={{ color: w.failedJobsCount > 0 ? 'var(--ochre)' : 'var(--text-secondary)' }}>
                      {w.failedJobsCount}
                    </td>
                    <td style={{ minWidth: 185 }}>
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
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={w.status === 'DEAD' || busyAction !== null}
                        onClick={() => void onKillWorker(w.workerId)}
                      >
                        <Skull size={13} /> Simulate Crash
                      </button>
                    </td>
                  </tr>
                );
              })}
              {workers.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No workers registered in cluster state.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Failed Jobs & DLQ */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Failed Analytical Jobs &amp; Dead-Letter Queue (DLQ)</div>
            <div className="card-desc">
              Jobs exceeding max retries (3 attempts) appear here and can be replayed to <code className="mono">analytics.jobs</code>.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={selectedJobIds.length === 0 || busyAction !== null}
              onClick={() => {
                void onReplayFailedJobs(selectedJobIds);
                setSelectedJobIds([]);
              }}
            >
              <RotateCcw size={13} /> Replay Selected ({selectedJobIds.length})
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={unReplayedJobs.length === 0 || busyAction !== null}
              onClick={() => {
                void onReplayFailedJobs(unReplayedJobs.map((j) => j.jobId));
                setSelectedJobIds([]);
              }}
            >
              <RotateCcw size={13} /> Replay All Pending ({unReplayedJobs.length})
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 34 }} />
                <th>Job ID</th>
                <th>Source / Route</th>
                <th>Job Type</th>
                <th>Attempts</th>
                <th>Last Worker</th>
                <th>Error</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {failedJobs.map((job) => (
                <tr key={job.jobId}>
                  <td>
                    <input
                      type="checkbox"
                      disabled={job.replayed}
                      checked={selectedJobIds.includes(job.jobId)}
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
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    {job.jobType}
                  </td>
                  <td className="mono">{job.attemptCount}/3</td>
                  <td className="mono">{job.lastWorkerId}</td>
                  <td style={{ maxWidth: 320, fontSize: 12, color: 'var(--text-secondary)' }}>{job.errorMessage}</td>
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
