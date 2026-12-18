import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { addLeafWatches, createLeafCheckpoint } from './leaf-checkpoint.js';
import { createInitialSearchBoard } from './piece-code.js';

function watches(code, from, blockers) {
    const frame = createLeafCheckpoint();
    const squareCodes = new Uint8Array(91);
    squareCodes[from] = code;
    for (const sq of blockers) squareCodes[sq] = 7;
    addLeafWatches(frame, { squareCodes, slotCodes: [code], slotToSquare: [from] }, 1);
    return frame.watches;
}

test('blocked horses and elephants watch the blocker until their destinations open', () => {
    for (const [code, from, leg, destinations] of [
        [3, 40, 49, [57, 59]],
        [4, 2, 12, [22]],
        [12, 87, 77, [67]]
    ]) {
        const blocked = watches(code, from, [leg]);
        const open = watches(code, from, []);
        assert.equal(blocked[leg], 1);
        assert.equal(open[leg], 1);
        for (const to of destinations) {
            assert.equal(blocked[to], 0);
            assert.equal(open[to], 1);
        }
    }
});

test('cannons watch beyond the second blocker only up to the enemy palace edge or third blocker', () => {
    for (const [code, from, step] of [[6, 63, 1], [14, 8, -1]]) {
        const ray = (positions) => {
            const mask = watches(code, from, positions.map(i => from + i * step));
            return Array.from({ length: 9 }, (_, i) => mask[from + i * step]);
        };
        assert.deepEqual(ray([1, 2]), [1, 1, 1, 1, 1, 1, 0, 0, 0]);
        assert.deepEqual(ray([1, 2, 4]), [1, 1, 1, 1, 1, 0, 0, 0, 0]);
        assert.deepEqual(ray([1, 7]), [1, 1, 1, 1, 1, 1, 1, 1, 0]);
    }
    // A cannon on the palace file can control the distant palace in just one direction.
    for (const [code, step] of [[6, 9], [14, -9]]) {
        const mask = watches(code, 40, [22, 31, 49, 58]);
        assert.equal(mask[40 + 3 * step], 1);
        assert.equal(mask[40 - 3 * step], 0);
    }
});

test('black recapture preserves the search tree and delta pruning after a cannon takes a horse', () => {
    const board = createInitialSearchBoard();
    board[9][1] = board[2][1];
    board[2][1] = 0;
    const engine = createSearchEngine();
    const result = engine.play({
        board, turn: 'black', ply: 1, depth: 5,
        openingBookEnabled: false, metrics: true, ttReuseScope: null
    });
    // Reference search before transferring attack and guard masks on captures.
    assert.equal(result.bestMove, (81 << 7) | 82);
    assert.equal(result.bestMoveScore, 146);
    const perf = engine.snapshotPerfStats();
    assert.equal(perf.legalMovesSearched, 11418);
    assert.equal(perf.quiescenceDeltaLayers, 945);
    assert.equal(perf.quiescenceDeltaPruned, 262);
});
