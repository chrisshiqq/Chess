import ChessWorker from '@chess-worker';
import { createInitialSearchBoard } from './engine/js/piece-code.js';
import type { WorkerRequest, WorkerResponse } from './engine/protocol';

const button = document.querySelector<HTMLButtonElement>('#toggle')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const results = document.querySelector<HTMLUListElement>('#results')!;
let active: Worker | null = null;
let timer: number;

function stop(message: string) {
  window.clearTimeout(timer);
  active?.terminate();
  active = null;
  status.value = message;
  button.textContent = '重新测速';
  button.classList.remove('running');
}

function start() {
  const worker = new ChessWorker();
  active = worker;
  const samples: number[] = [];
  const board = createInitialSearchBoard();
  results.replaceChildren();
  button.textContent = '停止测速';
  button.classList.add('running');

  function search(gameId: number) {
    status.value = gameId ? `第 ${gameId} / 5 次测试中` : '正在预热';
    timer = window.setTimeout(() => stop('单次超时，已停止。请等设备降温后再试。'), 10_000);
    worker.postMessage({
      type: 'SEARCH',
      payload: {
        board, gameId, turn: 'red', depth: 12, mode: 'play', ply: 0,
        openingBookEnabled: false, metrics: false, profile: false, ttReuseScope: null
      }
    } satisfies WorkerRequest);
  }

  worker.onerror = () => {
    if (active === worker) stop('Worker 加载或运行失败');
  };
  worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
    if (active !== worker) return;
    if (data.type === 'WORKER_ERROR') return stop(data.error);
    if (data.type !== 'SEARCH_COMPLETE') return;
    window.clearTimeout(timer);
    const { gameId, thinkingTime, bestMove, bestMoveScore, completedDepth, fromBook, perf } = data.payload;
    const row = document.createElement('li');
    row.textContent = `${gameId ? '第 ' + gameId + ' 次' : '预热'}　${thinkingTime} ms　着法 ${bestMove}　分数 ${bestMoveScore}`;
    results.append(row);
    if (fromBook || perf || completedDepth !== 12 || bestMove !== 2454 || bestMoveScore !== 7 ||
        !Number.isFinite(thinkingTime) || thinkingTime <= 0 || thinkingTime > 10_000) {
      return stop('结果未通过校验，已停止');
    }
    if (gameId) samples.push(thinkingTime);
    if (samples.length === 5) return stop(`中位数 ${samples.sort((a, b) => a - b)[2]} ms`);
    search(gameId + 1);
  };
  search(0);
}

button.onclick = () => active ? stop('已手动停止') : start();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && active) stop('页面进入后台，已停止');
});
