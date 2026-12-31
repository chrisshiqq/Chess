import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { topLevelVar } from './vite.top-level-var';

export default defineConfig(({ command }) => ({
  base: './',
  // 产物去掉搜索统计分支，见 search-config.js。
  define: { __SEARCH_DIAGNOSTICS__: command !== 'build' },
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
    rollupOptions: {
      input: { index: 'index.html', benchmark: 'bench.html' },
    },
  },
  worker: { plugins: () => [topLevelVar()] },
  plugins: [react()],
  resolve: {
    alias: {
      '@chess-worker': path.resolve(__dirname, 'src/worker/chess-worker-constructor.ts'),
      '@': path.resolve(__dirname, '.'),
    }
  }
}));
