import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  Terminal,
  X
} from 'lucide-react';
import type {
  AgentInvestigationRun,
  AgentStatusDto,
  DataMode,
  McpJsonRpcResponse,
  McpPrefillRequest,
  OperationalProposalDto,
  ProposalExecutionDto,
  ProposalStatus
} from '../../types/cebp';
import {
  formatTimeShort,
  proposalStatusBadgeClass
} from '../../utils/formatters';
import { ConfirmActionButton } from '../common/ConfirmActionButton';
import { RelativeAge } from '../common/RelativeAge';
import { McpPlaygroundPanel } from './McpPlaygroundPanel';

interface AiAgentMcpViewProps {
  mode?: DataMode;
  isOffline?: boolean;
  coreOffline?: boolean;
  isLoading?: boolean;
  liveDlqJobIds?: string[];
  nowMs?: number;
  proposals: OperationalProposalDto[];
  agentRuns: AgentInvestigationRun[];
  agentStatus?: AgentStatusDto | null;
  onRunInvestigation: () => Promise<boolean | void>;
  onUpdateProposalStatus: (proposalId: string, status: ProposalStatus) => Promise<boolean | void>;
  onFetchProposalExecution: (proposalId: string) => Promise<ProposalExecutionDto | null>;
  onCallMcpJsonRpc: (payload: Record<string, unknown>) => Promise<McpJsonRpcResponse>;
  mcpPrefill?: McpPrefillRequest | null;
  busyAction: string | null;
}

type AgentSubTab = 'ops' | 'mcp';
type ProposalFilter = 'ALL' | 'PENDING' | 'APPROVED_EXECUTED' | 'REJECTED';

interface ExecutionState {
  open: boolean;
  loading: boolean;
  data: ProposalExecutionDto | null;
  unavailable: boolean;
  error?: string;
}

export const AiAgentMcpView: React.FC<AiAgentMcpViewProps> = ({
  mode = 'live',
  isOffline = false,
  coreOffline = false,
  isLoading = false,
  liveDlqJobIds,
  nowMs,
  proposals,
  agentRuns,
  agentStatus,
  onRunInvestigation,
  onUpdateProposalStatus,
  onFetchProposalExecution,
  onCallMcpJsonRpc,
  mcpPrefill,
  busyAction
}) => {
  const [subTab, setSubTab] = useState<AgentSubTab>('ops');
  const [proposalFilter, setProposalFilter] = useState<ProposalFilter>('ALL');
  const [executionMap, setExecutionMap] = useState<Record<string, ExecutionState>>({});
  const lastPrefillIdRef = useRef<number | null>(null);
  const opsTabRef = useRef<HTMLButtonElement | null>(null);
  const mcpTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!mcpPrefill || mcpPrefill.id === lastPrefillIdRef.current) return;
    lastPrefillIdRef.current = mcpPrefill.id;
    setSubTab('mcp');
  }, [mcpPrefill]);

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    e.preventDefault();
    const nextTab: AgentSubTab =
      e.key === 'Home'
        ? 'ops'
        : e.key === 'End'
          ? 'mcp'
          : subTab === 'ops'
            ? 'mcp'
            : 'ops';
    setSubTab(nextTab);
    if (nextTab === 'ops') {
      opsTabRef.current?.focus();
    } else {
      mcpTabRef.current?.focus();
    }
  }

  async function handleToggleExecutionDetails(proposalId: string) {
    const current = executionMap[proposalId];
    if (current?.open) {
      setExecutionMap((prev) => ({
        ...prev,
        [proposalId]: { ...current, open: false }
      }));
      return;
    }

    setExecutionMap((prev) => ({
      ...prev,
      [proposalId]: { open: true, loading: true, data: current?.data ?? null, unavailable: false }
    }));

    try {
      const data = await onFetchProposalExecution(proposalId);
      setExecutionMap((prev) => ({
        ...prev,
        [proposalId]: {
          open: true,
          loading: false,
          data,
          unavailable: data === null
        }
      }));
    } catch (err) {
      setExecutionMap((prev) => ({
        ...prev,
        [proposalId]: {
          open: true,
          loading: false,
          data: null,
          unavailable: false,
          error: err instanceof Error ? err.message : String(err)
        }
      }));
    }
  }

  const filteredProposals = proposals.filter((p) => {
    if (proposalFilter === 'PENDING') return p.status === 'PENDING';
    if (proposalFilter === 'APPROVED_EXECUTED') return p.status === 'APPROVED' || p.status === 'EXECUTED';
    if (proposalFilter === 'REJECTED') return p.status === 'REJECTED';
    return true;
  });

  const pendingCount = proposals.filter((p) => p.status === 'PENDING').length;
  const approvedCount = proposals.filter((p) => p.status === 'APPROVED' || p.status === 'EXECUTED').length;
  const rejectedCount = proposals.filter((p) => p.status === 'REJECTED').length;

  return (
    <>
      {/* Sub-tab switcher */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div className="subtabs" role="tablist" aria-label="AI Agent and MCP views">
          <button
            ref={opsTabRef}
            id="agent-tab-ops"
            type="button"
            role="tab"
            aria-selected={subTab === 'ops'}
            aria-controls="agent-panel-ops"
            tabIndex={subTab === 'ops' ? 0 : -1}
            className={`subtab-btn ${subTab === 'ops' ? 'active' : ''}`}
            onClick={() => setSubTab('ops')}
            onKeyDown={handleTabKeyDown}
          >
            <Bot size={15} /> Proposals &amp; Agent
            {pendingCount > 0 && <span className="nav-badge">{pendingCount}</span>}
          </button>
          <button
            ref={mcpTabRef}
            id="agent-tab-mcp"
            type="button"
            role="tab"
            aria-selected={subTab === 'mcp'}
            aria-controls="agent-panel-mcp"
            tabIndex={subTab === 'mcp' ? 0 : -1}
            className={`subtab-btn ${subTab === 'mcp' ? 'active' : ''}`}
            onClick={() => setSubTab('mcp')}
            onKeyDown={handleTabKeyDown}
          >
            <Terminal size={15} /> Remote MCP Playground
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busyAction !== null || isOffline}
          title={isOffline ? 'MCP AI Agent (:8084) is offline' : 'Trigger an autonomous MCP investigation'}
          onClick={() => void onRunInvestigation()}
        >
          {busyAction === 'AI Investigation' ? (
            <>
              <RefreshCw size={13} className="spin" /> Investigating...
            </>
          ) : (
            <>
              <Play size={13} /> Run AI Investigation
            </>
          )}
        </button>
      </div>

      <div id="agent-panel-ops" role="tabpanel" aria-labelledby="agent-tab-ops" hidden={subTab !== 'ops'}>
        <section className="grid-aside" style={{ alignItems: 'start' }}>
          {/* Operational Proposals Queue */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                Operational Proposals (:8081)
                {coreOffline && <span className="badge badge-terracotta">OFFLINE</span>}
              </div>
              <div className="pill-row">
                <button
                  type="button"
                  aria-pressed={proposalFilter === 'ALL'}
                  className={`pill-btn ${proposalFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('ALL')}
                >
                  All ({proposals.length})
                </button>
                <button
                  type="button"
                  aria-pressed={proposalFilter === 'PENDING'}
                  className={`pill-btn ${proposalFilter === 'PENDING' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('PENDING')}
                >
                  Pending ({pendingCount})
                </button>
                <button
                  type="button"
                  aria-pressed={proposalFilter === 'APPROVED_EXECUTED'}
                  className={`pill-btn ${proposalFilter === 'APPROVED_EXECUTED' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('APPROVED_EXECUTED')}
                >
                  Approved / Executed ({approvedCount})
                </button>
                <button
                  type="button"
                  aria-pressed={proposalFilter === 'REJECTED'}
                  className={`pill-btn ${proposalFilter === 'REJECTED' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('REJECTED')}
                >
                  Rejected ({rejectedCount})
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredProposals.map((p) => {
                const execState = executionMap[p.proposalId];
                const canInspectExecution = p.status === 'APPROVED' || p.status === 'EXECUTED';
                return (
                  <div
                    key={p.proposalId}
                    style={{
                      background: 'var(--bg-inset)',
                      border: `1px solid ${p.status === 'PENDING' ? 'var(--citron-border)' : 'var(--border-subtle)'}`,
                      borderRadius: 'var(--radius-md)',
                      padding: 13
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={proposalStatusBadgeClass(p.status)}>{p.status}</span>
                        <span className="badge badge-chartreuse">{p.proposalType}</span>
                        {p.targetSource && <span className="badge">{p.targetSource}</span>}
                        {p.targetRouteId && (
                          <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-text)' }}>
                            {p.targetRouteId}
                          </span>
                        )}
                        {p.proposalType === 'SCALE_WORKERS' && p.requestedWorkerCount !== null && (
                          <span className="badge badge-citron mono">
                            Target: {p.requestedWorkerCount} workers
                          </span>
                        )}
                      </div>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        <RelativeAge iso={p.createdAt} nowMs={nowMs} />
                      </span>
                    </div>

                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{p.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>{p.reason}</div>

                    {p.proposalType === 'REPLAY_FAILED_JOBS' && p.targetJobIds && p.targetJobIds.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>TARGET JOBS:</span>
                        {p.targetJobIds.map((jobId) => (
                          <span key={jobId} className="badge mono" style={{ fontSize: 11 }}>
                            {jobId}
                          </span>
                        ))}
                      </div>
                    )}

                    <div
                      style={{
                        padding: '6px 9px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: 12,
                        color: 'var(--moss-text)'
                      }}
                    >
                      <strong>Action:</strong> {p.recommendedAction}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        marginTop: 8,
                        fontSize: 11,
                        color: 'var(--text-muted)'
                      }}
                    >
                      <span className="mono">By: {p.createdByAgent || 'AutonomousTransitOpsAgent'}</span>
                      {p.resolvedAt && (
                        <span className="mono">
                          Resolved: {formatTimeShort(p.resolvedAt)} (<RelativeAge iso={p.resolvedAt} nowMs={nowMs} />)
                        </span>
                      )}
                    </div>

                    {p.status === 'PENDING' && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                        <ConfirmActionButton
                          label={
                            <>
                              <Check size={13} /> Approve
                            </>
                          }
                          confirmLabel={
                            <>
                              <Check size={13} /> Confirm Approve?
                            </>
                          }
                          className="btn btn-moss btn-sm"
                          confirmClassName="btn btn-primary btn-sm"
                          disabled={busyAction !== null}
                          title="Approve and execute this operational proposal"
                          onConfirm={() => onUpdateProposalStatus(p.proposalId, 'APPROVED')}
                        />
                        <ConfirmActionButton
                          label={
                            <>
                              <X size={13} /> Reject
                            </>
                          }
                          confirmLabel={
                            <>
                              <X size={13} /> Confirm Reject?
                            </>
                          }
                          className="btn btn-danger btn-sm"
                          confirmClassName="btn btn-primary btn-sm"
                          disabled={busyAction !== null}
                          title="Reject this operational proposal"
                          onConfirm={() => onUpdateProposalStatus(p.proposalId, 'REJECTED')}
                        />
                      </div>
                    )}

                    {canInspectExecution && (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleToggleExecutionDetails(p.proposalId)}
                          >
                            {execState?.open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            Execution Details
                          </button>
                        </div>

                        {execState?.open && (
                          <div
                            style={{
                              marginTop: 8,
                              padding: '8px 10px',
                              borderRadius: 'var(--radius-sm)',
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border-subtle)',
                              fontSize: 12
                            }}
                          >
                            {execState.loading ? (
                              <span style={{ color: 'var(--text-muted)' }}>Loading execution diagnostics...</span>
                            ) : execState.error ? (
                              <span style={{ color: 'var(--terracotta-text)' }}>{execState.error}</span>
                            ) : execState.unavailable || !execState.data ? (
                              <span style={{ color: 'var(--text-muted)' }}>
                                Execution diagnostics endpoint not available on Core (:8081) (404).
                              </span>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }} className="mono">
                                  <span>
                                    Attempts:{' '}
                                    <strong>
                                      {execState.data.attempts}
                                      {execState.data.maxAttempts ? `/${execState.data.maxAttempts}` : ''}
                                    </strong>
                                  </span>
                                  {execState.data.executedAt &&
                                    (!p.resolvedAt ||
                                      (execState.data.executedAt !== p.resolvedAt &&
                                        formatTimeShort(execState.data.executedAt) !== formatTimeShort(p.resolvedAt))) && (
                                      <span>Executed: {formatTimeShort(execState.data.executedAt)}</span>
                                    )}
                                  {execState.data.nextAttemptAt && (
                                    <span style={{ color: 'var(--ochre-text)' }}>
                                      Next Attempt: {formatTimeShort(execState.data.nextAttemptAt)}
                                    </span>
                                  )}
                                </div>
                                {execState.data.lastError && (
                                  <div className="mono" style={{ color: 'var(--terracotta-text)', fontSize: 11.5 }}>
                                    Last Error: {execState.data.lastError}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredProposals.length === 0 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  {isLoading && proposals.length === 0
                    ? 'Connecting to Core (:8081)...'
                    : coreOffline && proposals.length === 0
                      ? 'Core Management (:8081) is offline — unable to load operational proposals.'
                      : 'No proposals in this filter.'}
                </div>
              )}
            </div>
          </div>

          {/* Autonomous Agent Investigation Traces */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Agent Investigation Log (:8084)</div>
              {isOffline && <span className="badge badge-terracotta">OFFLINE</span>}
            </div>

            {agentStatus && !isOffline && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'wrap',
                  padding: '7px 10px',
                  marginBottom: 10,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-inset)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 11.5
                }}
              >
                <span
                  className={`badge ${agentStatus.activeEngine === 'GEMINI_LLM' ? 'badge-citron' : 'badge-moss'}`}
                >
                  {agentStatus.activeEngine}
                </span>
                {agentStatus.geminiConfigured && (
                  <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                    {agentStatus.geminiModel}
                  </span>
                )}
                <span className="mono" style={{ color: 'var(--text-muted)' }}>
                  · {agentStatus.registeredMcpToolsCount} MCP tools
                </span>
                <span className="mono" style={{ color: 'var(--text-muted)' }}>
                  · {agentStatus.activeMcpSseSessions} SSE session(s)
                </span>
              </div>
            )}

            {isOffline && (
              <div className="auth-error" role="status" style={{ marginBottom: 10 }}>
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  MCP AI Agent (:8084) is unreachable. Live investigations and agent run traces will resume once the service reconnects.
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 560, overflowY: 'auto' }}>
              {agentRuns.map((run) => (
                <div
                  key={run.runId}
                  style={{
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: 12
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-text)', fontSize: 12.5 }}>
                        {run.runId}
                      </span>
                      {run.engineUsed && (
                        <span
                          className={`badge ${run.engineUsed.startsWith('GEMINI') ? 'badge-citron' : 'badge-moss'}`}
                          style={{ fontSize: 10 }}
                        >
                          {run.engineUsed}
                        </span>
                      )}
                      {run.triggerType && (
                        <span className="badge" style={{ fontSize: 10 }}>
                          {run.triggerType}
                        </span>
                      )}
                      {typeof run.durationMs === 'number' && (
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {run.durationMs}ms
                        </span>
                      )}
                    </div>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {formatTimeShort(run.timestamp)}
                    </span>
                  </div>

                  {run.summary && (
                    <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginBottom: 7 }}>{run.summary}</div>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: run.reasoningSteps?.length ? 7 : 0 }}>
                    {(run.mcpToolsInvoked ?? []).map((tool, i) => (
                      <span
                        key={`${run.runId}-${tool}-${i}`}
                        className={`badge ${tool.startsWith('propose_') ? 'badge-citron' : 'badge-moss'}`}
                      >
                        {tool}
                      </span>
                    ))}
                  </div>

                  {run.reasoningSteps && run.reasoningSteps.length > 0 && (
                    <ol style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)' }}>
                      {run.reasoningSteps.map((step, idx) => (
                        <li key={idx} style={{ marginBottom: 2 }}>
                          {step}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              ))}
              {agentRuns.length === 0 && !isOffline && (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  {isLoading
                    ? 'Connecting to MCP AI Agent (:8084)...'
                    : 'No investigation runs recorded yet.'}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      <div id="agent-panel-mcp" role="tabpanel" aria-labelledby="agent-tab-mcp" hidden={subTab !== 'mcp'}>
        <McpPlaygroundPanel
          mode={mode}
          isOffline={isOffline}
          isActive={subTab === 'mcp'}
          liveDlqJobIds={liveDlqJobIds}
          mcpPrefill={mcpPrefill}
          onCallMcpJsonRpc={onCallMcpJsonRpc}
        />
      </div>
    </>
  );
};
