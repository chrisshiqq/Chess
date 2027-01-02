import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { createInitialSearchBoard } from './piece-code.js';
import { evaluateBoard, getValidMoves } from './search-ui.js';
import { inspectLeafPathForTest } from './search.js';
import { LEAF_EMPTY_FRAME, frameMobility, framePalace } from './leaf-checkpoint.js';

function randomLine(random, limit) {
    const board = createInitialSearchBoard();
    const moves = [], scores = [];
    for (let ply = 0; ply < limit; ply++) {
        const quiet = [], captures = [];
        for (let r = 0; r < 10; r++) {
            for (let c = 0; c < 9; c++) {
                const code = board[r][c];
                if (!code || (code >>> 3) !== (ply & 1)) continue;
                for (const to of getValidMoves(board, { r, c })) {
                    const target = board[(to / 9) | 0][to % 9];
                    if ((target & 7) === 1) continue;
                    (target ? captures : quiet).push({ from: r * 9 + c, to });
                }
            }
        }
        if (!quiet.length && !captures.length) break;
        const pool = captures.length && (!quiet.length || random(3) === 0) ? captures : quiet;
        const move = pool[random(pool.length)];
        moves.push(move);
        const { from, to } = move;
        board[(to / 9) | 0][to % 9] = board[(from / 9) | 0][from % 9];
        board[(from / 9) | 0][from % 9] = 0;

        // 面板独立枚举攻守和牵制，威胁分保留小数。引擎按行棋方视角向下取整。
        const { red, black } = evaluateBoard(board, ply & 1 ? 'red' : 'black', 'early');
        const diff = red.threat - black.threat;
        const threat = (ply & 1 ? Math.floor(diff) : Math.ceil(diff)) || 0;
        const safety = red.safety - black.safety;
        const score = red.material - black.material + red.position - black.position +
            red.mobility - black.mobility + threat + safety;
        scores.push({ threat, safety, score, mobility: red.mobility - black.mobility });
    }
    return { moves, scores };
}

test('incremental leaf paths agree with full relations and independent board scores', () => {
    let seed = 0x12345678;
    const random = limit => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed % limit;
    };
    for (let game = 0; game < 16; game++) {
        const { moves, scores } = randomLine(random, 48);
        for (const interval of [0, 1, 3, 7]) {
            const path = inspectLeafPathForTest(createInitialSearchBoard(), moves, interval);
            for (const [i, { incremental, full }] of path.entries()) {
                const label = 'game ' + game + ', checkpoint ' + interval + ', ply ' + (i + 1);
                assert.deepEqual(incremental, full, label);
                const { threat, safety, score, mobility } = incremental;
                assert.deepEqual({ threat, safety, score, mobility }, scores[i], label);
            }
        }
    }
});

test('pin candidates follow a moving general and newly exposed rook lines', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[0][3] = 1;
    board[9][5] = 9;
    board[3][4] = 2;
    board[3][5] = 7;
    board[6][5] = 10;
    board[7][4] = 10;
    // The red rook can protect the pawn until the general enters its file.
    // The black rook then steps off the pinning file and returns.
    const moves = [null, { from: 3, to: 4 }, null, { from: 67, to: 66 }, null, { from: 66, to: 67 }, null];
    for (const interval of [0, 1, 2, 3]) {
        const path = inspectLeafPathForTest(board, moves, interval);
        for (const { incremental, full } of path) assert.deepEqual(incremental, full);
        assert.notEqual(path[0].full.threat, path[2].full.threat);
        assert.equal(path[2].full.threat, path[6].full.threat);
    }
});

test('short pieces update both palace masks when a horse leg opens and closes', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[1][4] = 1;
    board[8][4] = 9;
    board[5][3] = 3;
    board[6][3] = 11;
    board[6][5] = 7;
    board[3][4] = 15;
    // The black horse unblocks the red horse's leg at 57, but occupies the pawn's target at 68.
    const moves = [null, { from: 57, to: 68 }, null, { from: 68, to: 57 }];
    for (const interval of [0, 1, 2, 3]) {
        const path = inspectLeafPathForTest(board, moves, interval);
        for (const [i, { incremental, full }] of path.entries()) {
            const open = i === 1 || i === 2;
            assert.deepEqual(incremental, full);
            assert.deepEqual(incremental.palace, [1 << ((open ? 67 : 68) & 31), 1 << 22]);
            assert.equal(incremental.safety, open ? 0 : -50);
        }
    }
});

test('attacks on both palaces keep overlapping square bits separate across a checkpoint', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[1][4] = 1;
    board[8][4] = 9;
    board[4][4] = 7;
    board[0][0] = board[2][0] = 10;
    board[7][8] = 2;
    // Red controls squares 66..68. Black controls 3..5 and 21..23.
    // The low five bits overlap on both sides, but only Black covers a second escape.
    const moves = [null, { from: 18, to: 27 }, null];
    for (const interval of [0, 1, 2]) {
        const path = inspectLeafPathForTest(board, moves, interval);
        for (const [i, { incremental, full }] of path.entries()) {
            assert.deepEqual(incremental, full);
            assert.deepEqual(incremental.palace, [7 << 2, (7 << 3) | (i === 0 ? 7 << 21 : 0)]);
            assert.equal(incremental.safety, i === 0 ? -50 : 0);
        }
    }
});

test('capture transfers, null moves and overflow preserve the empty fallback frame', () => {
    const moves = [{ from: 19, to: 82 }, { from: 81, to: 82 }, ...Array(65).fill(null)];
    for (const interval of [0, 1, 2]) {
        for (const { incremental, full } of inspectLeafPathForTest(createInitialSearchBoard(), moves, interval)) {
            assert.deepEqual(incremental, full);
        }
    }
    for (const table of [frameMobility, framePalace]) {
        assert.ok(table.subarray(LEAF_EMPTY_FRAME * 32).every(value => value === 0));
    }
});

test('d12 play preserves the opening move, score and search tree without a book', () => {
    const engine = createSearchEngine();
    const result = engine.play({
        board: createInitialSearchBoard(), turn: 'red', depth: 12, ply: 0,
        openingBookEnabled: false, ttReuseScope: null, metrics: true
    });
    assert.equal(result.completedDepth, 12);
    assert.equal(result.bestMove, 2454);
    assert.equal(result.bestMoveScore, 7);
    const perf = engine.snapshotPerfStats();
    assert.equal(perf.alphaBetaCalls, 6270702);
    assert.equal(perf.legalMovesSearched, 8351478);
    assert.equal(perf.fastLeafEvalCount, 5538946);
});

test('metrics reset per search and profiling also includes counters', () => {
    const engine = createSearchEngine();
    const options = {
        board: createInitialSearchBoard(), turn: 'red', depth: 4,
        openingBookEnabled: false, ttReuseScope: null
    };
    engine.play({ ...options, metrics: true });
    const first = engine.snapshotPerfStats();
    const leaf = first.leafRelations;
    assert.equal(leaf.calls, first.fastLeafEvalCount);
    assert.ok(leaf.dirtySlotCount > 0 && leaf.maxDirtySlots <= 32);
    assert.ok(leaf.pinChecks > 0);
    assert.ok(first.checkpointAdvances > 0);
    assert.deepEqual(Object.keys(first.depthMs), ['1', '2', '3', '4']);
    assert.equal(leaf.relationMs, 0);
    assert.equal(first.legalityCheckMs, 0);
    assert.equal(first.kingSafety.fullChecks + first.kingSafety.fastSkips, first.legalityChecks);
    const checks = first.checkFilter;
    assert.equal(checks.attempts, checks.rejects + checks.fallthrough);
    assert.equal(checks.fallthrough, checks.fullTrue + checks.fullFalse);
    assert.ok(first.workSaved.qsCaptureSortSkipped > 0);
    assert.ok(first.workSaved.safetyDestsSkipped > 0);
    assert.ok(first.stagedGeneration.nodes > 0 && first.moveOrdering.byDepth[1].firstLegalMoves > 0);

    engine.play({ ...options, depth: 2, profile: true });
    const second = engine.snapshotPerfStats();
    assert.ok(second.leafRelations.calls > 0 && second.leafRelations.calls < leaf.calls);
    assert.ok(second.leafRelations.relationMs > 0 && second.legalityCheckMs > 0);
    assert.deepEqual(Object.keys(second.depthMs), ['1', '2']);
    assert.equal(first.leafRelations.calls, first.fastLeafEvalCount);
    assert.ok(first.depthMs[4] >= 0);
});

test('normal play does not read the detailed profiling clock', () => {
    const engine = createSearchEngine();
    const original = globalThis.performance;
    try {
        globalThis.performance = { now() { throw new Error('profiling clock read in play'); } };
        const result = engine.play({
            board: createInitialSearchBoard(), turn: 'red', depth: 3,
            openingBookEnabled: false, ttReuseScope: null
        });
        assert.equal(result.completedDepth, 3);
        assert.equal(typeof result.thinkingTime, 'number');
        const perf = engine.snapshotPerfStats();
        assert.equal(perf.leafRelations, null);
        assert.equal(perf.depthMs, null);
    } finally {
        globalThis.performance = original;
    }
});
