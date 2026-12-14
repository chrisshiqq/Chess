import assert from 'node:assert/strict';
import test from 'node:test';
import { COLS, REL_SQUARES } from './board.js';
import {
    GENERAL_REL_DIRECT, GENERAL_REL_HORSE_LEG, HORSE_LEG_INDEX_SHIFT, HORSE_DEST,
    SEARCH_GENERAL_REL, SEARCH_HORSE_LEG_BY_SOURCE, SEARCH_HORSES_BY_LEG
} from './search-lookup.js';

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
