import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastNotice } from '../types/cebp';

interface TimerMeta {
  timerId: number | null;
  remainingMs: number;
  startedAt: number;
}

function defaultDurationForTone(tone: ToastNotice['tone']): number {
  return tone === 'terracotta' || tone === 'ochre' ? 8000 : 4500;
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const timersRef = useRef<Map<string, TimerMeta>>(new Map());

  const removeToast = useCallback((id: string) => {
    const meta = timersRef.current.get(id);
    if (meta?.timerId !== null && meta?.timerId !== undefined) {
      window.clearTimeout(meta.timerId);
    }
    timersRef.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, durationMs: number) => {
      const timerId = window.setTimeout(() => {
        removeToast(id);
      }, durationMs);
      timersRef.current.set(id, {
        timerId,
        remainingMs: durationMs,
        startedAt: Date.now()
      });
    },
    [removeToast]
  );

  const pushToast = useCallback(
    (title: string, tone: ToastNotice['tone'], detail?: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const durationMs = defaultDurationForTone(tone);
      setToasts((prev) => {
        const next = [...prev, { id, title, detail, tone }];
        while (next.length > 3) {
          const evicted = next.shift();
          if (evicted) {
            const meta = timersRef.current.get(evicted.id);
            if (meta?.timerId !== null && meta?.timerId !== undefined) {
              window.clearTimeout(meta.timerId);
            }
            timersRef.current.delete(evicted.id);
          }
        }
        return next;
      });
      scheduleDismiss(id, durationMs);
    },
    [scheduleDismiss]
  );

  const pauseToast = useCallback((id: string) => {
    const meta = timersRef.current.get(id);
    if (!meta || meta.timerId === null) return;
    window.clearTimeout(meta.timerId);
    const elapsed = Date.now() - meta.startedAt;
    timersRef.current.set(id, {
      timerId: null,
      remainingMs: Math.max(1200, meta.remainingMs - elapsed),
      startedAt: meta.startedAt
    });
  }, []);

  const resumeToast = useCallback(
    (id: string) => {
      const meta = timersRef.current.get(id);
      if (!meta || meta.timerId !== null) return;
      scheduleDismiss(id, meta.remainingMs);
    },
    [scheduleDismiss]
  );

  const clearToasts = useCallback(() => {
    for (const meta of timersRef.current.values()) {
      if (meta.timerId !== null) {
        window.clearTimeout(meta.timerId);
      }
    }
    timersRef.current.clear();
    setToasts([]);
  }, []);

  useEffect(() => {
    return () => {
      for (const meta of timersRef.current.values()) {
        if (meta.timerId !== null) {
          window.clearTimeout(meta.timerId);
        }
      }
      timersRef.current.clear();
    };
  }, []);

  return {
    toasts,
    pushToast,
    dismissToast: removeToast,
    pauseToast,
    resumeToast,
    clearToasts
  };
}
