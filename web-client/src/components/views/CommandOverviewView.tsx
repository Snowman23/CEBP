import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Cpu,
  Flame,
  Play,
  Skull,
  X,
  Zap
} from 'lucide-react';
import type {
  ActivityLogItem,
  NavView,
  OperationalProposalDto,
  ProposalStatus,
  RouteAnalyticsSummaryDto,
  SourceStatusDto,
  TransitOverviewDto,
  WorkerClusterStatusDto
} from '../../types/cebp';
import {
  formatNumber,
  formatRelativeAge,
  formatTimeShort,
  healthBadgeClass,
  proposalStatusBadgeClass
} from '../../utils/formatters';
import { SourceDelayBarChart } from '../charts/TelemetryCharts';

interface CommandOverviewViewProps {
  sources: SourceStatusDto[];
  cluster: WorkerClusterStatusDto | null;
  overview: TransitOverviewDto | null;
  routes: RouteAnalyticsSummaryDto[];
  proposals: OperationalProposalDto[];
  activityLog: ActivityLogItem[];
  onNavigate: (view: NavView) => void;
  onSimulateBurst: (count: number, sydneyOnly: boolean) => Promise<void>;
  onKillFirstActiveWorker: () => Promise<void>;
  onRunInvestigation: () => Promise<void>;
  onScaleCluster: (target: number, reason: string) => Promise<void>;
  onUpdateProposalStatus: (id: string, status: ProposalStatus) => Promise<void>;
  busyAction: string | null;
}

export const CommandOverviewView: React.FC<CommandOverviewViewProps> = ({
  sources,
  cluster,
  overview,
  routes,
  proposals,
  activityLog,
  onNavigate,
  onSimulateBurst,
  onKillFirstActiveWorker,
  onRunInvestigation,
  onScaleCluster,
  onUpdateProposalStatus,
  busyAction
}) => {
  const totalIngested = sources.reduce((acc, s) => acc + s.ingestedEventsCount, 0);
  const enabledSourcesCount = sources.filter((s) => s.enabled).length;
  const pendingProposals = proposals.filter((p) => p.status === 'PENDING');
  const topDelayedRoutes = [...routes]
    .sort((a, b) => b.averageDelaySeconds - a.averageDelaySeconds)
    .slice(0, 5);

  const pipelineNodes: Array<{
    step: string;
    name: string;
    metric: string;
    topic: string;
    target: NavView;
  }> = [
    {
      step: '01 · SOURCES',
      name: 'External Transit Feeds',
      metric: `${enabledSourcesCount}/${sources.length} Feeds Active`,
      topic: 'TfNSW · TfL · HSL · MTA',
      target: 'ingestion'
    },
    {
      step: '02 · :8081 SSOT',
      name: 'Core Management',
      metric: `${formatNumber(totalIngested)} Ingested`,
      topic: '-> transit.events.raw',
      target: 'ingestion'
    },
    {
      step: '03 · :8082 MGR',
      name: 'Worker Manager',
      metric: `${cluster?.waitingTasksCount ?? 0} Queued Tasks`,
      topic: '-> analytics.jobs',
      target: 'workers'
    },
    {
      step: '04 · :8091 POOL',
      name: 'Analysis Workers',
      metric: `${cluster?.activeWorkersCount ?? 0} Active / ${cluster?.deadWorkersCount ?? 0} Dead`,
      topic: '-> worker.telemetry',
      target: 'workers'
    },
    {
      step: '05 · :8083 READ',
      name: 'Analytics Results',
      metric: `${overview?.activeRoutesTracked ?? routes.length} Routes Tracked`,
      topic: '<- analytics.results',
      target: 'analytics'
    },
    {
      step: '06 · :8084 MCP',
      name: 'AI Ops & Remote MCP',
      metric: `${pendingProposals.length} Pending Proposals`,
      topic: '/mcp/sse JSON-RPC',
      target: 'agent'
    }
  ];

  return (
    <>
      {/* Interactive 6-Component Pipeline Topology */}
      <section className="card">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <div className="card-title">Distributed 6-Component Event Architecture</div>
            <div className="card-desc">
              Click any pipeline stage to inspect controls, Kafka topic throughput, or projections.
            </div>
          </div>
          <span className="badge badge-moss">SSOT: core_db (:8081 only)</span>
        </div>

        <div className="pipeline-strip">
          {pipelineNodes.map((node) => (
            <button
              key={node.step}
              type="button"
              className="pipeline-node"
              onClick={() => onNavigate(node.target)}
            >
              <div className="pipeline-step">{node.step}</div>
              <div className="pipeline-name">{node.name}</div>
              <div className="pipeline-metric">{node.metric}</div>
              <div className="pipeline-topic">{node.topic}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Executive KPI Cards */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Events Analyzed</span>
            <Zap size={14} color="var(--moss)" />
          </div>
          <div className="kpi-value">{formatNumber(overview?.totalEventsAnalyzed ?? 0)}</div>
          <div className="kpi-sub">
            Across <span className="mono">{formatNumber(overview?.totalBatchesAnalyzed ?? 0)}</span> analytical batches
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">
            <span>Cluster Health &amp; Lag</span>
            <Cpu size={14} color="var(--citron)" />
          </div>
          <div className="kpi-value">
            {cluster?.activeWorkersCount ?? 0} <span style={{ fontSize: 15, color: 'var(--text-secondary)' }}>active</span>
          </div>
          <div className="kpi-sub">
            <span className="mono">{cluster?.waitingTasksCount ?? 0}</span> waiting · p95{' '}
            <span className="mono">{Math.round(cluster?.p95ProcessingTimeMs ?? 0)}ms</span>
          </div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">
            <span>Network Punctuality</span>
            <AlertTriangle size={14} color="var(--chartreuse)" />
          </div>
          <div className="kpi-value">{(overview?.globalOnTimePercentage ?? 0).toFixed(1)}%</div>
          <div className="kpi-sub">
            Global avg delay <span className="mono">{(overview?.globalAverageDelaySeconds ?? 0).toFixed(1)}s</span>
          </div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">
            <span>AI Proposals &amp; Alerts</span>
            <Bot size={14} color="var(--ochre)" />
          </div>
          <div className="kpi-value">{pendingProposals.length}</div>
          <div className="kpi-sub">
            Pending review · <span className="mono">{overview?.activeHighSeverityAnomalies ?? 0}</span> HIGH/CRIT alerts
          </div>
        </div>
      </section>

      {/* Live Demo Playbook Strip */}
      <section className="card-elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
        <div>
          <div className="card-title" style={{ fontSize: 14 }}>
            <Play size={15} color="var(--citron)" /> Live Lab Demo Quick-Actions
          </div>
          <div className="card-desc">
            Trigger an end-to-end distributed scenario: ingest Sydney burst → crash a worker → run MCP agent → scale pool.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busyAction !== null}
            onClick={() => void onSimulateBurst(100, true)}
          >
            <Flame size={14} /> 1. Sydney Burst (100)
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busyAction !== null}
            onClick={() => void onKillFirstActiveWorker()}
          >
            <Skull size={14} /> 2. Kill Active Worker
          </button>
          <button
            type="button"
            className="btn btn-moss btn-sm"
            disabled={busyAction !== null}
            onClick={() => void onRunInvestigation()}
          >
            <Bot size={14} /> 3. Run AI Investigation
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busyAction !== null}
            onClick={() => void onScaleCluster(4, 'Demo scale-up to 4 virtual workers')}
          >
            <Cpu size={14} /> 4. Scale to 4 Workers
          </button>
        </div>
      </section>

      {/* 2-Column Main Summary */}
      <div className="grid-aside">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="card">
            <div className="card-header">
              <div>
                <div className="card-title">Average Delay by Transit Feed</div>
                <div className="card-desc">TfNSW Sydney Initial Scope benchmarked against TfL, HSL, and MTA</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate('analytics')}>
                Full Analytics <ArrowRight size={13} />
              </button>
            </div>
            <SourceDelayBarChart averageDelayBySource={overview?.averageDelayBySource ?? {}} />
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <div className="card-title">Highest Delay Routes Leaderboard</div>
                <div className="card-desc">Top 5 routes requiring operational attention</div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Route</th>
                    <th>Source</th>
                    <th>Avg Delay</th>
                    <th>On-Time</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {topDelayedRoutes.map((route) => (
                    <tr key={`${route.source}:${route.routeId}`}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{route.routeId}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{route.routeName}</div>
                      </td>
                      <td>
                        <span className="badge">{route.source}</span>
                      </td>
                      <td className="mono">{route.averageDelaySeconds.toFixed(1)}s</td>
                      <td className="mono">{route.onTimePercentage.toFixed(1)}%</td>
                      <td>
                        <span className={healthBadgeClass(route.healthStatus)}>{route.healthStatus}</span>
                      </td>
                    </tr>
                  ))}
                  {topDelayedRoutes.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                        No route summaries available yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="card">
            <div className="card-header">
              <div>
                <div className="card-title">AI Operational Proposals</div>
                <div className="card-desc">Submitted via Remote MCP tools; human-in-the-loop approval</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate('agent')}>
                MCP Center <ArrowRight size={13} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {proposals.slice(0, 3).map((p) => (
                <div
                  key={p.proposalId}
                  style={{
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: 12
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <span className={proposalStatusBadgeClass(p.status)}>{p.status}</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {p.proposalType} · {formatRelativeAge(p.createdAt)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{p.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>{p.reason}</div>
                  {p.status === 'PENDING' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-moss btn-sm"
                        disabled={busyAction !== null}
                        onClick={() => void onUpdateProposalStatus(p.proposalId, 'APPROVED')}
                      >
                        <Check size={13} /> Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={busyAction !== null}
                        onClick={() => void onUpdateProposalStatus(p.proposalId, 'REJECTED')}
                      >
                        <X size={13} /> Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {proposals.length === 0 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  No proposals yet. Run an autonomous AI investigation to generate recommendations.
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header" style={{ marginBottom: 10 }}>
              <div>
                <div className="card-title">Control Room Activity Stream</div>
                <div className="card-desc">Recent operator actions, bursts &amp; state transitions</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 270, overflowY: 'auto' }}>
              {activityLog.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 9,
                    padding: '7px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5
                  }}
                >
                  <span
                    className="dot"
                    style={{
                      marginTop: 5,
                      background:
                        item.tone === 'terracotta'
                          ? 'var(--terracotta)'
                          : item.tone === 'ochre'
                            ? 'var(--ochre)'
                            : item.tone === 'moss'
                              ? 'var(--moss)'
                              : 'var(--citron)'
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.component}</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {formatTimeShort(item.timestamp)}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{item.message}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
};
