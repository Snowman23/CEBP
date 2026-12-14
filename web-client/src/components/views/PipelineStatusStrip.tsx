import React from 'react';
import { ArrowRight } from 'lucide-react';
import type {
  NavView,
  ServiceHealthItem,
  ServiceHealthMap,
  SourceStatusDto,
  TransitOverviewDto,
  WorkerClusterStatusDto
} from '../../types/cebp';
import { formatNumber } from '../../utils/formatters';
import styles from './PipelineStatusStrip.module.css';

interface PipelineStatusStripProps {
  serviceHealth?: ServiceHealthMap;
  sources?: SourceStatusDto[];
  cluster?: WorkerClusterStatusDto | null;
  overview: TransitOverviewDto | null;
  routesCount: number;
  pendingProposalsCount?: number;
  onSelectView?: (view: NavView) => void;
}

function dotClass(status?: ServiceHealthItem['status']): string {
  if (status === 'online') return 'dot online';
  if (status === 'mock') return 'dot mock';
  if (status === 'checking') return 'dot checking';
  return 'dot offline';
}

export const PipelineStatusStrip: React.FC<PipelineStatusStripProps> = ({
  serviceHealth,
  sources = [],
  cluster,
  overview,
  routesCount,
  pendingProposalsCount,
  onSelectView
}) => {
  const enabledFeeds = sources.filter((s) => s.enabled).length;
  const totalIngested = sources.reduce((sum, s) => sum + (s.ingestedEventsCount || 0), 0);

  const coreStatus = serviceHealth?.core?.status;
  const wmStatus = serviceHealth?.workerManager?.status;
  const poolStatus = serviceHealth?.workerPool?.status;
  const resultsStatus = serviceHealth?.results?.status;
  const mcpStatus = serviceHealth?.mcpAgent?.status;

  const coreMetric =
    sources.length > 0
      ? `${enabledFeeds}/${sources.length} feeds · ${formatNumber(totalIngested)} evts`
      : coreStatus === 'checking'
        ? 'checking...'
        : coreStatus === 'offline'
          ? 'offline'
          : '—';

  const wmMetric = cluster
    ? `${formatNumber(cluster.waitingTasksCount)} queued`
    : wmStatus === 'checking'
      ? 'checking...'
      : wmStatus === 'offline'
        ? 'offline'
        : '—';

  const workersMetric = cluster
    ? `${cluster.activeWorkersCount} active${cluster.deadWorkersCount > 0 ? ` · ${cluster.deadWorkersCount} dead` : ''}`
    : poolStatus === 'checking'
      ? 'checking...'
      : poolStatus === 'offline'
        ? 'offline'
        : '—';

  const resultsMetric = overview
    ? `${overview.activeRoutesTracked} routes · ${formatNumber(overview.totalBatchesAnalyzed)} batches`
    : routesCount > 0
      ? `${routesCount} routes`
      : resultsStatus === 'checking'
        ? 'checking...'
        : resultsStatus === 'offline'
          ? 'offline'
          : '—';

  const mcpMetric =
    pendingProposalsCount !== undefined &&
    (pendingProposalsCount > 0 || mcpStatus === 'online' || mcpStatus === 'mock' || mcpStatus === undefined)
      ? `${pendingProposalsCount} pending`
      : mcpStatus === 'online' || mcpStatus === 'mock'
        ? 'online'
        : mcpStatus === 'checking'
          ? 'checking...'
          : mcpStatus === 'offline'
            ? 'offline'
            : '—';

  const stages: Array<{
    key: string;
    label: string;
    port: number;
    status?: ServiceHealthItem['status'];
    metric: string;
    view: NavView;
    topicAfter?: string;
  }> = [
    {
      key: 'core',
      label: 'Core',
      port: 8081,
      status: coreStatus,
      metric: coreMetric,
      view: 'ingestion',
      topicAfter: 'transit.events.raw'
    },
    {
      key: 'workerManager',
      label: 'Worker Mgr',
      port: 8082,
      status: wmStatus,
      metric: wmMetric,
      view: 'workers',
      topicAfter: 'analytics.jobs'
    },
    {
      key: 'workerPool',
      label: 'Workers',
      port: 8091,
      status: poolStatus,
      metric: workersMetric,
      view: 'workers',
      topicAfter: 'analytics.results'
    },
    {
      key: 'results',
      label: 'Results',
      port: 8083,
      status: resultsStatus,
      metric: resultsMetric,
      view: 'analytics',
      topicAfter: 'MCP / HTTP'
    },
    {
      key: 'mcpAgent',
      label: 'AI / MCP',
      port: 8084,
      status: mcpStatus,
      metric: mcpMetric,
      view: 'agent'
    }
  ];

  return (
    <section className={styles.strip} aria-label="Streaming pipeline status">
      <div className={styles.flow}>
        {stages.map((stage) => {
          const content = (
            <>
              <div className={styles.stageHead}>
                <span className={dotClass(stage.status)} />
                <span>{stage.label}</span>
                <span className={styles.port}>:{stage.port}</span>
              </div>
              <div className={styles.stageMetric}>{stage.metric}</div>
            </>
          );

          return (
            <React.Fragment key={stage.key}>
              {onSelectView ? (
                <button
                  type="button"
                  className={`${styles.stage} ${styles.stageBtn}`}
                  onClick={() => onSelectView(stage.view)}
                >
                  {content}
                </button>
              ) : (
                <div className={styles.stage}>{content}</div>
              )}

              {stage.topicAfter && (
                <div className={styles.connector} aria-hidden="true">
                  <ArrowRight size={12} />
                  <span className={styles.topic}>{stage.topicAfter}</span>
                  <ArrowRight size={12} />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
};
