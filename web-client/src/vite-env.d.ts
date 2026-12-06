/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEFAULT_DATA_MODE?: string;
  readonly VITE_PUBLIC_HOST?: string;
  readonly VITE_CORE_API_URL?: string;
  readonly VITE_WORKER_MANAGER_API_URL?: string;
  readonly VITE_RESULTS_API_URL?: string;
  readonly VITE_MCP_AGENT_API_URL?: string;
  readonly VITE_WORKER_POOL_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
