import React, { useState } from 'react';
import type { ClusterMetricSample } from '../../types/cebp';
import { formatTimeShort } from '../../utils/formatters';

interface LatencyTrendChartProps {
  samples: ClusterMetricSample[];
}

export const LatencyTrendChart: React.FC<LatencyTrendChartProps> = ({ samples }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 760;
  const height = 220;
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
          <span style={{ color: 'var(--text-muted)' }}>--- 2500ms SLA</span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--citron-text)', fontWeight: 600 }}>
          {formatTimeShort(activeHover.timestamp)} · p50 {activeHover.p50}ms · p95 {activeHover.p95}ms · p99{' '}
          {activeHover.p99}ms
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        onMouseLeave={() => setHoverIdx(null)}
      >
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

        <line
          x1={pad.left}
          y1={thresholdY}
          x2={width - pad.right}
          y2={thresholdY}
          stroke="var(--citron)"
          strokeDasharray="5 4"
          strokeOpacity={0.75}
          strokeWidth={1.3}
        />

        <polyline fill="none" stroke="var(--ochre)" strokeWidth={1.8} strokeOpacity={0.85} points={poly((s) => s.p99)} />
        <polyline fill="none" stroke="var(--citron)" strokeWidth={2.5} points={poly((s) => s.p95)} />
        <polyline fill="none" stroke="var(--moss)" strokeWidth={2.1} points={poly((s) => s.p50)} />

        <line
          x1={xAt(activeIdx)}
          y1={pad.top}
          x2={xAt(activeIdx)}
          y2={pad.top + plotH}
          stroke="var(--border-strong)"
          strokeDasharray="3 3"
        />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p95)} r={4.5} fill="var(--citron)" stroke="var(--bg-surface)" strokeWidth={1.5} />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p50)} r={3.8} fill="var(--moss)" stroke="var(--bg-surface)" strokeWidth={1.5} />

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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 760;
  const height = 220;
  const pad = { top: 20, right: 44, bottom: 28, left: 38 };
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
  const barW = Math.max(6, barStep * 0.5);

  const centerX = (idx: number) => pad.left + idx * barStep + barStep / 2;
  const tpY = (val: number) => pad.top + plotH - (val / maxTp) * plotH;

  const tpPoints = samples
    .map((s, idx) => `${centerX(idx).toFixed(1)},${tpY(s.throughput).toFixed(1)}`)
    .join(' ');

  const activeIdx = hoverIdx !== null && samples[hoverIdx] ? hoverIdx : samples.length - 1;
  const activeHover = samples[activeIdx];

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
            <span className="dot" style={{ background: 'var(--moss)' }} /> Throughput (jobs/s)
          </span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--moss-text)', fontWeight: 600 }}>
          {formatTimeShort(activeHover.timestamp)} · {activeHover.waitingTasks} queued ·{' '}
          {activeHover.throughput.toFixed(1)} jobs/s
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        onMouseLeave={() => setHoverIdx(null)}
      >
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
                fill="var(--moss-text)"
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
          const isHovered = idx === activeIdx;
          return (
            <rect
              key={`${s.timestamp}-${idx}`}
              x={x}
              y={y}
              width={barW}
              height={Math.max(2, barH)}
              rx={3}
              fill="var(--citron)"
              fillOpacity={isHovered ? 0.92 : 0.55}
            />
          );
        })}

        <polyline fill="none" stroke="var(--moss)" strokeWidth={2.5} points={tpPoints} />

        <line
          x1={centerX(activeIdx)}
          y1={pad.top}
          x2={centerX(activeIdx)}
          y2={pad.top + plotH}
          stroke="var(--border-strong)"
          strokeDasharray="3 3"
        />
        <circle
          cx={centerX(activeIdx)}
          cy={tpY(activeHover.throughput)}
          r={4.5}
          fill="var(--moss)"
          stroke="var(--bg-surface)"
          strokeWidth={1.5}
        />

        {samples.map((s, idx) => (
          <rect
            key={`hit-${s.timestamp}-${idx}`}
            x={pad.left + idx * barStep}
            y={pad.top}
            width={barStep}
            height={plotH}
            fill="transparent"
            onMouseEnter={() => setHoverIdx(idx)}
          />
        ))}

        {[0, Math.floor((samples.length - 1) / 2), samples.length - 1]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .map((idx) => (
            <text
              key={idx}
              x={centerX(idx)}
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
