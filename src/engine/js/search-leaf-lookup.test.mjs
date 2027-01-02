import assert from 'node:assert/strict';
import test from 'node:test';
import { COLS, REL_SQUARES, ROWS } from './board.js';
import {
    ADVISOR_DEST, ELEPHANT_DEST, FILE_LINES, FILE_ROOK_CONTROL, GENERAL_DEST, HORSE_DEST,
    HORSE_NO_DEST, LEAF_HORSE_PAIRS, SEARCH_ATTACK_TARGET, SEARCH_HORSE_DEST_DATA, SEARCH_HORSE_DEST_OFF,
    LEAF_DEST, LEAF_FILE_PALACE, LEAF_OFF, LEAF_RANK_PALACE, LEAF_PIECE_SQUARE, RANK_LINES, RANK_ROOK_CONTROL, SOLDIER_DEST
} from './search-lookup.js';

test('leaf lines preserve both targets, mobility and control for every occupancy', () => {
    for (const [lines, rookControl, length, step] of [
        [RANK_LINES, RANK_ROOK_CONTROL, COLS, 1],
        [FILE_LINES, FILE_ROOK_CONTROL, ROWS, COLS]
    ]) {
        const count = 1 << length;
        assert.equal(lines.length, length * count * 2);
        assert.equal(rookControl.length, length * count);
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
            if (!cannon) assert.equal(rookControl[key], control);
        }
    }
});

test('leaf palace masks reserve distinct bits for red and black on each rank and file', () => {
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
                assert.equal(Math.imul(bits, LEAF_RANK_PALACE[side * ROWS + row]), expected << (side * 2));
            }
            for (let col = 0; col < COLS; col++) {
                let expected = 0;
                for (let row = first; row < first + 3; row++) {
                    if (col >= 3 && col <= 5 && (bits & (1 << (row - first)))) {
                        expected |= 1 << ((row * COLS + col) & 31);
                    }
                }
                assert.equal(LEAF_FILE_PALACE[(side * COLS + col) * 8 + bits], expected << (side * 2));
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

test('leaf horse pairs preserve legs and both palace flags, including single destinations', () => {
    for (const code of [3, 11]) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const word = LEAF_PIECE_SQUARE[code * REL_SQUARES + sq];
            assert.equal(word & 32767, SEARCH_HORSE_DEST_OFF[sq]);
            assert.equal((word >>> 15) & 1, code >>> 3);
            assert.equal(word >>> 16, SEARCH_HORSE_DEST_OFF[sq + 1]);
        }
    }
    for (const [i, pair] of SEARCH_HORSE_DEST_DATA.entries()) {
        const word = LEAF_HORSE_PAIRS[i];
        assert.equal(word & 0x1fffff, pair);
        assert.equal((word >>> 21) & 3, SEARCH_ATTACK_TARGET[(pair >>> 7) & 127]);
        const second = pair >>> 14;
        assert.equal(word >>> 23, second === HORSE_NO_DEST ? 0 : SEARCH_ATTACK_TARGET[second]);
    }
});

test('leaf packed short moves preserve every destination, eye and palace flag', () => {
    for (const code of [1, 4, 5, 7, 9, 12, 13, 15]) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const key = code * REL_SQUARES + sq;
            let word = LEAF_PIECE_SQUARE[key];
            const start = LEAF_OFF[key], end = LEAF_OFF[key + 1];
            if ((code & 7) === 4) {
                assert.equal(word & 32767, start);
                assert.equal((word >>> 15) & 1, code >>> 3);
                assert.equal(word >>> 16, end);
                for (let i = start; i < end; i++) assert.equal(LEAF_DEST[i] >>> 14, 0);
            } else {
                assert.ok(end - start <= 4);
                for (let i = start; i < end; i++) {
                    const packed = LEAF_DEST[i];
                    assert.equal((packed >>> 7) & 127, REL_SQUARES);
                    assert.equal((word & 127) - 1, packed & 127);
                    assert.equal((word >>> 7) & 1, packed >>> 14);
                    word >>>= 8;
                }
                assert.equal(word, 0);
            }
        }
    }
});

test('leaf slider keys select the correct line blocks for both colors', () => {
    for (const code of [2, 6, 10, 14]) {
        const cannon = (code & 7) === 6;
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const r = Math.floor(sq / COLS), c = sq % COLS;
            const word = LEAF_PIECE_SQUARE[code * REL_SQUARES + sq];
            assert.equal(word & 255, r | (c << 4));
            assert.equal((word >>> 8) & 1, code >>> 3);
            assert.equal(word & 0xfe00, (c + (cannon ? COLS : 0)) << COLS);
            assert.equal(word >>> 16, (r + (cannon ? ROWS : 0)) << ROWS);
        }
    }
});
