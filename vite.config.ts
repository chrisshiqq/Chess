import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { bundledWorker } from './vite.bundled-worker';
import { topLevelVar } from './vite.top-level-var';

export default defineConfig({
  base: './',
  // 去掉搜索统计分支，见 search-config.js。
  define: { __SEARCH_DIAGNOSTICS__: false },
  server: {
    port: 3000,
    host: '0.0.0.0',
    watch: {
      ignored: ['**/dist-standalone/**'],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  worker: { plugins: () => [topLevelVar()] },
  plugins: [react(), bundledWorker()],
  resolve: {
    alias: {
      '@chess-worker': path.resolve(__dirname, 'src/worker/chess-worker-constructor.ts'),
      '@': path.resolve(__dirname, '.'),
    }
  }
});
