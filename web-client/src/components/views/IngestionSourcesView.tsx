import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, FlaskConical, Gauge, Power, RefreshCw } from 'lucide-react';
import type {
  IngestStatusDto,
  PendingOutboxEventDto,
  SourceDiagnosticsDto,
  SourceStatusDto,
  TransitSource
} from '../../types/cebp';
import {
  formatNumber,
  formatTimeShort,
  safeFixed,
  sourceCityLabel
} from '../../utils/formatters';
import { RelativeAge } from '../common/RelativeAge';

interface IngestionSourcesViewProps {
  sources: SourceStatusDto[];
  ingestStatus: IngestStatusDto | null;
  sourceDiagnostics?: Partial<Record<TransitSource, SourceDiagnosticsDto>>;
  pendingOutbox?: PendingOutboxEventDto[];
  isAdmin: boolean;
  isOffline?: boolean;
  isLoading?: boolean;
  nowMs?: number;
  onToggleSource: (source: TransitSource, options?: { enabled?: boolean; rateLimit?: number }) => Promise<boolean | void>;
  onPollSource?: (source: TransitSource) => Promise<boolean | void>;
  onOpenSimulationLab: () => void;
  busyAction: string | null;
}

export const IngestionSourcesView: React.FC<IngestionSourcesViewProps> = ({
  sources,
  ingestStatus,
  sourceDiagnostics,
  pendingOutbox = [],
  isAdmin,
  isOffline = false,
  isLoading = false,
  nowMs,
  onToggleSource,
  onPollSource,
  onOpenSimulationLab,
  busyAction
}) => {
  const [rateLimits, setRateLimits] = useState<Record<string, number>>({});
  const [rateDirty, setRateDirty] = useState<Record<string, boolean>>({});
  const [outboxOpen, setOutboxOpen] = useState<boolean>(false);
  const [pollingSource, setPollingSource] = useState<TransitSource | null>(null);

  function handleRateLimitChange(sourceKey: string, rawValue: string, reported: number | null) {
    const next = Math.max(1, Math.min(500, Number(rawValue) || 1));
    setRateLimits((prev) => ({ ...prev, [sourceKey]: next }));
    setRateDirty((prev) => ({
      ...prev,
      [sourceKey]: reported === null ? true : next !== reported
    }));
  }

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

      {isLoading && sources.length === 0 ? (
        <section className="card" style={{ textAlign: 'center', padding: '28px 18px', color: 'var(--text-muted)' }}>
          Connecting to Core Management (:8081)...
        </section>
      ) : isOffline && sources.length === 0 ? (
        <section className="card" style={{ textAlign: 'center', padding: '28px 18px', color: 'var(--text-muted)' }}>
          Core Management (:8081) is offline — unable to load configured ingestion connectors. Start Core or switch to Mock mode.
        </section>
      ) : (
        <section className="grid-2" style={{ alignItems: 'start' }}>
          {sources.map((src) => {
            const noLiveConnector = src.toggleable === false || src.source === 'SIMULATOR';
            const canPollNow =
              isAdmin &&
              Boolean(onPollSource) &&
              src.enabled &&
              (src.supportsManualPoll ?? (src.source !== 'HSL' && src.source !== 'SIMULATOR'));
            const supportsRateLimit = src.supportsRateLimit ?? src.source === 'HSL';
            const diag = sourceDiagnostics?.[src.source];
            const isPollingThis =
              busyAction === 'Poll Source' && (pollingSource === null || pollingSource === src.source);
            const rawReportedRate =
              diag?.rateLimit ??
              src.rateLimitPerSecond ??
              (src.source === 'HSL' ? ingestStatus?.hslRateLimit : null) ??
              null;
            const clampedReportedRate =
              rawReportedRate !== null && Number.isFinite(rawReportedRate)
                ? Math.max(1, Math.min(500, Math.round(rawReportedRate)))
                : null;
            const currentRateLimit = rateDirty[src.source]
              ? (rateLimits[src.source] ?? clampedReportedRate ?? 50)
              : (clampedReportedRate ?? rateLimits[src.source] ?? 50);
            const isRateUnchanged =
              clampedReportedRate !== null && currentRateLimit === clampedReportedRate;
            const showUnsavedBadge =
              Boolean(rateDirty[src.source]) ||
              (clampedReportedRate !== null && currentRateLimit !== clampedReportedRate);

            return (
              <div
                key={src.source}
                className="card"
                style={{
                  borderColor: 'var(--border-subtle)',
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
                      <h3 style={{ fontSize: 15 }}>{sourceCityLabel(src.source, src.displayName)}</h3>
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {canPollNow && onPollSource && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busyAction !== null}
                          title={`Trigger immediate HTTP poll for ${src.source}`}
                          onClick={async () => {
                            setPollingSource(src.source);
                            try {
                              await onPollSource(src.source);
                            } finally {
                              setPollingSource(null);
                            }
                          }}
                        >
                          <RefreshCw size={12} className={isPollingThis ? 'spin' : undefined} />
                          {isPollingThis ? 'Polling...' : 'Poll Now'}
                        </button>
                      )}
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
                    </div>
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
                    <RelativeAge iso={src.lastEventAt} nowMs={nowMs} />
                  </div>
                </div>

                {diag && (
                  <div
                    className="mono"
                    style={{
                      fontSize: 11.5,
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                      <span>{safeFixed(diag.eventsPerSecondLastMinute, 1, '0.0')} ev/s (1m)</span>
                      <span
                        style={{
                          color: diag.consecutiveFailures > 0 ? 'var(--terracotta-text)' : 'var(--text-muted)'
                        }}
                      >
                        {diag.consecutiveFailures} fail
                      </span>
                      {supportsRateLimit &&
                        diag.mqttDroppedThisProcess !== null &&
                        diag.mqttDroppedThisProcess !== undefined && (
                        <span
                          style={{
                            color: diag.mqttDroppedThisProcess > 0 ? 'var(--ochre-text)' : 'var(--text-muted)'
                          }}
                        >
                          {formatNumber(diag.mqttDroppedThisProcess)} MQTT dropped
                        </span>
                      )}
                    </div>
                    {diag.lastError && (
                      <div
                        style={{
                          color: 'var(--terracotta-text)',
                          fontSize: 11,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                        title={diag.lastError}
                      >
                        Last error: {diag.lastError}
                      </div>
                    )}
                  </div>
                )}

                {supportsRateLimit && isAdmin && (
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
                        <Gauge size={13} color="var(--citron-text)" />{' '}
                        {src.protocol === 'MQTT' || src.source === 'HSL'
                          ? 'MQTT Rate Limit (events/s)'
                          : 'Stream Rate Limit (events/s)'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {showUnsavedBadge && <span className="badge badge-citron">Unsaved</span>}
                        <span className="mono" style={{ fontSize: 12, color: 'var(--citron-text)', fontWeight: 700 }}>
                          {currentRateLimit} ev/s
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        type="range"
                        min={1}
                        max={500}
                        value={currentRateLimit}
                        onChange={(e) => handleRateLimitChange(src.source, e.target.value, clampedReportedRate)}
                        style={{ flex: 1, minWidth: 120, accentColor: 'var(--citron)' }}
                        aria-label={`${src.source} MQTT rate limit slider`}
                      />
                      <input
                        type="number"
                        min={1}
                        max={500}
                        className="input mono"
                        style={{ width: 76, padding: '4px 8px' }}
                        value={currentRateLimit}
                        onChange={(e) => handleRateLimitChange(src.source, e.target.value, clampedReportedRate)}
                        aria-label={`${src.source} MQTT rate limit numeric input`}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyAction !== null || isRateUnchanged}
                        onClick={async () => {
                          const ok = await onToggleSource(src.source, {
                            enabled: src.enabled,
                            rateLimit: currentRateLimit
                          });
                          if (ok === true) {
                            setRateDirty((prev) => ({ ...prev, [src.source]: false }));
                          }
                        }}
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
      )}

      {pendingOutbox.length > 0 && (
        <section className="card" style={{ padding: '12px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Pending Outbox</span>
              <span className="badge badge-ochre mono">{pendingOutbox.length}</span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={outboxOpen}
              onClick={() => setOutboxOpen((v) => !v)}
            >
              {outboxOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              {outboxOpen ? 'Hide' : 'Inspect'}
            </button>
          </div>

          {outboxOpen && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event ID</th>
                    <th>Attempts</th>
                    <th>Next Attempt</th>
                    <th>Last Error</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOutbox.map((ev) => (
                    <tr key={ev.eventId}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {ev.eventId}
                      </td>
                      <td className="mono">{ev.attempts}x</td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {formatTimeShort(ev.nextAttemptAt)}
                      </td>
                      <td style={{ fontSize: 12, color: ev.lastError ? 'var(--terracotta-text)' : 'var(--text-muted)' }}>
                        {ev.lastError || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
};
