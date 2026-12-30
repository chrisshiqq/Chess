import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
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
  plugins: [react()],
  resolve: {
    alias: {
      '@chess-worker': path.resolve(__dirname, 'src/worker/chess-worker-constructor.ts'),
      '@': path.resolve(__dirname, '.'),
    }
  }
});
