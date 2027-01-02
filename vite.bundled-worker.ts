import path from 'path';
import { build, normalizePath, type Plugin, type Rollup } from 'vite';
import { topLevelVar } from './vite.top-level-var';

// 开发服务器默认逐个模块发送源码，引擎跑不到构建版的速度。
// 这里按构建参数把 Worker 打包成单文件再发送，页面代码仍走普通的开发流程。
export const bundledWorker = (): Plugin => {
  const entry = path.resolve(__dirname, 'src/worker/chess-worker.ts');
  let pending: Promise<Rollup.OutputChunk> | null = null;
  let sources = new Set<string>();

  const bundle = async (define: Record<string, any> | undefined) => {
    const result = await build({
      configFile: false,
      root: __dirname,
      logLevel: 'error',
      define,
      plugins: [topLevelVar()],
      build: { write: false, rollupOptions: { input: entry, output: { format: 'iife' } } }
    }) as Rollup.RollupOutput;
    const chunk = result.output[0];
    sources = new Set(chunk.moduleIds.map(id => normalizePath(id)));
    return chunk;
  };

  return {
    name: 'bundled-worker',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (!/\/chess-worker\.ts\?(.*&)?worker_file\b/.test(request.url ?? '')) return next();
        const current = pending ??= bundle(server.config.define);
        try {
          const { code } = await current;
          response.setHeader('Content-Type', 'text/javascript');
          response.setHeader('Cache-Control', 'no-cache');
          response.end(code);
        } catch (error) {
          if (pending === current) pending = null;
          next(error);
        }
      });
    },
    // 引擎源码不在页面的模块图里，改动后要重新打包并刷新页面。
    handleHotUpdate({ file, server }) {
      if (!sources.has(file)) return;
      pending = null;
      server.ws.send({ type: 'full-reload' });
      return [];
    }
  };
};