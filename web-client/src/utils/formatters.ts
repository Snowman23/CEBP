import type { AnomalySeverity, ProposalStatus, TransitSource, WorkerStatus } from '../types/cebp';

export function safeFixed(
  value: number | null | undefined,
  digits = 1,
  fallback = '—'
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value.toFixed(digits);
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatRelativeAge(
  iso: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (!iso) return 'never';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'unknown';
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export function secondsSince(
  iso: string | null | undefined,
  nowMs: number = Date.now()
): number {
  if (!iso) return 999;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 999;
  return Math.max(0, (nowMs - ts) / 1000);
}

export function formatNumber(n: number | null | undefined, fallback = '0'): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return n.toLocaleString();
}

export function sourceCityLabel(
  source: TransitSource | string | null | undefined,
  displayName?: string | null
): string {
  switch (source) {
    case 'TFNSW':
      return 'Sydney · TfNSW';
    case 'TFL':
      return 'London · TfL';
    case 'HSL':
      return 'Helsinki · HSL';
    case 'MTA':
      return 'New York · MTA';
    case 'SIMULATOR':
      return 'Burst Simulator';
    default: {
      const trimmed = displayName?.trim();
      return trimmed || source || 'Unknown';
    }
  }
}

export function workerStatusBadgeClass(status: WorkerStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'badge badge-moss';
    case 'BUSY':
      return 'badge badge-chartreuse';
    case 'STALE':
    case 'DRAINING':
      return 'badge badge-ochre';
    case 'DEAD':
      return 'badge badge-terracotta';
    default:
      return 'badge';
  }
}

export function severityBadgeClass(severity: AnomalySeverity): string {
  switch (severity) {
    case 'CRITICAL':
      return 'badge badge-terracotta';
    case 'HIGH':
      return 'badge badge-ochre';
    case 'MEDIUM':
      return 'badge badge-citron';
    case 'LOW':
      return 'badge badge-moss';
    default:
      return 'badge';
  }
}

export function proposalStatusBadgeClass(status: ProposalStatus): string {
  switch (status) {
    case 'PENDING':
      return 'badge badge-citron';
    case 'APPROVED':
      return 'badge badge-moss';
    case 'EXECUTED':
      return 'badge badge-chartreuse';
    case 'REJECTED':
      return 'badge badge-terracotta';
    default:
      return 'badge';
  }
}

export function healthBadgeClass(health: string): string {
  if (health === 'CRITICAL_DELAY') return 'badge badge-terracotta';
  if (health === 'MODERATE_DELAY') return 'badge badge-ochre';
  return 'badge badge-moss';
}
