import assert from 'node:assert/strict';
import test from 'node:test';
import { COLS, REL_SQUARES, ROWS } from './board.js';
import {
    ADVISOR_DEST, ELEPHANT_DEST, FILE_LINES, GENERAL_DEST, HORSE_DEST,
    LEAF_DEST, LEAF_FILE_PALACE, LEAF_OFF, LEAF_RANK_PALACE, RANK_LINES, SOLDIER_DEST
} from './search-lookup.js';

test('leaf lines preserve both targets, mobility and control for every occupancy', () => {
    for (const [lines, length, step] of [[RANK_LINES, COLS, 1], [FILE_LINES, ROWS, COLS]]) {
        const count = 1 << length;
        for (let key = 0; key < lines.length; key++) {
            const cannon = key >= length * count;
            const from = Math.floor(key / count) % length;
            const occupancy = key % count;
            const word = lines[key];
            let mobility = 0, control = 0;
            for (const direction of [1, -1]) {
                let blockers = 0, target = REL_SQUARES;
                for (let pos = from + direction; pos >= 0 && pos < length; pos += direction) {
                    if (occupancy & (1 << pos)) {
                        blockers++;
                        if (blockers === (cannon ? 2 : 1)) target = pos * step;
                        if (blockers === (cannon ? 3 : 1)) break;
                    } else {
                        if (blockers === 0) mobility++;
                        if (!cannon || blockers > 0) control |= 1 << pos;
                    }
                }
                assert.equal((word >>> (direction > 0 ? 0 : 7)) & 127, target);
            }
            assert.equal((word >>> 14) & 15, mobility);
            assert.equal(word >>> 18, control);
        }
    }
});

test('leaf palace masks use board-square bits, including the rank crossing bit 31', () => {
    for (let side = 0; side < 2; side++) {
        const first = side ? 0 : 7;
        for (let bits = 0; bits < 8; bits++) {
            for (let row = 0; row < ROWS; row++) {
                let expected = 0;
                for (let col = 3; col <= 5; col++) {
                    if (row >= first && row < first + 3 && (bits & (1 << (col - 3)))) {
                        expected |= 1 << ((row * COLS + col) & 31);
                    }
                }
                assert.equal(Math.imul(bits, LEAF_RANK_PALACE[side * ROWS + row]), expected);
            }
            for (let col = 0; col < COLS; col++) {
                let expected = 0;
                for (let row = first; row < first + 3; row++) {
                    if (col >= 3 && col <= 5 && (bits & (1 << (row - first)))) {
                        expected |= 1 << ((row * COLS + col) & 31);
                    }
                }
                assert.equal(LEAF_FILE_PALACE[(side * COLS + col) * 8 + bits], expected);
            }
        }
    }
});

test('leaf short moves preserve the leg, destination and enemy palace for both colors', () => {
    const tables = [null, GENERAL_DEST, null, HORSE_DEST, ELEPHANT_DEST, ADVISOR_DEST, null, SOLDIER_DEST];
    for (let code = 0; code < 16; code++) {
        const side = code >>> 3;
        const table = tables[code & 7];
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const key = code * REL_SQUARES + sq;
            const moves = table === HORSE_DEST ? table[sq] : table?.[side][sq] ?? [];
            assert.equal(LEAF_OFF[key + 1] - LEAF_OFF[key], moves.length);
            for (const [i, { r, c, br, bc }] of moves.entries()) {
                const word = LEAF_DEST[LEAF_OFF[key] + i];
                assert.equal(word & 127, r * COLS + c);
                assert.equal((word >>> 7) & 127, br === undefined ? REL_SQUARES : br * COLS + bc);
                assert.equal(word >>> 14, Number(c >= 3 && c <= 5 && (side ? r <= 2 : r >= 7)));
            }
        }
    }
});
