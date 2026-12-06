import React from 'react';
import { Moon, Pause, Play, RefreshCw, Server, Sparkles, Sun } from 'lucide-react';
import type { DataMode, NavView, ThemeMode } from '../../types/cebp';
import { formatTimeShort } from '../../utils/formatters';

interface TopCommandBarProps {
  activeView: NavView;
  mode: DataMode;
  onModeChange: (mode: DataMode) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  pollIntervalMs: number;
  onTogglePolling: () => void;
  onManualRefresh: () => void;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
}

const VIEW_TITLES: Record<NavView, string> = {
  analytics: 'Transit Analytics',
  ingestion: 'Ingestion & Feeds',
  workers: 'Workers & Scaling',
  agent: 'AI Agent & MCP',
  simulation: 'Admin Simulation Lab'
};

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  activeView,
  mode,
  onModeChange,
  theme,
  onToggleTheme,
  pollIntervalMs,
  onTogglePolling,
  onManualRefresh,
  isRefreshing,
  lastUpdatedAt
}) => {
  const isPolling = pollIntervalMs > 0;

  return (
    <header className="topbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h1 className="topbar-title">{VIEW_TITLES[activeView]}</h1>
      </div>

      <div className="topbar-controls">
        <div className="segmented-control" role="group" aria-label="Data source mode">
          <button
            type="button"
            className={`segmented-btn ${mode === 'mock' ? 'active-mock' : ''}`}
            onClick={() => onModeChange('mock')}
          >
            <Sparkles size={13} />
            Mock
          </button>
          <button
            type="button"
            className={`segmented-btn ${mode === 'live' ? 'active-live' : ''}`}
            onClick={() => onModeChange('live')}
          >
            <Server size={13} />
            Live
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onTogglePolling}
          title={isPolling ? 'Pause auto-refresh' : 'Resume 5s auto-refresh'}
        >
          {isPolling ? <Pause size={13} color="var(--moss-text)" /> : <Play size={13} color="var(--citron-text)" />}
          <span className="mono">{isPolling ? '5s' : 'Paused'}</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onManualRefresh}
          disabled={isRefreshing}
          title="Refresh data now"
        >
          <RefreshCw
            size={13}
            style={{ transform: isRefreshing ? 'rotate(180deg)' : undefined, transition: 'transform 0.3s' }}
          />
          <span className="mono" style={{ color: 'var(--text-muted)' }}>
            {formatTimeShort(lastUpdatedAt)}
          </span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          {theme === 'dark' ? <Sun size={14} color="var(--citron-text)" /> : <Moon size={14} color="var(--moss-text)" />}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </header>
  );
};
