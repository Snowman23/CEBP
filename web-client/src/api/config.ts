import type { ServiceKey } from '../types/cebp';

export const API_BASE_URLS: Record<ServiceKey, string> = {
  core: import.meta.env.VITE_CORE_API_URL || '/proxy/core',
  workerManager: import.meta.env.VITE_WORKER_MANAGER_API_URL || '/proxy/worker-manager',
  results: import.meta.env.VITE_RESULTS_API_URL || '/proxy/results',
  mcpAgent: import.meta.env.VITE_MCP_AGENT_API_URL || '/proxy/mcp-agent',
  workerPool: import.meta.env.VITE_WORKER_POOL_API_URL || '/proxy/worker-pool'
};

const PUBLIC_HOST =
  import.meta.env.VITE_PUBLIC_HOST ||
  (typeof window !== 'undefined' && window.location.hostname ? window.location.hostname : 'localhost');

export const EXTERNAL_DEV_LINKS = [
  { label: 'Core SSOT Swagger', port: ':8081', href: `http://${PUBLIC_HOST}:8081/swagger-ui.html` },
  { label: 'Worker Mgr Swagger', port: ':8082', href: `http://${PUBLIC_HOST}:8082/swagger-ui.html` },
  { label: 'Results Swagger', port: ':8083', href: `http://${PUBLIC_HOST}:8083/swagger-ui.html` },
  { label: 'MCP & Agent Swagger', port: ':8084', href: `http://${PUBLIC_HOST}:8084/swagger-ui.html` },
  { label: 'Worker Pool Swagger', port: ':8091', href: `http://${PUBLIC_HOST}:8091/swagger-ui.html` },
  { label: 'Redpanda Kafka UI', port: ':8080', href: `http://${PUBLIC_HOST}:8080` }
];

export const MCP_SSE_ENDPOINT_DISPLAY = `http://${PUBLIC_HOST}:8084/mcp/sse`;

export const SERVICE_METADATA: Array<{ key: ServiceKey; label: string; port: number; probePath: string }> = [
  { key: 'core', label: 'Core SSOT', port: 8081, probePath: '/api/v1/sources' },
  { key: 'workerManager', label: 'Worker Mgr', port: 8082, probePath: '/api/v1/workers/status' },
  { key: 'results', label: 'Results', port: 8083, probePath: '/api/v1/analytics/overview' },
  { key: 'mcpAgent', label: 'MCP / AI', port: 8084, probePath: '/api/v1/agent/runs' },
  { key: 'workerPool', label: 'Workers', port: 8091, probePath: '/api/v1/worker-pool' }
];
