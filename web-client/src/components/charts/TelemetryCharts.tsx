import React, { useState } from 'react';
import type { ClusterMetricSample } from '../../types/cebp';
import { formatTimeShort, safeFixed } from '../../utils/formatters';

interface LatencyTrendChartProps {
  samples: ClusterMetricSample[];
}

const SLA_THRESHOLD_MS = 2500;

function computeScrubIndex(
  e: React.PointerEvent<SVGSVGElement>,
  viewBoxWidth: number,
  padLeft: number,
  plotW: number,
  sampleCount: number,
  bucketMode: boolean
): number {
  const rect = e.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || sampleCount <= 1) return 0;
  const svgX = ((e.clientX - rect.left) / rect.width) * viewBoxWidth;
  const clampedX = Math.min(padLeft + plotW, Math.max(padLeft, svgX));
  const ratio = (clampedX - padLeft) / plotW;
  const idx = bucketMode ? Math.floor(ratio * sampleCount) : Math.round(ratio * (sampleCount - 1));
  return Math.min(sampleCount - 1, Math.max(0, idx));
}

export const LatencyTrendChart: React.FC<LatencyTrendChartProps> = ({ samples }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showSlaToggle, setShowSlaToggle] = useState<boolean>(false);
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

  const maxSample = Math.max(0, ...samples.map((s) => Math.max(s.p99, s.p95, s.p50)));
  const autoYMax = Math.ceil(Math.max(500, maxSample * 1.2) / 250) * 250;
  const showSlaLine = showSlaToggle || maxSample >= 2000;
  const yMax = showSlaLine ? Math.max(2750, autoYMax) : autoYMax;

  const xAt = (i: number) =>
    samples.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (samples.length - 1)) * plotW;
  const yAt = (val: number) => pad.top + plotH - (Math.min(yMax, Math.max(0, val)) / yMax) * plotH;

  const poly = (getter: (s: ClusterMetricSample) => number) =>
    samples.map((s, i) => `${xAt(i).toFixed(1)},${yAt(getter(s)).toFixed(1)}`).join(' ');

  const thresholdY = yAt(SLA_THRESHOLD_MS);
  const activeIdx = hoverIdx !== null && samples[hoverIdx] ? hoverIdx : samples.length - 1;
  const activeHover = samples[activeIdx];

  const handlePointerScrub = (e: React.PointerEvent<SVGSVGElement>) => {
    setHoverIdx(computeScrubIndex(e, width, pad.left, plotW, samples.length, false));
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx((prev) => {
        const cur = prev !== null && samples[prev] ? prev : samples.length - 1;
        return Math.max(0, cur - 1);
      });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx((prev) => {
        const cur = prev !== null && samples[prev] ? prev : samples.length - 1;
        return Math.min(samples.length - 1, cur + 1);
      });
    }
  };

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
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span className="dot" style={{ background: 'var(--moss)' }} /> p50
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span className="dot" style={{ background: 'var(--citron-stroke, var(--citron))' }} /> p95
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span className="dot" style={{ background: 'var(--ochre)' }} /> p99
          </span>
          {showSlaLine && (
            <span
              className="mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                color: 'var(--text-muted)',
                fontSize: 11.5,
                whiteSpace: 'nowrap'
              }}
            >
              --- 2500ms SLA
            </span>
          )}
          {!showSlaLine && yMax < SLA_THRESHOLD_MS && (
            <span className="badge badge-moss mono" style={{ fontSize: 10.5, padding: '1px 7px' }}>
              SLA 2500ms OK
            </span>
          )}
          {maxSample < 2000 && (
            <button
              type="button"
              className={`pill-btn ${showSlaToggle ? 'active' : ''}`}
              aria-pressed={showSlaToggle}
              onClick={() => setShowSlaToggle((v) => !v)}
              style={{ padding: '2px 8px', fontSize: 11 }}
            >
              Show 2500ms SLA
            </button>
          )}
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--citron-text)', fontWeight: 600 }}>
          {formatTimeShort(activeHover.timestamp)} · p50 {Math.round(activeHover.p50)}ms · p95{' '}
          {Math.round(activeHover.p95)}ms · p99 {Math.round(activeHover.p99)}ms
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        tabIndex={0}
        aria-label={`Cluster processing latency trend across ${samples.length} samples. Selected sample at ${formatTimeShort(activeHover.timestamp)}: p50 ${Math.round(activeHover.p50)}ms, p95 ${Math.round(activeHover.p95)}ms, p99 ${Math.round(activeHover.p99)}ms. Use left and right arrow keys to scrub samples.`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible', outlineOffset: 3, touchAction: 'pan-y' }}
        onPointerDown={handlePointerScrub}
        onPointerMove={handlePointerScrub}
        onMouseLeave={() => setHoverIdx(null)}
        onBlur={() => setHoverIdx(null)}
        onKeyDown={handleKeyDown}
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
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {showSlaLine && (
          <line
            x1={pad.left}
            y1={thresholdY}
            x2={width - pad.right}
            y2={thresholdY}
            stroke="var(--citron-stroke, var(--citron))"
            strokeDasharray="5 4"
            strokeOpacity={0.75}
            strokeWidth={1.3}
          />
        )}

        <polyline fill="none" stroke="var(--ochre)" strokeWidth={1.8} strokeOpacity={0.85} points={poly((s) => s.p99)} />
        <polyline fill="none" stroke="var(--citron-stroke, var(--citron))" strokeWidth={2.5} points={poly((s) => s.p95)} />
        <polyline fill="none" stroke="var(--moss)" strokeWidth={2.1} points={poly((s) => s.p50)} />

        <line
          x1={xAt(activeIdx)}
          y1={pad.top}
          x2={xAt(activeIdx)}
          y2={pad.top + plotH}
          stroke="var(--border-strong)"
          strokeDasharray="3 3"
        />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p99)} r={4} fill="var(--ochre)" stroke="var(--bg-surface)" strokeWidth={1.5} />
        <circle cx={xAt(activeIdx)} cy={yAt(activeHover.p95)} r={4.5} fill="var(--citron-stroke, var(--citron))" stroke="var(--bg-surface)" strokeWidth={1.5} />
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
              fontSize="11"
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
  const maxWorkers = Math.max(4, ...samples.map((s) => s.activeWorkers || 0));
  const barStep = plotW / samples.length;
  const barW = Math.max(6, barStep * 0.5);

  const centerX = (idx: number) => pad.left + idx * barStep + barStep / 2;
  const tpY = (val: number) => pad.top + plotH - (val / maxTp) * plotH;
  const workerY = (val: number) =>
    pad.top + plotH - (Math.min(maxWorkers, Math.max(0, val)) / maxWorkers) * plotH;

  const tpPoints = samples
    .map((s, idx) => `${centerX(idx).toFixed(1)},${tpY(s.throughput).toFixed(1)}`)
    .join(' ');

  const workerPoints =
    samples.length === 1
      ? `${pad.left.toFixed(1)},${workerY(samples[0].activeWorkers || 0).toFixed(1)} ${(pad.left + plotW).toFixed(1)},${workerY(samples[0].activeWorkers || 0).toFixed(1)}`
      : samples
          .flatMap((s, idx) => {
            const x = centerX(idx).toFixed(1);
            const y = workerY(s.activeWorkers || 0).toFixed(1);
            if (idx === 0) return [`${x},${y}`];
            const prevY = workerY(samples[idx - 1].activeWorkers || 0).toFixed(1);
            return [`${x},${prevY}`, `${x},${y}`];
          })
          .join(' ');

  const activeIdx = hoverIdx !== null && samples[hoverIdx] ? hoverIdx : samples.length - 1;
  const activeHover = samples[activeIdx];

  const handlePointerScrub = (e: React.PointerEvent<SVGSVGElement>) => {
    setHoverIdx(computeScrubIndex(e, width, pad.left, plotW, samples.length, true));
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx((prev) => {
        const cur = prev !== null && samples[prev] ? prev : samples.length - 1;
        return Math.max(0, cur - 1);
      });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx((prev) => {
        const cur = prev !== null && samples[prev] ? prev : samples.length - 1;
        return Math.min(samples.length - 1, cur + 1);
      });
    }
  };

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
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: 'var(--citron-bar, var(--citron))',
                opacity: 0.75,
                display: 'inline-block'
              }}
            />{' '}
            Queue Depth
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span className="dot" style={{ background: 'var(--moss)' }} /> Throughput (jobs/s)
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <span
              style={{
                width: 14,
                height: 0,
                borderTop: '2px dashed var(--chartreuse)',
                display: 'inline-block'
              }}
            />{' '}
            Active Workers
          </span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: 'var(--moss-text)', fontWeight: 600 }}>
          {formatTimeShort(activeHover.timestamp)} · {activeHover.waitingTasks} queued ·{' '}
          {safeFixed(activeHover.throughput, 1, '0.0')} jobs/s · {activeHover.activeWorkers} workers
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        tabIndex={0}
        aria-label={`Queue depth, throughput, and active workers trend across ${samples.length} samples. Selected sample at ${formatTimeShort(activeHover.timestamp)}: ${activeHover.waitingTasks} queued tasks, ${safeFixed(activeHover.throughput, 1, '0.0')} jobs per second, ${activeHover.activeWorkers} workers. Use left and right arrow keys to scrub samples.`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible', outlineOffset: 3, touchAction: 'pan-y' }}
        onPointerDown={handlePointerScrub}
        onPointerMove={handlePointerScrub}
        onMouseLeave={() => setHoverIdx(null)}
        onBlur={() => setHoverIdx(null)}
        onKeyDown={handleKeyDown}
      >
        {[0, 0.5, 1].map((r) => {
          const y = pad.top + plotH * (1 - r);
          return (
            <g key={r}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="var(--border-subtle)" strokeWidth={1} />
              <text x={pad.left - 6} y={y + 4} textAnchor="end" fill="var(--text-muted)" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(maxQueue * r)}
              </text>
              <text
                x={width - pad.right + 6}
                y={y + 4}
                textAnchor="start"
                fill="var(--moss-text)"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {(maxTp * r).toFixed(0)}/s
              </text>
            </g>
          );
        })}

        {samples.map((s, idx) => {
          const barH = (s.waitingTasks / maxQueue) * plotH;
          const h = s.waitingTasks > 0 ? Math.max(2, barH) : 0;
          const x = pad.left + idx * barStep + (barStep - barW) / 2;
          const y = pad.top + plotH - h;
          const isHovered = idx === activeIdx;
          return (
            <rect
              key={`${s.timestamp}-${idx}`}
              x={x}
              y={y}
              width={barW}
              height={h}
              rx={h > 0 ? 3 : 0}
              fill="var(--citron-bar, var(--citron))"
              fillOpacity={isHovered ? 0.92 : 0.55}
            />
          );
        })}

        <polyline fill="none" stroke="var(--moss)" strokeWidth={2.5} points={tpPoints} />
        <polyline
          fill="none"
          stroke="var(--chartreuse)"
          strokeDasharray="4 3"
          strokeWidth={1.6}
          strokeOpacity={0.85}
          points={workerPoints}
        />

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
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {formatTimeShort(samples[idx].timestamp)}
            </text>
          ))}
      </svg>
    </div>
  );
};
