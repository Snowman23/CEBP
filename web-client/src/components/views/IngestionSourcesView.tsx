import React, { useEffect, useState } from 'react';
import { FlaskConical, Gauge, Power } from 'lucide-react';
import type { IngestStatusDto, SourceStatusDto, TransitSource } from '../../types/cebp';
import { formatNumber, formatRelativeAge, sourceCityLabel } from '../../utils/formatters';

interface IngestionSourcesViewProps {
  sources: SourceStatusDto[];
  ingestStatus: IngestStatusDto | null;
  isAdmin: boolean;
  onToggleSource: (source: TransitSource, options?: { enabled?: boolean; rateLimit?: number }) => Promise<void>;
  onOpenSimulationLab: () => void;
  busyAction: string | null;
}

export const IngestionSourcesView: React.FC<IngestionSourcesViewProps> = ({
  sources,
  ingestStatus,
  isAdmin,
  onToggleSource,
  onOpenSimulationLab,
  busyAction
}) => {
  const hslSource = sources.find((s) => s.source === 'HSL');
  const reportedRate = ingestStatus?.hslRateLimit ?? hslSource?.rateLimitPerSecond ?? null;
  const [hslRateLimit, setHslRateLimit] = useState<number>(reportedRate ?? 50);

  useEffect(() => {
    if (reportedRate !== null && Number.isFinite(reportedRate)) {
      setHslRateLimit(Math.max(1, Math.min(500, Math.round(reportedRate))));
    }
  }, [reportedRate]);

  return (
    <>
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
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Configured Public Transit Feeds (:8081)</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {isAdmin
              ? 'Admin access: toggle live connectors here or run burst simulations in the Simulation Lab.'
              : 'Operator access: live ingestion telemetry view (connector toggles and burst tools are Admin-only).'}
          </div>
          {ingestStatus && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              <span className="badge badge-moss mono">
                OUTBOX STORED: {formatNumber(ingestStatus.stored)}
              </span>
              <span className="badge badge-citron mono">
                PUBLISHED: {formatNumber(ingestStatus.published)}
              </span>
              <span
                className={`badge mono ${ingestStatus.pending > 0 ? 'badge-ochre' : 'badge-chartreuse'}`}
              >
                PENDING: {formatNumber(ingestStatus.pending)}
              </span>
            </div>
          )}
        </div>
        {isAdmin && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenSimulationLab}>
            <FlaskConical size={13} /> Open Simulation Lab
          </button>
        )}
      </section>

      <section className="grid-2">
        {sources.map((src) => {
          const isInitialScope = src.source === 'TFNSW';
          const noLiveConnector = src.source === 'MTA' || src.source === 'SIMULATOR';
          return (
            <div
              key={src.source}
              className="card"
              style={{
                borderColor: isInitialScope ? 'var(--citron-border)' : 'var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`dot ${src.enabled ? 'online pulse-dot' : 'offline'}`} />
                    <h3 style={{ fontSize: 15 }}>{sourceCityLabel(src.source)}</h3>
                    {isInitialScope && <span className="badge badge-citron">INITIAL SCOPE</span>}
                    {noLiveConnector && (
                      <span
                        className="badge badge-ochre"
                        title="Core Management (:8081) does not expose a live connector toggle for this source"
                      >
                        NO LIVE CONNECTOR
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>{src.displayName}</div>
                </div>

                {isAdmin ? (
                  <button
                    type="button"
                    className={`btn btn-sm ${src.enabled ? 'btn-moss' : ''}`}
                    disabled={noLiveConnector || busyAction !== null}
                    title={
                      noLiveConnector
                        ? 'This source has no live connector on Core (:8081)'
                        : undefined
                    }
                    onClick={() => void onToggleSource(src.source)}
                  >
                    <Power size={13} />
                    {noLiveConnector ? 'Unavailable' : src.enabled ? 'Enabled' : 'Paused'}
                  </button>
                ) : (
                  <span className={`badge ${src.enabled ? 'badge-moss' : 'badge-terracotta'}`}>
                    {src.enabled ? 'ENABLED' : 'PAUSED'}
                  </span>
                )}
              </div>

              <div
                style={{
                  padding: '8px 11px',
                  background: 'var(--bg-inset)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10
                }}
              >
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', marginRight: 8 }}>INGESTED</span>
                  <span className="mono" style={{ fontSize: 17, fontWeight: 700, color: 'var(--citron-text)' }}>
                    {formatNumber(src.ingestedEventsCount)}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {formatRelativeAge(src.lastEventAt)}
                </div>
              </div>

              {src.source === 'HSL' && isAdmin && (
                <div
                  style={{
                    padding: '9px 11px',
                    background: 'var(--bg-inset)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <Gauge size={13} color="var(--citron-text)" /> MQTT Rate Limit (events/s)
                    </span>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--citron-text)', fontWeight: 700 }}>
                      {hslRateLimit} ev/s
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      type="range"
                      min={1}
                      max={500}
                      value={hslRateLimit}
                      onChange={(e) => setHslRateLimit(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                      style={{ flex: 1, minWidth: 120, accentColor: 'var(--citron)' }}
                      aria-label="HSL MQTT rate limit slider"
                    />
                    <input
                      type="number"
                      min={1}
                      max={500}
                      className="input mono"
                      style={{ width: 76, padding: '4px 8px' }}
                      value={hslRateLimit}
                      onChange={(e) => setHslRateLimit(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                      aria-label="HSL MQTT rate limit numeric input"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void onToggleSource('HSL', { enabled: src.enabled, rateLimit: hslRateLimit })
                      }
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="badge badge-chartreuse">{src.mode}</span>
                <span
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                  title={src.endpointSummary}
                >
                  {src.endpointSummary}
                </span>
              </div>
            </div>
          );
        })}
      </section>
    </>
  );
};
