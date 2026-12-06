import React, { useState } from 'react';
import type { ClusterMetricSample, TransitSource } from '../../types/cebp';
import { formatTimeShort, sourceCityLabel } from '../../utils/formatters';

interface LatencyTrendChartProps {
  samples: ClusterMetricSample[];
}

export const LatencyTrendChart: React.FC<LatencyTrendChartProps> = ({ samples }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 620;
  const height = 210;
  const pad = { top: 18, right: 16, bottom: 28, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (samples.length === 0) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
        Waiting for cluster latency samples...
      </div>
    );
  }

  const maxRaw = Math.max(2700, ...samples.map((s) => Math.max(s.p99, s.p95)));
  const yMax = Math.ceil(maxRaw / 500) * 500;

  const xAt = (i: number) =>
    samples.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (samples.length - 1)) * plotW;
  const yAt = (val: number) => pad.top + plotH - (Math.min(yMax, Math.max(0, val)) / yMax) * plotH;

  const poly = (getter: (s: ClusterMetricSample) => number) =>
    samples.map((s, i) => `${xAt(i).toFixed(1)},${yAt(getter(s)).toFixed(1)}`).join(' ');

  const thresholdY = yAt(2500);
  const activeHover = hoverIdx !== null && samples[hoverIdx] ? samples[hoverIdx] : samples[samples.length - 1];
  const activeIdx = hoverIdx !== null && samples[hoverIdx] ? hoverIdx : samples.length - 1;

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 8
        }}
      >
        <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="dot" style={{ background: 'var(--moss)' }} /> p50
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="dot" style={{ background: 'var(--citron)' }} /> p95
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="dot" style={{ background: 'var(--ochre)' }} /> p99
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-muted)' }}>
            --- 2500ms scale-up SLA
          </span>
        </div>
        <div className="mono" style={{ fontSize: 11.5, color: 'var(--citron-bright)' }}>
          {formatTimeShort(activeHover.timestamp)} · p50 {activeHover.p50}ms · p95 {activeHover.p95}ms · p99{' '}
          {activeHover.p99}ms
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Horizontal grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = pad.top + plotH * (1 - ratio);
          const tickVal = Math.round(yMax * ratio);
          return (
            <g key={ratio}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="var(--border-subtle)" strokeWidth={1} />
              <text
                x={pad.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--text-muted)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {/* Scale-up threshold */}
        <line
          x1={pad.left}
          y1={thresholdY}
          x2={width - pad.right}
          y2={thresholdY}
          stroke="var(--citron)"
          strokeDasharray="5 4"
          strokeOpacity={0.6}
          strokeWidth={1.2}
        />

        {/* Polylines */}
        <polyline fill="none" stroke="var(--ochre)" strokeWidth={1.8} strokeOpacity={0.85} points={poly((s) => s.p99)} />
        <polyline fill="none" stroke="var(--citron)" strokeWidth={2.4} points={poly((s) => s.p95)} />
        <polyline fill="none" stroke="var(--moss)" strokeWidth={2} points={poly((s) => s.p50)} />

        {/* Hover guide */}
        <line
          x1={xAt(activeIdx)}
          y1={pad.top}
          x2={xAt(activeIdx)}
          y2={pad.top + plotH}
          stroke="var(--border-strong)"
          strokeDasharray="3 3"
        />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p95)} r={4} fill="var(--citron)" stroke="var(--bg-canvas)" strokeWidth={1.5} />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p50)} r={3.5} fill="var(--moss)" stroke="var(--bg-canvas)" strokeWidth={1.5} />

        {/* Invisible hover columns */}
        {samples.map((s, idx) => {
          const colW = samples.length > 1 ? plotW / (samples.length - 1) : plotW;
          return (
            <rect
              key={`${s.timestamp}-${idx}`}
              x={xAt(idx) - colW / 2}
              y={pad.top}
              width={colW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}

        {/* X labels (first, middle, last) */}
        {[0, Math.floor((samples.length - 1) / 2), samples.length - 1]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .map((idx) => (
            <text
              key={idx}
              x={xAt(idx)}
              y={height - 6}
              textAnchor="middle"
              fill="var(--text-muted)"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              {formatTimeShort(samples[idx].timestamp)}
            </text>
          ))}
      </svg>
    </div>
  );
};

interface QueueThroughputSparkProps {
  samples: ClusterMetricSample[];
}

export const QueueThroughputSpark: React.FC<QueueThroughputSparkProps> = ({ samples }) => {
  const width = 460;
  const height = 210;
  const pad = { top: 22, right: 40, bottom: 28, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (samples.length === 0) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
        No queue samples recorded yet.
      </div>
    );
  }

  const maxQueue = Math.max(12, ...samples.map((s) => s.waitingTasks));
  const maxTp = Math.max(6, ...samples.map((s) => s.throughput));
  const barStep = plotW / samples.length;
  const barW = Math.max(4, barStep * 0.55);

  const tpPoints = samples
    .map((s, idx) => {
      const x = pad.left + idx * barStep + barStep / 2;
      const y = pad.top + plotH - (s.throughput / maxTp) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const latest = samples[samples.length - 1];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 8
        }}
      >
        <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: 'var(--citron)',
                opacity: 0.75,
                display: 'inline-block'
              }}
            />{' '}
            Queue Depth
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="dot" style={{ background: 'var(--chartreuse)' }} /> Throughput (jobs/s)
          </span>
        </div>
        <div className="mono" style={{ fontSize: 11.5, color: 'var(--chartreuse)' }}>
          {latest.waitingTasks} queued · {latest.throughput.toFixed(1)} jobs/s
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {[0, 0.5, 1].map((r) => {
          const y = pad.top + plotH * (1 - r);
          return (
            <g key={r}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="var(--border-subtle)" strokeWidth={1} />
              <text x={pad.left - 6} y={y + 4} textAnchor="end" fill="var(--text-muted)" fontSize="10" fontFamily="var(--font-mono)">
                {Math.round(maxQueue * r)}
              </text>
              <text
                x={width - pad.right + 6}
                y={y + 4}
                textAnchor="start"
                fill="var(--chartreuse)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {(maxTp * r).toFixed(0)}/s
              </text>
            </g>
          );
        })}

        {samples.map((s, idx) => {
          const barH = (s.waitingTasks / maxQueue) * plotH;
          const x = pad.left + idx * barStep + (barStep - barW) / 2;
          const y = pad.top + plotH - barH;
          return (
            <rect
              key={`${s.timestamp}-${idx}`}
              x={x}
              y={y}
              width={barW}
              height={Math.max(2, barH)}
              rx={2}
              fill="var(--citron)"
              fillOpacity={0.55}
            />
          );
        })}

        <polyline fill="none" stroke="var(--chartreuse)" strokeWidth={2.4} points={tpPoints} />
      </svg>
    </div>
  );
};

interface SourceDelayBarChartProps {
  averageDelayBySource: Record<string, number>;
  selectedSource?: TransitSource | 'ALL';
  onSelectSource?: (source: TransitSource) => void;
}

export const SourceDelayBarChart: React.FC<SourceDelayBarChartProps> = ({
  averageDelayBySource,
  selectedSource,
  onSelectSource
}) => {
  const orderedSources: TransitSource[] = ['TFNSW', 'TFL', 'HSL', 'MTA'];
  const entries = orderedSources
    .filter((s) => averageDelayBySource[s] !== undefined)
    .map((s) => ({ source: s, delay: averageDelayBySource[s] }));

  if (entries.length === 0) {
    return <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No source delay metrics available.</div>;
  }

  const maxDelay = Math.max(360, ...entries.map((e) => e.delay));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {entries.map((entry) => {
        const pct = Math.min(100, Math.round((entry.delay / maxDelay) * 100));
        const isCritical = entry.delay > 300;
        const isModerate = entry.delay > 150;
        const barColor = isCritical ? 'var(--terracotta)' : isModerate ? 'var(--citron)' : 'var(--moss)';
        const active = selectedSource === entry.source;

        return (
          <button
            key={entry.source}
            type="button"
            onClick={() => onSelectSource?.(entry.source)}
            style={{
              background: active ? 'var(--bg-elevated)' : 'var(--bg-inset)',
              border: `1px solid ${active ? 'var(--citron-border)' : 'var(--border-subtle)'}`,
              borderRadius: 'var(--radius-sm)',
              padding: '9px 11px',
              textAlign: 'left',
              cursor: onSelectSource ? 'pointer' : 'default',
              color: 'inherit'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 12.5 }}>
              <span style={{ fontWeight: 600 }}>
                {sourceCityLabel(entry.source)}
                {entry.source === 'TFNSW' && (
                  <span className="badge badge-citron" style={{ marginLeft: 8, fontSize: 10 }}>
                    INITIAL SCOPE
                  </span>
                )}
              </span>
              <span className="mono" style={{ color: barColor, fontWeight: 600 }}>
                {entry.delay.toFixed(1)}s avg
              </span>
            </div>
            <div className="meter-track" style={{ position: 'relative' }}>
              <div className="meter-fill" style={{ width: `${pct}%`, background: barColor }} />
            </div>
          </button>
        );
      })}
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
        <span>On-time SLA threshold: ≤ 180s</span>
        <span>Severe delay flag: &gt; 300s</span>
      </div>
    </div>
  );
};

interface PunctualityRingProps {
  percentage: number;
  label?: string;
}

export const PunctualityRing: React.FC<PunctualityRingProps> = ({ percentage, label = 'On-Time SLA' }) => {
  const clamped = Math.max(0, Math.min(100, percentage));
  const r = 44;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped / 100);
  const stroke = clamped >= 85 ? 'var(--moss)' : clamped >= 70 ? 'var(--citron)' : 'var(--ochre)';

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg width="112" height="112" viewBox="0 0 112 112">
        <circle cx="56" cy="56" r={r} fill="none" stroke="var(--bg-inset)" strokeWidth="10" />
        <circle
          cx="56"
          cy="56"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 56 56)"
          style={{ transition: 'stroke-dashoffset 0.35s ease' }}
        />
        <text
          x="56"
          y="54"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontSize="18"
          fontWeight="700"
          fontFamily="var(--font-mono)"
        >
          {clamped.toFixed(1)}%
        </text>
        <text x="56" y="71" textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontFamily="var(--font-sans)">
          {label}
        </text>
      </svg>
    </div>
  );
};
