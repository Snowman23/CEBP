import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  Terminal,
  Wrench,
  X
} from 'lucide-react';
import { MCP_SSE_ENDPOINT_DISPLAY } from '../../api/config';
import { MOCK_MCP_TOOLS } from '../../api/mockEngine';
import type {
  AgentInvestigationRun,
  McpJsonRpcResponse,
  McpPrefillRequest,
  McpToolDefinition,
  OperationalProposalDto,
  ProposalExecutionDto,
  ProposalStatus
} from '../../types/cebp';
import {
  formatRelativeAge,
  formatTimeShort,
  proposalStatusBadgeClass
} from '../../utils/formatters';

interface AiAgentMcpViewProps {
  proposals: OperationalProposalDto[];
  agentRuns: AgentInvestigationRun[];
  onRunInvestigation: () => Promise<void>;
  onUpdateProposalStatus: (proposalId: string, status: ProposalStatus) => Promise<void>;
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

function extractParsedContentJson(response: McpJsonRpcResponse | null): unknown | null {
  if (!response?.result) return null;
  const content = response.result.content;
  if (!Array.isArray(content)) return null;

  const parsedParts: unknown[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === 'object' &&
      (item as Record<string, unknown>).type === 'text' &&
      typeof (item as Record<string, unknown>).text === 'string'
    ) {
      const rawText = ((item as Record<string, unknown>).text as string).trim();
      if (!rawText) continue;
      try {
        parsedParts.push(JSON.parse(rawText));
      } catch {
        // not valid JSON text
      }
    }
  }

  if (parsedParts.length === 0) return null;
  return parsedParts.length === 1 ? parsedParts[0] : parsedParts;
}

export const AiAgentMcpView: React.FC<AiAgentMcpViewProps> = ({
  proposals,
  agentRuns,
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

  const [mcpTools, setMcpTools] = useState<McpToolDefinition[]>(MOCK_MCP_TOOLS);
  const [selectedToolName, setSelectedToolName] = useState<string>(MOCK_MCP_TOOLS[0].name);
  const [argValues, setArgValues] = useState<Record<string, string>>({});
  const [rawJsonMode, setRawJsonMode] = useState<boolean>(false);
  const [rawArgsText, setRawArgsText] = useState<string>('{}');
  const [lastRpcRequest, setLastRpcRequest] = useState<Record<string, unknown> | null>(null);
  const [lastRpcResponse, setLastRpcResponse] = useState<McpJsonRpcResponse | null>(null);
  const [showRawEnvelope, setShowRawEnvelope] = useState<boolean>(false);
  const [mcpLoading, setMcpLoading] = useState<boolean>(false);

  const lastPrefillIdRef = useRef<number | null>(null);
  const skipNextDefaultResetRef = useRef<boolean>(false);

  const selectedTool = mcpTools.find((t) => t.name === selectedToolName) || mcpTools[0];

  function buildTypedArgs(tool: McpToolDefinition, values: Record<string, string>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const props = tool.inputSchema?.properties ?? {};
    for (const [key, schema] of Object.entries(props)) {
      const raw = (values[key] ?? '').trim();
      if (!raw) continue;
      if (schema.type === 'integer') {
        const num = Number(raw);
        if (!Number.isNaN(num)) out[key] = num;
      } else if (schema.type === 'array') {
        out[key] = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        out[key] = raw;
      }
    }
    return out;
  }

  function buildDefaultArgs(tool: McpToolDefinition): Record<string, string> {
    const defaults: Record<string, string> = {};
    const props = tool.inputSchema?.properties ?? {};
    for (const [key, schema] of Object.entries(props)) {
      if (key === 'source') defaults[key] = 'TFNSW';
      else if (key === 'route_id') defaults[key] = 'T1';
      else if (key === 'target_workers') defaults[key] = '4';
      else if (key === 'since_minutes') defaults[key] = '30';
      else if (key === 'job_ids') defaults[key] = 'job-dlq-7741';
      else if (key === 'recommended_action') defaults[key] = 'Insert 90s dwell hold at Central Station';
      else if (key === 'reason') defaults[key] = 'Triggered via TransitOps Remote MCP Playground';
      else if (schema.type === 'integer') defaults[key] = '30';
      else defaults[key] = '';
    }
    return defaults;
  }

  useEffect(() => {
    if (!mcpPrefill || mcpPrefill.id === lastPrefillIdRef.current) return;
    lastPrefillIdRef.current = mcpPrefill.id;
    setSubTab('mcp');
    const targetTool = mcpTools.find((t) => t.name === mcpPrefill.toolName);
    const mergedArgs = targetTool
      ? { ...buildDefaultArgs(targetTool), ...mcpPrefill.args }
      : { ...mcpPrefill.args };
    skipNextDefaultResetRef.current = true;
    setSelectedToolName(mcpPrefill.toolName);
    setArgValues(mergedArgs);
    setRawJsonMode(false);
    if (targetTool) {
      setRawArgsText(JSON.stringify(buildTypedArgs(targetTool, mergedArgs), null, 2));
    } else {
      setRawArgsText(JSON.stringify(mergedArgs, null, 2));
    }
  }, [mcpPrefill, mcpTools]);

  useEffect(() => {
    if (!selectedTool) return;
    if (skipNextDefaultResetRef.current) {
      skipNextDefaultResetRef.current = false;
      return;
    }
    const defaults = buildDefaultArgs(selectedTool);
    setArgValues(defaults);
    setRawArgsText(JSON.stringify(buildTypedArgs(selectedTool, defaults), null, 2));
  }, [selectedToolName, mcpTools]);

  async function handleRefreshMcpTools() {
    setMcpLoading(true);
    try {
      const initReq = { jsonrpc: '2.0', id: Date.now(), method: 'initialize', params: {} };
      await onCallMcpJsonRpc(initReq);
      const listReq = { jsonrpc: '2.0', id: Date.now() + 1, method: 'tools/list', params: {} };
      setLastRpcRequest(listReq);
      const res = await onCallMcpJsonRpc(listReq);
      setLastRpcResponse(res);
      setShowRawEnvelope(false);
      const list = (res.result?.tools as McpToolDefinition[] | undefined) ?? [];
      if (list.length > 0) {
        setMcpTools(list);
        if (!list.some((t) => t.name === selectedToolName)) {
          setSelectedToolName(list[0].name);
        }
      }
    } catch (err) {
      setLastRpcResponse({
        jsonrpc: '2.0',
        id: Date.now(),
        error: { message: err instanceof Error ? err.message : String(err) }
      });
    } finally {
      setMcpLoading(false);
    }
  }

  async function handleInvokeSelectedTool() {
    if (!selectedTool) return;
    setMcpLoading(true);
    try {
      const args = rawJsonMode
        ? (JSON.parse(rawArgsText || '{}') as Record<string, unknown>)
        : buildTypedArgs(selectedTool, argValues);

      const rpcReq = {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: {
          name: selectedTool.name,
          arguments: args
        }
      };
      setLastRpcRequest(rpcReq);
      const res = await onCallMcpJsonRpc(rpcReq);
      setLastRpcResponse(res);
      setShowRawEnvelope(false);
    } catch (err) {
      setLastRpcResponse({
        jsonrpc: '2.0',
        id: Date.now(),
        error: { message: err instanceof Error ? err.message : String(err) }
      });
    } finally {
      setMcpLoading(false);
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

  const parsedContentJson = useMemo(() => extractParsedContentJson(lastRpcResponse), [lastRpcResponse]);
  const rpcErrorObj = lastRpcResponse?.error as Record<string, unknown> | undefined;

  return (
    <>
      {/* Sub-tab switcher */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div className="subtabs">
          <button
            type="button"
            className={`subtab-btn ${subTab === 'ops' ? 'active' : ''}`}
            onClick={() => setSubTab('ops')}
          >
            <Bot size={15} /> Proposals &amp; Agent
            {pendingCount > 0 && <span className="nav-badge">{pendingCount}</span>}
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'mcp' ? 'active' : ''}`}
            onClick={() => setSubTab('mcp')}
          >
            <Terminal size={15} /> Remote MCP Playground
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busyAction !== null}
          onClick={() => void onRunInvestigation()}
        >
          <Play size={13} /> Run AI Investigation
        </button>
      </div>

      {subTab === 'ops' ? (
        <section className="grid-aside">
          {/* Operational Proposals Queue */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Operational Proposals (:8081)</div>
              <div className="pill-row">
                <button
                  type="button"
                  className={`pill-btn ${proposalFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('ALL')}
                >
                  All ({proposals.length})
                </button>
                <button
                  type="button"
                  className={`pill-btn ${proposalFilter === 'PENDING' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('PENDING')}
                >
                  Pending ({pendingCount})
                </button>
                <button
                  type="button"
                  className={`pill-btn ${proposalFilter === 'APPROVED_EXECUTED' ? 'active' : ''}`}
                  onClick={() => setProposalFilter('APPROVED_EXECUTED')}
                >
                  Approved / Executed ({approvedCount})
                </button>
                <button
                  type="button"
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
                        {formatRelativeAge(p.createdAt)}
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
                          Resolved: {formatTimeShort(p.resolvedAt)} ({formatRelativeAge(p.resolvedAt)})
                        </span>
                      )}
                    </div>

                    {p.status === 'PENDING' && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                        <button
                          type="button"
                          className="btn btn-moss btn-sm"
                          disabled={busyAction !== null}
                          onClick={() => void onUpdateProposalStatus(p.proposalId, 'APPROVED')}
                        >
                          <Check size={13} /> Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busyAction !== null}
                          onClick={() => void onUpdateProposalStatus(p.proposalId, 'REJECTED')}
                        >
                          <X size={13} /> Reject
                        </button>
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
                                  {execState.data.executedAt && (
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
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No proposals in this filter.</div>
              )}
            </div>
          </div>

          {/* Autonomous Agent Investigation Traces */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Agent Investigation Log (:8084)</div>
            </div>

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
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-text)', fontSize: 12.5 }}>
                      {run.runId}
                    </span>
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
              {agentRuns.length === 0 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  No investigation runs recorded yet.
                </div>
              )}
            </div>
          </div>
        </section>
      ) : (
        /* Remote MCP Playground */
        <section className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Remote MCP Server (JSON-RPC 2.0)</div>
              <div className="card-desc">
                SSE: <code className="mono">{MCP_SSE_ENDPOINT_DISPLAY}</code> · POST <code className="mono">/mcp/message</code>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-moss btn-sm"
              disabled={mcpLoading}
              onClick={() => void handleRefreshMcpTools()}
            >
              <RefreshCw size={13} /> Discover Tools ({mcpTools.length})
            </button>
          </div>

          <div className="grid-aside">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 8 }}>
                {mcpTools.map((tool) => {
                  const isPropose = tool.name.startsWith('propose_');
                  const active = selectedTool?.name === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => setSelectedToolName(tool.name)}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: active ? 'var(--bg-elevated)' : 'var(--bg-inset)',
                        border: `1px solid ${active ? 'var(--citron-border)' : 'var(--border-subtle)'}`,
                        cursor: 'pointer',
                        color: 'inherit'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                        <span className={`badge ${isPropose ? 'badge-citron' : 'badge-moss'}`} style={{ fontSize: 9.5 }}>
                          {isPropose ? 'PROPOSE' : 'READ'}
                        </span>
                        <Wrench size={11} color="var(--text-muted)" />
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                        {tool.name}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedTool && (
                <div
                  style={{
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: 13
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-text)' }}>
                      {selectedTool.name}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!rawJsonMode) {
                          setRawArgsText(JSON.stringify(buildTypedArgs(selectedTool, argValues), null, 2));
                        }
                        setRawJsonMode((v) => !v);
                      }}
                    >
                      {rawJsonMode ? 'Form' : 'Raw JSON'}
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                    {selectedTool.description}
                  </div>

                  {rawJsonMode ? (
                    <textarea
                      className="textarea mono"
                      rows={5}
                      style={{ width: '100%' }}
                      value={rawArgsText}
                      onChange={(e) => setRawArgsText(e.target.value)}
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {Object.entries(selectedTool.inputSchema?.properties ?? {}).length === 0 && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No parameters required.</div>
                      )}
                      {Object.entries(selectedTool.inputSchema?.properties ?? {}).map(([key, schema]) => {
                        const required = selectedTool.inputSchema?.required?.includes(key);
                        return (
                          <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <span style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                              <span className="mono" style={{ fontWeight: 600 }}>
                                {key}
                                {required && <span style={{ color: 'var(--citron-text)' }}> *</span>}
                              </span>
                              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                {schema.type}
                              </span>
                            </span>
                            <input
                              type="text"
                              className="input mono"
                              value={argValues[key] ?? ''}
                              onChange={(e) => setArgValues((prev) => ({ ...prev, [key]: e.target.value }))}
                              placeholder={schema.description || key}
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={mcpLoading}
                      onClick={() => void handleInvokeSelectedTool()}
                    >
                      <Play size={13} /> Invoke tools/call
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }}>
                  REQUEST PAYLOAD
                </div>
                <pre className="json-box" style={{ maxHeight: 150 }}>
                  {lastRpcRequest ? JSON.stringify(lastRpcRequest, null, 2) : '// Select a tool and invoke tools/call'}
                </pre>
              </div>
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 4
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
                    MCP RESPONSE {parsedContentJson !== null && !showRawEnvelope ? '(PARSED CONTENT)' : ''}
                  </span>
                  {parsedContentJson !== null && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={() => setShowRawEnvelope((v) => !v)}
                    >
                      {showRawEnvelope ? 'Show Parsed JSON' : 'Show Raw Envelope'}
                    </button>
                  )}
                </div>

                {rpcErrorObj && (
                  <div className="auth-error" role="alert" style={{ marginBottom: 8 }}>
                    <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      <div className="mono" style={{ fontWeight: 700, fontSize: 12 }}>
                        JSON-RPC Error
                        {rpcErrorObj.code !== undefined ? ` (code ${String(rpcErrorObj.code)})` : ''}
                      </div>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        {String(rpcErrorObj.message ?? 'Unknown JSON-RPC error')}
                      </div>
                    </div>
                  </div>
                )}

                <pre className="json-box" style={{ maxHeight: 260 }}>
                  {lastRpcResponse
                    ? parsedContentJson !== null && !showRawEnvelope
                      ? JSON.stringify(parsedContentJson, null, 2)
                      : JSON.stringify(lastRpcResponse, null, 2)
                    : '// Response via /mcp/sse or /mcp/message'}
                </pre>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
};
