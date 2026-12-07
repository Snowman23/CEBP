import React, { useEffect, useRef } from 'react';
import { Bot, Search, X } from 'lucide-react';
import type { RouteAnalyticsSummaryDto, TransitAnomalyDto } from '../../types/cebp';
import {
  formatNumber,
  healthBadgeClass,
  safeFixed,
  severityBadgeClass
} from '../../utils/formatters';
import { RelativeAge } from '../common/RelativeAge';
import styles from './RouteDetailDrawer.module.css';

interface RouteDetailDrawerProps {
  route: RouteAnalyticsSummaryDto | null;
  anomalies: TransitAnomalyDto[];
  nowMs?: number;
  onClose: () => void;
  onPrefillMcp?: (toolName: string, args: Record<string, string>) => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const RouteDetailDrawer: React.FC<RouteDetailDrawerProps> = ({
  route,
  anomalies,
  nowMs,
  onClose,
  onPrefillMcp
}) => {
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousActiveRef = useRef<HTMLElement | null>(null);
  const isOpen = Boolean(route);

  useEffect(() => {
    if (!isOpen) return undefined;
    previousActiveRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      const prevEl = previousActiveRef.current;
      previousActiveRef.current = null;
      if (prevEl && typeof prevEl.focus === 'function' && document.contains(prevEl)) {
        prevEl.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        const container = drawerRef.current;
        if (!container) return;
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true'
        );
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!route) return null;

  const matchingAnomalies = anomalies.filter(
    (a) => a.source === route.source && a.routeId === route.routeId
  );

  const delayColor =
    route.averageDelaySeconds > 300
      ? 'var(--terracotta-text)'
      : route.averageDelaySeconds > 150
        ? 'var(--citron-text)'
        : 'var(--moss-text)';

  const topAnomaly = matchingAnomalies[0];
  const mitigationReason = topAnomaly
    ? topAnomaly.description
    : `Route ${route.source} ${route.routeId} avg delay ${safeFixed(route.averageDelaySeconds, 1)}s (p95 ${safeFixed(route.p95DelaySeconds, 0)}s), ${route.bunchedVehiclesCount} bunched vehicles`;
  const mitigationAction = topAnomaly
    ? `Apply headway regulation hold near ${topAnomaly.stopName} for ${route.source} ${route.routeId}`
    : `Apply headway regulation hold or short-turn dispatch on ${route.source} ${route.routeId}`;

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-labelledby="route-detail-drawer-title"
      >
        <div className={styles.header}>
          <div>
            <div className={styles.titleRow}>
              <span className={`mono ${styles.routeBadge}`}>{route.routeId}</span>
              <h2 id="route-detail-drawer-title" style={{ fontSize: 16 }}>
                {route.routeName}
              </h2>
            </div>
            <div className={styles.subMeta}>
              <span className="badge">{route.source}</span>
              <span className="mono">{route.transportMode}</span>
              <span className={healthBadgeClass(route.healthStatus)}>{route.healthStatus}</span>
              <span className="mono" style={{ color: 'var(--text-muted)' }}>
                updated <RelativeAge iso={route.lastUpdatedAt} nowMs={nowMs} />
              </span>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close route details"
          >
            <X size={14} />
          </button>
        </div>

        <div className={styles.body}>
          <div>
            <div className={styles.sectionTitle}>Delay, Speed &amp; Bunching Metrics</div>
            <div className={styles.metricsGrid}>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>Avg Delay</span>
                <span className={styles.metricVal} style={{ color: delayColor }}>
                  {safeFixed(route.averageDelaySeconds, 1)}s
                </span>
              </div>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>P95 / Max Delay</span>
                <span className={styles.metricVal}>
                  {safeFixed(route.p95DelaySeconds, 0)}s / {safeFixed(route.maxDelaySeconds, 0)}s
                </span>
              </div>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>On-Time Performance</span>
                <span className={styles.metricVal} style={{ color: 'var(--moss-text)' }}>
                  {safeFixed(route.onTimePercentage, 1)}%
                </span>
              </div>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>Average Speed</span>
                <span className={styles.metricVal}>{safeFixed(route.averageSpeedMps, 1)} m/s</span>
              </div>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>Bunched Vehicles</span>
                <span
                  className={styles.metricVal}
                  style={{ color: route.bunchedVehiclesCount > 0 ? 'var(--citron-text)' : undefined }}
                >
                  {formatNumber(route.bunchedVehiclesCount)}
                </span>
              </div>
              <div className={styles.metricTile}>
                <span className={styles.metricLabel}>Speed Anomalies</span>
                <span
                  className={styles.metricVal}
                  style={{ color: route.speedAnomaliesCount > 0 ? 'var(--ochre-text)' : undefined }}
                >
                  {formatNumber(route.speedAnomaliesCount)}
                </span>
              </div>
              <div className={styles.metricTile} style={{ gridColumn: '1 / -1' }}>
                <span className={styles.metricLabel}>Analyzed Events</span>
                <span className={styles.metricVal}>{formatNumber(route.analyzedEventsCount)}</span>
              </div>
            </div>
          </div>

          <div>
            <div className={styles.sectionTitle}>
              Matching Anomalies ({matchingAnomalies.length})
            </div>
            {matchingAnomalies.length > 0 ? (
              <div className={styles.anomalyList}>
                {matchingAnomalies.map((anom) => (
                  <div key={anom.anomalyId} className={styles.anomalyCard}>
                    <div className={styles.anomalyHead}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={severityBadgeClass(anom.severity)}>{anom.severity}</span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {anom.anomalyType}
                        </span>
                      </div>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        <RelativeAge iso={anom.detectedAt} nowMs={nowMs} />
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 500 }}>{anom.description}</div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      {anom.vehicleId} · {anom.stopName}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                No active anomalies detected for this route.
              </div>
            )}
          </div>
        </div>

        {onPrefillMcp && (
          <div className={styles.actions}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onPrefillMcp('get_route_performance', {
                  source: route.source,
                  route_id: route.routeId
                });
                onClose();
              }}
            >
              <Search size={13} /> Inspect Route via MCP (get_route_performance)
            </button>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              onClick={() => {
                onPrefillMcp('propose_transit_mitigation', {
                  source: route.source,
                  route_id: route.routeId,
                  reason: mitigationReason,
                  recommended_action: mitigationAction
                });
                onClose();
              }}
            >
              <Bot size={13} /> Draft MCP Mitigation
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
