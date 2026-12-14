import React from 'react';
import { Menu, Moon, Pause, Play, RefreshCw, Server, Sparkles, Sun } from 'lucide-react';
import type { DataMode, NavView, ThemeMode } from '../../types/cebp';
import { formatTimeShort } from '../../utils/formatters';

interface TopCommandBarProps {
  activeView: NavView;
  onOpenMobileMenu?: () => void;
  mode: DataMode;
  onModeChange: (mode: DataMode) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  pollIntervalMs: number;
  effectivePollMs?: number;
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
  onOpenMobileMenu,
  mode,
  onModeChange,
  theme,
  onToggleTheme,
  pollIntervalMs,
  effectivePollMs,
  onTogglePolling,
  onManualRefresh,
  isRefreshing,
  lastUpdatedAt
}) => {
  const isPolling = pollIntervalMs > 0;
  const displayPollMs = effectivePollMs ?? pollIntervalMs;
  const isBackedOff = isPolling && Boolean(effectivePollMs && effectivePollMs > pollIntervalMs);

  return (
    <header className="topbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {onOpenMobileMenu && (
          <button
            type="button"
            className="icon-btn mobile-menu-btn"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            title="Open navigation menu"
          >
            <Menu size={16} />
          </button>
        )}
        <h1 className="topbar-title">{VIEW_TITLES[activeView]}</h1>
      </div>

      <div className="topbar-controls">
        <div className="segmented-control" role="group" aria-label="Data source mode">
          <button
            type="button"
            className={`segmented-btn ${mode === 'mock' ? 'active-mock' : ''}`}
            aria-pressed={mode === 'mock'}
            onClick={() => onModeChange('mock')}
          >
            <Sparkles size={13} />
            Mock
          </button>
          <button
            type="button"
            className={`segmented-btn ${mode === 'live' ? 'active-live' : ''}`}
            aria-pressed={mode === 'live'}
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
          title={
            isPolling
              ? isBackedOff
                ? `Auto-refresh backed off to ${Math.round(displayPollMs / 1000)}s due to errors — click to pause`
                : `Auto-refreshing every ${Math.round(displayPollMs / 1000)}s — click to pause`
              : 'Resume 5s auto-refresh'
          }
        >
          {isPolling ? <Pause size={13} color="var(--moss-text)" /> : <Play size={13} color="var(--citron-text)" />}
          <span className="mono">
            {isPolling ? `${Math.round(displayPollMs / 1000)}s${isBackedOff ? ' (backoff)' : ''}` : 'Paused'}
          </span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onManualRefresh}
          disabled={isRefreshing}
          title="Refresh data now"
        >
          <RefreshCw size={13} className={isRefreshing ? 'spin' : undefined} />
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
