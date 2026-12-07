import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  FlaskConical,
  LogOut,
  Radio,
  Server,
  X
} from 'lucide-react';
import appLogo from '../../public_transport_logo_circle.png';
import { EXTERNAL_DEV_LINKS, MCP_SSE_ENDPOINT_DISPLAY } from '../../api/config';
import type { AuthOrigin, AuthUser, DataMode, NavView, ServiceHealthMap } from '../../types/cebp';
import { CopyButton } from '../common/CopyButton';

interface SidebarNavProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  user: AuthUser;
  authOrigin: AuthOrigin;
  isAdmin: boolean;
  onLogout: () => void;
  mode: DataMode;
  serviceHealth: ServiceHealthMap;
  pendingProposalsCount: number;
  highAnomaliesCount: number;
  deadWorkersCount: number;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeView,
  onSelectView,
  mobileOpen = false,
  onCloseMobile,
  user,
  authOrigin,
  isAdmin,
  onLogout,
  mode,
  serviceHealth,
  pendingProposalsCount,
  highAnomaliesCount,
  deadWorkersCount
}) => {
  const [docsOpen, setDocsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!docsOpen) return undefined;
    const handleMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setDocsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDocsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [docsOpen]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !docsOpen) {
        onCloseMobile?.();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, docsOpen, onCloseMobile]);

  const healthList = Object.values(serviceHealth);
  const readyCount = healthList.filter((s) => s.status === 'online' || s.status === 'mock').length;
  const hasOffline = healthList.some((s) => s.status === 'offline');
  const hasChecking = healthList.some((s) => s.status === 'checking');
  const summaryDotStatus =
    mode === 'mock'
      ? 'mock'
      : hasOffline
        ? 'offline'
        : hasChecking
          ? 'checking'
          : readyCount === healthList.length
            ? 'online'
            : 'offline';

  const navItems: Array<{
    id: NavView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    pill?: string;
    danger?: boolean;
  }> = [
    {
      id: 'analytics',
      label: 'Transit Analytics',
      icon: <Activity size={17} />,
      badge: highAnomaliesCount > 0 ? highAnomaliesCount : undefined
    },
    {
      id: 'ingestion',
      label: 'Ingestion & Feeds',
      icon: <Radio size={17} />
    },
    {
      id: 'workers',
      label: 'Workers & Scaling',
      icon: <Cpu size={17} />,
      badge: deadWorkersCount > 0 ? deadWorkersCount : undefined,
      danger: deadWorkersCount > 0
    },
    {
      id: 'agent',
      label: 'AI Agent & MCP',
      icon: <Bot size={17} />,
      badge: pendingProposalsCount > 0 ? pendingProposalsCount : undefined
    },
    ...(isAdmin
      ? [
          {
            id: 'simulation' as NavView,
            label: 'Simulation Lab',
            icon: <FlaskConical size={17} />,
            pill: 'ADMIN'
          }
        ]
      : [])
  ];

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => onCloseMobile?.()}
        />
      )}
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-top">
          <div className="brand-block">
            <img
              src={appLogo}
              alt="TransitOps logo"
              className="brand-logo"
              style={{ width: 38, height: 38, objectFit: 'contain', flexShrink: 0, display: 'block' }}
            />
            <div style={{ minWidth: 0 }}>
              <div className="brand-title">TransitOps</div>
              <div className="brand-subtitle">Sydney &amp; Global</div>
            </div>
            {onCloseMobile && (
              <button
                type="button"
                className="icon-btn sidebar-close-btn"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                title="Close navigation menu"
                style={{ marginLeft: 'auto', padding: 6 }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <nav className="nav-list" aria-label="Main navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${activeView === item.id ? 'active' : ''}`}
                aria-current={activeView === item.id ? 'page' : undefined}
                onClick={() => onSelectView(item.id)}
              >
              <span className="nav-item-left">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span className={`nav-badge ${item.danger ? 'danger' : ''}`}>{item.badge}</span>
              )}
              {item.pill && (
                <span className="badge badge-citron" style={{ fontSize: 9.5, padding: '1px 6px' }}>
                  {item.pill}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>

      <div className="sidebar-footer">
        <div className="user-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <div className="user-avatar">
              {user.displayName
                .split(' ')
                .map((p) => p[0])
                .join('')
                .slice(0, 2)
                .toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {user.displayName}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                <span
                  className={`badge ${user.role === 'ADMIN' ? 'badge-citron' : 'badge-moss'}`}
                  style={{ fontSize: 9.5, padding: '1px 6px' }}
                >
                  {user.role}
                </span>
                {authOrigin === 'local-mock' && (
                  <span
                    className="badge badge-ochre"
                    style={{ fontSize: 9.5, padding: '1px 5px' }}
                    title="Offline local session — sign in against Core (:8081) for live backend auth"
                  >
                    LOCAL
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onLogout}
            title="Sign Out"
            aria-label="Sign Out"
            style={{ padding: 6 }}
          >
            <LogOut size={13} />
          </button>
        </div>

        <div ref={popoverRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => setDocsOpen((v) => !v)}
            aria-expanded={docsOpen}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className={`dot ${summaryDotStatus}`} />
              <Server size={13} />
              <span>Services &amp; Docs</span>
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              {readyCount}/{healthList.length}
              {docsOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </span>
          </button>

          {docsOpen && (
            <div className="popover-panel" role="dialog" aria-label="Services and OpenAPI links">
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                Cluster Services ({mode === 'mock' ? 'Mock Sim' : 'Live'})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {healthList.map((svc) => (
                  <div
                    key={svc.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 12
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className={`dot ${svc.status}`} />
                      <span>{svc.label}</span>
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 11,
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6
                      }}
                    >
                      {svc.latencyMs !== null ? <span>{svc.latencyMs}ms</span> : null}
                      <span>:{svc.port}</span>
                    </span>
                  </div>
                ))}
              </div>

              <div
                style={{
                  padding: '6px 8px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-inset)',
                  border: '1px solid var(--citron-border)'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginBottom: 4
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--citron-text)', fontWeight: 700 }}>
                    MCP SSE ENDPOINT
                  </span>
                  <CopyButton
                    text={MCP_SSE_ENDPOINT_DISPLAY}
                    label="Copy"
                    title="Copy MCP SSE endpoint URL"
                  />
                </div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                  {MCP_SSE_ENDPOINT_DISPLAY}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {EXTERNAL_DEV_LINKS.map((link) => (
                  <a key={link.label} className="endpoint-link" href={link.href} target="_blank" rel="noreferrer">
                    <span>{link.label}</span>
                    <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--lichen)' }}>
                      {link.port}
                      <ExternalLink size={10} />
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      </aside>
    </>
  );
};
