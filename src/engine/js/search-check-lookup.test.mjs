import assert from 'node:assert/strict';
import test from 'node:test';
import {
    SIDE_BLACK, SIDE_RED, activePieceStateFor, collectCheckersFromState, generateCheckEvasions,
    generateEvasionCaptures, generateEvasionQuiets, getValidMovesFromSq, historyTable,
    movedHorseOrSoldierChecksKing, runWithPieceState
} from './search.js';
import { SEARCH_TYPE } from './piece-code.js';
import { COLS, REL_SQUARES, ROWS, SQ_COL, SQ_ROW } from './board.js';
import {
    GENERAL_FILE_HIGH, GENERAL_FILE_LOW, GENERAL_RANK_HIGH, GENERAL_RANK_LOW, GENERAL_REL_LINE,
    GENERAL_REL_DIRECT, GENERAL_REL_HORSE_LEG, HORSE_LEG_INDEX_SHIFT, HORSE_DEST, SOLDIER_DEST,
    SEARCH_GENERAL_REL, SEARCH_HORSE_CHECKER_DATA, SEARCH_HORSE_CHECKER_OFF, SEARCH_HORSES_BY_LEG,
    rayBlockers, rayThreeBlockers
} from './search-lookup.js';

test('ray lookup matches a direct scan for every origin, occupancy and direction mask', () => {
    const occupancy = new Uint16Array(ROWS + COLS);
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const r = SQ_ROW[sq], c = SQ_COL[sq];
        for (const [dir, index, origin, length, step] of [
            [GENERAL_RANK_HIGH, r, c, COLS, 1],
            [GENERAL_RANK_LOW, r, c, COLS, -1],
            [GENERAL_FILE_HIGH, ROWS + c, r, ROWS, 1],
            [GENERAL_FILE_LOW, ROWS + c, r, ROWS, -1]
        ]) {
            const stride = index < ROWS ? 1 : COLS;
            const base = sq - origin * stride;
            for (let bits = 0; bits < 1 << length; bits++) {
                occupancy[index] = bits;
                let first = REL_SQUARES, second = REL_SQUARES, third = REL_SQUARES;
                for (let pos = origin + step; pos >= 0 && pos < length; pos += step) {
                    if (!(bits & (1 << pos))) continue;
                    if (first === REL_SQUARES) first = pos * stride;
                    else if (second === REL_SQUARES) second = pos * stride;
                    else {
                        third = pos * stride;
                        break;
                    }
                }
                // The caller removes the lowest direction bit after each lookup.
                for (let lines = dir; lines <= GENERAL_REL_LINE; lines += 2 * dir) {
                    const pair = rayBlockers(occupancy, sq, lines);
                    assert.equal(pair & 255, base + first);
                    assert.equal(pair >>> 8, base + second);
                    const triple = rayThreeBlockers(occupancy, sq, lines);
                    assert.equal(triple & 0xffff, pair);
                    assert.equal(triple >>> 16, base + third);
                }
            }
        }
    }
});

test('reverse horse-check tables agree with forward moves at every board square', () => {
    for (let king = 0; king < REL_SQUARES; king++) {
        const base = king * REL_SQUARES;
        const horsesByLeg = new Map();
        const legsBySource = new Int8Array(REL_SQUARES).fill(-1);
        for (let i = SEARCH_HORSE_CHECKER_OFF[king]; i < SEARCH_HORSE_CHECKER_OFF[king + 1]; i++) {
            const packed = SEARCH_HORSE_CHECKER_DATA[i];
            assert.equal(legsBySource[packed & 127], -1);
            legsBySource[packed & 127] = packed >>> 7;
        }
        for (let source = 0; source < REL_SQUARES; source++) {
            const move = HORSE_DEST[source].find(({ r, c }) => r * COLS + c === king);
            const leg = move ? move.br * COLS + move.bc : -1;
            assert.equal(legsBySource[source], leg);
            if (!move) continue;
            assert.ok(SEARCH_GENERAL_REL[base + source] & GENERAL_REL_DIRECT);
            if (!horsesByLeg.has(leg)) horsesByLeg.set(leg, new Set());
            horsesByLeg.get(leg).add(source);
        }
        for (let leg = 0; leg < REL_SQUARES; leg++) {
            const rel = SEARCH_GENERAL_REL[base + leg];
            assert.equal((rel & GENERAL_REL_HORSE_LEG) !== 0, horsesByLeg.has(leg));
            if (!horsesByLeg.has(leg)) continue;
            assert.equal(rel & GENERAL_REL_DIRECT, 0);
            const pair = SEARCH_HORSES_BY_LEG[king * 4 + (rel >>> HORSE_LEG_INDEX_SHIFT)];
            assert.deepEqual(new Set([pair & 127, pair >>> 7]), horsesByLeg.get(leg));
        }
    }
});

test('direct horse and soldier checks match forward moves on both sides of the river', () => {
    const codes = new Uint8Array(REL_SQUARES);
    for (let source = 0; source < REL_SQUARES; source++) {
        for (let king = 0; king < REL_SQUARES; king++) {
            const reachesKing = ({ r, c }) => r * COLS + c === king;
            const horse = HORSE_DEST[source].find(reachesKing);
            for (const side of [0, 1]) {
                const horseCode = side * 8 + SEARCH_TYPE.horse;
                const soldierCode = side * 8 + SEARCH_TYPE.soldier;
                assert.equal(movedHorseOrSoldierChecksKing(codes, king, source, soldierCode),
                    SOLDIER_DEST[side][source].some(reachesKing));
                assert.equal(movedHorseOrSoldierChecksKing(codes, king, source, horseCode), !!horse);
                if (horse) {
                    const leg = horse.br * COLS + horse.bc;
                    codes[leg] = soldierCode;
                    assert.equal(movedHorseOrSoldierChecksKing(codes, king, source, horseCode), false);
                    codes[leg] = 0;
                }
            }
        }
    }
});

test('check evasions keep every legal reply in scan order, for single and multiple checks', () => {
    let seed = 2024;
    const random = limit => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 8) % limit;
    };
    const moves = new Int32Array(1000);
    const seen = { single: 0, multiple: 0, replies: 0 };
    for (let round = 0; round < 6000; round++) {
        const board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
        for (let n = 4 + random(24); n > 0; n--) {
            board[random(ROWS)][random(COLS)] = 2 + random(6) + 8 * random(2);
        }
        board[random(3)][3 + random(3)] = SEARCH_TYPE.general;
        board[7 + random(3)][3 + random(3)] = SEARCH_TYPE.general + 8;
        runWithPieceState(board, () => {
            for (const side of [SIDE_RED, SIDE_BLACK]) {
                const info = collectCheckersFromState(side, { count: 0, sq: [], kind: [], leg: [] });
                if (!info.count) continue;
                // 逐子走完再判断是否仍被将，与应将生成互不相干。
                const legal = [];
                for (let i = 0; i < ROWS; i++) {
                    const r = side === SIDE_RED ? i : ROWS - 1 - i;
                    for (let c = 0; c < COLS; c++) {
                        if (!board[r][c] || board[r][c] >>> 3 !== side) continue;
                        const from = r * COLS + c;
                        for (const to of getValidMovesFromSq(from, true, info)) legal.push((from << 7) | to);
                    }
                }
                const generated = [...moves.subarray(0, generateCheckEvasions(moves, side, info))];
                assert.equal(new Set(generated).size, generated.length);
                const allowed = new Set(legal);
                assert.deepEqual(generated.filter(move => allowed.has(move)), legal, 'round ' + round);
                // 静搜先吃子后安静着，按分数稳定排序。包括试走后会被判非法的候选。
                const { squareCodes, materialValues } = activePieceStateFor(board);
                const score = move => {
                    const victim = squareCodes[move & 127];
                    const mover = squareCodes[move >>> 7];
                    if (!victim) return historyTable[move];
                    const bonus = materialValues[victim & 7] * 16 - materialValues[mover & 7];
                    return 0x200000000 + ((historyTable[move] + bonus) | 0);
                };
                const captures = [...moves.subarray(0, generateEvasionCaptures(moves, side, info))];
                const quiets = [...moves.subarray(0, generateEvasionQuiets(moves, side, info))];
                assert.ok(captures.every(move => squareCodes[move & 127]));
                assert.ok(quiets.every(move => !squareCodes[move & 127]));
                assert.deepEqual([...captures, ...quiets], generated.sort((a, b) => score(b) - score(a)));
                seen[info.count === 1 ? 'single' : 'multiple']++;
                seen.replies += legal.length;
            }
        });
    }
    assert.ok(seen.single > 500 && seen.multiple > 100 && seen.replies > 2000, JSON.stringify(seen));
});

test('checkers found through the touched lines match a full scan after any legal move', () => {
    let seed = 77;
    const random = limit => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 8) % limit;
    };
    const seen = [0, 0, 0];
    for (let round = 0; round < 6000; round++) {
        const board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
        for (let n = 4 + random(20); n > 0; n--) {
            board[random(ROWS)][random(COLS)] = 2 + random(6) + 8 * random(2);
        }
        board[random(3)][3 + random(3)] = SEARCH_TYPE.general;
        board[7 + random(3)][3 + random(3)] = SEARCH_TYPE.general + 8;
        for (const side of [SIDE_RED, SIDE_BLACK]) {
            const enemy = side ^ 1;
            const collect = (position, touched) => runWithPieceState(position, () => {
                const { count, sq, kind, leg } = collectCheckersFromState(
                    enemy, { count: 0, sq: [], kind: [], leg: [] }, touched
                );
                return { count, sq: sq.slice(0, count), kind: kind.slice(0, count), leg: leg.slice(0, count) };
            });
            // 轮到一方走棋时，对方的将不可能已经被将。
            if (collect(board).count) continue;
            const king = board.flat().indexOf(SEARCH_TYPE.general + 8 * enemy);
            const moves = runWithPieceState(board, () => board.flat().flatMap((code, from) =>
                code && code >>> 3 === side ? getValidMovesFromSq(from, false, null).map(to => [from, to]) : []));
            for (const [from, to] of moves) {
                if (to === king) continue;
                const code = board[SQ_ROW[from]][SQ_COL[from]];
                const next = board.map(row => [...row]);
                next[SQ_ROW[to]][SQ_COL[to]] = code;
                next[SQ_ROW[from]][SQ_COL[from]] = 0;
                const fromRel = SEARCH_GENERAL_REL[king * REL_SQUARES + from];
                const toRel = SEARCH_GENERAL_REL[king * REL_SQUARES + to];
                const direct = (code & 7) === SEARCH_TYPE.horse || (code & 7) === SEARCH_TYPE.soldier;
                const touched = (fromRel & (GENERAL_REL_LINE | GENERAL_REL_HORSE_LEG)) |
                    (toRel & (GENERAL_REL_LINE | (direct ? GENERAL_REL_DIRECT : 0)));
                const full = collect(next);
                assert.deepEqual(collect(next, touched), full, 'round ' + round);
                seen[Math.min(full.count, 2)]++;
            }
        }
    }
    assert.ok(seen[1] > 1000 && seen[2] > 50, JSON.stringify(seen));
});
