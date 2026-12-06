import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/proxy/core': {
        target: 'http://localhost:8081',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/core/, '')
      },
      '/proxy/worker-manager': {
        target: 'http://localhost:8082',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/worker-manager/, '')
      },
      '/proxy/results': {
        target: 'http://localhost:8083',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/results/, '')
      },
      '/proxy/mcp-agent': {
        target: 'http://localhost:8084',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/mcp-agent/, '')
      },
      '/proxy/worker-pool': {
        target: 'http://localhost:8091',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/worker-pool/, '')
      }
    }
  }
});
