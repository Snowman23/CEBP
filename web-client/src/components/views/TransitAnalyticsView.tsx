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
import { PunctualityRing, SourceDelayBarChart } from '../charts/TelemetryCharts';

interface TransitAnalyticsViewProps {
  overview: TransitOverviewDto | null;
  routes: RouteAnalyticsSummaryDto[];
  anomalies: TransitAnomalyDto[];
  sseStatus: 'connected' | 'simulated' | 'paused' | 'error';
  sseEventCount: number;
  lastSseRoute: string | null;
  ssePaused: boolean;
  onToggleSsePaused: () => void;
  onInvestigateAnomaly: () => Promise<void>;
  busyAction: string | null;
}

type SortKey = 'averageDelaySeconds' | 'p95DelaySeconds' | 'onTimePercentage' | 'analyzedEventsCount' | 'bunchedVehiclesCount';

export const TransitAnalyticsView: React.FC<TransitAnalyticsViewProps> = ({
  overview,
  routes,
  anomalies,
  sseStatus,
  sseEventCount,
  lastSseRoute,
  ssePaused,
  onToggleSsePaused,
  onInvestigateAnomaly,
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

  const sseLabel =
    sseStatus === 'connected'
      ? 'LIVE SSE (:8083)'
      : sseStatus === 'simulated'
        ? 'SIMULATED SSE'
        : sseStatus === 'paused'
          ? 'STREAM PAUSED'
          : 'SSE RECONNECTING';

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
      {/* Live SSE Stream Ribbon */}
      <div
        className="card-elevated"
        style={{
          padding: '11px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={sseBadgeClass}>
            <Radio size={12} /> {sseLabel}
          </span>
          <span className="mono" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Stream frames received: <strong style={{ color: 'var(--text-primary)' }}>{sseEventCount}</strong>
          </span>
          {lastSseRoute && (
            <span className="mono" style={{ fontSize: 12, color: 'var(--chartreuse)' }}>
              Latest update: {lastSseRoute}
            </span>
          )}
        </div>
        <button type="button" className="btn btn-sm" onClick={onToggleSsePaused}>
          {ssePaused ? <Play size={13} /> : <Pause size={13} />}
          {ssePaused ? 'Resume Stream' : 'Pause Stream'}
        </button>
      </div>

      {/* Overview Row */}
      <section className="grid-aside">
        <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
          <PunctualityRing percentage={overview?.globalOnTimePercentage ?? 0} />
          <div style={{ flex: 1, minWidth: 220, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Analyzed Events</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600 }}>
                {formatNumber(overview?.totalEventsAnalyzed ?? 0)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Tracked Routes</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600 }}>
                {overview?.activeRoutesTracked ?? routes.length}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Global Avg Delay</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600, color: 'var(--citron-bright)' }}>
                {(overview?.globalAverageDelaySeconds ?? 0).toFixed(1)}s
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>High / Crit Alerts</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600, color: 'var(--ochre)' }}>
                {overview?.activeHighSeverityAnomalies ?? 0}
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div>
              <div className="card-title">City Delay Comparison</div>
              <div className="card-desc">Click any source bar to filter route &amp; anomaly tables</div>
            </div>
            {sourceFilter !== 'ALL' && (
              <button type="button" className="btn btn-sm" onClick={() => setSourceFilter('ALL')}>
                Reset Filter
              </button>
            )}
          </div>
          <SourceDelayBarChart
            averageDelayBySource={overview?.averageDelayBySource ?? {}}
            selectedSource={sourceFilter}
            onSelectSource={(src) => setSourceFilter((prev) => (prev === src ? 'ALL' : src))}
          />
        </div>
      </section>

      {/* Route Performance Leaderboard */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Activity size={16} color="var(--citron)" /> Route Punctuality &amp; Delay Leaderboard
            </div>
            <div className="card-desc">
              Aggregated Kafka projections per route (Delay, Headway Bunching, and Speed Anomaly counters)
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="pill-row">
              {(['ALL', 'TFNSW', 'TFL', 'HSL', 'MTA'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  className={`pill-btn ${sourceFilter === src ? 'active' : ''}`}
                  onClick={() => setSourceFilter(src)}
                >
                  {src}
                </button>
              ))}
            </div>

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
                <th className="sortable" onClick={() => handleSort('analyzedEventsCount')}>
                  Events <ArrowDownUp size={11} />
                </th>
                <th className="sortable" onClick={() => handleSort('averageDelaySeconds')}>
                  Avg Delay <ArrowDownUp size={11} />
                </th>
                <th className="sortable" onClick={() => handleSort('p95DelaySeconds')}>
                  P95 / Max <ArrowDownUp size={11} />
                </th>
                <th className="sortable" onClick={() => handleSort('onTimePercentage')}>
                  On-Time % <ArrowDownUp size={11} />
                </th>
                <th className="sortable" onClick={() => handleSort('bunchedVehiclesCount')}>
                  Bunching <ArrowDownUp size={11} />
                </th>
                <th>Speed Anom.</th>
                <th>Avg Speed</th>
                <th>Health</th>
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
                            color: 'var(--citron-bright)',
                            fontWeight: 700,
                            fontSize: 12
                          }}
                        >
                          {r.routeId}
                        </span>
                        <span style={{ fontWeight: 500 }}>{r.routeName}</span>
                      </div>
                    </td>
                    <td>
                      <span className="badge">{r.source}</span>
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {r.transportMode}
                    </td>
                    <td className="mono">{formatNumber(r.analyzedEventsCount)}</td>
                    <td style={{ minWidth: 130 }}>
                      <div className="mono" style={{ fontWeight: 600, color: barColor, marginBottom: 4 }}>
                        {r.averageDelaySeconds.toFixed(1)}s
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${delayPct}%`, background: barColor }} />
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {r.p95DelaySeconds.toFixed(0)}s / {r.maxDelaySeconds.toFixed(0)}s
                    </td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.onTimePercentage.toFixed(1)}%
                    </td>
                    <td className="mono" style={{ color: r.bunchedVehiclesCount > 0 ? 'var(--citron-bright)' : 'var(--text-muted)' }}>
                      {r.bunchedVehiclesCount}
                    </td>
                    <td className="mono" style={{ color: r.speedAnomaliesCount > 0 ? 'var(--ochre)' : 'var(--text-muted)' }}>
                      {r.speedAnomaliesCount}
                    </td>
                    <td className="mono">{r.averageSpeedMps.toFixed(1)} m/s</td>
                    <td>
                      <span className={healthBadgeClass(r.healthStatus)}>{r.healthStatus}</span>
                    </td>
                  </tr>
                );
              })}
              {filteredRoutes.length === 0 && (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No routes match the current filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detected Transit Anomalies Feed */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Detected Transit Anomalies</div>
            <div className="card-desc">
              Severe delays, headway bunching, and stalled vehicle telemetry emitted by Analysis Workers
            </div>
          </div>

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
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span className={severityBadgeClass(anom.severity)}>{anom.severity}</span>
                    <span className="badge">{anom.source}</span>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-bright)' }}>
                      {anom.routeId}
                    </span>
                    <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {anom.anomalyType}
                    </span>
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatRelativeAge(anom.detectedAt)}
                  </span>
                </div>

                <div style={{ fontSize: 13.5, fontWeight: 500, marginBottom: 5 }}>{anom.description}</div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Vehicle: {anom.vehicleId} · Stop: {anom.stopName} · Metric: {anom.metricValue}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-moss btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void onInvestigateAnomaly()}
                >
                  <Bot size={13} /> Investigate via AI Agent
                </button>
              </div>
            </div>
          ))}
          {filteredAnomalies.length === 0 && (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No transit anomalies match the selected source/severity filters.
            </div>
          )}
        </div>
      </section>
    </>
  );
};
