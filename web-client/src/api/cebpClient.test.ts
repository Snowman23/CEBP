import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCebpClient, HttpError } from './cebpClient';

function setStoredSession(authOrigin: 'backend' | 'local-mock') {
  window.sessionStorage.setItem(
    'transitops-auth-session',
    JSON.stringify({
      user: {
        id: 'usr-1',
        username: 'admin',
        displayName: 'Admin',
        email: 'admin@transitops.io',
        role: 'ADMIN'
      },
      token: 'tok-123',
      issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      remember: false,
      authOrigin
    })
  );
}

describe('cebpClient contracts', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('does NOT auto-logout a local-mock session on 401 so re-auth banner can trigger', async () => {
    setStoredSession('local-mock');
    const onUnauthorized = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' })
    );

    const client = createCebpClient('live', { onUnauthorized });
    await expect(client.getSources()).rejects.toBeInstanceOf(HttpError);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('transitops-auth-session')).not.toBeNull();
  });

  it('clears session and invokes onUnauthorized on 401 for backend sessions', async () => {
    setStoredSession('backend');
    const onUnauthorized = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' })
    );

    const client = createCebpClient('live', { onUnauthorized });
    await expect(client.getSources()).rejects.toBeInstanceOf(HttpError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem('transitops-auth-session')).toBeNull();
  });

  it('rejects scaleCluster when backend returns HTTP 200 with a failure status payload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'FAILED: worker pool unreachable' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const client = createCebpClient('live');
    await expect(
      client.scaleCluster({ targetWorkerCount: 4, reason: 'Load test' })
    ).rejects.toThrow(/FAILED/i);
  });

  it('succeeds when scaleCluster returns SCALED even if operator reason mentions timeout/error', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'SCALED',
            decision: 'Scaled to 5 workers: Recover after worker timeout'
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            decision: 'Scaled to 4 workers: Recover after error spike'
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      );

    const client = createCebpClient('live');
    await expect(
      client.scaleCluster({ targetWorkerCount: 5, reason: 'Recover after worker timeout' })
    ).resolves.toMatchObject({ status: 'SCALED' });
    await expect(
      client.scaleCluster({ targetWorkerCount: 4, reason: 'Recover after error spike' })
    ).resolves.toMatchObject({ decision: 'Scaled to 4 workers: Recover after error spike' });
  });

  it('rejects scaleCluster on error field, FAILED status, legacy failure decision, or HTTP 502 and toggles autoscaler', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'SCALED', error: 'Worker pool unreachable' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'FAILED', decision: 'Unable to scale pool' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ decision: 'Scale request failed' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ targetWorkerCount: 4, status: 'FAILED', decision: 'Scale request failed' }), {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ autoScalingEnabled: false, decision: 'Autoscaler paused (manual mode)' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      );

    const client = createCebpClient('live');
    await expect(client.scaleCluster({ targetWorkerCount: 4, reason: 'Load' })).rejects.toThrow(/unreachable/i);
    await expect(client.scaleCluster({ targetWorkerCount: 4, reason: 'Load' })).rejects.toThrow(/Unable to scale/i);
    await expect(client.scaleCluster({ targetWorkerCount: 4, reason: 'Load' })).rejects.toThrow(/failed/i);
    await expect(client.scaleCluster({ targetWorkerCount: 4, reason: 'Load' })).rejects.toThrow(/502/);

    const res = await client.setAutoscalerEnabled(false);
    expect(res.autoScalingEnabled).toBe(false);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/v1/scaling/autoscaler?enabled=false'),
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('surfaces clean endpoint-not-exposed messages on 404 for pollSource and toggleSource', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Not Found', { status: 404, statusText: 'Not Found' }))
      .mockResolvedValueOnce(new Response('Not Found', { status: 404, statusText: 'Not Found' }));

    const client = createCebpClient('live');
    await expect(client.pollSource('TFNSW')).rejects.toThrow(
      /endpoint not exposed by the running Core service/i
    );
    await expect(client.toggleSource('HSL', { enabled: false })).rejects.toThrow(
      /endpoint not exposed by the running Core service/i
    );
  });

  it('returns null gracefully from getSourceDiagnostics on 404 (Day-1 Core stub)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Not Found', { status: 404, statusText: 'Not Found' })
    );

    const client = createCebpClient('live');
    await expect(client.getSourceDiagnostics('HSL')).resolves.toBeNull();
  });

  it('aborts in-flight requests when external AbortSignal fires', async () => {
    const controller = new AbortController();
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    const client = createCebpClient('live');
    const promise = client.getSources(controller.signal);
    controller.abort();
    await expect(promise).rejects.toThrow(/Aborted/i);
  });

  it('surfaces a clear timeout error when internal request timeout expires', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          })
      );

      const client = createCebpClient('live');
      const promise = client.getSources();
      const assertion = expect(promise).rejects.toThrow(/Request timed out after 5s/i);
      await vi.advanceTimersByTimeAsync(5000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports connecting status and falls back to default SSE message event', () => {
    const originalEventSource = globalThis.EventSource;
    const listeners = new Map<string, (ev: MessageEvent<string>) => void>();
    const fakeEs = {
      onopen: null as (() => void) | null,
      onerror: null as (() => void) | null,
      addEventListener: vi.fn((type: string, cb: (ev: MessageEvent<string>) => void) => {
        listeners.set(type, cb);
      }),
      close: vi.fn()
    };

    class MockEventSource {
      constructor() {
        return fakeEs as unknown as MockEventSource;
      }
    }

    vi.stubGlobal('EventSource', MockEventSource);
    try {
      const client = createCebpClient('live');
      const statuses: string[] = [];
      const routes: Array<{ routeId: string; source: string }> = [];

      const unsub = client.subscribeAnalyticsStream(
        (route) => routes.push({ routeId: route.routeId, source: route.source }),
        (status) => statuses.push(status)
      );

      expect(statuses[0]).toBe('connecting');
      fakeEs.onopen?.();
      expect(statuses).toContain('connected');

      const messageCb = listeners.get('message');
      expect(messageCb).toBeDefined();
      messageCb?.({
        data: JSON.stringify({
          source: 'TFNSW',
          transportMode: 'TRAIN',
          routeId: 'T1',
          routeName: 'T1 Western',
          analyzedEventsCount: 12,
          averageDelaySeconds: 45,
          p95DelaySeconds: 90,
          maxDelaySeconds: 120,
          onTimePercentage: 92,
          bunchedVehiclesCount: 0,
          speedAnomaliesCount: 0,
          averageSpeedMps: 14,
          healthStatus: 'HEALTHY',
          lastUpdatedAt: new Date().toISOString()
        })
      } as MessageEvent<string>);

      expect(routes).toEqual([{ routeId: 'T1', source: 'TFNSW' }]);
      unsub();
      expect(fakeEs.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal('EventSource', originalEventSource);
    }
  });

  it('simulateBurst omits source for ALL and encodes source for specific systems', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'PUBLISHED',
            topic: 'transit.events.raw',
            requestedCount: 200,
            publishedToKafka: 200
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'PUBLISHED',
            topic: 'transit.events.raw',
            requestedCount: 100,
            publishedToKafka: 100,
            targetSource: 'MTA'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const client = createCebpClient('live');
    await client.simulateBurst(200, 'ALL');
    expect(fetchSpy.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/ingest\/simulate-burst\?eventCount=200$/);

    await client.simulateBurst(100, 'MTA');
    expect(fetchSpy.mock.calls[1]?.[0]).toMatch(
      /\/api\/v1\/ingest\/simulate-burst\?eventCount=100&source=MTA$/
    );
  });

  it('devInjectJob passes optional source query parameter when provided', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'OK' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      );

    const client = createCebpClient('live');
    await client.devInjectJob('T1');
    expect(fetchSpy.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/dev\/inject-job\?routeId=T1$/);

    await client.devInjectJob('victoria', 'TFL');
    expect(fetchSpy.mock.calls[1]?.[0]).toMatch(
      /\/api\/v1\/dev\/inject-job\?routeId=victoria&source=TFL$/
    );
  });

  it('fetches agent status in live mode and returns null when unreachable', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            activeEngine: 'GEMINI_LLM',
            geminiConfigured: true,
            geminiModel: 'gemini-2.5-flash',
            scheduleEnabled: true,
            intervalMs: 120000,
            investigationInProgress: false,
            recordedRunsCount: 3,
            lastRunAt: '2026-12-13T20:00:00Z',
            activeMcpSseSessions: 1,
            registeredMcpToolsCount: 7
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockRejectedValueOnce(new Error('Connection refused'));

    const client = createCebpClient('live');
    await expect(client.getAgentStatus()).resolves.toMatchObject({
      activeEngine: 'GEMINI_LLM',
      geminiConfigured: true,
      registeredMcpToolsCount: 7
    });
    await expect(client.getAgentStatus()).resolves.toBeNull();
  });
});
