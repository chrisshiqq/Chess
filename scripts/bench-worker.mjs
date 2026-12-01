import { parentPort } from 'node:worker_threads';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { search } from '../src/engine/core/index.js';
import { snapshotPerfStats } from '../src/engine/js/search.js';

console.log = () => {};

parentPort.on('message', ({ type, payload }) => {
  if (type !== 'SEARCH') return;

  const gc = { count: 0, durationMs: 0, heapBefore: 0, heapAfter: 0 };
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      gc.count++;
      gc.durationMs += entry.duration;
    }
  });
  observer.observe({ entryTypes: ['gc'], buffered: false });
  gc.heapBefore = process.memoryUsage().heapUsed;
  const started = performance.now();
  const { gameId, ...options } = payload;
  const result = search(options);
  const thinkingTime = Math.round(performance.now() - started);
  gc.heapAfter = process.memoryUsage().heapUsed;
  observer.disconnect();

  parentPort.postMessage({
    type: 'SEARCH_COMPLETE',
    payload: {
      ...result,
      gameId,
      thinkingTime,
      perf: result.perf ?? snapshotPerfStats(),
      gc,
    }
  });
});
