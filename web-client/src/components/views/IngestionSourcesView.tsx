import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Flame, Power, Radio, Send, Wrench } from 'lucide-react';
import type { BurstResponse, SourceStatusDto, TransitSource } from '../../types/cebp';
import { formatNumber, formatRelativeAge, sourceCityLabel } from '../../utils/formatters';

interface IngestionSourcesViewProps {
  sources: SourceStatusDto[];
  lastBurst: BurstResponse | null;
  onToggleSource: (source: TransitSource) => Promise<void>;
  onSimulateBurst: (eventCount: number, sydneyOnly: boolean) => Promise<void>;
  onDevInjectRawEvents: (count: number) => Promise<void>;
  onDevInjectJob: (routeId: string) => Promise<void>;
  busyAction: string | null;
}

const PRESET_BURST_SIZES = [25, 50, 200, 500, 1000];

export const IngestionSourcesView: React.FC<IngestionSourcesViewProps> = ({
  sources,
  lastBurst,
  onToggleSource,
  onSimulateBurst,
  onDevInjectRawEvents,
  onDevInjectJob,
  busyAction
}) => {
  const [eventCount, setEventCount] = useState<number>(100);
  const [sydneyOnly, setSydneyOnly] = useState<boolean>(true);
  const [showSampleJson, setShowSampleJson] = useState<boolean>(true);
  const [showDevTools, setShowDevTools] = useState<boolean>(false);
  const [devRawCount, setDevRawCount] = useState<number>(25);
  const [devRouteId, setDevRouteId] = useState<string>('T1');

  return (
    <>
      {/* 4 Public Transit Connectors */}
      <section className="grid-2">
        {sources.map((src) => {
          const isInitialScope = src.source === 'TFNSW';
          return (
            <div
              key={src.source}
              className="card"
              style={{
                borderColor: isInitialScope ? 'var(--citron-border)' : 'var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`dot ${src.enabled ? 'online pulse-dot' : 'offline'}`} />
                      <h3 style={{ fontSize: 15.5 }}>{sourceCityLabel(src.source)}</h3>
                      {isInitialScope && <span className="badge badge-citron">INITIAL SCOPE</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {src.displayName}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${src.enabled ? 'btn-moss' : ''}`}
                    disabled={busyAction !== null}
                    onClick={() => void onToggleSource(src.source)}
                  >
                    <Power size={13} />
                    {src.enabled ? 'Enabled' : 'Paused'}
                  </button>
                </div>

                <div
                  style={{
                    marginTop: 12,
                    padding: '9px 11px',
                    background: 'var(--bg-inset)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 10
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>INGESTED EVENTS</div>
                    <div className="mono" style={{ fontSize: 19, fontWeight: 600, color: 'var(--citron-bright)' }}>
                      {formatNumber(src.ingestedEventsCount)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>LAST EVENT</div>
                    <div className="mono" style={{ fontSize: 13.5, marginTop: 3 }}>
                      {formatRelativeAge(src.lastEventAt)}
                    </div>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-chartreuse">{src.mode}</span>
                <span
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    maxWidth: '100%',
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

      {/* Kafka Burst Generator */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Flame size={17} color="var(--citron)" /> Normalized Transit Event Burst Generator
            </div>
            <div className="card-desc">
              Publishes canonical <code className="mono">NormalizedTransitEvent</code> batches to{' '}
              <code className="mono">POST /api/v1/ingest/simulate-burst</code> → Kafka{' '}
              <code className="mono">transit.events.raw</code>.
            </div>
          </div>
          <span className="badge badge-moss">
            <Radio size={12} /> Topic: transit.events.raw
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
            padding: '12px 14px',
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 600 }}>Batch Size:</span>
            <div className="pill-row">
              {PRESET_BURST_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`pill-btn mono ${eventCount === size ? 'active' : ''}`}
                  onClick={() => setEventCount(size)}
                >
                  {size}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={5000}
              className="input mono"
              style={{ width: 92 }}
              value={eventCount}
              onChange={(e) => setEventCount(Math.max(1, Number(e.target.value) || 1))}
              aria-label="Custom burst event count"
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="segmented-control">
              <button
                type="button"
                className={`segmented-btn ${sydneyOnly ? 'active-live' : ''}`}
                onClick={() => setSydneyOnly(true)}
              >
                TfNSW Sydney Only
              </button>
              <button
                type="button"
                className={`segmented-btn ${!sydneyOnly ? 'active-mock' : ''}`}
                onClick={() => setSydneyOnly(false)}
              >
                Multi-City Mix
              </button>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={busyAction !== null}
              onClick={() => void onSimulateBurst(eventCount, sydneyOnly)}
            >
              <Send size={14} /> Trigger Kafka Burst
            </button>
          </div>
        </div>

        {lastBurst && (
          <div style={{ marginTop: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                marginBottom: 8
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-moss">{lastBurst.status}</span>
                <span className="mono" style={{ fontSize: 12.5 }}>
                  publishedToKafka: <strong>{lastBurst.publishedToKafka}</strong> / {lastBurst.requestedCount}
                </span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  topic: {lastBurst.topic}
                </span>
              </div>
              {lastBurst.sampleEvent && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowSampleJson((v) => !v)}
                >
                  {showSampleJson ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  {showSampleJson ? 'Hide Sample Event' : 'Show Sample Event'}
                </button>
              )}
            </div>
            {showSampleJson && lastBurst.sampleEvent && (
              <pre className="json-box">{JSON.stringify(lastBurst.sampleEvent, null, 2)}</pre>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Dev Injection Tools */}
      <section className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <div className="card-title">
              <Wrench size={16} color="var(--lichen)" /> Standalone Dev &amp; Bypass Triggers
            </div>
            <div className="card-desc">
              Directly inject events into Worker Manager (:8082) or test jobs into Analysis Worker (:8091).
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setShowDevTools((v) => !v)}>
            {showDevTools ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showDevTools ? 'Collapse' : 'Expand Tools'}
          </button>
        </div>

        {showDevTools && (
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: 14
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Worker Manager Dev Batcher (:8082)</div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 10 }}>
                POST /api/v1/dev/inject-raw-events?count={devRawCount}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  className="input mono"
                  style={{ width: 96 }}
                  value={devRawCount}
                  onChange={(e) => setDevRawCount(Math.max(1, Number(e.target.value) || 1))}
                />
                <button
                  type="button"
                  className="btn btn-moss btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void onDevInjectRawEvents(devRawCount)}
                >
                  Inject Raw Events
                </button>
              </div>
            </div>

            <div
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: 14
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Direct Analysis Worker Job (:8091)</div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 10 }}>
                POST /api/v1/dev/inject-job?routeId={devRouteId}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="input mono"
                  style={{ width: 110 }}
                  value={devRouteId}
                  onChange={(e) => setDevRouteId(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-moss btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void onDevInjectJob(devRouteId)}
                >
                  Execute Test Job
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </>
  );
};
