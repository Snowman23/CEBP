import React, { useMemo, useState } from 'react';
import { Activity, ArrowDownUp, Bot, Pause, Play, Radio, Search } from 'lucide-react';
import type {
  AnomalySeverity,
  RouteAnalyticsSummaryDto,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  TransportMode
} from '../../types/cebp';
import {
  formatNumber,
  formatRelativeAge,
  healthBadgeClass,
  severityBadgeClass
} from '../../utils/formatters';

interface TransitAnalyticsViewProps {
  overview: TransitOverviewDto | null;
  routes: RouteAnalyticsSummaryDto[];
  anomalies: TransitAnomalyDto[];
  sseStatus: 'connected' | 'simulated' | 'paused' | 'error';
  sseEventCount: number;
  lastSseRoute: string | null;
  ssePaused: boolean;
  onToggleSsePaused: () => void;
  onAskAiForAnomaly: (anomaly: TransitAnomalyDto) => void;
  busyAction: string | null;
}

type SortKey = 'averageDelaySeconds' | 'p95DelaySeconds' | 'onTimePercentage';

const CITY_FILTERS: Array<{ id: TransitSource | 'ALL'; label: string }> = [
  { id: 'ALL', label: 'All Cities' },
  { id: 'TFNSW', label: 'Sydney · TfNSW' },
  { id: 'TFL', label: 'London · TfL' },
  { id: 'HSL', label: 'Helsinki · HSL' },
  { id: 'MTA', label: 'New York · MTA' }
];

export const TransitAnalyticsView: React.FC<TransitAnalyticsViewProps> = ({
  overview,
  routes,
  anomalies,
  sseStatus,
  sseEventCount,
  lastSseRoute,
  ssePaused,
  onToggleSsePaused,
  onAskAiForAnomaly,
  busyAction
}) => {
  const [sourceFilter, setSourceFilter] = useState<TransitSource | 'ALL'>('ALL');
  const [modeFilter, setModeFilter] = useState<TransportMode | 'ALL'>('ALL');
  const [severityFilter, setSeverityFilter] = useState<AnomalySeverity | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortKey>('averageDelaySeconds');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  const filteredRoutes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...routes]
      .filter((r) => sourceFilter === 'ALL' || r.source === sourceFilter)
      .filter((r) => modeFilter === 'ALL' || r.transportMode === modeFilter)
      .filter(
        (r) =>
          !q ||
          r.routeId.toLowerCase().includes(q) ||
          r.routeName.toLowerCase().includes(q) ||
          r.source.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        const diff = a[sortBy] - b[sortBy];
        return sortAsc ? diff : -diff;
      });
  }, [routes, sourceFilter, modeFilter, searchQuery, sortBy, sortAsc]);

  const filteredAnomalies = useMemo(() => {
    return anomalies
      .filter((a) => sourceFilter === 'ALL' || a.source === sourceFilter)
      .filter((a) => severityFilter === 'ALL' || a.severity === severityFilter);
  }, [anomalies, sourceFilter, severityFilter]);

  function handleSort(key: SortKey) {
    if (sortBy === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortBy(key);
      setSortAsc(false);
    }
  }

  const avgBySource = overview?.averageDelayBySource ?? {};
  const sseBadgeClass =
    sseStatus === 'connected'
      ? 'badge badge-moss'
      : sseStatus === 'simulated'
        ? 'badge badge-citron'
        : sseStatus === 'paused'
          ? 'badge badge-ochre'
          : 'badge badge-terracotta';

  return (
    <>
      {/* 4 Singular KPI Cards */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">On-Time SLA</div>
          <div className="kpi-value" style={{ color: 'var(--moss-text)' }}>
            {(overview?.globalOnTimePercentage ?? 0).toFixed(1)}%
          </div>
          <div className="kpi-sub">
            <span className="mono">{overview?.activeRoutesTracked ?? routes.length}</span> active routes tracked
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">Global Avg Delay</div>
          <div className="kpi-value" style={{ color: 'var(--citron-text)' }}>
            {(overview?.globalAverageDelaySeconds ?? 0).toFixed(1)}s
          </div>
          <div className="kpi-sub">Target threshold &le; 180s</div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">Events Analyzed</div>
          <div className="kpi-value">{formatNumber(overview?.totalEventsAnalyzed ?? 0)}</div>
          <div className="kpi-sub">
            Across <span className="mono">{formatNumber(overview?.totalBatchesAnalyzed ?? 0)}</span> batches
          </div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">High / Crit Alerts</div>
          <div className="kpi-value" style={{ color: (overview?.activeHighSeverityAnomalies ?? 0) > 0 ? 'var(--ochre-text)' : 'var(--text-primary)' }}>
            {overview?.activeHighSeverityAnomalies ?? 0}
          </div>
          <div className="kpi-sub">
            <span className="mono">{anomalies.length}</span> total active anomalies
          </div>
        </div>
      </section>

      {/* Single City Delay Filter Bar + Compact Live SSE Pill */}
      <section
        className="card"
        style={{
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div className="pill-row">
          {CITY_FILTERS.map((city) => {
            const delay = city.id !== 'ALL' ? avgBySource[city.id] : undefined;
            const active = sourceFilter === city.id;
            return (
              <button
                key={city.id}
                type="button"
                className={`pill-btn ${active ? 'active' : ''}`}
                onClick={() => setSourceFilter(city.id)}
              >
                <span>{city.label}</span>
                {delay !== undefined && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: delay > 300 ? 'var(--terracotta-text)' : delay > 150 ? 'var(--citron-text)' : 'var(--moss-text)'
                    }}
                  >
                    {delay.toFixed(0)}s
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={sseBadgeClass}>
            <Radio size={11} />
            {sseStatus === 'connected' ? 'LIVE SSE' : sseStatus === 'simulated' ? 'SIM SSE' : sseStatus === 'paused' ? 'PAUSED' : 'SSE ERR'}
            <span className="mono">({sseEventCount})</span>
          </span>
          {lastSseRoute && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {lastSseRoute}
            </span>
          )}
          <button type="button" className="btn btn-sm" onClick={onToggleSsePaused}>
            {ssePaused ? <Play size={12} /> : <Pause size={12} />}
            {ssePaused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </section>

      {/* Route Performance Leaderboard */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={16} color="var(--citron-text)" /> Route Performance
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="select"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as TransportMode | 'ALL')}
              aria-label="Filter transport mode"
            >
              <option value="ALL">All Modes</option>
              <option value="TRAIN">TRAIN</option>
              <option value="METRO">METRO</option>
              <option value="BUS">BUS</option>
              <option value="TRAM">TRAM</option>
              <option value="FERRY">FERRY</option>
            </select>

            <div style={{ position: 'relative' }}>
              <Search
                size={13}
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                className="input"
                placeholder="Search route..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: 30, width: 170 }}
              />
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Route</th>
                <th>Source</th>
                <th>Mode</th>
                <th className="sortable" onClick={() => handleSort('averageDelaySeconds')}>
                  Avg / P95 Delay <ArrowDownUp size={11} />
                </th>
                <th className="sortable" onClick={() => handleSort('onTimePercentage')}>
                  On-Time % <ArrowDownUp size={11} />
                </th>
                <th>Bunching / Speed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRoutes.map((r) => {
                const delayPct = Math.min(100, Math.round((r.averageDelaySeconds / 420) * 100));
                const barColor =
                  r.averageDelaySeconds > 300
                    ? 'var(--terracotta)'
                    : r.averageDelaySeconds > 150
                      ? 'var(--citron)'
                      : 'var(--moss)';
                const textColor =
                  r.averageDelaySeconds > 300
                    ? 'var(--terracotta-text)'
                    : r.averageDelaySeconds > 150
                      ? 'var(--citron-text)'
                      : 'var(--moss-text)';

                return (
                  <tr key={`${r.source}:${r.routeId}`}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          className="mono"
                          style={{
                            padding: '2px 7px',
                            borderRadius: 5,
                            background: 'var(--citron-dim)',
                            border: '1px solid var(--citron-border)',
                            color: 'var(--citron-text)',
                            fontWeight: 700,
                            fontSize: 12
                          }}
                        >
                          {r.routeId}
                        </span>
                        <span style={{ fontWeight: 500 }}>{r.routeName}</span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          ({formatNumber(r.analyzedEventsCount)} evts)
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="badge">{r.source}</span>
                    </td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {r.transportMode}
                    </td>
                    <td style={{ minWidth: 165 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span className="mono" style={{ fontWeight: 700, color: textColor }}>
                          {r.averageDelaySeconds.toFixed(1)}s
                        </span>
                        <span className="mono" style={{ color: 'var(--text-muted)' }}>
                          p95 {r.p95DelaySeconds.toFixed(0)}s · max {r.maxDelaySeconds.toFixed(0)}s
                        </span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${delayPct}%`, background: barColor }} />
                      </div>
                    </td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.onTimePercentage.toFixed(1)}%
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <span>{r.bunchedVehiclesCount} bunched</span>
                      <span> · </span>
                      <span style={{ color: r.speedAnomaliesCount > 0 ? 'var(--ochre-text)' : undefined }}>
                        {r.speedAnomaliesCount} speed anom
                      </span>
                      <span> · {r.averageSpeedMps.toFixed(1)} m/s</span>
                    </td>
                    <td>
                      <span className={healthBadgeClass(r.healthStatus)}>{r.healthStatus}</span>
                    </td>
                  </tr>
                );
              })}
              {filteredRoutes.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No routes match the current filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detected Anomalies */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">Detected Anomalies</div>

          <div className="pill-row">
            {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                className={`pill-btn ${severityFilter === sev ? 'active' : ''}`}
                onClick={() => setSeverityFilter(sev)}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>

        <div className="grid-2">
          {filteredAnomalies.map((anom) => (
            <div
              key={anom.anomalyId}
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: 13,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={severityBadgeClass(anom.severity)}>{anom.severity}</span>
                    <span className="badge">{anom.source}</span>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-text)' }}>
                      {anom.routeId}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {anom.anomalyType}
                    </span>
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatRelativeAge(anom.detectedAt)}
                  </span>
                </div>

                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>{anom.description}</div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {anom.vehicleId} · {anom.stopName}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-moss btn-sm"
                  disabled={busyAction !== null}
                  title="Open MCP Playground pre-filled for this route"
                  onClick={() => onAskAiForAnomaly(anom)}
                >
                  <Bot size={13} /> Ask AI Agent
                </button>
              </div>
            </div>
          ))}
          {filteredAnomalies.length === 0 && (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No transit anomalies match the selected filters.
            </div>
          )}
        </div>
      </section>
    </>
  );
};
