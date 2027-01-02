import assert from 'node:assert/strict';
import test from 'node:test';
import { TT_FLAG_EXACT, TT_FLAG_LOWER, TT_W1_MOVE_SHIFT, TranspositionTable } from './transposition-table.js';

const moveAt = (table, key, check) => {
    const base = table.retrieve(key, check);
    return base < 0 ? null : table.data[base + 1] >>> TT_W1_MOVE_SHIFT;
};

test('an occupied slot only answers to its full check', () => {
    const table = new TranspositionTable(1024);
    table.store(5, 0x0101, 3, 10, TT_FLAG_EXACT, 77);
    assert.equal(moveAt(table, 5, 0x0101), 77);
    assert.equal(moveAt(table, 5, 0x0201), null);
    assert.equal(moveAt(table, 5, 0x0102), null);
    assert.equal(moveAt(table, 6, 0x0101), null);
});

test('occupancy is tracked per slot across bitmap word boundaries', () => {
    const table = new TranspositionTable(1024);
    const keys = [0, 1, 30, 31, 32, 33, 63, 64, 991, 992, 1022, 1023];
    for (const [i, key] of keys.entries()) {
        for (const later of keys.slice(i)) assert.equal(moveAt(table, later, 0x77), null);
        table.store(key, 0x77, 2, 5, TT_FLAG_EXACT, 100 + i);
        for (let j = 0; j <= i; j++) assert.equal(moveAt(table, keys[j], 0x77), 100 + j);
    }
    for (let key = 0; key < 1024; key++) {
        if (!keys.includes(key)) assert.equal(moveAt(table, key, 0x77), null);
    }
    table.clear();
    for (const key of keys) assert.equal(moveAt(table, key, 0x77), null);
    // 清空后旧条目不可见，较浅的新结果也能写入。
    table.store(31, 0x88, 1, 5, TT_FLAG_LOWER, 7);
    assert.equal(moveAt(table, 31, 0x88), 7);
    assert.equal(moveAt(table, 31, 0x77), null);
});

test('a zero check is stored and found like any other', () => {
    const table = new TranspositionTable(1024);
    assert.equal(moveAt(table, 0, 0), null);
    table.store(0, 0, 1, 0, TT_FLAG_EXACT, 9);
    assert.equal(moveAt(table, 0, 0), 9);
});

test('a deeper entry of the current search survives a shallower collision', () => {
    const table = new TranspositionTable(1024);
    table.store(5, 0x11, 4, 10, TT_FLAG_EXACT, 1);
    table.store(5, 0x22, 2, 20, TT_FLAG_LOWER, 2);
    assert.equal(moveAt(table, 5, 0x11), 1);
    assert.equal(moveAt(table, 5, 0x22), null);
    table.store(5, 0x22, 4, 20, TT_FLAG_LOWER, 2);
    assert.equal(moveAt(table, 5, 0x11), null);
    assert.equal(moveAt(table, 5, 0x22), 2);
});

test('entries are kept for the next move of the same game and dropped otherwise', () => {
    const table = new TranspositionTable(1024);
    table.beginSearch(true, 1, 'game', 0);
    table.store(5, 0x11, 4, 10, TT_FLAG_EXACT, 1);
    table.beginSearch(true, 1, 'game', 2);
    assert.equal(moveAt(table, 5, 0x11), 1);
    // 历史项不能挡住本次搜索的较浅结果。
    table.store(5, 0x22, 1, 20, TT_FLAG_LOWER, 2);
    assert.equal(moveAt(table, 5, 0x22), 2);
    table.beginSearch(true, 1, 'other', 4);
    assert.equal(moveAt(table, 5, 0x22), null);
});

test('the highest check bit survives generation updates and wraparound drops stale slots', () => {
    const table = new TranspositionTable(1024);
    table.beginSearch(true, 1, 'game', 0);
    table.store(5, 0x10011, 4, 12, TT_FLAG_EXACT, 77);
    assert.equal(moveAt(table, 5, 0x11), null);
    table.beginSearch(true, 1, 'game', 2);
    table.store(5, 0x10011, 1, 15, TT_FLAG_LOWER, 78);
    table.beginSearch(true, 1, 'game', 4);
    assert.equal(moveAt(table, 5, 0x10011), 77);
    assert.equal(moveAt(table, 5, 0x11), null);
    // Storing at generation 1 after wrap must ignore stale data of a deeper entry.
    for (let i = 3; i <= 254; i++) table.beginSearch(true, 255, 'game', i * 2);
    assert.equal(table.generation, 1);
    assert.equal(moveAt(table, 5, 0x10011), null);
    table.store(5, 0x11, 1, 15, TT_FLAG_LOWER, 79);
    assert.equal(moveAt(table, 5, 0x11), 79);
});
