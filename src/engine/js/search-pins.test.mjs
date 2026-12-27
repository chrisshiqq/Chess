import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { COLS, REL_SQUARES, ROWS } from './board.js';
import { createInitialSearchBoard, SEARCH_TYPE } from './piece-code.js';
import { activePieceStateFor, collectPinnedGuardSlots, pinnedCanGuardSquare, runWithPieceState } from './search.js';

const square = (row, col) => row * COLS + col;
const emptyBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(0));

function withPinnedGuard(board, row, col, check) {
  runWithPieceState(board, () => {
    const state = activePieceStateFor(board);
    const slot = state.squareToSlot[square(row, col)];
    assert.ok(slot >= 0);
    assert.equal(collectPinnedGuardSlots(1 << slot), 2 ** slot);
    check(slot);
  });
}

test('a pinned guard in slot 31 returns an unsigned mask', () => {
  const board = createInitialSearchBoard();
  // Leave the black rook on (9,4) as the last piece in board scan order.
  // It blocks the red horse on (9,3) from checking the black general on (8,5).
  const relocations = [
    [9, 4, 8, 5], [9, 5, 8, 4], [9, 6, 7, 4], [9, 7, 8, 8],
    [9, 8, 9, 4], [9, 3, 7, 3], [0, 1, 9, 3]
  ];
  for (const [fromRow, fromCol, toRow, toCol] of relocations) {
    board[toRow][toCol] = board[fromRow][fromCol];
    board[fromRow][fromCol] = 0;
  }
  withPinnedGuard(board, 9, 4, (slot) => {
    assert.equal(slot, 31);
    assert.equal(pinnedCanGuardSquare(slot, square(9, 3)), true);
    assert.equal(pinnedCanGuardSquare(slot, square(8, 4)), false);
  });
});

test('a rook pin and a cannon pin on the same guard retain both restrictions', () => {
  const board = emptyBoard();
  board[0][4] = SEARCH_TYPE.general;
  board[1][4] = SEARCH_TYPE.chariot;
  board[3][4] = 8 + SEARCH_TYPE.chariot;
  board[9][3] = 8 + SEARCH_TYPE.general;

  withPinnedGuard(board, 1, 4, (slot) => {
    assert.equal(pinnedCanGuardSquare(slot, square(3, 4)), true);
    assert.equal(pinnedCanGuardSquare(slot, square(1, 5)), false);
  });
  board[5][4] = 8 + SEARCH_TYPE.cannon;
  withPinnedGuard(board, 1, 4, (slot) => {
    assert.equal(pinnedCanGuardSquare(slot, square(5, 4)), true);
    assert.equal(pinnedCanGuardSquare(slot, square(3, 4)), false);
    assert.equal(pinnedCanGuardSquare(slot, square(1, 5)), false);
  });
});

test('two horses sharing a blocked leg leave the guard no legal target', () => {
  const board = emptyBoard();
  board[1][4] = SEARCH_TYPE.general;
  board[2][5] = SEARCH_TYPE.chariot;
  board[2][6] = 8 + SEARCH_TYPE.horse;
  board[9][3] = 8 + SEARCH_TYPE.general;
  withPinnedGuard(board, 2, 5, (slot) => {
    assert.equal(pinnedCanGuardSquare(slot, square(2, 6)), true);
    assert.equal(pinnedCanGuardSquare(slot, square(3, 5)), false);
  });
  board[3][5] = 8 + SEARCH_TYPE.horse;
  withPinnedGuard(board, 2, 5, (slot) => {
    for (let target = 0; target < REL_SQUARES; target++) {
      assert.equal(pinnedCanGuardSquare(slot, target), false);
    }
  });
});

test('threats are discounted by whose turn it is', () => {
  const engine = createSearchEngine();
  const board = emptyBoard();
  board[0][4] = SEARCH_TYPE.general;
  board[4][0] = SEARCH_TYPE.horse;
  board[4][8] = 8 + SEARCH_TYPE.chariot;
  board[9][3] = 8 + SEARCH_TYPE.general;
  // After the general steps up, red is to move and has nothing to capture.
  const move = (square(9, 3) << 7) | square(8, 3);
  const score = () => engine.analysis({
    board, turn: 'black', depth: 1, openingBookEnabled: false, ttReuseScope: null
  }).allMovesWithScores.find(entry => entry.move === move).score;
  // Material 500, position 10, mobility 19 - 7. The hanging horse can move away: 400 / 8.
  assert.equal(score(), 500 + 10 + 12 + 50);
  board[0][8] = SEARCH_TYPE.horse;
  // Only one of two hanging horses can be saved: 400 / 8 + 400 / 2. Mobility 18 - 9.
  assert.equal(score(), 100 + 10 + 9 + 250);
});

test('a pinned first defender does not hide a second defender in the leaf score', () => {
  const engine = createSearchEngine();
  const board = emptyBoard();
  board[0][4] = SEARCH_TYPE.general;
  board[1][2] = SEARCH_TYPE.horse;
  board[1][4] = SEARCH_TYPE.chariot;
  board[3][4] = 8 + SEARCH_TYPE.soldier;
  board[4][2] = 8 + SEARCH_TYPE.chariot;
  board[5][4] = 8 + SEARCH_TYPE.cannon;
  board[9][3] = 8 + SEARCH_TYPE.general;

  // The black rook attacks the horse. The rook on (1,4) cannot leave the cannon file.
  // Compare the same quiet general move with a pinned guard, a free guard and two attackers.
  const move = (square(9, 3) << 7) | square(8, 3);
  const score = () => engine.analysis({
    board, turn: 'black', depth: 1, openingBookEnabled: false, ttReuseScope: null
  }).allMovesWithScores.find(entry => entry.move === move).score;
  assert.equal(score(), 404);
  board[1][0] = SEARCH_TYPE.chariot;
  assert.equal(score(), -650);
  // With a second attacker the full exchange calculation is required.
  board[3][1] = 8 + SEARCH_TYPE.horse;
  assert.equal(score(), -4);
});
