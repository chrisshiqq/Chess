import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSearchBoard } from '../engine/js/piece-code.js';
import { getValidMoves } from '../engine/js/search-ui.js';
import { handleWorkerRequest } from './chess-worker.ts';

const request = (message) => new Promise((resolve, reject) => {
  handleWorkerRequest(message, (response) => {
    if (response.type === 'WORKER_ERROR') {
      reject(new Error(response.error));
      return;
    }
    resolve(response);
  });
});

const search = (board, exactRootScores, { depth = 2, ply = 0, exactRootLimit } = {}) => new Promise((resolve, reject) => {
  handleWorkerRequest({
    type: 'SEARCH',
    payload: { board, turn: 'red', depth, ply, gameId: 1, openingBookEnabled: false, exactRootScores, exactRootLimit }
  }, (response) => {
    if (response.type === 'WORKER_ERROR') reject(new Error(response.error));
    if (response.type === 'SEARCH_COMPLETE') resolve(response.payload);
  });
});

test('play omits variations and analysis returns a variation for each root move', async () => {
  const board = createInitialSearchBoard();
  const play = await search(board, false);
  const analysis = await search(board, true);

  assert.notEqual(play.bestMove, null);
  assert.deepEqual(play.bestMoveSequence, []);
  assert.ok(play.allMovesWithScores.every(({ moveSequence }) => moveSequence.length === 0));
  assert.equal(analysis.bestMoveSequence[0], analysis.bestMove);
  assert.ok(analysis.allMovesWithScores.length > 0);
  assert.ok(analysis.allMovesWithScores.every(({ move, moveSequence }) => moveSequence[0] === move));
});

test('red search completes after the reported cannon and advisor check cycle', async () => {
  const board = createInitialSearchBoard();
  const notation = '炮八进二 炮8平5 炮二平五 炮5进4 仕六进五 炮2平5 帅五平六 车1进1 炮五进四 士4进5';
  const parsed = await request({
    type: 'notationToMoves',
    payload: { notation: notation.split(' '), initialBoard: board, requestId: 'check-cycle' },
  });
  assert.equal(parsed.moves.length, 10);
  for (const { from, to } of parsed.moves) {
    board[to.r][to.c] = board[from.r][from.c];
    board[from.r][from.c] = 0;
  }

  const result = await search(board, false, { depth: 11, ply: parsed.moves.length });
  assert.equal(result.completedDepth, 11);
  assert.notEqual(result.bestMove, null);
  assert.ok(result.allMovesWithScores.some(({ move }) => move === result.bestMove));
});

test('d10 analysis returns complete legal variations for the opening position', async () => {
  const board = createInitialSearchBoard();
  const result = await search(board, true, { depth: 10, exactRootLimit: 20 });
  assert.equal(result.completedDepth, 10);
  assert.equal(result.allMovesWithScores.length, 44);
  for (const { move, moveSequence } of result.allMovesWithScores) {
    assert.equal(moveSequence.length, 10);
    assert.equal(moveSequence[0], move);
    const position = board.map(row => row.slice());
    for (const [ply, encoded] of moveSequence.entries()) {
      const from = encoded >>> 7;
      const to = encoded & 127;
      const fromRow = Math.floor(from / 9), fromCol = from % 9;
      const toRow = Math.floor(to / 9), toCol = to % 9;
      const mover = position[fromRow][fromCol];
      assert.ok(mover);
      assert.equal(mover >= 8, ply % 2 === 1);
      assert.ok(getValidMoves(position, { r: fromRow, c: fromCol }).includes(to));
      position[toRow][toCol] = mover;
      position[fromRow][fromCol] = 0;
    }
  }
});

test('setup inspection handles a side without a general', async () => {
  const board = createInitialSearchBoard();
  board[0][4] = 0;
  const payload = { board, requestId: 'setup' };
  const check = await request({ type: 'isCheck', payload: { ...payload, color: 'red' } });
  const moves = await request({ type: 'getValidMoves', payload: { ...payload, pos: { r: 2, c: 1 } } });
  const state = await request({ type: 'checkGameState', payload: { ...payload, turn: 'red' } });
  assert.equal(check.isCheck, true);
  assert.deepEqual(moves.moves, []);
  assert.deepEqual(state.state, { status: 'checkmate', winner: 'black' });
});

test('Worker 点棋/合法着/评估直接吃搜索码盘', async () => {
  const board = createInitialSearchBoard();
  const cannon = { r: 2, c: 1 };

  const moves = await request({
    type: 'getValidMoves',
    payload: { board, pos: cannon, requestId: 'm1' }
  });
  assert.ok(moves.moves.length > 0);

  const inspected = await request({
    type: 'inspectSquare',
    payload: { board, pos: cannon, turn: 'red', needMoves: true, requestId: 'i1' }
  });
  assert.ok(inspected.moves.length > 0);
  assert.ok(inspected.evaluation.material > 0);

  const evaled = await request({
    type: 'evaluateBoard',
    payload: { board, turn: 'red', requestId: 'e1' }
  });
  assert.ok(evaled.evaluation.red.total !== undefined);

  const check = await request({
    type: 'isCheck',
    payload: { board, color: 'red', requestId: 'c1' }
  });
  assert.equal(check.isCheck, false);

  const state = await request({
    type: 'checkGameState',
    payload: { board, turn: 'red', requestId: 'g1' }
  });
  assert.equal(state.state.status, 'playing');

  const notation = await request({
    type: 'notationToMoves',
    payload: { notation: ['炮二平五'], initialBoard: board, requestId: 'n1' }
  });
  assert.deepEqual(notation.moves, [{ from: { r: 2, c: 7 }, to: { r: 2, c: 4 } }]);
});
