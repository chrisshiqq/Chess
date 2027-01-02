import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { createInitialSearchBoard, SEARCH_TYPE } from './piece-code.js';
import {
    VAR_GENERALS, VAR_NULL_MATERIAL, VAR_RED_SLOTS, VAR_SLIDERS,
    activePieceStateFor, getValidMovesFromSq, historyTable, runWithPieceState, sortQuiets
} from './search.js';

test('piece type masks include slot 31 and reset when loading a different root', () => {
    const sparse = Array.from({ length: 10 }, () => Array(9).fill(0));
    sparse[0][4] = SEARCH_TYPE.general;
    sparse[9][3] = SEARCH_TYPE.general + 8;
    for (const board of [createInitialSearchBoard(), sparse]) {
        runWithPieceState(board, () => {
            const state = activePieceStateFor(board);
            const { typeSlots, vars } = state;
            const expected = new Int32Array(8);
            board.flat().forEach((code, sq) => {
                if (code) expected[code & 7] |= 1 << state.squareToSlot[sq];
            });
            assert.deepEqual(typeSlots, expected);
            assert.equal(typeSlots[SEARCH_TYPE.chariot] & ~vars[VAR_RED_SLOTS], board === sparse ? 0 : (1 << 23) | (1 << 31));
            assert.equal(vars[VAR_SLIDERS], typeSlots[SEARCH_TYPE.chariot] | typeSlots[SEARCH_TYPE.cannon]);
            assert.equal(vars[VAR_NULL_MATERIAL], vars[VAR_SLIDERS] | typeSlots[SEARCH_TYPE.horse]);
            assert.equal(vars[VAR_GENERALS], typeSlots[SEARCH_TYPE.general]);
        });
    }
});

test('opening cannon generates each ray from near to far, including the capture over a screen', () => {
    const board = createInitialSearchBoard();
    runWithPieceState(board, () => {
        assert.deepEqual(getValidMovesFromSq(19, false, null), [
            20, 21, 22, 23, 24, 18, 28, 37, 46, 55, 82, 10
        ]);
    });
});

test('a nested board leaves the outer position untouched', () => {
    const outer = createInitialSearchBoard();
    const inner = Array.from({ length: 10 }, () => Array(9).fill(0));
    inner[0][4] = SEARCH_TYPE.general;
    inner[9][3] = 8 + SEARCH_TYPE.general;
    inner[5][0] = SEARCH_TYPE.chariot;
    runWithPieceState(outer, () => {
        const state = activePieceStateFor(outer);
        const before = structuredClone(state);
        runWithPieceState(inner, () => {
            assert.equal(activePieceStateFor(outer), null);
            assert.equal(activePieceStateFor(inner).slotCount, 3);
            assert.ok(getValidMovesFromSq(45, false, null).length > 0);
        });
        assert.equal(activePieceStateFor(outer), state);
        assert.deepEqual(state, before);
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

test('every search iteration restores the complete root position for both colors', () => {
    const attack = createInitialSearchBoard();
    // A cannon already over the river adds checks, evasions and captures of slot 31.
    attack[9][7] = attack[2][7];
    attack[2][7] = 0;
    for (const board of [createInitialSearchBoard(), attack]) {
        for (const turn of ['red', 'black']) {
            const engine = createSearchEngine();
            const snapshots = [];
            engine.play({
                board, turn, depth: 6, openingBookEnabled: false, ttReuseScope: null,
                progress: ({ phase }) => {
                    if (phase !== 'start' && phase !== 'depth') return;
                    const state = structuredClone(activePieceStateFor(board));
                    // Scratch masks after the position itself may change between iterations.
                    state.vars = state.vars.slice(0, 7);
                    snapshots.push(state);
                }
            });
            assert.equal(snapshots.length, 7);
            for (const state of snapshots) assert.deepEqual(state, snapshots[0]);
        }
    }
});

test('staged move ordering preserves the opening search tree at depth six', () => {
    const engine = createSearchEngine();
    const options = {
        board: createInitialSearchBoard(), turn: 'red', depth: 6,
        openingBookEnabled: false, metrics: true, ttReuseScope: null
    };
    // A second search on the same engine must start with an empty evaluation cache.
    for (let run = 0; run < 2; run++) {
        const result = engine.play(options);
        assert.equal(result.allMovesWithScores.length, 44);
        assert.equal(result.bestMove, 2452);
        assert.equal(result.bestMoveScore, 37);
        const perf = engine.snapshotPerfStats();
        assert.equal(perf.alphaBetaCalls, 31507);
        assert.equal(perf.legalMovesSearched, 41232);
        assert.equal(perf.fastLeafEvalCount, 24603);
        assert.equal(perf.staticEvalCacheHits, 6482);
        assert.equal(perf.staticEvalCacheMisses, 24603);
        assert.equal(perf.quiescenceDeltaLayers, 390);
        assert.equal(perf.quiescenceDeltaPruned, 118);
    }
});

test('cannon evasions preserve screen moves, interpositions and search order', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[0][4] = SEARCH_TYPE.general;
    board[9][3] = 8 + SEARCH_TYPE.general;
    board[6][4] = 8 + SEARCH_TYPE.cannon;
    board[2][4] = SEARCH_TYPE.chariot; // The screen can leave the file or take the cannon.
    board[1][0] = SEARCH_TYPE.chariot;
    board[2][6] = SEARCH_TYPE.horse;
    board[3][2] = SEARCH_TYPE.soldier;
    board[8][2] = 8 + SEARCH_TYPE.chariot;
    board[4][3] = 8 + SEARCH_TYPE.soldier;

    const engine = createSearchEngine();
    const result = engine.play({
        board, turn: 'red', depth: 5, metrics: true, openingBookEnabled: false, ttReuseScope: null
    });
    // Order from the full-board evasion scan. Counts depend on the evaluation.
    assert.deepEqual(result.allMovesWithScores.map(({ move }) => [move >>> 7, move & 127]), [
        [22, 58], [4, 5], [4, 3], [9, 13], [22, 23], [22, 21],
        [22, 20], [22, 19], [22, 18], [24, 31], [24, 13]
    ]);
    assert.equal(result.bestMoveScore, 1505);
    assert.equal(engine.snapshotPerfStats().legalMovesSearched, 4397);
});

test('a horse leg block cannot resolve a simultaneous rook check', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[0][4] = SEARCH_TYPE.general;
    board[9][3] = 8 + SEARCH_TYPE.general;
    board[2][5] = 8 + SEARCH_TYPE.horse;
    board[1][0] = SEARCH_TYPE.chariot;
    board[2][6] = SEARCH_TYPE.horse;
    board[4][7] = SEARCH_TYPE.cannon;
    const engine = createSearchEngine();
    const search = () => engine.play({
        board, turn: 'red', depth: 5, metrics: true, openingBookEnabled: false, ttReuseScope: null
    }).allMovesWithScores.map(({ move }) => [move >>> 7, move & 127]);

    assert.deepEqual(search(), [[9, 14], [4, 5], [4, 13]]);
    assert.equal(engine.snapshotPerfStats().legalMovesSearched, 1182);
    board[4][4] = 8 + SEARCH_TYPE.chariot;
    assert.deepEqual(search(), [[4, 5]]);
    assert.equal(engine.snapshotPerfStats().legalMovesSearched, 804);
});

test('a red root without its general still has no legal moves', () => {
    const board = createInitialSearchBoard();
    board[0][4] = 0;
    const result = createSearchEngine().play({
        board, turn: 'red', depth: 3, openingBookEnabled: false, ttReuseScope: null
    });
    assert.equal(result.bestMove, null);
    assert.deepEqual(result.allMovesWithScores, []);
});

test('mutual cannon checks stop at the repeated position inside a non-best root move', () => {
    const board = Array.from({ length: 10 }, () => Array(9).fill(0));
    board[1][5] = SEARCH_TYPE.general;
    board[1][1] = SEARCH_TYPE.horse;
    board[0][3] = SEARCH_TYPE.cannon;
    board[9][3] = 8 + SEARCH_TYPE.general;
    board[2][5] = 8 + SEARCH_TYPE.horse;
    board[1][0] = 8 + SEARCH_TYPE.cannon;
    board[2][1] = 8 + SEARCH_TYPE.soldier;
    // The horses can uncover alternating checks via 10→21, 23→12, 21→10, 12→23.
    // Analyse every move. In play mode the narrow window cuts off this line early.
    const engine = createSearchEngine();
    const result = engine.analysis({
        board, turn: 'red', depth: 1, exactRootLimit: 0,
        openingBookEnabled: false, metrics: true, ttReuseScope: null
    });
    const horseMove = (10 << 7) | 21;
    const line = result.allMovesWithScores.find(item => item.move === horseMove);
    assert.notEqual(result.bestMove, horseMove);
    assert.equal(line.score, -440);
    assert.equal(engine.snapshotPerfStats().legalMovesSearched, 40);
});

test('zero history moves remain stable after removing the staged prefix', () => {
    const quiets = Uint16Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const saved = historyTable.slice(0, 9);
    try {
        const moves = new Uint16Array(8);
        moves.set([4, 3, 8]);
        for (const [scores, expected] of [
            [[0, 0, 0, 0, 0], [1, 2, 5, 6, 7]],
            [[0, 2, 0, 2, 1], [2, 6, 7, 1, 5]],
            [[0, -2, 0, 2, -1], [6, 1, 5, 7, 2]]
        ]) {
            const [a, b, c, d, e] = scores;
            historyTable.set([a, b, 0, 2, c, d, e, 0], 1);
            assert.equal(sortQuiets(moves, 3, quiets, quiets.length), 8);
            assert.deepEqual([...moves], [4, 3, 8, ...expected]);
        }
    } finally {
        historyTable.set(saved);
    }
});

test('quiet ordering resets full buckets and overflow fallback between calls', () => {
    const quiets = Uint16Array.from({ length: 64 }, (_, i) => i + 1);
    const moves = new Uint16Array(64);
    const saved = historyTable.slice(1, 65);
    try {
        // 同一桶填满 64 条，最后一条溢出后再测同分，确认没有沿用上一轮的内容。
        for (const last of [65599, 0x1ffffff, 0x2000000, -1, 65536, 0x7fffffff, 0]) {
            for (const move of quiets) historyTable[move] = 65536 + (move & 31);
            historyTable[64] = last;
            const expected = [...quiets].sort((a, b) => historyTable[b] - historyTable[a]);
            assert.equal(sortQuiets(moves, 0, quiets, quiets.length), quiets.length);
            assert.deepEqual([...moves], expected);
        }
    } finally {
        historyTable.set(saved, 1);
    }
});

test('quiet ordering matches a stable sort for every count, ties and oversized scores', () => {
    let seed = 99;
    const random = limit => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 8) % limit;
    };
    const saved = historyTable.slice();
    try {
        for (let count = 0; count <= 90; count++) {
            // 分数依次为：大量同分和零分、普通分、超出合成键范围、溢出成负数。
            for (const score of [() => random(4), () => random(1 << 20), () => random(1 << 30), () => random(9) - 4]) {
                const quiets = Int32Array.from({ length: count }, (_, i) => (i << 7) | random(90));
                for (const move of quiets) historyTable[move] = score();
                // 前缀里的着法已经试过，其中一条也出现在本批里。
                const start = random(4);
                const moves = new Int32Array(start + count);
                for (let i = 0; i < start; i++) moves[i] = (i << 7) | 100;
                if (start && count) moves[start - 1] = quiets[random(count)];
                const tried = [...moves.subarray(0, start)];
                const expected = [...quiets].filter(move => !tried.includes(move))
                    .sort((a, b) => historyTable[b] - historyTable[a]);
                const end = sortQuiets(moves, start, quiets, count);
                assert.deepEqual([...moves.subarray(0, end)], [...tried, ...expected], count + ' moves');
            }
        }
    } finally {
        historyTable.set(saved);
    }
});

// 参考值取自“先走子再查表”的版本。走子前就定分的着法必须计入节点数，且不改变任何结果。
test('settling moves from the tables before making them keeps the search tree', () => {
    const play = [
        ['00451e400/200000000/003000000/00007000a/700000000/000000f00/f00000003/0000b0000/000000000/0a0d9dcb0',
            'red', [7987, -1284, 67988, 82255, 60709, 12965]],
        ['034515032/200000000/000040000/707070007/000000700/0000f000f/f0f000f00/000000ee0/000000000/0acd9dc6a',
            'black', [10497, 211, 81099, 100762, 77196, 14276]],
        ['004010000/000050000/000000000/007000e07/af0070000/00f000000/0000f000f/00000020c/000b000a0/000d9d0b0',
            'red', [8865, -2460, 35939, 44807, 33250, 6467]]
    ];
    for (const [rows, turn, expected] of play) {
        const board = rows.split('/').map(row => Array.from(row, code => parseInt(code, 16)));
        const engine = createSearchEngine();
        const result = engine.play({
            board, turn, depth: 8, openingBookEnabled: false, metrics: true, ttReuseScope: null
        });
        const perf = engine.snapshotPerfStats();
        assert.deepEqual([
            result.bestMove, result.bestMoveScore, perf.alphaBetaCalls,
            perf.legalMovesSearched, perf.quiescenceCalls, perf.tt.stores
        ], expected);
    }
});
