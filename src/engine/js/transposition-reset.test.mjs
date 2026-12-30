import test from 'node:test';
import assert from 'node:assert/strict';
import { TranspositionTable, TT_FLAG_EXACT } from './transposition-table.js';

test('a long TT lifetime cannot recover an entry from before a new game', () => {
    const tt = new TranspositionTable(1024);
    const data = tt.data;
    tt.beginSearch(true, 10, 'play', 0);
    tt.store(1, 100, 4, 7, TT_FLAG_EXACT, 2454);
    tt.clear();
    tt.beginSearch(true, 10, 'play', 0);
    tt.store(2, 200, 4, 7, TT_FLAG_EXACT, 2454);
    tt.beginSearch(true, 10, 'play', 2);
    assert.equal(tt.data, data);
    assert.equal(tt.retrieve(1, 100), -1);
    assert.notEqual(tt.retrieve(2, 200), -1);
});
