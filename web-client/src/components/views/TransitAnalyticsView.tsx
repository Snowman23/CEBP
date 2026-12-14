import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Bot,
  ChevronRight,
  Pause,
  Play,
  Radio,
  Search,
  X
} from 'lucide-react';
import type {
  AnomalySeverity,
  RouteAnalyticsSummaryDto,
  SourceStatusDto,
  SseStatus,
  TransitAnomalyDto,
  TransitOverviewDto,
  TransitSource,
  TransportMode
} from '../../types/cebp';
import {
  formatNumber,
  healthBadgeClass,
  safeFixed,
  severityBadgeClass,
  sourceCityLabel
} from '../../utils/formatters';
import { RelativeAge } from '../common/RelativeAge';
import { RouteDetailDrawer } from './RouteDetailDrawer';

interface TransitAnalyticsViewProps {
  overview: TransitOverviewDto | null;
  routes: RouteAnalyticsSummaryDto[];
  anomalies: TransitAnomalyDto[];
  sources?: SourceStatusDto[];
  sseStatus: SseStatus;
  sseEventCount: number;
  lastSseRoute: string | null;
  ssePaused: boolean;
  onToggleSsePaused: () => void;
  onAskAiForAnomaly: (anomaly: TransitAnomalyDto) => void;
  onPrefillMcp?: (toolName: string, args: Record<string, string>) => void;
  isOffline?: boolean;
  isLoading?: boolean;
  nowMs?: number;
}

type SortKey = 'averageDelaySeconds' | 'p95DelaySeconds' | 'onTimePercentage';

const BUILT_IN_SOURCES: TransitSource[] = ['TFNSW', 'TFL', 'HSL', 'MTA'];

const sortBtnStyle = (active: boolean): React.CSSProperties => ({
  background: 'transparent',
  border: 'none',
  padding: 0,
  color: active ? 'var(--citron-text)' : 'inherit',
  font: 'inherit',
  textTransform: 'inherit',
  letterSpacing: 'inherit',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4
});

export const TransitAnalyticsView: React.FC<TransitAnalyticsViewProps> = ({
  overview,
  routes,
  anomalies,
  sources,
  sseStatus,
  sseEventCount,
  lastSseRoute,
  ssePaused,
  onToggleSsePaused,
  onAskAiForAnomaly,
  onPrefillMcp,
  isOffline = false,
  isLoading = false,
  nowMs
}) => {
  const [sourceFilter, setSourceFilter] = useState<TransitSource | 'ALL'>('ALL');
  const [modeFilter, setModeFilter] = useState<TransportMode | 'ALL'>('ALL');
  const [severityFilter, setSeverityFilter] = useState<AnomalySeverity | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortKey>('averageDelaySeconds');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [selectedRouteKey, setSelectedRouteKey] = useState<string | null>(null);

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
        const diff = (a[sortBy] ?? 0) - (b[sortBy] ?? 0);
        return sortAsc ? diff : -diff;
      });
  }, [routes, sourceFilter, modeFilter, searchQuery, sortBy, sortAsc]);

  const filteredAnomalies = useMemo(() => {
    return anomalies
      .filter((a) => sourceFilter === 'ALL' || a.source === sourceFilter)
      .filter((a) => severityFilter === 'ALL' || a.severity === severityFilter);
  }, [anomalies, sourceFilter, severityFilter]);

  const selectedRoute = useMemo(() => {
    if (!selectedRouteKey) return null;
    return routes.find((r) => `${r.source}:${r.routeId}` === selectedRouteKey) ?? null;
  }, [routes, selectedRouteKey]);

  function handleSort(key: SortKey) {
    if (sortBy === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortBy(key);
      setSortAsc(false);
    }
  }

  function renderSortIcon(key: SortKey) {
    if (sortBy !== key) return <ArrowDownUp size={11} />;
    return sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  }

  const connectingEmpty = isLoading && !overview;
  const offlineEmpty = isOffline && !isLoading && !overview;
  const kpiMuted = connectingEmpty || offlineEmpty;
  const avgBySource = overview?.averageDelayBySource ?? {};
  const cityFilters = useMemo(() => {
    const displayNameBySource = new Map<string, string>();
    for (const s of sources ?? []) {
      if (s.source && s.source !== 'SIMULATOR') {
        displayNameBySource.set(s.source, s.displayName);
      }
    }

    const orderedIds: string[] = [...BUILT_IN_SOURCES];
    const seen = new Set<string>(orderedIds);
    const addIfNew = (src: string | null | undefined) => {
      if (!src || src === 'SIMULATOR' || seen.has(src)) return;
      seen.add(src);
      orderedIds.push(src);
    };

    for (const s of sources ?? []) addIfNew(s.source);
    for (const r of routes) addIfNew(r.source);
    for (const a of anomalies) addIfNew(a.source);
    for (const key of Object.keys(avgBySource)) addIfNew(key);

    return [
      { id: 'ALL' as const, label: 'All Cities' },
      ...orderedIds.map((id) => ({
        id: id as TransitSource,
        label: sourceCityLabel(id, displayNameBySource.get(id))
      }))
    ];
  }, [sources, routes, anomalies, avgBySource]);
  const sseBadgeClass =
    sseStatus === 'connected'
      ? 'badge badge-moss'
      : sseStatus === 'simulated'
        ? 'badge badge-citron'
        : sseStatus === 'paused' || sseStatus === 'connecting'
          ? 'badge badge-ochre'
          : 'badge badge-terracotta';
  const sseLabel =
    sseStatus === 'connected'
      ? 'LIVE SSE'
      : sseStatus === 'connecting'
        ? 'CONNECTING'
        : sseStatus === 'simulated'
          ? 'SIM SSE'
          : sseStatus === 'paused'
            ? 'PAUSED'
            : 'SSE ERR';

  const hasRouteFilters = sourceFilter !== 'ALL' || modeFilter !== 'ALL' || searchQuery.trim() !== '';
  const hasAnomalyFilters = sourceFilter !== 'ALL' || severityFilter !== 'ALL';

  return (
    <>
      {/* 4 Singular KPI Cards */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">On-Time SLA</div>
          <div
            className="kpi-value"
            style={{ color: kpiMuted ? 'var(--text-muted)' : 'var(--moss-text)' }}
          >
            {connectingEmpty
              ? '…'
              : offlineEmpty
                ? '—'
                : `${safeFixed(overview?.globalOnTimePercentage, 1, '0.0')}%`}
          </div>
          <div className="kpi-sub">
            {connectingEmpty ? (
              'Connecting to :8083…'
            ) : offlineEmpty ? (
              'Analytics Results (:8083) offline'
            ) : (
              <>
                <span className="mono">{overview?.activeRoutesTracked ?? routes.length}</span> active routes tracked
              </>
            )}
          </div>
        </div>

        <div className="kpi-card citron">
          <div className="kpi-label">Global Avg Delay</div>
          <div
            className="kpi-value"
            style={{ color: kpiMuted ? 'var(--text-muted)' : 'var(--citron-text)' }}
          >
            {connectingEmpty
              ? '…'
              : offlineEmpty
                ? '—'
                : `${safeFixed(overview?.globalAverageDelaySeconds, 1, '0.0')}s`}
          </div>
          <div className="kpi-sub">Target threshold &le; 180s</div>
        </div>

        <div className="kpi-card chartreuse">
          <div className="kpi-label">Events Analyzed</div>
          <div
            className="kpi-value"
            style={{ color: kpiMuted ? 'var(--text-muted)' : undefined }}
          >
            {connectingEmpty ? '…' : offlineEmpty ? '—' : formatNumber(overview?.totalEventsAnalyzed ?? 0)}
          </div>
          <div className="kpi-sub">
            {connectingEmpty ? (
              'Connecting to :8083…'
            ) : offlineEmpty ? (
              'Awaiting live batch stream'
            ) : (
              <>
                Across <span className="mono">{formatNumber(overview?.totalBatchesAnalyzed ?? 0)}</span> batches
              </>
            )}
          </div>
        </div>

        <div className="kpi-card ochre">
          <div className="kpi-label">High / Crit Alerts</div>
          <div
            className="kpi-value"
            style={{
              color: kpiMuted
                ? 'var(--text-muted)'
                : (overview?.activeHighSeverityAnomalies ?? 0) > 0
                  ? 'var(--ochre-text)'
                  : 'var(--text-primary)'
            }}
          >
            {connectingEmpty ? '…' : offlineEmpty ? '—' : (overview?.activeHighSeverityAnomalies ?? 0)}
          </div>
          <div className="kpi-sub">
            {connectingEmpty ? (
              'Connecting to :8083…'
            ) : offlineEmpty ? (
              'No live anomaly stream'
            ) : (
              <>
                <span className="mono">{anomalies.length}</span> total active anomalies
              </>
            )}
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
          {cityFilters.map((city) => {
            const delay = city.id !== 'ALL' ? avgBySource[city.id] : undefined;
            const active = sourceFilter === city.id;
            return (
              <button
                key={city.id}
                type="button"
                className={`pill-btn ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => setSourceFilter(city.id)}
              >
                <span>{city.label}</span>
                {delay !== undefined && Number.isFinite(delay) && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: delay > 300 ? 'var(--terracotta-text)' : delay > 150 ? 'var(--citron-text)' : 'var(--moss-text)'
                    }}
                  >
                    {safeFixed(delay, 0)}s
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={sseBadgeClass}>
            <Radio size={11} />
            {sseLabel}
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
                style={{ paddingLeft: 30, paddingRight: searchQuery ? 28 : undefined, width: 170 }}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Clear route search"
                  onClick={() => setSearchQuery('')}
                  style={{
                    position: 'absolute',
                    right: 4,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    padding: 2,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)'
                  }}
                >
                  <X size={12} />
                </button>
              )}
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
                <th
                  className="sortable"
                  aria-sort={
                    sortBy === 'averageDelaySeconds'
                      ? sortAsc
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => handleSort('averageDelaySeconds')}
                    style={sortBtnStyle(sortBy === 'averageDelaySeconds')}
                  >
                    Avg Delay {renderSortIcon('averageDelaySeconds')}
                  </button>
                </th>
                <th
                  className="sortable"
                  aria-sort={
                    sortBy === 'p95DelaySeconds'
                      ? sortAsc
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => handleSort('p95DelaySeconds')}
                    style={sortBtnStyle(sortBy === 'p95DelaySeconds')}
                  >
                    P95 / Max {renderSortIcon('p95DelaySeconds')}
                  </button>
                </th>
                <th
                  className="sortable"
                  aria-sort={sortBy === 'onTimePercentage' ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    type="button"
                    onClick={() => handleSort('onTimePercentage')}
                    style={sortBtnStyle(sortBy === 'onTimePercentage')}
                  >
                    On-Time % {renderSortIcon('onTimePercentage')}
                  </button>
                </th>
                <th>Bunching / Speed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRoutes.map((r) => {
                const rowKey = `${r.source}:${r.routeId}`;
                const delayPct = Math.min(100, Math.max(0, Math.round(((r.averageDelaySeconds ?? 0) / 420) * 100)));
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
                  <tr
                    key={rowKey}
                    tabIndex={0}
                    aria-label={`Inspect route ${r.routeId} ${r.routeName}`}
                    onClick={() => setSelectedRouteKey(rowKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedRouteKey(rowKey);
                      }
                    }}
                    style={{
                      cursor: 'pointer',
                      background: selectedRouteKey === rowKey ? 'var(--bg-table-hover)' : undefined
                    }}
                  >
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
                            fontSize: 12,
                            whiteSpace: 'nowrap',
                            flexShrink: 0
                          }}
                        >
                          {r.routeId}
                        </span>
                        <span style={{ fontWeight: 500 }}>{r.routeName}</span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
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
                    <td style={{ minWidth: 130 }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          gap: 8,
                          fontSize: 12,
                          marginBottom: 4,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <span className="mono" style={{ fontWeight: 700, color: textColor }}>
                          {safeFixed(r.averageDelaySeconds, 1)}s
                        </span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${delayPct}%`, background: barColor }} />
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      p95 {safeFixed(r.p95DelaySeconds, 0)}s · max {safeFixed(r.maxDelaySeconds, 0)}s
                    </td>
                    <td className="mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {safeFixed(r.onTimePercentage, 1)}%
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <span style={{ whiteSpace: 'nowrap' }}>{r.bunchedVehiclesCount} bunched</span>
                        <span
                          style={{
                            whiteSpace: 'nowrap',
                            color: r.speedAnomaliesCount > 0 ? 'var(--ochre-text)' : undefined
                          }}
                        >
                          {r.speedAnomaliesCount} speed anom
                        </span>
                        <span style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                          {safeFixed(r.averageSpeedMps, 1)} m/s
                        </span>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className={healthBadgeClass(r.healthStatus)}>{r.healthStatus}</span>
                        <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredRoutes.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    {isLoading && routes.length === 0 ? (
                      'Connecting to :8083…'
                    ) : isOffline && !isLoading && routes.length === 0 ? (
                      'Analytics Results (:8083) is offline — start the results service or switch to Mock mode.'
                    ) : (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                        <span>No routes match the current filter criteria.</span>
                        {hasRouteFilters && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setSourceFilter('ALL');
                              setModeFilter('ALL');
                              setSearchQuery('');
                            }}
                          >
                            Reset filters
                          </button>
                        )}
                      </div>
                    )}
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
                aria-pressed={severityFilter === sev}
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
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    <RelativeAge iso={anom.detectedAt} nowMs={nowMs} />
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
                  title="Open MCP Playground pre-filled with a mitigation proposal for this route"
                  onClick={() => onAskAiForAnomaly(anom)}
                >
                  <Bot size={13} /> Draft MCP Mitigation
                </button>
              </div>
            </div>
          ))}
          {filteredAnomalies.length === 0 && (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {isLoading && anomalies.length === 0 ? (
                'Connecting to :8083…'
              ) : isOffline && !isLoading && anomalies.length === 0 ? (
                'Analytics Results (:8083) is offline — no live anomalies available.'
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span>No transit anomalies match the selected filters.</span>
                  {hasAnomalyFilters && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setSourceFilter('ALL');
                        setSeverityFilter('ALL');
                      }}
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <RouteDetailDrawer
        route={selectedRoute}
        anomalies={anomalies}
        nowMs={nowMs}
        onClose={() => setSelectedRouteKey(null)}
        onPrefillMcp={onPrefillMcp}
      />
    </>
  );
};
