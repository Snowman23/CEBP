import React, { useEffect, useState } from 'react';
import { Bot, Check, Play, RefreshCw, Terminal, Wrench, X } from 'lucide-react';
import { MCP_SSE_ENDPOINT_DISPLAY } from '../../api/config';
import { MOCK_MCP_TOOLS } from '../../api/mockEngine';
import type {
  AgentInvestigationRun,
  McpJsonRpcResponse,
  McpToolDefinition,
  OperationalProposalDto,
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
  onCallMcpJsonRpc: (payload: Record<string, unknown>) => Promise<McpJsonRpcResponse>;
  busyAction: string | null;
}

type ProposalFilter = 'ALL' | 'PENDING' | 'APPROVED_EXECUTED' | 'REJECTED';

export const AiAgentMcpView: React.FC<AiAgentMcpViewProps> = ({
  proposals,
  agentRuns,
  onRunInvestigation,
  onUpdateProposalStatus,
  onCallMcpJsonRpc,
  busyAction
}) => {
  const [proposalFilter, setProposalFilter] = useState<ProposalFilter>('ALL');
  const [mcpTools, setMcpTools] = useState<McpToolDefinition[]>(MOCK_MCP_TOOLS);
  const [selectedToolName, setSelectedToolName] = useState<string>(MOCK_MCP_TOOLS[0].name);
  const [argValues, setArgValues] = useState<Record<string, string>>({});
  const [rawJsonMode, setRawJsonMode] = useState<boolean>(false);
  const [rawArgsText, setRawArgsText] = useState<string>('{}');
  const [lastRpcRequest, setLastRpcRequest] = useState<Record<string, unknown> | null>(null);
  const [lastRpcResponse, setLastRpcResponse] = useState<McpJsonRpcResponse | null>(null);
  const [mcpLoading, setMcpLoading] = useState<boolean>(false);

  const selectedTool = mcpTools.find((t) => t.name === selectedToolName) || mcpTools[0];

  useEffect(() => {
    if (!selectedTool) return;
    const defaults: Record<string, string> = {};
    const props = selectedTool.inputSchema?.properties ?? {};
    for (const [key, schema] of Object.entries(props)) {
      if (key === 'source') defaults[key] = 'TFNSW';
      else if (key === 'route_id') defaults[key] = 'T1';
      else if (key === 'target_workers') defaults[key] = '4';
      else if (key === 'since_minutes') defaults[key] = '30';
      else if (key === 'job_ids') defaults[key] = 'job-dlq-7741';
      else if (key === 'recommended_action') defaults[key] = 'Insert 90s dwell hold at Central Station';
      else if (key === 'reason') defaults[key] = 'Triggered via CEBP Remote MCP Playground';
      else if (schema.type === 'integer') defaults[key] = '30';
      else defaults[key] = '';
    }
    setArgValues(defaults);
    setRawArgsText(JSON.stringify(buildTypedArgs(selectedTool, defaults), null, 2));
  }, [selectedToolName, mcpTools]);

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

  async function handleRefreshMcpTools() {
    setMcpLoading(true);
    try {
      const initReq = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
      await onCallMcpJsonRpc(initReq);
      const listReq = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
      setLastRpcRequest(listReq);
      const res = await onCallMcpJsonRpc(listReq);
      setLastRpcResponse(res);
      const list = (res.result?.tools as McpToolDefinition[] | undefined) ?? [];
      if (list.length > 0) {
        setMcpTools(list);
        if (!list.some((t) => t.name === selectedToolName)) {
          setSelectedToolName(list[0].name);
        }
      }
    } finally {
      setMcpLoading(false);
    }
  }

  async function handleInvokeSelectedTool() {
    if (!selectedTool) return;
    setMcpLoading(true);
    try {
      let args: Record<string, unknown> = {};
      if (rawJsonMode) {
        args = JSON.parse(rawArgsText || '{}') as Record<string, unknown>;
      } else {
        args = buildTypedArgs(selectedTool, argValues);
      }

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
    } catch (err) {
      setLastRpcResponse({
        jsonrpc: '2.0',
        id: Date.now(),
        error: { message: String(err) }
      });
    } finally {
      setMcpLoading(false);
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
      {/* Autonomous Agent + Proposals Row */}
      <section className="grid-aside">
        {/* Operational Proposals Queue */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Operational Proposals Queue (SSOT :8081)</div>
              <div className="card-desc">
                Human-in-the-loop approval for worker scaling, DLQ replay, and route mitigations
              </div>
            </div>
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
                Approved ({approvedCount})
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

          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            {filteredProposals.map((p) => (
              <div
                key={p.proposalId}
                style={{
                  background: 'var(--bg-inset)',
                  border: `1px solid ${p.status === 'PENDING' ? 'var(--citron-border)' : 'var(--border-subtle)'}`,
                  borderRadius: 'var(--radius-md)',
                  padding: 14
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span className={proposalStatusBadgeClass(p.status)}>{p.status}</span>
                    <span className="badge badge-chartreuse">{p.proposalType}</span>
                    {p.targetSource && <span className="badge">{p.targetSource}</span>}
                    {p.targetRouteId && <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-bright)' }}>{p.targetRouteId}</span>}
                    {p.requestedWorkerCount !== null && (
                      <span className="mono" style={{ fontSize: 12, color: 'var(--moss-bright)' }}>
                        targetWorkers={p.requestedWorkerCount}
                      </span>
                    )}
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {p.proposalId} · {formatRelativeAge(p.createdAt)}
                  </span>
                </div>

                <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>{p.title}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>{p.reason}</div>
                <div
                  style={{
                    padding: '7px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'rgba(18, 29, 22, 0.8)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12,
                    color: 'var(--moss-bright)',
                    marginBottom: p.status === 'PENDING' ? 10 : 0
                  }}
                >
                  <strong>Action:</strong> {p.recommendedAction}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    By {p.createdByAgent}
                    {p.resolvedAt ? ` · Resolved ${formatTimeShort(p.resolvedAt)}` : ''}
                  </span>
                  {p.status === 'PENDING' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-moss btn-sm"
                        disabled={busyAction !== null}
                        onClick={() => void onUpdateProposalStatus(p.proposalId, 'APPROVED')}
                      >
                        <Check size={13} /> Approve &amp; Execute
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
                </div>
              </div>
            ))}
            {filteredProposals.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                No proposals in this filter state.
              </div>
            )}
          </div>
        </div>

        {/* Autonomous Agent Control & Investigation Traces */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">
                <Bot size={16} color="var(--citron)" /> Autonomous Transit Ops Agent
              </div>
              <div className="card-desc">
                Inspects cluster lag, DLQ failures &amp; transit anomalies via MCP tools
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busyAction !== null}
              onClick={() => void onRunInvestigation()}
            >
              <Play size={13} /> Run Investigation
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 11, maxHeight: 540, overflowY: 'auto' }}>
            {agentRuns.map((run) => (
              <div
                key={run.runId}
                style={{
                  background: 'var(--bg-inset)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-md)',
                  padding: 13
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-bright)', fontSize: 12.5 }}>
                    {run.runId}
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatTimeShort(run.timestamp)}
                  </span>
                </div>

                {run.summary && (
                  <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginBottom: 8 }}>{run.summary}</div>
                )}

                <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
                  <span className="mono">Anomalies: {run.anomaliesInspected}</span>
                  <span className="mono">Queue Depth: {run.workerQueueDepthInspected}</span>
                  <span className="mono" style={{ color: 'var(--moss-bright)' }}>
                    Proposals: {run.proposalsCreated?.length ?? 0}
                  </span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: run.reasoningSteps?.length ? 8 : 0 }}>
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
                      <li key={idx} style={{ marginBottom: 3 }}>
                        {step}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
            {agentRuns.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                No agent runs recorded yet. Click &ldquo;Run Investigation&rdquo; to trigger an MCP cycle.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Remote MCP Server Inspector & Interactive Playground */}
      <section className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Terminal size={16} color="var(--citron)" /> Remote MCP Server Inspector &amp; JSON-RPC 2.0 Playground
            </div>
            <div className="card-desc">
              SSE endpoint: <code className="mono">{MCP_SSE_ENDPOINT_DISPLAY}</code> · JSON-RPC message endpoint:{' '}
              <code className="mono">POST /mcp/message</code>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-moss btn-sm"
            disabled={mcpLoading}
            onClick={() => void handleRefreshMcpTools()}
          >
            <RefreshCw size={13} /> Initialize &amp; Discover Tools ({mcpTools.length})
          </button>
        </div>

        <div className="grid-aside">
          {/* Left: Tool Selector & Argument Builder */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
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
                      padding: '9px 11px',
                      borderRadius: 'var(--radius-sm)',
                      background: active ? 'var(--bg-elevated)' : 'var(--bg-inset)',
                      border: `1px solid ${active ? 'var(--citron)' : 'var(--border-subtle)'}`,
                      cursor: 'pointer',
                      color: 'inherit'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                      <span className={`badge ${isPropose ? 'badge-citron' : 'badge-moss'}`} style={{ fontSize: 9.5 }}>
                        {isPropose ? 'PROPOSE' : 'READ'}
                      </span>
                      <Wrench size={11} color="var(--text-muted)" />
                    </div>
                    <div className="mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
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
                  padding: 14
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--citron-bright)' }}>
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
                    {rawJsonMode ? 'Form Inputs' : 'Raw JSON'}
                  </button>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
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
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {Object.entries(selectedTool.inputSchema?.properties ?? {}).length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        This tool takes no parameters.
                      </div>
                    )}
                    {Object.entries(selectedTool.inputSchema?.properties ?? {}).map(([key, schema]) => {
                      const required = selectedTool.inputSchema?.required?.includes(key);
                      return (
                        <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                            <span className="mono" style={{ fontWeight: 600 }}>
                              {key}
                              {required && <span style={{ color: 'var(--citron)' }}> *</span>}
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
                    className="btn btn-primary"
                    disabled={mcpLoading}
                    onClick={() => void handleInvokeSelectedTool()}
                  >
                    <Play size={14} /> Invoke tools/call
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: JSON-RPC 2.0 Request / Response Inspector */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 5 }}>
                JSON-RPC 2.0 REQUEST PAYLOAD
              </div>
              <pre className="json-box" style={{ maxHeight: 165 }}>
                {lastRpcRequest
                  ? JSON.stringify(lastRpcRequest, null, 2)
                  : '// Select an MCP tool and click "Invoke tools/call" to inspect JSON-RPC 2.0 traffic'}
              </pre>
            </div>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 5 }}>
                MCP SERVER RESPONSE
              </div>
              <pre className="json-box" style={{ maxHeight: 260 }}>
                {lastRpcResponse
                  ? JSON.stringify(lastRpcResponse, null, 2)
                  : '// Response envelope from POST /mcp/message will appear here'}
              </pre>
            </div>
          </div>
        </div>
      </section>
    </>
  );
};
