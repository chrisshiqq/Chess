import assert from 'node:assert/strict';
import test from 'node:test';
import { COLS, REL_SQUARES, ROWS, SQ_COL, SQ_ROW } from './board.js';
import {
    GENERAL_FILE_HIGH, GENERAL_FILE_LOW, GENERAL_RANK_HIGH, GENERAL_RANK_LOW, GENERAL_REL_LINE,
    GENERAL_REL_DIRECT, GENERAL_REL_HORSE_LEG, HORSE_LEG_INDEX_SHIFT, HORSE_DEST,
    SEARCH_GENERAL_REL, SEARCH_HORSE_LEG_BY_SOURCE, SEARCH_HORSES_BY_LEG, rayBlockers, rayThreeBlockers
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
        for (let source = 0; source < REL_SQUARES; source++) {
            const move = HORSE_DEST[source].find(({ r, c }) => r * COLS + c === king);
            const leg = move ? move.br * COLS + move.bc : -1;
            assert.equal(SEARCH_HORSE_LEG_BY_SOURCE[base + source], leg);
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
