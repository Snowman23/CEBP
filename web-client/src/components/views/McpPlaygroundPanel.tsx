import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Wrench
} from 'lucide-react';
import { MCP_SSE_ENDPOINT_DISPLAY } from '../../api/config';
import { MOCK_MCP_TOOLS } from '../../api/mcpToolDefaults';
import type {
  DataMode,
  McpJsonRpcResponse,
  McpPrefillRequest,
  McpToolDefinition
} from '../../types/cebp';
import { formatTimeShort } from '../../utils/formatters';
import { CopyButton } from '../common/CopyButton';

interface McpPlaygroundPanelProps {
  mode: DataMode;
  isOffline: boolean;
  isActive: boolean;
  liveDlqJobIds?: string[];
  mcpPrefill?: McpPrefillRequest | null;
  onCallMcpJsonRpc: (payload: Record<string, unknown>) => Promise<McpJsonRpcResponse>;
}

interface RpcHistoryEntry {
  id: string;
  label: string;
  timestamp: string;
  hasError: boolean;
  request: Record<string, unknown>;
  response: McpJsonRpcResponse;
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

function buildTypedArgs(tool: McpToolDefinition, values: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = tool.inputSchema?.properties ?? {};
  for (const [key, schema] of Object.entries(props)) {
    const raw = (values[key] ?? '').trim();
    if (schema.type === 'boolean') {
      if (raw === 'true') out[key] = true;
      else if (raw === 'false') out[key] = false;
      continue;
    }
    if (!raw) continue;
    if (schema.type === 'integer') {
      const num = Number(raw);
      if (Number.isFinite(num)) out[key] = Math.trunc(num);
    } else if (schema.type === 'number') {
      const num = Number(raw);
      if (Number.isFinite(num)) out[key] = num;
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

function buildDefaultArgs(
  tool: McpToolDefinition,
  mode: DataMode,
  liveDlqJobIds: string[] = []
): Record<string, string> {
  const defaults: Record<string, string> = {};
  const props = tool.inputSchema?.properties ?? {};
  const requiredFields = new Set(tool.inputSchema?.required ?? []);
  for (const [key, schema] of Object.entries(props)) {
    let baseDefault = '';
    if (key === 'source') baseDefault = requiredFields.has('source') ? 'TFNSW' : '';
    else if (key === 'route_id') baseDefault = 'T1';
    else if (key === 'target_workers') baseDefault = '4';
    else if (key === 'since_minutes') baseDefault = '30';
    else if (key === 'job_ids') baseDefault = mode === 'mock' ? 'job-dlq-7741' : (liveDlqJobIds[0] ?? '');
    else if (key === 'recommended_action') baseDefault = 'Apply headway spacing regulation at next major interchange';
    else if (key === 'reason') baseDefault = 'Triggered via TransitOps Remote MCP Playground';
    else if (schema.type === 'integer') baseDefault = '30';
    else if (schema.type === 'number') baseDefault = '0';
    else if (schema.type === 'boolean') baseDefault = 'false';

    if (schema.enum && schema.enum.length > 0) {
      const isOptionalFilterEnum =
        !requiredFields.has(key) && (key === 'source' || key === 'severity' || key === 'urgency');
      defaults[key] =
        baseDefault && schema.enum.includes(baseDefault)
          ? baseDefault
          : isOptionalFilterEnum
            ? ''
            : schema.enum[0];
    } else {
      defaults[key] = baseDefault;
    }
  }
  return defaults;
}

function parseRawJsonObject(
  text: string
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const parsed: unknown = JSON.parse(text.trim() ? text : '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Arguments must be a JSON object (e.g. {"source": "TFNSW"}).' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
  }
}

export const McpPlaygroundPanel: React.FC<McpPlaygroundPanelProps> = ({
  mode,
  isOffline,
  isActive,
  liveDlqJobIds = [],
  mcpPrefill,
  onCallMcpJsonRpc
}) => {
  const [mcpTools, setMcpTools] = useState<McpToolDefinition[]>(() =>
    mode === 'mock' ? MOCK_MCP_TOOLS : []
  );
  const [selectedToolName, setSelectedToolName] = useState<string>(() =>
    mode === 'mock' ? MOCK_MCP_TOOLS[0].name : ''
  );
  const [argValues, setArgValues] = useState<Record<string, string>>(() =>
    mode === 'mock' ? buildDefaultArgs(MOCK_MCP_TOOLS[0], 'mock') : {}
  );
  const [rawJsonMode, setRawJsonMode] = useState<boolean>(false);
  const [rawArgsText, setRawArgsText] = useState<string>(() =>
    mode === 'mock'
      ? JSON.stringify(buildTypedArgs(MOCK_MCP_TOOLS[0], buildDefaultArgs(MOCK_MCP_TOOLS[0], 'mock')), null, 2)
      : '{}'
  );
  const [rawJsonError, setRawJsonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastRpcRequest, setLastRpcRequest] = useState<Record<string, unknown> | null>(null);
  const [lastRpcResponse, setLastRpcResponse] = useState<McpJsonRpcResponse | null>(null);
  const [rpcHistory, setRpcHistory] = useState<RpcHistoryEntry[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [showRawEnvelope, setShowRawEnvelope] = useState<boolean>(false);
  const [responseExpanded, setResponseExpanded] = useState<boolean>(false);
  const [mcpLoading, setMcpLoading] = useState<boolean>(false);
  const [mcpDiscoveryError, setMcpDiscoveryError] = useState<string | null>(null);
  const [pendingPrefill, setPendingPrefill] = useState<McpPrefillRequest | null>(null);

  const mountedRef = useRef(true);
  const modeRef = useRef<DataMode>(mode);
  const liveDlqJobIdsRef = useRef<string[]>(liveDlqJobIds);
  const prevModeRef = useRef<DataMode>(mode);
  const toolsModeRef = useRef<DataMode | null>(mode === 'mock' ? 'mock' : null);
  const discoverySeqRef = useRef(0);
  const lastPrefillIdRef = useRef<number | null>(null);
  const pendingPrefillRef = useRef<McpPrefillRequest | null>(null);
  const mcpToolsRef = useRef<McpToolDefinition[]>(mcpTools);
  const selectedToolNameRef = useRef<string>(selectedToolName);
  const onCallMcpJsonRpcRef = useRef(onCallMcpJsonRpc);

  modeRef.current = mode;
  liveDlqJobIdsRef.current = liveDlqJobIds;
  mcpToolsRef.current = mcpTools;
  selectedToolNameRef.current = selectedToolName;
  onCallMcpJsonRpcRef.current = onCallMcpJsonRpc;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const selectedTool = mcpTools.find((t) => t.name === selectedToolName) || mcpTools[0];

  const clearPendingPrefill = useCallback(() => {
    pendingPrefillRef.current = null;
    setPendingPrefill(null);
  }, []);

  const applyToolSelection = useCallback((tool: McpToolDefinition, overrideArgs?: Record<string, string>) => {
    const defaults = buildDefaultArgs(tool, modeRef.current, liveDlqJobIdsRef.current);
    const nextArgs = overrideArgs ? { ...defaults, ...overrideArgs } : defaults;
    setSelectedToolName(tool.name);
    setArgValues(nextArgs);
    setRawArgsText(JSON.stringify(buildTypedArgs(tool, nextArgs), null, 2));
    setRawJsonError(null);
    setFormError(null);
  }, []);

  const recordRpcCall = useCallback(
    (label: string, request: Record<string, unknown>, response: McpJsonRpcResponse) => {
      const entry: RpcHistoryEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        timestamp: new Date().toISOString(),
        hasError: Boolean(response.error) || Boolean(response.result?.isError),
        request,
        response
      };
      setLastRpcRequest(request);
      setLastRpcResponse(response);
      setShowRawEnvelope(false);
      setActiveHistoryId(entry.id);
      setRpcHistory((prev) => [entry, ...prev].slice(0, 5));
    },
    []
  );

  const handleRefreshMcpTools = useCallback(async () => {
    const seq = ++discoverySeqRef.current;
    const callMode = modeRef.current;
    setMcpLoading(true);
    setMcpDiscoveryError(null);
    const initReq = { jsonrpc: '2.0', id: Date.now(), method: 'initialize', params: {} };
    let activeReq: Record<string, unknown> = initReq;
    try {
      await onCallMcpJsonRpcRef.current(initReq);
      if (!mountedRef.current || seq !== discoverySeqRef.current || modeRef.current !== callMode) return;

      const listReq = { jsonrpc: '2.0', id: Date.now() + 1, method: 'tools/list', params: {} };
      activeReq = listReq;
      const res = await onCallMcpJsonRpcRef.current(listReq);
      if (!mountedRef.current || seq !== discoverySeqRef.current || modeRef.current !== callMode) return;

      recordRpcCall('tools/list', listReq, res);

      if (res.error) {
        const msg = String(res.error.message ?? 'MCP tools/list returned an error');
        setMcpDiscoveryError(msg);
        return;
      }

      const list = (res.result?.tools as McpToolDefinition[] | undefined) ?? [];
      toolsModeRef.current = callMode;
      setMcpTools(list);
      if (list.length > 0) {
        const pending = pendingPrefillRef.current;
        const prefillMatch = pending ? list.find((t) => t.name === pending.toolName) : undefined;
        if (pending && prefillMatch) {
          clearPendingPrefill();
          applyToolSelection(prefillMatch, pending.args);
        } else if (!list.some((t) => t.name === selectedToolNameRef.current)) {
          clearPendingPrefill();
          applyToolSelection(list[0]);
        }
      }
    } catch (err) {
      if (!mountedRef.current || seq !== discoverySeqRef.current || modeRef.current !== callMode) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      setMcpDiscoveryError(errMsg);
      recordRpcCall(
        String(activeReq.method ?? 'tools/list'),
        activeReq,
        {
          jsonrpc: '2.0',
          id: Date.now(),
          error: { message: errMsg }
        }
      );
    } finally {
      if (mountedRef.current && seq === discoverySeqRef.current) {
        setMcpLoading(false);
      }
    }
  }, [applyToolSelection, clearPendingPrefill, recordRpcCall]);

  useEffect(() => {
    if (!mcpPrefill || mcpPrefill.id === lastPrefillIdRef.current) return;
    lastPrefillIdRef.current = mcpPrefill.id;
    setRawJsonMode(false);
    setRawJsonError(null);
    setFormError(null);
    const targetTool = mcpToolsRef.current.find((t) => t.name === mcpPrefill.toolName);
    if (targetTool) {
      clearPendingPrefill();
      applyToolSelection(targetTool, mcpPrefill.args);
    } else {
      pendingPrefillRef.current = mcpPrefill;
      setPendingPrefill(mcpPrefill);
      setSelectedToolName(mcpPrefill.toolName);
      setArgValues({ ...mcpPrefill.args });
      setRawArgsText(JSON.stringify(mcpPrefill.args, null, 2));
    }
  }, [mcpPrefill, applyToolSelection, clearPendingPrefill]);

  useEffect(() => {
    const modeChanged = prevModeRef.current !== mode;
    if (modeChanged) {
      prevModeRef.current = mode;
      discoverySeqRef.current += 1;
      setMcpLoading(false);
      setMcpDiscoveryError(null);
      setRawJsonError(null);
      setFormError(null);
      setLastRpcRequest(null);
      setLastRpcResponse(null);
      setRpcHistory([]);
      setActiveHistoryId(null);
    }

    if (mode === 'mock') {
      if (toolsModeRef.current !== 'mock') {
        toolsModeRef.current = 'mock';
        setMcpTools(MOCK_MCP_TOOLS);
        const pending = pendingPrefillRef.current;
        const prefillMatch = pending
          ? MOCK_MCP_TOOLS.find((t) => t.name === pending.toolName)
          : undefined;
        if (pending && prefillMatch) {
          clearPendingPrefill();
          applyToolSelection(prefillMatch, pending.args);
        } else if (!MOCK_MCP_TOOLS.some((t) => t.name === selectedToolNameRef.current)) {
          applyToolSelection(MOCK_MCP_TOOLS[0]);
        }
      }
      return;
    }

    // Live mode: never show mock tools
    if (toolsModeRef.current === 'mock') {
      toolsModeRef.current = null;
      setMcpTools([]);
      if (!pendingPrefillRef.current) {
        setSelectedToolName('');
        setArgValues({});
        setRawArgsText('{}');
      }
    }

    if (isActive && toolsModeRef.current !== 'live') {
      void handleRefreshMcpTools();
    }
  }, [mode, isActive, applyToolSelection, clearPendingPrefill, handleRefreshMcpTools]);

  function handleToggleRawJsonMode() {
    if (!selectedTool) return;
    setFormError(null);
    if (!rawJsonMode) {
      setRawArgsText(JSON.stringify(buildTypedArgs(selectedTool, argValues), null, 2));
      setRawJsonError(null);
      setRawJsonMode(true);
      return;
    }

    const parsed = parseRawJsonObject(rawArgsText);
    if (!parsed.ok) {
      setRawJsonError(parsed.error);
      return;
    }

    const nextValues: Record<string, string> = {};
    const props = selectedTool.inputSchema?.properties ?? {};
    for (const [key, schema] of Object.entries(props)) {
      const val = parsed.value[key];
      if (val === undefined || val === null) {
        nextValues[key] = schema.type === 'boolean' ? 'false' : '';
      } else if (Array.isArray(val)) {
        nextValues[key] = val.map((item) => String(item)).join(', ');
      } else {
        nextValues[key] = String(val);
      }
    }
    setArgValues(nextValues);
    setRawJsonError(null);
    setRawJsonMode(false);
  }

  async function handleInvokeSelectedTool() {
    if (!selectedTool) return;
    let args: Record<string, unknown>;
    if (rawJsonMode) {
      const parsed = parseRawJsonObject(rawArgsText);
      if (!parsed.ok) {
        setRawJsonError(parsed.error);
        return;
      }
      setRawJsonError(null);
      args = parsed.value;
    } else {
      args = buildTypedArgs(selectedTool, argValues);
      const requiredFields = selectedTool.inputSchema?.required ?? [];
      const missingFields = requiredFields.filter((field) => {
        const val = args[field];
        return val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0);
      });
      if (missingFields.length > 0) {
        setFormError(
          `Missing required field${missingFields.length > 1 ? 's' : ''}: ${missingFields.join(', ')}`
        );
        return;
      }
      setFormError(null);
    }

    setMcpLoading(true);
    const reqId = Date.now();
    const rpcReq: Record<string, unknown> = {
      jsonrpc: '2.0',
      id: reqId,
      method: 'tools/call',
      params: {
        name: selectedTool.name,
        arguments: args
      }
    };
    try {
      setLastRpcRequest(rpcReq);
      const res = await onCallMcpJsonRpc(rpcReq);
      if (!mountedRef.current) return;
      recordRpcCall(selectedTool.name, rpcReq, res);
    } catch (err) {
      if (!mountedRef.current) return;
      recordRpcCall(selectedTool.name, rpcReq, {
        jsonrpc: '2.0',
        id: reqId,
        error: { message: err instanceof Error ? err.message : String(err) }
      });
    } finally {
      if (mountedRef.current) {
        setMcpLoading(false);
      }
    }
  }

  const parsedContentJson = useMemo(() => extractParsedContentJson(lastRpcResponse), [lastRpcResponse]);
  const rpcErrorObj = lastRpcResponse?.error as Record<string, unknown> | undefined;
  const isToolError = Boolean(lastRpcResponse?.result?.isError);
  const toolErrorMessage = useMemo(() => {
    if (!isToolError) return null;
    if (
      parsedContentJson &&
      typeof parsedContentJson === 'object' &&
      !Array.isArray(parsedContentJson) &&
      typeof (parsedContentJson as Record<string, unknown>).error === 'string'
    ) {
      return (parsedContentJson as Record<string, unknown>).error as string;
    }
    return 'MCP tool execution returned isError: true';
  }, [isToolError, parsedContentJson]);
  const requestJsonText = useMemo(
    () => (lastRpcRequest ? JSON.stringify(lastRpcRequest, null, 2) : ''),
    [lastRpcRequest]
  );
  const responseJsonText = useMemo(() => {
    if (!lastRpcResponse) return '';
    return parsedContentJson !== null && !showRawEnvelope
      ? JSON.stringify(parsedContentJson, null, 2)
      : JSON.stringify(lastRpcResponse, null, 2);
  }, [lastRpcResponse, parsedContentJson, showRawEnvelope]);

  const queuedPrefillArgsText = useMemo(
    () => (pendingPrefill ? JSON.stringify(pendingPrefill.args, null, 2) : ''),
    [pendingPrefill]
  );

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <div className="card-title">
            Remote MCP Server (JSON-RPC 2.0)
            {isOffline && <span className="badge badge-terracotta">OFFLINE (:8084)</span>}
          </div>
          <div className="card-desc" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span>
              SSE: <code className="mono">{MCP_SSE_ENDPOINT_DISPLAY}</code>
            </span>
            <CopyButton
              text={MCP_SSE_ENDPOINT_DISPLAY}
              label="Copy"
              copiedLabel="Copied"
              title="Copy MCP SSE endpoint"
            />
            <span>
              · POST <code className="mono">/mcp/message</code>
            </span>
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

      <div className="grid-aside" style={{ alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {mcpTools.length === 0 ? (
            <>
              <div
                style={{
                  background: 'var(--bg-inset)',
                  border: `1px solid ${mcpDiscoveryError || isOffline ? 'var(--terracotta-border)' : 'var(--border-subtle)'}`,
                  borderRadius: 'var(--radius-md)',
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                {mcpLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' }}>
                    <RefreshCw size={14} /> Discovering tools from Remote MCP Server (:8084)...
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        color: mcpDiscoveryError || isOffline ? 'var(--terracotta-text)' : 'var(--text-secondary)',
                        fontSize: 13
                      }}
                    >
                      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {mcpDiscoveryError || isOffline
                            ? 'Remote MCP Server (:8084) unreachable'
                            : 'No MCP tools discovered'}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {mcpDiscoveryError ||
                            (isOffline
                              ? 'Live MCP service (:8084) is offline. Mock tool schemas are intentionally hidden in Live mode.'
                              : 'No tool definitions were returned by tools/list.')}
                        </div>
                      </div>
                    </div>
                    <div>
                      <button
                        type="button"
                        className="btn btn-moss btn-sm"
                        disabled={mcpLoading}
                        onClick={() => void handleRefreshMcpTools()}
                      >
                        <RefreshCw size={13} /> Retry Discovery
                      </button>
                    </div>
                  </>
                )}
              </div>

              {pendingPrefill && (
                <div
                  style={{
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--citron-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>Queued MCP Prefill</span>
                      <span className="badge badge-citron mono">{pendingPrefill.toolName}</span>
                    </div>
                    <CopyButton
                      text={queuedPrefillArgsText}
                      label="Copy Args"
                      title="Copy queued MCP prefill arguments"
                    />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Mitigation draft preserved while MCP tool discovery is unavailable. It will populate automatically when tools load.
                  </div>
                  <pre className="json-box" style={{ maxHeight: 180 }}>
                    {queuedPrefillArgsText}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 8 }}>
              {mcpTools.map((tool) => {
                const isPropose = tool.name.startsWith('propose_');
                const active = selectedTool?.name === tool.name;
                return (
                  <button
                    key={tool.name}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      clearPendingPrefill();
                      applyToolSelection(tool);
                    }}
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
          )}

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
                  onClick={handleToggleRawJsonMode}
                >
                  {rawJsonMode ? 'Form' : 'Raw JSON'}
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                {selectedTool.description}
              </div>

              {rawJsonMode ? (
                <>
                  <textarea
                    className="textarea mono"
                    rows={5}
                    style={{ width: '100%' }}
                    aria-label="Raw JSON tool arguments"
                    value={rawArgsText}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRawArgsText(next);
                      const check = parseRawJsonObject(next);
                      setRawJsonError(check.ok ? null : check.error);
                    }}
                  />
                  {rawJsonError && (
                    <div className="auth-error" role="alert" style={{ marginTop: 8 }}>
                      <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span className="mono" style={{ fontSize: 12 }}>
                        {rawJsonError}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {Object.entries(selectedTool.inputSchema?.properties ?? {}).length === 0 && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No parameters required.</div>
                  )}
                  {Object.entries(selectedTool.inputSchema?.properties ?? {}).map(([key, schema]) => {
                    const required = selectedTool.inputSchema?.required?.includes(key);
                    const hasEnum = Boolean(schema.enum && schema.enum.length > 0);

                    if (schema.type === 'boolean' && !hasEnum) {
                      return (
                        <label
                          key={key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '6px 2px',
                            cursor: 'pointer'
                          }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <input
                              type="checkbox"
                              checked={argValues[key] === 'true'}
                              onChange={(e) => {
                                setFormError(null);
                                setArgValues((prev) => ({
                                  ...prev,
                                  [key]: e.target.checked ? 'true' : 'false'
                                }));
                              }}
                            />
                            <span style={{ display: 'flex', flexDirection: 'column' }}>
                              <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                                {key}
                                {required && <span style={{ color: 'var(--citron-text)' }}> *</span>}
                              </span>
                              {schema.description && (
                                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                  {schema.description}
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {schema.type}
                          </span>
                        </label>
                      );
                    }

                    return (
                      <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <span style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                          <span className="mono" style={{ fontWeight: 600 }}>
                            {key}
                            {required && <span style={{ color: 'var(--citron-text)' }}> *</span>}
                          </span>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {hasEnum ? 'enum' : schema.type}
                          </span>
                        </span>
                        {hasEnum ? (
                          <select
                            className="select mono"
                            value={argValues[key] ?? ''}
                            onChange={(e) => {
                              setFormError(null);
                              setArgValues((prev) => ({ ...prev, [key]: e.target.value }));
                            }}
                          >
                            {!required && <option value="">(optional)</option>}
                            {(schema.enum ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : schema.type === 'integer' || schema.type === 'number' ? (
                          <input
                            type="number"
                            step={schema.type === 'number' ? 'any' : '1'}
                            className="input mono"
                            value={argValues[key] ?? ''}
                            onChange={(e) => {
                              setFormError(null);
                              setArgValues((prev) => ({ ...prev, [key]: e.target.value }));
                            }}
                            placeholder={schema.description || key}
                          />
                        ) : (
                          <input
                            type="text"
                            className="input mono"
                            value={argValues[key] ?? ''}
                            onChange={(e) => {
                              setFormError(null);
                              setArgValues((prev) => ({ ...prev, [key]: e.target.value }));
                            }}
                            placeholder={schema.description || key}
                          />
                        )}
                      </label>
                    );
                  })}
                  {formError && (
                    <div className="auth-error" role="alert" style={{ marginTop: 4 }}>
                      <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span className="mono" style={{ fontSize: 12 }}>
                        {formError}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={mcpLoading || (rawJsonMode && Boolean(rawJsonError))}
                  onClick={() => void handleInvokeSelectedTool()}
                >
                  <Play size={13} /> Invoke tools/call
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rpcHistory.length > 1 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }}>
                RECENT CALLS ({rpcHistory.length})
              </div>
              <div className="pill-row">
                {rpcHistory.map((entry) => {
                  const active = activeHistoryId === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      className={`pill-btn mono ${active ? 'active' : ''}`}
                      style={{
                        padding: '3px 9px',
                        fontSize: 11,
                        borderColor: entry.hasError && !active ? 'var(--terracotta-border)' : undefined,
                        color: entry.hasError && !active ? 'var(--terracotta-text)' : undefined
                      }}
                      title={`${entry.label} @ ${formatTimeShort(entry.timestamp)}`}
                      onClick={() => {
                        setActiveHistoryId(entry.id);
                        setLastRpcRequest(entry.request);
                        setLastRpcResponse(entry.response);
                        setShowRawEnvelope(false);
                      }}
                    >
                      <span>{entry.label}</span>
                      <span style={{ opacity: 0.7 }}>{formatTimeShort(entry.timestamp)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
                REQUEST PAYLOAD
              </span>
              {lastRpcRequest && (
                <CopyButton text={requestJsonText} title="Copy request payload" />
              )}
            </div>
            <pre className="json-box" style={{ maxHeight: 150 }}>
              {lastRpcRequest ? requestJsonText : '// Select a tool and invoke tools/call'}
            </pre>
          </div>
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                marginBottom: 4
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
                MCP RESPONSE {parsedContentJson !== null && !showRawEnvelope ? '(PARSED CONTENT)' : ''}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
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
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '2px 8px', fontSize: 11 }}
                  onClick={() => setResponseExpanded((v) => !v)}
                >
                  {responseExpanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                  {responseExpanded ? 'Collapse' : 'Expand'}
                </button>
                {lastRpcResponse && (
                  <CopyButton text={responseJsonText} title="Copy MCP response" />
                )}
              </div>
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

            {!rpcErrorObj && isToolError && (
              <div className="auth-error" role="alert" style={{ marginBottom: 8 }}>
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 12 }}>
                    MCP Tool Error (isError: true)
                  </div>
                  <div style={{ fontSize: 12.5, marginTop: 2 }}>{toolErrorMessage}</div>
                </div>
              </div>
            )}

            <pre className="json-box" style={{ maxHeight: responseExpanded ? 520 : 260 }}>
              {lastRpcResponse
                ? responseJsonText
                : '// Response via /mcp/sse or /mcp/message'}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
};
