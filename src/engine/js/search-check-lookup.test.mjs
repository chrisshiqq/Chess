import assert from 'node:assert/strict';
import test from 'node:test';
import { movedHorseOrSoldierChecksKing } from './search.js';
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
