import { useCallback, useEffect, useState } from 'react';
import { loadMockEngine, type CebpClient } from '../api/cebpClient';
import type {
  DataMode,
  RouteAnalyticsSummaryDto,
  SseStatus,
  TransitAnomalyDto,
  TransitOverviewDto
} from '../types/cebp';
import { safeFixed } from '../utils/formatters';

interface UseAnalyticsStreamOptions {
  enabled: boolean;
  mode: DataMode;
  client: CebpClient;
  ssePaused: boolean;
  onRouteUpdate: (route: RouteAnalyticsSummaryDto) => void;
  onOverviewUpdate: (overview: TransitOverviewDto) => void;
  onAnomaliesUpdate: (anomalies: TransitAnomalyDto[]) => void;
}

export function useAnalyticsStream({
  enabled,
  mode,
  client,
  ssePaused,
  onRouteUpdate,
  onOverviewUpdate,
  onAnomaliesUpdate
}: UseAnalyticsStreamOptions) {
  const [sseStatus, setSseStatus] = useState<SseStatus>(
    mode === 'mock' ? 'simulated' : 'connecting'
  );
  const [sseEventCount, setSseEventCount] = useState<number>(0);
  const [lastSseRoute, setLastSseRoute] = useState<string | null>(null);

  const resetStreamCounters = useCallback(() => {
    setSseEventCount(0);
    setLastSseRoute(null);
  }, []);

  useEffect(() => {
    if (!enabled || mode !== 'mock' || ssePaused) return undefined;
    let disposed = false;
    const ticker = window.setInterval(() => {
      if (document.hidden) return;
      void loadMockEngine().then((engine) => {
        if (!disposed) engine.tick();
      });
    }, 3500);
    return () => {
      disposed = true;
      window.clearInterval(ticker);
    };
  }, [enabled, mode, ssePaused]);

  useEffect(() => {
    if (!enabled) return undefined;
    if (ssePaused) {
      setSseStatus('paused');
      return undefined;
    }

    let syncTimer: number | null = null;
    let lastSyncAt = 0;
    let disposed = false;
    const controller = new AbortController();

    const triggerDebouncedOverviewSync = () => {
      const runSync = async () => {
        lastSyncAt = Date.now();
        syncTimer = null;
        const [ovRes, anomRes] = await Promise.allSettled([
          client.getOverview(controller.signal),
          client.getAnomalies(undefined, undefined, controller.signal)
        ]);
        if (disposed) return;
        if (ovRes.status === 'fulfilled') onOverviewUpdate(ovRes.value);
        if (anomRes.status === 'fulfilled') onAnomaliesUpdate(anomRes.value);
      };

      const elapsed = Date.now() - lastSyncAt;
      if (elapsed >= 2000 && syncTimer === null) {
        void runSync();
      } else if (syncTimer === null) {
        syncTimer = window.setTimeout(() => {
          void runSync();
        }, Math.max(250, 2000 - elapsed));
      }
    };

    const unsubscribe = client.subscribeAnalyticsStream(
      (updatedRoute) => {
        setSseEventCount((c) => c + 1);
        setLastSseRoute(
          `${updatedRoute.source}:${updatedRoute.routeId} (${safeFixed(updatedRoute.averageDelaySeconds, 1)}s)`
        );
        onRouteUpdate(updatedRoute);
        triggerDebouncedOverviewSync();
      },
      (status) => setSseStatus(status)
    );

    return () => {
      disposed = true;
      controller.abort();
      if (syncTimer !== null) {
        window.clearTimeout(syncTimer);
      }
      unsubscribe();
    };
  }, [enabled, client, ssePaused, onRouteUpdate, onOverviewUpdate, onAnomaliesUpdate]);

  return {
    sseStatus,
    sseEventCount,
    lastSseRoute,
    resetStreamCounters
  };
}
