import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockEngine } from '../../api/mockEngine';
import { LatencyTrendChart, QueueThroughputSpark } from '../charts/TelemetryCharts';
import { LoginView } from '../auth/LoginView';
import { ConfirmActionButton } from '../common/ConfirmActionButton';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { AiAgentMcpView } from './AiAgentMcpView';
import { IngestionSourcesView } from './IngestionSourcesView';
import { McpPlaygroundPanel } from './McpPlaygroundPanel';
import { PipelineStatusStrip } from './PipelineStatusStrip';
import { SimulationLabView } from './SimulationLabView';
import { TransitAnalyticsView } from './TransitAnalyticsView';
import { WorkerClusterView } from './WorkerClusterView';

describe('TelemetryCharts', () => {
  it('auto-scales latency chart, renders p99 hover dot, and toggles SLA line', () => {
    const samples = [
      { timestamp: '2026-12-07T10:00:00Z', p50: 80, p95: 260, p99: 520, waitingTasks: 0, throughput: 3.2, activeWorkers: 3 },
      { timestamp: '2026-12-07T10:01:00Z', p50: 95, p95: 310, p99: 610, waitingTasks: 5, throughput: 4.1, activeWorkers: 3 }
    ];
    const { container } = render(<LatencyTrendChart samples={samples} />);
    expect(screen.getByRole('img', { name: /Cluster processing latency/i })).toBeInTheDocument();
    expect(screen.getByText(/SLA 2500ms OK/i)).toBeInTheDocument();
    // p50, p95, and p99 hover circles all rendered
    expect(container.querySelectorAll('circle').length).toBe(3);

    fireEvent.click(screen.getByRole('button', { name: /Show 2500ms SLA/i }));
    expect(screen.getByRole('button', { name: /2500ms SLA/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not render zero-queue bars poking below the X-axis baseline', () => {
    const samples = [
      { timestamp: '2026-12-07T10:00:00Z', p50: 80, p95: 200, p99: 400, waitingTasks: 0, throughput: 2.0, activeWorkers: 2 }
    ];
    const { container } = render(<QueueThroughputSpark samples={samples} />);
    expect(screen.getByRole('img', { name: /Queue depth, throughput/i })).toBeInTheDocument();
    const bars = Array.from(container.querySelectorAll('rect')).filter((r) => r.getAttribute('fill') !== 'transparent');
    expect(bars.every((bar) => Number(bar.getAttribute('height')) === 0)).toBe(true);
  });
});

describe('Common primitives', () => {
  it('ConfirmActionButton requires 2 clicks, updates accessible name when armed, and resets on Escape', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmActionButton
        label="Kill"
        confirmLabel="Confirm Kill?"
        ariaLabel="Kill worker worker-1"
        confirmAriaLabel="Confirm kill worker worker-1"
        onConfirm={onConfirm}
      />
    );

    const btn = screen.getByRole('button', { name: 'Kill worker worker-1' });
    fireEvent.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm kill worker worker-1' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Confirm kill worker worker-1' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Kill worker worker-1' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kill worker worker-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm kill worker worker-1' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('ErrorBoundary catches crashes cleanly without taking down the app', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken: React.FC = () => {
      throw new Error('Synthetic DTO crash');
    };
    render(
      <ErrorBoundary viewLabel="Test Panel">
        <Broken />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Test Panel failed to render/i);
    expect(screen.getByText(/Synthetic DTO crash/i)).toBeInTheDocument();
    spy.mockRestore();
  });
});

describe('All 5 views smoke tests (offline & populated)', () => {
  it('TransitAnalyticsView shows offline states and opens RouteDetailDrawer on row click', () => {
    const { rerender } = render(
      <TransitAnalyticsView
        overview={null}
        routes={[]}
        anomalies={[]}
        sseStatus="error"
        sseEventCount={0}
        lastSseRoute={null}
        ssePaused={false}
        isOffline={true}
        onToggleSsePaused={vi.fn()}
        onAskAiForAnomaly={vi.fn()}
        onPrefillMcp={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Analytics Results \(:8083\) is offline/i)).toHaveLength(2);

    const routes = mockEngine.getRoutes();
    rerender(
      <TransitAnalyticsView
        overview={mockEngine.getOverview()}
        routes={routes}
        anomalies={mockEngine.getAnomalies()}
        sseStatus="simulated"
        sseEventCount={4}
        lastSseRoute="TFNSW:T1 (328.4s)"
        ssePaused={false}
        isOffline={false}
        onToggleSsePaused={vi.fn()}
        onAskAiForAnomaly={vi.fn()}
        onPrefillMcp={vi.fn()}
      />
    );
    const firstRow = screen.getByRole('row', { name: new RegExp(routes[0].routeId, 'i') });
    firstRow.focus();
    fireEvent.click(screen.getByText(routes[0].routeName));
    expect(screen.getByRole('dialog', { name: routes[0].routeName })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close route details' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(firstRow);
  });

  it('PipelineStatusStrip renders AI / MCP and navigates when clicked, and QueueThroughputSpark reports activeWorkers', () => {
    const onSelectView = vi.fn();
    render(
      <PipelineStatusStrip
        overview={mockEngine.getOverview()}
        routesCount={4}
        pendingProposalsCount={2}
        onSelectView={onSelectView}
      />
    );
    const mcpButton = screen.getByRole('button', { name: /AI \/ MCP/i });
    expect(mcpButton).toHaveTextContent(/2 pending/i);
    fireEvent.click(mcpButton);
    expect(onSelectView).toHaveBeenCalledWith('agent');

    const samples = [
      { timestamp: '2026-12-07T10:00:00Z', p50: 80, p95: 200, p99: 400, waitingTasks: 5, throughput: 3.4, activeWorkers: 4 }
    ];
    render(<QueueThroughputSpark samples={samples} />);
    expect(screen.getByRole('img', { name: /4 workers/i })).toBeInTheDocument();
    expect(screen.getByText(/4 workers/i)).toBeInTheDocument();
  });

  it('WorkerClusterView DLQ master Select All checkbox selects all un-replayed jobs', () => {
    render(
      <WorkerClusterView
        cluster={mockEngine.getClusterStatus()}
        failedJobs={mockEngine.getFailedJobs()}
        metricHistory={mockEngine.getMetricHistory()}
        isAdmin={true}
        isOffline={false}
        onScaleCluster={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onReplayFailedJobs={vi.fn().mockResolvedValue(true)}
        busyAction={null}
      />
    );

    const selectAll = screen.getByRole('checkbox', { name: /Select all un-replayed DLQ jobs/i });
    fireEvent.click(selectAll);
    expect(screen.getByRole('button', { name: /Replay Selected \(1\)/i })).toBeEnabled();
    fireEvent.click(selectAll);
    expect(screen.getByRole('button', { name: /Replay Selected \(0\)/i })).toBeDisabled();
  });

  it('AiAgentMcpView preserves queued prefill when offline in Live mode and McpPlaygroundPanel renders enum/boolean inputs', async () => {
    render(
      <AiAgentMcpView
        mode="live"
        isOffline={true}
        proposals={[]}
        agentRuns={[]}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onUpdateProposalStatus={vi.fn().mockResolvedValue(true)}
        onFetchProposalExecution={vi.fn().mockResolvedValue(null)}
        onCallMcpJsonRpc={vi.fn().mockRejectedValue(new Error('offline'))}
        mcpPrefill={{
          id: 42,
          toolName: 'propose_transit_mitigation',
          args: { source: 'TFNSW', route_id: 'T1', reason: 'Severe delay' }
        }}
        busyAction={null}
      />
    );
    expect(screen.getByText('Queued MCP Prefill')).toBeInTheDocument();
    expect(screen.getByText('propose_transit_mitigation')).toBeInTheDocument();

    const onCallMcpJsonRpc = vi
      .fn()
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, result: {} })
      .mockResolvedValueOnce({
        jsonrpc: '2.0',
        id: 2,
        result: {
          tools: [
            {
              name: 'custom_probe',
              description: 'Test boolean and enum arguments',
              inputSchema: {
                type: 'object',
                properties: {
                  mode: { type: 'string', enum: ['FAST', 'FULL'] },
                  dry_run: { type: 'boolean', description: 'Preview only' }
                }
              }
            }
          ]
        }
      });

    render(
      <McpPlaygroundPanel
        mode="live"
        isOffline={false}
        isActive={true}
        onCallMcpJsonRpc={onCallMcpJsonRpc}
      />
    );

    expect(await screen.findByRole('combobox')).toHaveValue('FAST');
    expect(screen.getAllByText('custom_probe').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('IngestionSourcesView, WorkerClusterView, AiAgentMcpView, and SimulationLabView render cleanly', () => {
    render(
      <IngestionSourcesView
        sources={mockEngine.getSources()}
        ingestStatus={mockEngine.getIngestStatus()}
        sourceDiagnostics={{ HSL: mockEngine.getSourceDiagnostics('HSL') }}
        isAdmin={true}
        isOffline={false}
        onToggleSource={vi.fn().mockResolvedValue(true)}
        onPollSource={vi.fn().mockResolvedValue(true)}
        onOpenSimulationLab={vi.fn()}
        busyAction={null}
      />
    );
    expect(screen.getByText(/Configured Public Transit Feeds/i)).toBeInTheDocument();

    render(
      <WorkerClusterView
        cluster={mockEngine.getClusterStatus()}
        failedJobs={mockEngine.getFailedJobs()}
        metricHistory={mockEngine.getMetricHistory()}
        isAdmin={true}
        isOffline={false}
        onScaleCluster={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onReplayFailedJobs={vi.fn().mockResolvedValue(true)}
        busyAction={null}
      />
    );
    expect(screen.getByText(/Registered Analysis Workers/i)).toBeInTheDocument();

    render(
      <AiAgentMcpView
        mode="live"
        isOffline={true}
        proposals={[]}
        agentRuns={[]}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onUpdateProposalStatus={vi.fn().mockResolvedValue(true)}
        onFetchProposalExecution={vi.fn().mockResolvedValue(null)}
        onCallMcpJsonRpc={vi.fn().mockRejectedValue(new Error('offline'))}
        busyAction={null}
      />
    );
    expect(screen.getByText(/Remote MCP Playground/i)).toBeInTheDocument();

    render(
      <SimulationLabView
        mode="mock"
        cluster={mockEngine.getClusterStatus()}
        lastBurst={null}
        onSimulateBurst={vi.fn().mockResolvedValue(true)}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onDevInjectRawEvents={vi.fn().mockResolvedValue(true)}
        onDevInjectJob={vi.fn().mockResolvedValue(true)}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onFetchClusterStatus={vi.fn().mockResolvedValue(mockEngine.getClusterStatus())}
        onSyncCluster={vi.fn()}
        busyAction={null}
      />
    );
    expect(screen.getByText(/1-Click Demo Scenarios/i)).toBeInTheDocument();
  });

  it('IngestionSourcesView scopes MQTT dropped metric to HSL only, shows Polling... state, renders 4 equal systems without INITIAL SCOPE, and handles custom 5th source', () => {
    const sources = [
      ...mockEngine.getSources(),
      {
        source: 'STIB',
        displayName: 'STIB Brussels',
        enabled: true,
        mode: 'LIVE_REST_JSON',
        ingestedEventsCount: 420,
        lastEventAt: '2026-12-07T10:00:00Z',
        endpointSummary: 'https://stib.example/gtfs',
        protocol: 'REST_JSON',
        toggleable: true,
        supportsManualPoll: true,
        supportsRateLimit: false
      }
    ];
    const diagBase = {
      lastError: null,
      lastAttemptAt: '2026-12-07T10:00:00Z',
      nextAttemptAt: null,
      consecutiveFailures: 0,
      eventsPerSecondLastMinute: 12.5,
      rateLimit: 50,
      mqttDroppedThisProcess: 17
    };

    render(
      <IngestionSourcesView
        sources={sources}
        ingestStatus={mockEngine.getIngestStatus()}
        sourceDiagnostics={{
          TFNSW: { ...diagBase, source: 'TFNSW' },
          TFL: { ...diagBase, source: 'TFL' },
          HSL: { ...diagBase, source: 'HSL' },
          MTA: { ...diagBase, source: 'MTA' },
          STIB: { ...diagBase, source: 'STIB' }
        }}
        isAdmin={true}
        isOffline={false}
        onToggleSource={vi.fn().mockResolvedValue(true)}
        onPollSource={vi.fn().mockResolvedValue(true)}
        onOpenSimulationLab={vi.fn()}
        busyAction="Poll Source"
      />
    );

    expect(screen.queryByText('INITIAL SCOPE')).not.toBeInTheDocument();
    expect(screen.queryByText('NO LIVE CONNECTOR')).not.toBeInTheDocument();
    expect(screen.getByText('New York · MTA')).toBeInTheDocument();
    expect(screen.getAllByText('STIB Brussels').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/17 MQTT dropped/i)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Polling\.\.\./i })).toHaveLength(4);
  });

  it('TransitAnalyticsView dynamically discovers and filters a 5th custom source (STIB)', () => {
    const baseOverview = mockEngine.getOverview();
    const customRoutes = [
      ...mockEngine.getRoutes(),
      {
        source: 'STIB',
        transportMode: 'TRAM' as const,
        routeId: 'T92',
        routeName: 'STIB Tram 92 Schaerbeek - Fort-Jaco',
        analyzedEventsCount: 150,
        averageDelaySeconds: 95.0,
        p95DelaySeconds: 180.0,
        maxDelaySeconds: 220.0,
        onTimePercentage: 88.5,
        bunchedVehiclesCount: 0,
        speedAnomaliesCount: 0,
        averageSpeedMps: 9.2,
        healthStatus: 'HEALTHY',
        lastUpdatedAt: '2026-12-07T10:00:00Z'
      }
    ];

    render(
      <TransitAnalyticsView
        overview={{
          ...baseOverview,
          averageDelayBySource: { ...baseOverview.averageDelayBySource, STIB: 95.0 }
        }}
        routes={customRoutes}
        anomalies={mockEngine.getAnomalies()}
        sources={[
          ...mockEngine.getSources(),
          {
            source: 'STIB',
            displayName: 'STIB Brussels',
            enabled: true,
            mode: 'LIVE_REST_JSON',
            ingestedEventsCount: 150,
            lastEventAt: '2026-12-07T10:00:00Z',
            endpointSummary: 'https://stib.example/gtfs',
            toggleable: true,
            supportsManualPoll: true,
            supportsRateLimit: false
          }
        ]}
        sseStatus="simulated"
        sseEventCount={1}
        lastSseRoute={null}
        ssePaused={false}
        onToggleSsePaused={vi.fn()}
        onAskAiForAnomaly={vi.fn()}
      />
    );

    const stibFilter = screen.getByRole('button', { name: /STIB Brussels/i });
    expect(stibFilter).toBeInTheDocument();
    fireEvent.click(stibFilter);
    expect(screen.getByText('STIB Tram 92 Schaerbeek - Fort-Jaco')).toBeInTheDocument();
    expect(screen.queryByText('T1 North Shore & Western Line')).not.toBeInTheDocument();
  });

  it('WorkerClusterView renders DLQ/auto-retry badges, worker/time columns, DRAINING state, stepper bounds, and Scaling...', () => {
    const nowMs = Date.parse('2026-12-07T12:00:00Z');
    const baseCluster = mockEngine.getClusterStatus();
    const cluster = {
      ...baseCluster,
      activeWorkersCount: 1,
      workers: [
        ...baseCluster.workers.slice(0, 1),
        {
          workerId: 'worker-drain-1',
          status: 'DRAINING' as const,
          currentJobId: 'job-finish-1',
          processedJobsCount: 15,
          failedJobsCount: 0,
          lastHeartbeatAt: '2026-12-07T11:59:55Z'
        }
      ]
    };
    const failedJobs = [
      {
        jobId: 'job-in-dlq',
        jobType: 'DELAY_ANALYSIS' as const,
        source: 'TFNSW' as const,
        routeId: 'T1',
        attemptCount: 3,
        lastWorkerId: 'worker-01',
        errorMessage: 'Timeout',
        failedAt: '2026-12-07T11:58:00Z',
        replayed: false
      },
      {
        jobId: 'job-auto-retry',
        jobType: 'DELAY_ANALYSIS' as const,
        source: 'TFL' as const,
        routeId: 'PICCADILLY',
        attemptCount: 1,
        lastWorkerId: 'worker-02',
        errorMessage: 'Transient disconnect',
        failedAt: '2026-12-07T11:59:00Z',
        replayed: true
      },
      {
        jobId: 'job-replayed',
        jobType: 'SPEED_ANOMALY' as const,
        source: 'HSL' as const,
        routeId: '550',
        attemptCount: 3,
        lastWorkerId: '',
        errorMessage: 'Dead worker',
        failedAt: '2026-12-07T11:55:00Z',
        replayed: true
      }
    ];

    const { rerender } = render(
      <WorkerClusterView
        cluster={cluster}
        failedJobs={failedJobs}
        metricHistory={mockEngine.getMetricHistory()}
        isAdmin={true}
        isOffline={false}
        nowMs={nowMs}
        onScaleCluster={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onReplayFailedJobs={vi.fn().mockResolvedValue(true)}
        busyAction={null}
      />
    );

    expect(screen.getByText(/Failed Jobs & Dead-Letter Queue \(DLQ\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Scale down: idle ≥ 60s/i)).toBeInTheDocument();
    expect(screen.getByText('IN DLQ')).toBeInTheDocument();
    expect(screen.getByText('AUTO-RETRIED')).toBeInTheDocument();
    expect(screen.getByText('REPLAYED')).toBeInTheDocument();
    expect(screen.getByText('worker-01')).toBeInTheDocument();
    expect(screen.getByText('worker-02')).toBeInTheDocument();
    expect(screen.getByText('2m ago')).toBeInTheDocument();
    expect(screen.getAllByText('DRAINING').length).toBeGreaterThanOrEqual(2);

    const decBtn = screen.getByRole('button', { name: /Decrease target workers/i });
    const incBtn = screen.getByRole('button', { name: /Increase target workers/i });
    expect(decBtn).toBeDisabled();
    expect(incBtn).toBeEnabled();
    for (let i = 0; i < 7; i += 1) {
      fireEvent.click(incBtn);
    }
    expect(incBtn).toBeDisabled();

    rerender(
      <WorkerClusterView
        cluster={cluster}
        failedJobs={failedJobs}
        metricHistory={mockEngine.getMetricHistory()}
        isAdmin={true}
        isOffline={false}
        nowMs={nowMs}
        onScaleCluster={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onReplayFailedJobs={vi.fn().mockResolvedValue(true)}
        busyAction="Scale Cluster"
      />
    );
    expect(screen.getByRole('button', { name: /Scaling\.\.\./i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Decrease target workers/i })).toBeDisabled();
  });

  it('McpPlaygroundPanel omits mock job_ids in Live mode, uses liveDlqJobIds when provided, and validates required form fields', async () => {
    const replayTool = {
      name: 'propose_dlq_replay',
      description: 'Propose replaying failed jobs',
      inputSchema: {
        type: 'object',
        required: ['job_ids', 'reason'],
        properties: {
          job_ids: { type: 'array', description: 'Comma-separated job IDs' },
          reason: { type: 'string', description: 'Reason' }
        }
      }
    };

    const onCallLiveEmpty = vi
      .fn()
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, result: {} })
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 2, result: { tools: [replayTool] } });

    const { unmount } = render(
      <McpPlaygroundPanel
        mode="live"
        isOffline={false}
        isActive={true}
        liveDlqJobIds={[]}
        onCallMcpJsonRpc={onCallLiveEmpty}
      />
    );

    const jobIdsInput = await screen.findByPlaceholderText(/Comma-separated job IDs/i);
    expect(jobIdsInput).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: /Invoke tools\/call/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Missing required field: job_ids/i);
    // Only initialize + tools/list were called, NOT tools/call
    expect(onCallLiveEmpty).toHaveBeenCalledTimes(2);

    fireEvent.change(jobIdsInput, { target: { value: 'job-live-42' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();

    const onCallLivePopulated = vi
      .fn()
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, result: {} })
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 2, result: { tools: [replayTool] } });

    render(
      <McpPlaygroundPanel
        mode="live"
        isOffline={false}
        isActive={true}
        liveDlqJobIds={['job-live-99']}
        onCallMcpJsonRpc={onCallLivePopulated}
      />
    );

    expect(await screen.findByPlaceholderText(/Comma-separated job IDs/i)).toHaveValue('job-live-99');
  });

  it('AiAgentMcpView shows Core offline/loading states and Investigating... button state', () => {
    const { rerender } = render(
      <AiAgentMcpView
        mode="live"
        isOffline={false}
        coreOffline={false}
        isLoading={true}
        proposals={[]}
        agentRuns={[]}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onUpdateProposalStatus={vi.fn().mockResolvedValue(true)}
        onFetchProposalExecution={vi.fn().mockResolvedValue(null)}
        onCallMcpJsonRpc={vi.fn().mockResolvedValue({ jsonrpc: '2.0', id: 1, result: { tools: [] } })}
        busyAction="AI Investigation"
      />
    );

    expect(screen.getByText(/Connecting to Core \(:8081\)\.\.\./i)).toBeInTheDocument();
    expect(screen.getByText(/Connecting to MCP AI Agent \(:8084\)\.\.\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Investigating\.\.\./i })).toBeDisabled();

    rerender(
      <AiAgentMcpView
        mode="live"
        isOffline={false}
        coreOffline={true}
        isLoading={false}
        proposals={[]}
        agentRuns={[]}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onUpdateProposalStatus={vi.fn().mockResolvedValue(true)}
        onFetchProposalExecution={vi.fn().mockResolvedValue(null)}
        onCallMcpJsonRpc={vi.fn().mockResolvedValue({ jsonrpc: '2.0', id: 1, result: { tools: [] } })}
        busyAction={null}
      />
    );

    expect(screen.getByText('OFFLINE')).toBeInTheDocument();
    expect(
      screen.getByText(/Core Management \(:8081\) is offline — unable to load operational proposals\./i)
    ).toBeInTheDocument();
  });

  it('AiAgentMcpView renders agentStatus runtime badges and run engine/trigger/duration diagnostics', () => {
    render(
      <AiAgentMcpView
        mode="live"
        isOffline={false}
        proposals={[]}
        agentStatus={{
          activeEngine: 'GEMINI_LLM',
          geminiConfigured: true,
          geminiModel: 'gemini-2.5-flash',
          scheduleEnabled: true,
          intervalMs: 120000,
          investigationInProgress: false,
          recordedRunsCount: 1,
          lastRunAt: '2026-12-13T20:00:00Z',
          activeMcpSseSessions: 2,
          registeredMcpToolsCount: 7
        }}
        agentRuns={[
          {
            runId: 'run-gem-01',
            timestamp: '2026-12-13T20:00:00Z',
            mcpToolsInvoked: ['get_worker_cluster_status'],
            anomaliesInspected: 2,
            workerQueueDepthInspected: 5,
            proposalsCreated: [],
            summary: 'Gemini completed cluster scan.',
            engineUsed: 'GEMINI_LLM',
            triggerType: 'MANUAL',
            durationMs: 420
          }
        ]}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onUpdateProposalStatus={vi.fn().mockResolvedValue(true)}
        onFetchProposalExecution={vi.fn().mockResolvedValue(null)}
        onCallMcpJsonRpc={vi.fn().mockResolvedValue({ jsonrpc: '2.0', id: 1, result: { tools: [] } })}
        busyAction={null}
      />
    );

    expect(screen.getAllByText('GEMINI_LLM').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/gemini-2\.5-flash/i)).toBeInTheDocument();
    expect(screen.getByText(/7 MCP tools/i)).toBeInTheDocument();
    expect(screen.getByText(/2 SSE session\(s\)/i)).toBeInTheDocument();
    expect(screen.getByText('MANUAL')).toBeInTheDocument();
    expect(screen.getByText('420ms')).toBeInTheDocument();
  });

  it('McpPlaygroundPanel displays an alert banner when tools/call returns result.isError=true', async () => {
    const simpleTool = {
      name: 'get_worker_cluster_status',
      description: 'Fetch cluster status',
      inputSchema: { type: 'object', properties: {} }
    };

    const onCallMcpJsonRpc = vi
      .fn()
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, result: {} })
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 2, result: { tools: [simpleTool] } })
      .mockResolvedValueOnce({
        jsonrpc: '2.0',
        id: 3,
        result: {
          isError: true,
          content: [{ type: 'text', text: '{"error":"Worker Manager unreachable at :8082"}' }]
        }
      });

    render(
      <McpPlaygroundPanel
        mode="live"
        isOffline={false}
        isActive={true}
        onCallMcpJsonRpc={onCallMcpJsonRpc}
      />
    );

    await screen.findByText('No parameters required.');
    fireEvent.click(screen.getByRole('button', { name: /Invoke tools\/call/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/MCP Tool Error \(isError: true\)/i);
    expect(alert).toHaveTextContent(/Worker Manager unreachable at :8082/i);
  });

  it('SimulationLabView styles burst status badge, clamps numeric inputs, trims direct job route with source, and bounds stepper', () => {
    const onSimulateBurst = vi.fn().mockResolvedValue(true);
    const onDevInjectJob = vi.fn().mockResolvedValue(true);
    const cluster = { ...mockEngine.getClusterStatus(), activeWorkersCount: 1 };

    const { rerender } = render(
      <SimulationLabView
        mode="mock"
        cluster={cluster}
        lastBurst={{
          status: 'PARTIAL',
          topic: 'transit.events.raw',
          requestedCount: 200,
          publishedToKafka: 120
        }}
        onSimulateBurst={onSimulateBurst}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onDevInjectRawEvents={vi.fn().mockResolvedValue(true)}
        onDevInjectJob={onDevInjectJob}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onFetchClusterStatus={vi.fn().mockResolvedValue(cluster)}
        onSyncCluster={vi.fn()}
        busyAction={null}
      />
    );

    expect(screen.getByText('PARTIAL')).toHaveClass('badge-ochre');

    const burstTargetSelect = screen.getByLabelText(/Target burst source/i);
    expect(burstTargetSelect).toHaveValue('ALL');
    fireEvent.click(screen.getByRole('button', { name: /Send Burst/i }));
    expect(onSimulateBurst).toHaveBeenCalledWith(200, 'ALL');

    fireEvent.change(burstTargetSelect, { target: { value: 'MTA' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Burst/i }));
    expect(onSimulateBurst).toHaveBeenCalledWith(200, 'MTA');

    const burstInput = screen.getByLabelText(/Custom burst event count/i);
    fireEvent.change(burstInput, { target: { value: '99999' } });
    expect(burstInput).toHaveValue(5000);

    const rawInput = screen.getByLabelText(/Raw event batch count/i);
    fireEvent.change(rawInput, { target: { value: '5000' } });
    expect(rawInput).toHaveValue(1000);

    const jobSourceSelect = screen.getByLabelText(/Direct test job source/i);
    const routeInput = screen.getByLabelText(/Direct test job route ID/i);
    const runJobBtn = screen.getByRole('button', { name: /Run Test Job/i });
    fireEvent.change(jobSourceSelect, { target: { value: 'TFL' } });
    expect(routeInput).toHaveValue('victoria');

    fireEvent.change(routeInput, { target: { value: '   ' } });
    expect(runJobBtn).toBeDisabled();

    fireEvent.change(jobSourceSelect, { target: { value: 'TFNSW' } });
    fireEvent.change(routeInput, { target: { value: '  T4  ' } });
    expect(runJobBtn).toBeEnabled();
    fireEvent.click(runJobBtn);
    expect(onDevInjectJob).toHaveBeenCalledWith('T4', 'TFNSW');

    const decPoolBtn = screen.getByRole('button', { name: /Decrease direct pool target/i });
    const incPoolBtn = screen.getByRole('button', { name: /Increase direct pool target/i });
    expect(decPoolBtn).toBeDisabled();
    for (let i = 0; i < 7; i += 1) {
      fireEvent.click(incPoolBtn);
    }
    expect(incPoolBtn).toBeDisabled();

    rerender(
      <SimulationLabView
        mode="mock"
        cluster={cluster}
        lastBurst={{
          status: 'PUBLISHED',
          topic: 'transit.events.raw',
          requestedCount: 200,
          publishedToKafka: 200
        }}
        onSimulateBurst={onSimulateBurst}
        onKillWorker={vi.fn().mockResolvedValue(true)}
        onScalePoolDirect={vi.fn().mockResolvedValue(true)}
        onDevInjectRawEvents={vi.fn().mockResolvedValue(true)}
        onDevInjectJob={onDevInjectJob}
        onRunInvestigation={vi.fn().mockResolvedValue(true)}
        onFetchClusterStatus={vi.fn().mockResolvedValue(cluster)}
        onSyncCluster={vi.fn()}
        busyAction={null}
      />
    );
    expect(screen.getByText('PUBLISHED')).toHaveClass('badge-moss');
  });

  it('LoginView renders updated demo accounts local session copy', () => {
    render(
      <LoginView
        theme="dark"
        onToggleTheme={vi.fn()}
        onAuthenticated={vi.fn()}
      />
    );
    expect(
      screen.getByText(/Demo Accounts \(local session when backend auth is unavailable\):/i)
    ).toBeInTheDocument();
  });
});
