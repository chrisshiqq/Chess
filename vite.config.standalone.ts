import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { topLevelVar } from './vite.top-level-var';

export default defineConfig({
  // 产物去掉搜索统计分支，见 search-config.js。
  define: { __SEARCH_DIAGNOSTICS__: false },
  worker: { plugins: () => [topLevelVar()] },
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist-standalone',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@chess-worker': path.resolve(__dirname, 'src/worker/chess-worker-constructor-inline.ts'),
      '@': path.resolve(__dirname, '.'),
    }
  }
});
