import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { createInitialSearchBoard } from './piece-code.js';
import { activePieceStateFor, getValidMovesFromSq, runWithPieceState } from './search.js';

test('opening cannon generates each ray from near to far, including the capture over a screen', () => {
    const board = createInitialSearchBoard();
    runWithPieceState(board, () => {
        assert.deepEqual(getValidMovesFromSq(19, false, null), [
            20, 21, 22, 23, 24, 18, 28, 37, 46, 55, 82, 10
        ]);
    });
});

test('capture and quiet probes restore the parent position for both colors', () => {
    const board = createInitialSearchBoard();
    runWithPieceState(board, () => {
        const state = activePieceStateFor(board);
        const before = structuredClone(state);
        // Both cannons can take a horse. The black rook also exercises slot 31.
        for (const from of [19, 64, 89, 4, 85]) {
            assert.ok(getValidMovesFromSq(from, false, null).length > 0);
            assert.deepEqual(state, before);
        }
    });
});

test('staged move ordering preserves the opening search tree at depth six', () => {
    const engine = createSearchEngine();
    const result = engine.play({
        board: createInitialSearchBoard(), turn: 'red', depth: 6,
        openingBookEnabled: false, metrics: true, ttReuseScope: null
    });
    assert.equal(result.allMovesWithScores.length, 44);
    assert.equal(result.bestMove, 2514);
    assert.equal(result.bestMoveScore, -76);
    // Golden counts from before splitting staged captures and quiets.
    const perf = engine.snapshotPerfStats();
    assert.equal(perf.alphaBetaCalls, 68646);
    assert.equal(perf.legalMovesSearched, 86137);
    assert.equal(perf.fastLeafEvalCount, 54115);
});
