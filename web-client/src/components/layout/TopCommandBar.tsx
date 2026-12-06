import React from 'react';
import { RefreshCw, Server, Sparkles } from 'lucide-react';
import type { DataMode, NavView, ServiceHealthMap } from '../../types/cebp';
import { formatTimeShort } from '../../utils/formatters';

interface TopCommandBarProps {
  activeView: NavView;
  mode: DataMode;
  onModeChange: (mode: DataMode) => void;
  pollIntervalMs: number;
  onPollIntervalChange: (ms: number) => void;
  onManualRefresh: () => void;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  serviceHealth: ServiceHealthMap;
}

const VIEW_HEADERS: Record<NavView, { title: string; subtitle: string }> = {
  overview: {
    title: 'Distributed Platform Command Overview',
    subtitle: 'End-to-end Kafka telemetry across TfNSW Sydney (Initial Scope), TfL, HSL & NYC MTA'
  },
  ingestion: {
    title: 'Transit Ingestion & Source Connectors',
    subtitle: 'Core Management Service (:8081) SSOT ingestion rates, live feeds & burst simulation'
  },
  workers: {
    title: 'Worker Manager & Dynamic Pool Telemetry',
    subtitle: 'Heartbeats, queue lag, latency percentiles, crash detection & DLQ replay (:8082 / :8091)'
  },
  analytics: {
    title: 'Public Transit Analytics & Live SSE',
    subtitle: 'Route delay rankings, headway bunching alerts & speed anomalies (:8083)'
  },
  agent: {
    title: 'Autonomous AI Agent & Remote MCP Center',
    subtitle: 'MCP SSE/JSON-RPC playground, autonomous investigation traces & proposal approvals (:8084)'
  }
};

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  activeView,
  mode,
  onModeChange,
  pollIntervalMs,
  onPollIntervalChange,
  onManualRefresh,
  isRefreshing,
  lastUpdatedAt,
  serviceHealth
}) => {
  const header = VIEW_HEADERS[activeView];
  const healthList = Object.values(serviceHealth);

  return (
    <header className="topbar">
      <div className="topbar-title-group">
        <h1 className="topbar-title">{header.title}</h1>
        <div className="topbar-subtitle">{header.subtitle}</div>
      </div>

      <div className="topbar-controls">
        <div className="health-strip" title="Microservice connectivity status">
          {healthList.map((svc) => (
            <span
              key={svc.key}
              className="health-pip"
              title={`${svc.label} (:${svc.port}) — ${svc.status}${svc.latencyMs !== null ? ` (${svc.latencyMs}ms)` : ''}`}
            >
              <span className={`dot ${svc.status} ${svc.status === 'online' ? 'pulse-dot' : ''}`} />
              <span>:{svc.port}</span>
            </span>
          ))}
        </div>

        <div className="segmented-control" role="group" aria-label="Data source mode">
          <button
            type="button"
            className={`segmented-btn ${mode === 'mock' ? 'active-mock' : ''}`}
            onClick={() => onModeChange('mock')}
          >
            <Sparkles size={13} />
            Mock Sim
          </button>
          <button
            type="button"
            className={`segmented-btn ${mode === 'live' ? 'active-live' : ''}`}
            onClick={() => onModeChange('live')}
          >
            <Server size={13} />
            Live Cluster
          </button>
        </div>

        <select
          className="select"
          aria-label="Polling cadence"
          value={pollIntervalMs}
          onChange={(e) => onPollIntervalChange(Number(e.target.value))}
          style={{ padding: '6px 9px', fontSize: 12 }}
        >
          <option value={3000}>Poll: 3s</option>
          <option value={5000}>Poll: 5s</option>
          <option value={10000}>Poll: 10s</option>
          <option value={0}>Poll: Paused</option>
        </select>

        <button type="button" className="btn btn-sm" onClick={onManualRefresh} disabled={isRefreshing}>
          <RefreshCw size={13} style={{ transform: isRefreshing ? 'rotate(180deg)' : undefined, transition: 'transform 0.3s' }} />
          Refresh
        </button>

        <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          {formatTimeShort(lastUpdatedAt)}
        </span>
      </div>
    </header>
  );
};
