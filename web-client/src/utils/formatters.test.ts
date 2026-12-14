import { describe, expect, it } from 'vitest';
import {
  formatNumber,
  formatRelativeAge,
  formatTimeShort,
  safeFixed,
  secondsSince,
  sourceCityLabel
} from './formatters';

describe('formatters null-safety & relative age', () => {
  it('safeFixed guards null, undefined, NaN, and Infinity', () => {
    expect(safeFixed(12.345, 1)).toBe('12.3');
    expect(safeFixed(0, 1)).toBe('0.0');
    expect(safeFixed(null, 1)).toBe('—');
    expect(safeFixed(undefined, 2, 'N/A')).toBe('N/A');
    expect(safeFixed(Number.NaN, 1)).toBe('—');
    expect(safeFixed(Number.POSITIVE_INFINITY, 1)).toBe('—');
  });

  it('formatNumber handles invalid numbers safely', () => {
    expect(formatNumber(1234)).toBe((1234).toLocaleString());
    expect(formatNumber(null)).toBe('0');
    expect(formatNumber(undefined, '—')).toBe('—');
    expect(formatNumber(Number.NaN, '—')).toBe('—');
  });

  it('formatRelativeAge and secondsSince honor custom nowMs tick', () => {
    const base = Date.UTC(2026, 11, 7, 10, 0, 0);
    const iso = new Date(base).toISOString();
    expect(formatRelativeAge(iso, base + 12_000)).toBe('12s ago');
    expect(formatRelativeAge(iso, base + 180_000)).toBe('3m ago');
    expect(formatRelativeAge(null, base)).toBe('never');
    expect(secondsSince(iso, base + 9_500)).toBeCloseTo(9.5, 1);
    expect(secondsSince('not-a-date', base)).toBe(999);
  });

  it('formatTimeShort handles missing or invalid timestamps', () => {
    expect(formatTimeShort(null)).toBe('—');
    expect(formatTimeShort('bad-iso')).toBe('—');
    expect(formatTimeShort('2026-12-07T08:05:09Z')).toMatch(/\d{2}:\d{2}:\d{2}/);
  });

  it('sourceCityLabel formats built-in sources and gracefully falls back for custom sources', () => {
    expect(sourceCityLabel('TFNSW')).toBe('Sydney · TfNSW');
    expect(sourceCityLabel('TFL')).toBe('London · TfL');
    expect(sourceCityLabel('HSL')).toBe('Helsinki · HSL');
    expect(sourceCityLabel('MTA')).toBe('New York · MTA');
    expect(sourceCityLabel('SIMULATOR')).toBe('Burst Simulator');
    expect(sourceCityLabel('STIB', 'STIB Brussels')).toBe('STIB Brussels');
    expect(sourceCityLabel('STIB')).toBe('STIB');
    expect(sourceCityLabel(null)).toBe('Unknown');
  });
});
