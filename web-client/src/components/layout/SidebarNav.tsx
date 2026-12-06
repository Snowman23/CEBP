import React from 'react';
import {
  Activity,
  Bot,
  Cpu,
  ExternalLink,
  LayoutDashboard,
  Radio,
  TrainFront
} from 'lucide-react';
import { EXTERNAL_DEV_LINKS, MCP_SSE_ENDPOINT_DISPLAY } from '../../api/config';
import type { NavView } from '../../types/cebp';

interface SidebarNavProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  pendingProposalsCount: number;
  highAnomaliesCount: number;
  deadWorkersCount: number;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeView,
  onSelectView,
  pendingProposalsCount,
  highAnomaliesCount,
  deadWorkersCount
}) => {
  const navItems: Array<{
    id: NavView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    danger?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Command Overview',
      icon: <LayoutDashboard size={17} />
    },
    {
      id: 'ingestion',
      label: 'Ingestion & Sources',
      icon: <Radio size={17} />
    },
    {
      id: 'workers',
      label: 'Worker Cluster',
      icon: <Cpu size={17} />,
      badge: deadWorkersCount > 0 ? deadWorkersCount : undefined,
      danger: deadWorkersCount > 0
    },
    {
      id: 'analytics',
      label: 'Transit Analytics',
      icon: <Activity size={17} />,
      badge: highAnomaliesCount > 0 ? highAnomaliesCount : undefined
    },
    {
      id: 'agent',
      label: 'AI Agent & MCP',
      icon: <Bot size={17} />,
      badge: pendingProposalsCount > 0 ? pendingProposalsCount : undefined
    }
  ];

  return (
    <aside className="sidebar">
      <div>
        <div className="brand-block">
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: 'linear-gradient(135deg, rgba(232,197,71,0.22), rgba(92,184,116,0.22))',
              border: '1px solid var(--citron-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--citron-bright)',
              flexShrink: 0
            }}
          >
            <TrainFront size={19} />
          </div>
          <div>
            <div className="brand-title">CEBP TransitOps</div>
            <div className="brand-subtitle">Control Room · v1.0</div>
          </div>
        </div>

        <div className="nav-section-label">Operations Views</div>
        <nav className="nav-list" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activeView === item.id ? 'active' : ''}`}
              onClick={() => onSelectView(item.id)}
            >
              <span className="nav-item-left">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span className={`nav-badge ${item.danger ? 'danger' : ''}`}>{item.badge}</span>
              )}
            </button>
          ))}
        </nav>
      </div>

      <div className="sidebar-footer">
        <div className="nav-section-label" style={{ paddingLeft: 2 }}>
          Remote MCP &amp; OpenAPI
        </div>
        <div
          style={{
            padding: '7px 9px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--citron-border)',
            marginBottom: 8
          }}
        >
          <div style={{ fontSize: 10.5, color: 'var(--citron)', fontWeight: 600 }}>REMOTE MCP SSE</div>
          <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
            {MCP_SSE_ENDPOINT_DISPLAY}
          </div>
        </div>
        <div className="endpoint-links">
          {EXTERNAL_DEV_LINKS.map((link) => (
            <a key={link.label} className="endpoint-link" href={link.href} target="_blank" rel="noreferrer">
              <span>{link.label}</span>
              <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--lichen)' }}>
                {link.port}
                <ExternalLink size={11} />
              </span>
            </a>
          ))}
        </div>
      </div>
    </aside>
  );
};
