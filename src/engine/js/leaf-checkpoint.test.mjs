import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { addLeafWatches, frameWatches } from './leaf-checkpoint.js';
import { createInitialSearchBoard, SEARCH_TYPE } from './piece-code.js';
import { VAR_GENERALS, VAR_RED_SLOTS, activePieceStateFor } from './search.js';
import { HORSE_DEST } from './search-lookup.js';

function watches(code, from, blockers) {
    frameWatches.fill(0, 90, 180);
    const squareCodes = new Uint8Array(91);
    squareCodes[from] = code;
    for (const sq of blockers) squareCodes[sq] = 7;
    addLeafWatches(1, { squareCodes, slotCodes: [code], slotToSquare: [from] }, 1);
    return frameWatches.slice(90, 180);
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

test('grouped horse watches match each individual destination, including board edges', () => {
    for (const [from, moves] of HORSE_DEST.entries()) {
        const legs = new Set(moves.map(m => m.br * 9 + m.bc));
        for (const blocked of [-1, ...legs]) {
            const expected = new Int32Array(90);
            expected[from] = 1;
            for (const { r, c, br, bc } of moves) {
                const leg = br * 9 + bc;
                expected[leg] = 1;
                if (leg !== blocked) expected[r * 9 + c] = 1;
            }
            assert.deepEqual(watches(3, from, blocked < 0 ? [] : [blocked]), expected);
        }
    }
});

test('grouped horse evaluation preserves the search with edge horses and palace attacks', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    for (const [sq, code] of [
        [4, 1], [84, 9], [2, 3], [61, 3], [26, 11], [78, 11],
        [58, 7], [14, 15], [56, 15], [71, 6], [17, 14]
    ]) board[Math.floor(sq / 9)][sq % 9] = code;
    const engine = createSearchEngine();
    const result = engine.play({
        board, turn: 'red', depth: 5, openingBookEnabled: false, metrics: true, ttReuseScope: null
    });
    // Reference results with side-aware threats and the crossed-soldier bonus.
    assert.equal(result.bestMove, (61 << 7) | 78);
    assert.equal(result.bestMoveScore, 262);
    assert.equal(engine.snapshotPerfStats().legalMovesSearched, 3264);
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

test('leaf color and general masks follow the root after switching boards', () => {
    const engine = createSearchEngine();
    const sparse = Array.from({ length: 10 }, () => Array(9).fill(0));
    sparse[0][4] = SEARCH_TYPE.general;
    sparse[3][0] = 8 + SEARCH_TYPE.chariot;
    sparse[6][8] = SEARCH_TYPE.chariot;
    sparse[9][3] = 8 + SEARCH_TYPE.general;
    for (const board of [createInitialSearchBoard(), sparse]) {
        let root;
        const result = engine.play({
            board, turn: 'red', depth: 3, openingBookEnabled: false, ttReuseScope: null, metrics: true,
            progress: ({ phase }) => {
                if (phase === 'root-eval') root = activePieceStateFor(board);
            }
        });
        const codes = board.flat().filter(Boolean);
        let reds = 0, generals = 0;
        for (const [slot, code] of codes.entries()) {
            if (code < 8) reds |= 1 << slot;
            if ((code & 7) === SEARCH_TYPE.general) generals |= 1 << slot;
        }
        assert.equal(root.vars[VAR_RED_SLOTS], reds);
        assert.equal(root.vars[VAR_GENERALS], generals);
        // Reference results with side-aware threats, including slot 31.
        assert.deepEqual([result.bestMove, result.bestMoveScore, engine.snapshotPerfStats().alphaBetaCalls],
            board === sparse ? [7993, 100002, 432] : [2454, 17, 2707]);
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
    // Reference search with side-aware threats and the crossed-soldier bonus.
    assert.equal(result.bestMove, (81 << 7) | 82);
    assert.equal(result.bestMoveScore, 38);
    const perf = engine.snapshotPerfStats();
    assert.equal(perf.legalMovesSearched, 12315);
    assert.equal(perf.quiescenceDeltaLayers, 177);
    assert.equal(perf.quiescenceDeltaPruned, 440);
});
