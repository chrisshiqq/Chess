import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSearchBoard } from '../engine/js/piece-code.js';
import { VALUE_WEIGHTS } from '../engine/core/evaluation-config.js';
import { searchContext } from '../engine/core/search-config.js';
import { openingBook, snapshotPerfStats } from '../engine/js/search.js';
import { handleWorkerRequest } from './chess-worker.ts';
import { GameWorkerSession } from './game-worker-session.ts';

class TestWorker extends EventTarget {
  requests = [];
  terminated = false;
  postMessage(message) { this.requests.push(message); }
  respond(type) { this.dispatchEvent(new MessageEvent('message', { data: { type } })); }
  terminate() { this.terminated = true; }
}

const initial = { board: createInitialSearchBoard(), turn: 'red', depth: 12, ply: 0, gameId: 1 };

test('idle restarts retain the lobby worker and queue resets before each new game', () => {
  const worker = new TestWorker();
  const session = new GameWorkerSession();
  session.attach(worker, true);
  worker.respond('WARMUP_COMPLETE');
  for (const gameId of [1, 2, 3]) {
    session.reset();
    assert.equal(session.epoch, gameId);
    assert.equal(session.current, worker);
    session.search({ ...initial, gameId });
    worker.respond('SEARCH_COMPLETE');
  }
  assert.deepEqual(worker.requests.map(m => m.type), [
    'WARMUP', 'RESET_GAME', 'SEARCH', 'RESET_GAME', 'SEARCH', 'RESET_GAME', 'SEARCH'
  ]);
  assert.equal(worker.terminated, false);
  session.dispose();
  assert.equal(worker.terminated, true);
});

test('entry during warmup, queued searches and worker failures force replacement', () => {
  for (const phase of ['warmup', 'queued', 'analysis', 'failed']) {
    const session = new GameWorkerSession();
    const old = new TestWorker();
    session.attach(old, phase === 'warmup');
    if (phase === 'queued') session.search(initial);
    if (phase === 'analysis') {
      session.search(initial);
      session.search({ ...initial, mode: 'analysis' });
      old.respond('SEARCH_COMPLETE');
      old.respond('SEARCH_STARTED');
    }
    if (phase === 'failed') old.dispatchEvent(new Event('error'));
    session.reset();
    assert.equal(old.terminated, true);
    assert.equal(session.current, null);
    const next = new TestWorker();
    session.attach(next, false);
    old.respond('SEARCH_COMPLETE');
    session.reset();
    assert.deepEqual(next.requests, [{ type: 'RESET_GAME' }]);
    session.dispose();
  }
});

function send(request) {
  const replies = [];
  handleWorkerRequest(request, message => replies.push(message));
  assert.equal(replies.find(m => m.type === 'WORKER_ERROR')?.error, undefined);
  return replies;
}

function play(options) {
  const replies = send({ type: 'SEARCH', payload: { ...initial, ...options } });
  assert.equal(replies.at(-1).type, 'SEARCH_COMPLETE');
  return replies.at(-1).payload;
}

test('silent lobby warmup and repeated resets preserve the full d12 result', () => {
  assert.deepEqual(send({ type: 'WARMUP' }), [{ type: 'WARMUP_COMPLETE' }]);
  let rootScores;
  for (const gameId of [1, 2]) {
    assert.deepEqual(send({ type: 'RESET_GAME' }), []);
    const result = play({ gameId });
    assert.equal(result.completedDepth, 12);
    assert.equal(result.gameId, gameId);
    assert.equal(result.bestMove, 2454);
    assert.equal(result.bestMoveScore, 7);
    assert.equal(result.fromBook, false);
    assert.equal(result.perf, null);
    if (rootScores) assert.deepEqual(result.allMovesWithScores, rootScores);
    rootScores = result.allMovesWithScores;
  }
});

test('reset discards prior game TT and diagnostics but retains player settings and opening lines', () => {
  const tracked = { depth: 3, metrics: true, openingBookEnabled: false };
  play(tracked);
  assert.equal(play({ ...tracked, ply: 2 }).perf.tt.retainedSearches, 1);
  send({ type: 'RESET_GAME' });
  assert.equal(searchContext.collectMetrics, false);
  assert.equal(snapshotPerfStats().alphaBetaCalls, 0);
  assert.equal(play({ ...tracked, ply: 4 }).perf.tt.retainedSearches, 0);

  send({ type: 'setValueWeights', payload: { threat: 0.75 } });
  send({ type: 'addOpeningLineFromString', payload: { moves: '炮二平五' } });
  assert.equal(openingBook.getStats().positions, 1);
  send({ type: 'RESET_GAME' });
  assert.equal(VALUE_WEIGHTS.threat, 0.75);
  assert.equal(play({ depth: 2 }).fromBook, true);
});
