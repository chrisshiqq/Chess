import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchEngine } from '../core/search-engine.js';
import { createInitialSearchBoard } from './piece-code.js';
import { evaluateBoard, evaluatePiece } from './search-ui.js';

// 每行 9 格，十六进制棋子码，与搜索的 squareCodes 相同。
const boardFrom = (rows) => rows.split('/').map(row => Array.from(row, code => parseInt(code, 16)));
const net = ({ red, black }, key) => red[key] - black[key];

test('protected horses under cannon fire are not a threat in the opening', () => {
    for (const turn of ['red', 'black']) {
        const evaluation = evaluateBoard(createInitialSearchBoard(), turn, 'early');
        assert.equal(evaluation.red.threat, 0);
        assert.equal(evaluation.black.threat, 0);
        assert.equal(net(evaluation, 'total'), 0);
    }
});

test('the panel score matches the search score of the same quiet position', () => {
    const engine = createSearchEngine();
    // 黑将 (9,3) 进到 (8,3) 之后轮到红方，盘上没有吃子，搜索分就是静态分。
    const before = boardFrom('000010000/000000000/000000000/000000000/30000000a/000000000/000000000/000000000/000000000/000900000');
    const after = boardFrom('000010000/000000000/000000000/000000000/30000000a/000000000/000000000/000000000/000900000/000000000');
    const move = (84 << 7) | 75;
    for (const extraHorse of [false, true]) {
        if (extraHorse) before[0][8] = after[0][8] = 3;
        const score = engine.analysis({
            board: before, turn: 'black', depth: 1, openingBookEnabled: false, ttReuseScope: null
        }).allMovesWithScores.find(entry => entry.move === move).score;
        assert.equal(-net(evaluateBoard(after, 'red', 'early'), 'total'), score);
    }
});

test('a hanging piece costs less when its own side is to move', () => {
    const board = boardFrom('000010000/000000000/000000000/000000000/30000000a/000000000/000000000/000000000/000900000/000000000');
    // 马值 400：红方走时只计 1/8，黑方走时计一半。
    assert.equal(evaluateBoard(board, 'red', 'early').black.threat, 50);
    assert.equal(evaluateBoard(board, 'black', 'early').black.threat, 200);
    // 点棋显示的单子威胁与面板相同。
    const rook = evaluatePiece(board, 'red', 'early').piecesInfo.find(info => info.pieceCode === 10);
    assert.equal(rook.threatValue, 50);
});

test('exchange values and cannon palace control follow the search evaluation', () => {
    // 参考值来自搜索的静态评估，换子须用当前阶段的子力表。
    const exchange = boardFrom('200515402/000000000/003040003/707070700/600000007/000000000/f0f0f0f6f/aeb000b0e/000090000/00cd0dca0');
    assert.equal(Math.floor(net(evaluateBoard(exchange, 'red', 'early'), 'threat')), 6);
    assert.equal(Math.floor(-net(evaluateBoard(exchange, 'black', 'early'), 'threat')), 246);
    const palace = boardFrom('204015432/000050000/300060000/707000b07/000070000/060000f00/fef0f000f/0000000ec/000000000/abcd9d00a');
    assert.equal(net(evaluateBoard(palace, 'red', 'early'), 'safety'), 50);
});
