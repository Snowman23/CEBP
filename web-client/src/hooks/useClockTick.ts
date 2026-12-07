import { useCallback, useSyncExternalStore } from 'react';

interface TickerBucket {
  nowMs: number;
  listeners: Set<() => void>;
  timerId: number | null;
  visibilityHandler: (() => void) | null;
}

const buckets = new Map<number, TickerBucket>();

function getOrCreateBucket(intervalMs: number): TickerBucket {
  let bucket = buckets.get(intervalMs);
  if (!bucket) {
    bucket = {
      nowMs: Date.now(),
      listeners: new Set(),
      timerId: null,
      visibilityHandler: null
    };
    buckets.set(intervalMs, bucket);
  }
  return bucket;
}

function startBucket(intervalMs: number, bucket: TickerBucket): void {
  if (bucket.timerId !== null || typeof window === 'undefined') return;

  const notify = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    bucket.nowMs = Date.now();
    for (const listener of bucket.listeners) {
      listener();
    }
  };

  bucket.timerId = window.setInterval(notify, intervalMs);
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      if (!document.hidden) notify();
    };
    bucket.visibilityHandler = onVisibility;
    document.addEventListener('visibilitychange', onVisibility);
  }
}

function stopBucket(intervalMs: number, bucket: TickerBucket): void {
  if (bucket.timerId !== null && typeof window !== 'undefined') {
    window.clearInterval(bucket.timerId);
    bucket.timerId = null;
  }
  if (bucket.visibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', bucket.visibilityHandler);
    bucket.visibilityHandler = null;
  }
  if (bucket.listeners.size === 0) {
    buckets.delete(intervalMs);
  }
}

function subscribeBucket(intervalMs: number, listener: () => void): () => void {
  const bucket = getOrCreateBucket(intervalMs);
  if (bucket.listeners.size === 0) {
    bucket.nowMs = Date.now();
  }
  bucket.listeners.add(listener);
  startBucket(intervalMs, bucket);

  return () => {
    bucket.listeners.delete(listener);
    if (bucket.listeners.size === 0) {
      stopBucket(intervalMs, bucket);
    }
  };
}

/**
 * Subscribes to a shared module-level clock ticker per interval bucket so leaf
 * components update independently without re-rendering parent containers.
 */
export function useClockTick(enabled = true, intervalMs = 1000): number {
  const safeInterval = Math.max(250, intervalMs);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) return () => {};
      return subscribeBucket(safeInterval, onStoreChange);
    },
    [enabled, safeInterval]
  );

  const getSnapshot = useCallback(() => {
    if (!enabled) return Date.now();
    return buckets.get(safeInterval)?.nowMs ?? Date.now();
  }, [enabled, safeInterval]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
