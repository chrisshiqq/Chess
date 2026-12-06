/* eslint-disable no-restricted-globals */

import { COLS, REL_SQUARES, ROWS, SQ_COL, SQ_ROW } from './board.js';
import { addLeafWatches, createLeafCheckpoint } from './leaf-checkpoint.js';
import {
    SEARCH_CODE_TO_ZOBRIST,
    cellToSearchCode
} from './piece-code.js';
import {
    collectSearchMetrics,
    searchContext,
    searchLmrMaxReduction,
    searchLmrMinDepth,
    searchLmrMinMove,
    searchNmpMinDepth,
    searchNmpReduction,
    searchProfile
} from '../core/search-config.js';
import { VALUE_WEIGHTS, setValueWeights } from '../core/evaluation-config.js';
import { OpeningBook } from './opening-book.js';
import {
    TranspositionTable,
    TT_DEFAULT_SIZE,
    TT_SMALL_SIZE,
    TT_FLAG_EXACT,
    TT_FLAG_LOWER,
    TT_FLAG_UPPER,
    TT_W0_FLAG_SHIFT,
    TT_W0_DEPTH_SHIFT,
    TT_W1_MOVE_SHIFT
} from './transposition-table.js';

const MOVE_TO_MASK = 0x7f;
const encodeMove = (from, to) => ((from.r * COLS + from.c) << 7) | (to.r * COLS + to.c);

// Re-export the shared weight configuration for existing engine callers.
export { VALUE_WEIGHTS, setValueWeights };

// 将军：仅作小额先手加分，禁止按将/帅材料值(10000)计入威胁/SEE
const CHECK_BONUS = 50;

// 行棋方：入口把 'red'/'black' 转成整数，热路径只比 0/1。
const SIDE_RED = 0;
const SIDE_BLACK = 1;
const colorToSide = (color) => (color === 'red' || color === SIDE_RED ? SIDE_RED : SIDE_BLACK);
const sideToColor = (side) => (side === SIDE_RED ? 'red' : 'black');

// 位置评估表 - 基于棋子类型和位置
const POSITION_TABLES = {
    // 兵/卒位置表 (红方视角)
    soldier: [
        [0, 5, 10, 15, 20, 15, 10, 5, 0],
        [5, 15, 20, 25, 25, 25, 20, 15, 5],
        [10, 15, 20, 25, 25, 25, 20, 15, 10],
        [10, 15, 25, 30, 30, 30, 25, 15, 10],
        [10, 15, 20, 25, 25, 25, 20, 15, 10],
        [5, 0, 5, 0, 5, 0, 5, 0, 5],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0]
    ],
    // 车位置表 (红方视角)
    chariot: [
        [5, 10, 10, 10, 10, 10, 10, 10, 5],
        [10, 15, 20, 20, 20, 20, 20, 15, 10],
        [10, 15, 20, 20, 20, 20, 20, 15, 10],
        [10, 15, 20, 20, 20, 20, 20, 15, 10],
        [10, 15, 20, 20, 20, 20, 20, 15, 10],
        [10, 12, 15, 15, 15, 15, 15, 12, 10],
        [10, 12, 15, 15, 15, 15, 15, 12, 10],
        [5, 10, 8, 10, 5, 10, 8, 10, 5],
        [10, 10, 5, 15, 0, 15, 5, 10, 10],
        [0, 5, 10, 5, 5, 5, 10, 5, 0]
    ],
    // 马位置表 (红方视角)
    horse: [
        [0, -5, 0, 0, 0, 0, 0, -5, 0],
        [0, 5, 25, 10, 10, 10, 25, 5, 0],
        [5, 5, 20, 25, 25, 25, 20, 5, 5],
        [5, 20, 10, 25, 0, 25, 10, 20, 5],
        [0, 5, 15, 20, 20, 20, 15, 5, 0],
        [0, 5, 25, 20, 0, 20, 25, 5, 0],
        [0, 5, 10, 15, 15, 15, 10, 5, 0],
        [5, 0, 5, 5, 0, 5, 5, 0, 5],
        [0, 0, 0, 5, -20, 5, 0, 0, 0],
        [0, 0, 0, 5, 0, 5, 0, 0, 0]
    ],
    // 炮位置表 (红方视角)
    cannon: [
        [10, 20, 15, 10, 0, 10, 15, 20, 10],
        [0, 5, 5, 10, 10, 10, 5, 5, 0],
        [0, 5, 5, 10, 10, 10, 5, 5, 0],
        [5, 5, 15, 5, 25, 5, 15, 5, 5],
        [0, 5, 5, 5, 5, 5, 5, 5, 0],
        [0, 15, 5, 5, 10, 5, 5, 15, 0],
        [0, 5, 5, 5, 5, 5, 5, 5, 0],
        [10, 10, 15, 20, 30, 20, 15, 10, 10], 
        [0, 5, 5, 10, 10, 10, 5, 5, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0]
    ],
    // 象位置表 (红方视角)
    elephant: [
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 10, 0, 0, 0, 10, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [5, 0, 0, 0, 20, 0, 0, 0, 5],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 10, 0, 0, 0, 10, 0, 0]
    ],
    // 士位置表 (红方视角)
    advisor: [
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 5, 0, 5, 0, 0, 0],
        [0, 0, 0, 0, 10, 0, 0, 0, 0],
        [0, 0, 0, 10, 0, 10, 0, 0, 0]
    ]
};

// Search leaves use numeric piece codes. Flatten position values once so the
// hot evaluator never has to dereference a piece object or a nested table.
const SEARCH_POSITION_VALUES = Array.from({ length: 16 }, () => new Int16Array(90));
(() => {
    const typeTables = [
        null,
        null,
        POSITION_TABLES.chariot,
        POSITION_TABLES.horse,
        POSITION_TABLES.elephant,
        POSITION_TABLES.advisor,
        POSITION_TABLES.cannon,
        POSITION_TABLES.soldier
    ];
    for (let pieceCode = 1; pieceCode < 16; pieceCode++) {
        const table = typeTables[pieceCode & 7];
        if (!table) continue;
        const isRed = pieceCode < 8;
        const values = SEARCH_POSITION_VALUES[pieceCode];
        for (let sq = 0; sq < 90; sq++) {
            const r = (sq / 9) | 0;
            values[sq] = table[isRed ? 9 - r : r][sq % 9] || 0;
        }
    }
})();

// 叶评估专用：每方 1×u32，只记打到对方九宫空格（bit = sq&31，同位原 word0/word2）。
const scratchLeafPalaceAttack = new Uint32Array(2);
// Packed destinations/rays and inlined relation writes for search leaves.
// 搜索期间维护紧凑棋子表，避免叶评估/着法准备反复扫描 10x9 对象棋盘。
// 仅基准诊断开启：额外 performance.now 会影响绝对耗时，正式对弈保持关闭。

// 关系 mask：最多 32 子（中国象棋满盘），bit i = piecesInfo[i]
let leafRelationScratchFresh = false;
// 攻击/保护关系共用一块缓冲，每个叶子只需清零一次。
const scratchLeafRelationWords = new Uint32Array(64);
const scratchLeafAttackBySlot = scratchLeafRelationWords.subarray(0, 32);
const scratchLeafGuardBySlot = scratchLeafRelationWords.subarray(32, 64);
// 同一块缓冲的 8 字节视图，只用来清零。
const scratchLeafRelationPairs = new Float64Array(scratchLeafRelationWords.buffer);
// 检查点按搜索路径成栈：frame 0 是根局面，路径上每个剩余深度 >= LEAF_CHECKPOINT_MIN_DEPTH 的节点
// 在父检查点之上增量派生自己的 frame。一个节点只写 frame + 1，祖先用的 frame 都不大于它，
// 所以回溯时不需要还原任何东西。
const LEAF_CHECKPOINT_MIN_DEPTH = 2;
const leafDirtySlots = new Uint32Array(64);
const leafFrameAtPly = new Uint8Array(leafDirtySlots.length);
const leafCheckpoints = Array.from({ length: leafDirtySlots.length }, createLeafCheckpoint);
const LEAF_NO_BASE_MOBILITY = new Uint8Array(32);
let scratchLeafPalaceSources = 0;
let leafPly = -1; // Active only during searches using incremental leaf relations.
const scratchPinRank = new Int8Array(32);
const scratchPinFile = new Int8Array(32);
const scratchPinOnlySq = new Int8Array(32);
const scratchPinnedGuardTargets = new Uint8Array(32);
let scratchPinnedGuardBits = 0;
const scratchLeafTotals = new Int32Array(6);
let scratchLeafAttackedTargetMask = 0;
const scratchOwnScanSlots = new Uint8Array(32);
let occupancyScanGen = 0;
let ownScanCacheGen = -1;
let ownScanCacheRed = -1;
let ownScanCacheN = 0;

let activeSearchPieceState = null;
let activeSearchInitiator = SIDE_RED;
/** 最近一次 makeSearchMove 的槽位；搜索单线程。递归层在 make 后立刻拷到局部再 unmake。 */
let scratchSearchUndoMoverSlot = 0;
let scratchSearchUndoCapturedSlot = -1;

const SEARCH_MATERIAL_VALUES = {
    early: new Int16Array([0, 10000, 900, 400, 200, 200, 450, 100]),
    mid: new Int16Array([0, 10000, 900, 450, 200, 200, 400, 200]),
    late: new Int16Array([0, 10000, 900, 450, 200, 200, 400, 450])
};

const searchMaterialTable = (gameStage) => SEARCH_MATERIAL_VALUES[gameStage] || SEARCH_MATERIAL_VALUES.mid;

// 独立于主 Zobrist 的第二个 32 位哈希，随走子增量维护。评估缓存和置换表都拿它做校验：
// 主哈希只决定落在哪个槽，槽里存的是这个哈希的若干位，主哈希相撞的两个局面不会被当成同一个。
const EVAL_VERIFY_HASH_BY_CODE = Array.from({ length: 16 }, () => new Int32Array(REL_SQUARES));
(() => {
    let seed = 0x6d2b79f5;
    const next = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return seed | 0;
    };
    for (let code = 1; code < EVAL_VERIFY_HASH_BY_CODE.length; code++) {
        const bySquare = EVAL_VERIFY_HASH_BY_CODE[code];
        for (let sq = 0; sq < REL_SQUARES; sq++) bySquare[sq] = next();
    }
})();

// 走子要用的两项按 [棋子码, 格] 交错放在一张表里：下标 (code << 8) | (sq << 1) 是校验哈希，
// 下一项是带符号的位置分（红正黑负）。每个 (子, 格) 只落在一条 cache line 上，
// 也不必先取"某个棋子码的那张表"。棋子码 0 的那一行全是 0。
const SEARCH_PIECE_SQUARE = new Int32Array(16 << 8);
for (let code = 1; code < 16; code++) {
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const index = (code << 8) | (sq << 1);
        SEARCH_PIECE_SQUARE[index] = EVAL_VERIFY_HASH_BY_CODE[code][sq];
        SEARCH_PIECE_SQUARE[index + 1] = code < 8
            ? SEARCH_POSITION_VALUES[code][sq]
            : -SEARCH_POSITION_VALUES[code][sq];
    }
}

const createEmptySearchPieceState = () => ({
    board: null,
    squareToSlot: new Int8Array(REL_SQUARES),
    squareCodes: new Uint8Array(REL_SQUARES),
    rowOccupancy: new Uint16Array(ROWS),
    colOccupancy: new Uint16Array(COLS),
    redRowOccupancy: new Uint16Array(ROWS),
    blackRowOccupancy: new Uint16Array(ROWS),
    slotCodes: new Uint8Array(32),
    slotToSquare: new Uint8Array(32),
    redAliveMask: 0,
    blackAliveMask: 0,
    nullMoveMaterialMask: 0,
    materialValues: searchMaterialTable('mid'),
    netMaterial: 0,
    netPosition: 0,
    redGeneralSq: -1,
    blackGeneralSq: -1,
    evalVerificationHash: 0,
    slotCount: 0
});

const loadSearchPieceState = (state, board, gameStage = 'mid') => {
    const squareToSlot = state.squareToSlot;
    const squareCodes = state.squareCodes;
    const rowOccupancy = state.rowOccupancy;
    const colOccupancy = state.colOccupancy;
    const redRowOccupancy = state.redRowOccupancy;
    const blackRowOccupancy = state.blackRowOccupancy;
    const slotCodes = state.slotCodes;
    const slotToSquare = state.slotToSquare;
    const materialValues = searchMaterialTable(gameStage);
    squareToSlot.fill(-1);
    squareCodes.fill(0);
    rowOccupancy.fill(0);
    colOccupancy.fill(0);
    redRowOccupancy.fill(0);
    blackRowOccupancy.fill(0);
    slotCodes.fill(0);
    slotToSquare.fill(0);
    state.materialValues = materialValues;
    let slotCount = 0;
    let netMaterial = 0;
    let netPosition = 0;
    let redGeneralSq = -1;
    let blackGeneralSq = -1;
    let evalVerificationHash = 0;
    let redAliveMask = 0;
    let blackAliveMask = 0;
    let nullMoveMaterialMask = 0;
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const code = cellToSearchCode(board[r][c]);
            if (!code) continue;
            const sq = r * 9 + c;
            const slot = slotCount++;
            const pieceType = code & 7;
            const slotBit = 1 << slot;
            slotCodes[slot] = code;
            slotToSquare[slot] = sq;
            squareToSlot[sq] = slot;
            squareCodes[sq] = code;
            rowOccupancy[r] |= 1 << c;
            colOccupancy[c] |= 1 << r;
            evalVerificationHash ^= EVAL_VERIFY_HASH_BY_CODE[code][sq];
            if (pieceType === 2 || pieceType === 3 || pieceType === 6) {
                nullMoveMaterialMask = (nullMoveMaterialMask | slotBit) >>> 0;
            }
            const materialValue = materialValues[pieceType];
            const positionValue = SEARCH_POSITION_VALUES[code][sq];
            if (code < 8) {
                if (pieceType === 1) redGeneralSq = sq;
                redAliveMask = (redAliveMask | slotBit) >>> 0;
                redRowOccupancy[r] |= 1 << c;
                netMaterial += materialValue;
                netPosition += positionValue;
            } else {
                if (pieceType === 1) blackGeneralSq = sq;
                blackAliveMask = (blackAliveMask | slotBit) >>> 0;
                blackRowOccupancy[r] |= 1 << c;
                netMaterial -= materialValue;
                netPosition -= positionValue;
            }
        }
    }
    state.board = board;
    state.redAliveMask = redAliveMask;
    state.blackAliveMask = blackAliveMask;
    state.nullMoveMaterialMask = nullMoveMaterialMask;
    state.netMaterial = netMaterial;
    state.netPosition = netPosition;
    state.redGeneralSq = redGeneralSq;
    state.blackGeneralSq = blackGeneralSq;
    state.evalVerificationHash = evalVerificationHash;
    state.slotCount = slotCount;
    occupancyScanGen++;
    return state;
};

const retainedSearchPieceState = createEmptySearchPieceState();

const createSearchPieceState = (board, gameStage = 'mid') =>
    loadSearchPieceState(createEmptySearchPieceState(), board, gameStage);

const activePieceStateFor = (board) => {
    const state = activeSearchPieceState;
    return state && state.board === board ? state : null;
};

// 点棋/根着法/终局判定：无绑定则填 retained buffer。搜索中已绑其它句柄时另建一份，不覆盖热路径数组。
const runWithPieceState = (board, fn) => {
    if (activePieceStateFor(board)) return fn();
    const previous = activeSearchPieceState;
    if (!previous) {
        activeSearchPieceState = loadSearchPieceState(retainedSearchPieceState, board, 'mid');
    } else {
        activeSearchPieceState = createSearchPieceState(board, 'mid');
    }
    const result = fn();
    activeSearchPieceState = previous;
    return result;
};

const makeSearchMove = (state, fromSq, toSq, moverCode, capturedCode) => {
    const fromR = SQ_ROW[fromSq];
    const fromC = SQ_COL[fromSq];
    const toR = SQ_ROW[toSq];
    const toC = SQ_COL[toSq];
    const moverSlot = state.squareToSlot[fromSq];
    const capturedSlot = state.squareToSlot[toSq];
    const moverIsRed = moverCode < 8;
    const moverRowOccupancy = moverIsRed ? state.redRowOccupancy : state.blackRowOccupancy;
    scratchSearchUndoMoverSlot = moverSlot;
    scratchSearchUndoCapturedSlot = capturedSlot;
    occupancyScanGen++;
    state.rowOccupancy[fromR] ^= 1 << fromC;
    state.colOccupancy[fromC] ^= 1 << fromR;
    moverRowOccupancy[fromR] ^= 1 << fromC;
    const moverFrom = (moverCode << 8) | (fromSq << 1);
    const moverTo = (moverCode << 8) | (toSq << 1);
    state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[moverFrom] ^ SEARCH_PIECE_SQUARE[moverTo];
    state.netPosition += SEARCH_PIECE_SQUARE[moverTo + 1] - SEARCH_PIECE_SQUARE[moverFrom + 1];
    if (capturedSlot >= 0) {
        const capturedIsRed = capturedCode < 8;
        const capturedBit = 1 << capturedSlot;
        if (capturedIsRed) state.redAliveMask = (state.redAliveMask & ~capturedBit) >>> 0;
        else state.blackAliveMask = (state.blackAliveMask & ~capturedBit) >>> 0;
        const capturedAt = (capturedCode << 8) | (toSq << 1);
        state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[capturedAt];
        state.netPosition -= SEARCH_PIECE_SQUARE[capturedAt + 1];
        const capturedMaterial = state.materialValues[capturedCode & 7];
        if (capturedIsRed) state.netMaterial -= capturedMaterial;
        else state.netMaterial += capturedMaterial;
        if ((capturedCode & 7) === 1) {
            if (capturedIsRed) state.redGeneralSq = -1;
            else state.blackGeneralSq = -1;
        }
        const capturedRowOccupancy = capturedIsRed
            ? state.redRowOccupancy
            : state.blackRowOccupancy;
        capturedRowOccupancy[toR] ^= 1 << toC;
        moverRowOccupancy[toR] ^= 1 << toC;
    } else {
        state.rowOccupancy[toR] ^= 1 << toC;
        state.colOccupancy[toC] ^= 1 << toR;
        moverRowOccupancy[toR] ^= 1 << toC;
    }
    state.slotToSquare[moverSlot] = toSq;
    state.squareToSlot[fromSq] = -1;
    state.squareToSlot[toSq] = moverSlot;
    state.squareCodes[fromSq] = 0;
    state.squareCodes[toSq] = moverCode;
    if ((moverCode & 7) === 1) {
        if (moverIsRed) state.redGeneralSq = toSq;
        else state.blackGeneralSq = toSq;
    }
};

const unmakeSearchMove = (
    state, fromSq, toSq, moverSlot, capturedSlot, moverCode, capturedCode
) => {
    const fromR = SQ_ROW[fromSq];
    const fromC = SQ_COL[fromSq];
    const toR = SQ_ROW[toSq];
    const toC = SQ_COL[toSq];
    const moverIsRed = moverCode < 8;
    const moverRowOccupancy = moverIsRed ? state.redRowOccupancy : state.blackRowOccupancy;
    occupancyScanGen++;
    state.rowOccupancy[fromR] ^= 1 << fromC;
    state.colOccupancy[fromC] ^= 1 << fromR;
    moverRowOccupancy[fromR] ^= 1 << fromC;
    const moverFrom = (moverCode << 8) | (fromSq << 1);
    const moverTo = (moverCode << 8) | (toSq << 1);
    state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[moverFrom] ^ SEARCH_PIECE_SQUARE[moverTo];
    state.netPosition += SEARCH_PIECE_SQUARE[moverFrom + 1] - SEARCH_PIECE_SQUARE[moverTo + 1];
    if (capturedSlot >= 0) {
        const capturedIsRed = capturedCode < 8;
        const capturedBit = 1 << capturedSlot;
        if (capturedIsRed) state.redAliveMask = (state.redAliveMask | capturedBit) >>> 0;
        else state.blackAliveMask = (state.blackAliveMask | capturedBit) >>> 0;
        const capturedAt = (capturedCode << 8) | (toSq << 1);
        state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[capturedAt];
        state.netPosition += SEARCH_PIECE_SQUARE[capturedAt + 1];
        const capturedMaterial = state.materialValues[capturedCode & 7];
        if (capturedIsRed) state.netMaterial += capturedMaterial;
        else state.netMaterial -= capturedMaterial;
        state.squareToSlot[toSq] = capturedSlot;
        state.squareCodes[toSq] = capturedCode;
        if ((capturedCode & 7) === 1) {
            if (capturedIsRed) state.redGeneralSq = toSq;
            else state.blackGeneralSq = toSq;
        }
        const capturedRowOccupancy = capturedIsRed
            ? state.redRowOccupancy
            : state.blackRowOccupancy;
        moverRowOccupancy[toR] ^= 1 << toC;
        capturedRowOccupancy[toR] ^= 1 << toC;
    } else {
        state.rowOccupancy[toR] ^= 1 << toC;
        state.colOccupancy[toC] ^= 1 << toR;
        moverRowOccupancy[toR] ^= 1 << toC;
        state.squareToSlot[toSq] = -1;
        state.squareCodes[toSq] = 0;
    }
    state.slotToSquare[moverSlot] = fromSq;
    state.squareToSlot[fromSq] = moverSlot;
    state.squareCodes[fromSq] = moverCode;
    if ((moverCode & 7) === 1) {
        if (moverIsRed) state.redGeneralSq = fromSq;
        else state.blackGeneralSq = fromSq;
    }
};

// 完整检查 = 同线车炮/兵闪将 + 腾马腿闪将。保留原函数名避免大范围修改。
const moveTouchesLineOrUnblockedHorseCheck = (state, attackerIsRed, generalSq, fromSq, toSq) => {
    const squareCodes = state.squareCodes;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];
    const fromR = SQ_ROW[fromSq];
    const fromC = SQ_COL[fromSq];
    const toR = SQ_ROW[toSq];
    const toC = SQ_COL[toSq];
    const fromOnRank = fromR === gr;
    const fromOnFile = fromC === gc;
    const toOnRank = toR === gr;
    const toOnFile = toC === gc;

    // --- 直线段：车/炮/兵在将同线打将（含闪将、炮架翻转） ---
    if (fromOnRank || toOnRank) {
        const rankKey = gc * RANK_OCC_COUNT + state.rowOccupancy[gr];
        if ((fromOnRank && fromC > gc) || (toOnRank && toC > gc)) {
            const first = RANK_FIRST_HIGH[rankKey];
            if (first !== 255) {
                let pieceCode = squareCodes[gr * COLS + first];
                if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) < 3) return true;
                const second = RANK_SECOND_HIGH[rankKey];
                if (second !== 255) {
                    pieceCode = squareCodes[gr * COLS + second];
                    if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) === 6) return true;
                }
            }
        }
        if ((fromOnRank && fromC < gc) || (toOnRank && toC < gc)) {
            const first = RANK_FIRST_LOW[rankKey];
            if (first !== 255) {
                let pieceCode = squareCodes[gr * COLS + first];
                if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) < 3) return true;
                const second = RANK_SECOND_LOW[rankKey];
                if (second !== 255) {
                    pieceCode = squareCodes[gr * COLS + second];
                    if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) === 6) return true;
                }
            }
        }
    }
    if (fromOnFile || toOnFile) {
        const fileKey = gr * FILE_OCC_COUNT + state.colOccupancy[gc];
        if ((fromOnFile && fromR > gr) || (toOnFile && toR > gr)) {
            const first = FILE_FIRST_HIGH[fileKey];
            if (first !== 255) {
                let pieceCode = squareCodes[first * COLS + gc];
                if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) < 3) return true;
                const second = FILE_SECOND_HIGH[fileKey];
                if (second !== 255) {
                    pieceCode = squareCodes[second * COLS + gc];
                    if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) === 6) return true;
                }
            }
        }
        if ((fromOnFile && fromR < gr) || (toOnFile && toR < gr)) {
            const first = FILE_FIRST_LOW[fileKey];
            if (first !== 255) {
                let pieceCode = squareCodes[first * COLS + gc];
                if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) < 3) return true;
                const second = FILE_SECOND_LOW[fileKey];
                if (second !== 255) {
                    pieceCode = squareCodes[second * COLS + gc];
                    if ((pieceCode < 8) === attackerIsRed && (pieceCode & 7) === 6) return true;
                }
            }
        }
    }

    // --- 马段：腾马腿闪将（fromSq 必须是 general 斜对角邻居） ---
    if (Math.abs(fromR - gr) === 1 && Math.abs(fromC - gc) === 1) {
        const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
        for (let i = SEARCH_HORSE_CHECKER_OFF[generalSq], n = SEARCH_HORSE_CHECKER_OFF[generalSq + 1]; i < n; i++) {
            const entry = horseCheckerData[i];
            if (fromSq !== (entry >>> 7)) continue;
            const pieceCode = squareCodes[entry & 127];
            if (pieceCode !== 0 && (pieceCode < 8) === attackerIsRed && (pieceCode & 7) === 3) return true;
        }
    }

    return false;
};

// 落点这枚马/兵是否直接打将。车炮将、闪将、炮架、腾腿不在这里。
const movedHorseOrSoldierChecksKing = (state, attackerIsRed, generalSq, toSq) => {
    const pieceCode = state.squareCodes[toSq];
    const pieceType = pieceCode & 7;
    if (pieceType !== 3 && pieceType !== 7) return false;

    const squareCodes = state.squareCodes;

    if (pieceType === 3) {
        const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
        for (let i = SEARCH_HORSE_CHECKER_OFF[generalSq], n = SEARCH_HORSE_CHECKER_OFF[generalSq + 1]; i < n; i++) {
            const entry = horseCheckerData[i];
            if ((entry & 127) !== toSq) continue;
            if (squareCodes[entry >>> 7] === 0) return true;
        }
        return false;
    }

    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];
    const enemyForward = attackerIsRed ? 1 : -1;
    if (SQ_COL[toSq] === gc && SQ_ROW[toSq] === gr - enemyForward) return true;
    const crossedRiver = attackerIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver && SQ_ROW[toSq] === gr) {
        const toC = SQ_COL[toSq];
        if (toC === gc + 1 || toC === gc - 1) return true;
    }
    return false;
};

const CHECK_KIND_RAY = 1;
const CHECK_KIND_HORSE = 2;
const CHECK_KIND_SOLDIER = 3;
const CHECK_KIND_CANNON = 4;

const createCheckInfo = () => ({
    count: 0,
    sq: [-1, -1, -1, -1],
    kind: [0, 0, 0, 0],
    leg: [-1, -1, -1, -1]
});

const addChecker = (out, sq, kind, leg = -1) => {
    const i = out.count;
    out.sq[i] = sq;
    out.kind[i] = kind;
    out.leg[i] = leg;
    out.count = i + 1;
};

const acquireCheckInfo = (pool, ply) => {
    let info = pool[ply];
    if (!info) {
        info = createCheckInfo();
        pool[ply] = info;
    }
    info.count = 0;
    return info;
};

const abCheckInfoPool = [];
const qsCheckInfoPool = [];
const fillCheckInfoPool = (pool, n) => {
    for (let i = pool.length; i < n; i++) pool.push(createCheckInfo());
};
fillCheckInfoPool(abCheckInfoPool, 64);
fillCheckInfoPool(qsCheckInfoPool, 64);
const evasionResolveMask = new Uint8Array(REL_SQUARES);
const evasionResolveScratch = new Uint8Array(REL_SQUARES);

const isStrictlyBetweenOnRay = (sq, a, b) => {
    const sr = SQ_ROW[sq];
    const sc = SQ_COL[sq];
    const ar = SQ_ROW[a];
    const ac = SQ_COL[a];
    const br = SQ_ROW[b];
    const bc = SQ_COL[b];
    if (ar === br && sr === ar) {
        const lo = ac < bc ? ac : bc;
        const hi = ac < bc ? bc : ac;
        return sc > lo && sc < hi;
    }
    if (ac === bc && sc === ac) {
        const lo = ar < br ? ar : br;
        const hi = ar < br ? br : ar;
        return sr > lo && sr < hi;
    }
    return false;
};

const squareResolvesChecker = (fromSq, toSq, generalSq, checkerSq, kind, extra) => {
    if (toSq === checkerSq) return true;
    if (kind === CHECK_KIND_HORSE) return toSq === extra;
    if (kind === CHECK_KIND_SOLDIER) return false;
    if (kind === CHECK_KIND_CANNON) {
        if (isStrictlyBetweenOnRay(toSq, generalSq, checkerSq)) return true;
        return fromSq === extra;
    }
    return isStrictlyBetweenOnRay(toSq, generalSq, checkerSq);
};

const moveResolvesKnownChecks = (fromSq, toSq, generalSq, checkInfo) => {
    const count = checkInfo.count;
    for (let i = 0; i < count; i++) {
        if (!squareResolvesChecker(
            fromSq, toSq, generalSq, checkInfo.sq[i], checkInfo.kind[i], checkInfo.leg[i]
        )) {
            return false;
        }
    }
    return true;
};

// 走子后是否使己方将不安全（飞将或被将）。调用前须已 makeSearchMove。
const moveReceivesCheck = (pieceState, color, fromSq, toSq, wasInCheck, checkInfo) => {
    const generalSq = color === SIDE_RED ? pieceState.redGeneralSq : pieceState.blackGeneralSq;
    if (!wasInCheck) {
        if (generalSq === toSq) return isKingInCheckFromState(pieceState, color);
        // 起点、落点都不与将同线，且起点不是马腿位：不可能暴露己方将。
        const relBase = generalSq * REL_SQUARES;
        if ((SEARCH_GENERAL_REL[relBase + fromSq] |
            (SEARCH_GENERAL_REL[relBase + toSq] & GENERAL_REL_LINE)) === 0) {
            return false;
        }
        return moveTouchesLineOrUnblockedHorseCheck(
            pieceState, color !== SIDE_RED, generalSq, fromSq, toSq
        );
    }
    if (checkInfo && checkInfo.count > 0) {
        if (generalSq === toSq) return isKingInCheckFromState(pieceState, color);
        if (!moveResolvesKnownChecks(fromSq, toSq, generalSq, checkInfo)) return true;
        return moveTouchesLineOrUnblockedHorseCheck(
            pieceState, color !== SIDE_RED, generalSq, fromSq, toSq
        );
    }
    return isKingInCheckFromState(pieceState, color);
};

// generateCheckEvasions 已确认该非将帅着法能解除所有已知将军；这里只检查走子后新暴露的攻击。
const moveReceivesCheckAfterKnownResolution = (pieceState, color, fromSq, toSq) => {
    const generalSq = color === SIDE_RED ? pieceState.redGeneralSq : pieceState.blackGeneralSq;
    return moveTouchesLineOrUnblockedHorseCheck(
        pieceState, color !== SIDE_RED, generalSq, fromSq, toSq
    );
};

// 从伪合法着法中过滤出不送将/不飞将的合法着法（UI/根节点/开局库校验）
// 搜索热路径使用延迟合法性（试走时检测），避免对剪枝未触及的着法做全量过滤
const EMPTY_MOVE_LIST = [];
const EMPTY_MOVE_SEQUENCE = [];

// 着法列表：每层一块预分配的 Int32Array，条数由使用方自己持有。
// 生成函数统一往 moves[scratchMoveCount++] 追加：入口处把它置为列表当前条数，
// 返回后读回。普通数组的 length = 0 / length = n 会进运行时并丢弃或裁剪底层存储，
// 等于每个节点重新分配一次着法表。
// 容量按“32 个槽位全是车/炮、每子 17 步”的上界留足，标准子力远用不到这么多。
const MOVE_LIST_CAPACITY = 32 * 17;
const createMoveList = () => new Int32Array(MOVE_LIST_CAPACITY);
let scratchMoveCount = 0;

const scratchLegalDests = [];
const scratchLegalEncoded = createMoveList();
const scratchLegalCheckInfo = createCheckInfo();
const filterLegalMoves = (fromSq, color, destSquares, destCount, wasInCheck, checkInfo) => {
    const validMoves = scratchLegalDests;
    validMoves.length = 0;
    const state = activeSearchPieceState;
    const moverCode = state.squareCodes[fromSq];
    for (let i = 0; i < destCount; i++) {
        const toSq = destSquares[i];
        const capturedCode = state.squareCodes[toSq];
        makeSearchMove(state, fromSq, toSq, moverCode, capturedCode);
        const illegal = moveReceivesCheck(
            state, color, fromSq, toSq, wasInCheck, checkInfo
        );
        unmakeSearchMove(
            state, fromSq, toSq, scratchSearchUndoMoverSlot, scratchSearchUndoCapturedSlot,
            moverCode, capturedCode
        );
        if (!illegal) validMoves.push(toSq);
    }
    return validMoves;
};

const sortMovePriorityScratch = new Int8Array(MOVE_LIST_CAPACITY);
// 分数 = 历史分（本身就存在 Int32Array 里）加上至多十几万的吃子/杀手加分，Int32 放得下。
const sortMoveScoreScratch = new Int32Array(MOVE_LIST_CAPACITY);
const captureSortScoreScratch = new Int32Array(MOVE_LIST_CAPACITY);
const captureOrderKeyScratch = new Int32Array(MOVE_LIST_CAPACITY);

// 未将军：吃子、killer、history。被将：吃子先于走将。
const fillSearchMoveSortKeys = (moves, moveCount, ttMove, killers, inCheck) => {
    const pieceState = activeSearchPieceState;
    const squareCodes = pieceState.squareCodes;
    const materialValues = pieceState.materialValues;

    for (let index = 0; index < moveCount; index++) {
        const move = moves[index];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const targetCode = squareCodes[toSq];
        const hasTarget = targetCode !== 0;
        let priority = 4;
        let score = 0;

        if (ttMove === move) {
            priority = -1;
            score = 1000000;
        } else if (inCheck) {
            const moverCode = squareCodes[fromSq];
            const pieceValue = materialValues[moverCode & 7];
            if (hasTarget) {
                priority = 2;
                score = materialValues[targetCode & 7] * 16 - pieceValue;
            } else if ((moverCode & 7) === 1) {
                priority = 3;
                score = pieceValue;
            }
        } else if (hasTarget) {
            priority = 3;
            score = materialValues[targetCode & 7] * 16 -
                materialValues[squareCodes[fromSq] & 7];
        }

        if (priority >= 0) {
            if (!hasTarget && killers && move === killers[0]) {
                priority = 2;
                score += 8000;
            } else if (!hasTarget && killers && move === killers[1]) {
                priority = 2;
                score += 7000;
            }
            score += getHistoryScore(move);
        }

        sortMovePriorityScratch[index] = priority;
        sortMoveScoreScratch[index] = score;
    }
};

const sortSearchMoves = (moves, moveCount, ttMove, killers, inCheck) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.sortMovesCount++;
    fillSearchMoveSortKeys(moves, moveCount, ttMove, killers, inCheck);
    for (let i = 1; i < moveCount; i++) {
        const move = moves[i];
        const priority = sortMovePriorityScratch[i];
        const score = sortMoveScoreScratch[i];
        let j = i - 1;
        while (
            j >= 0 &&
            (sortMovePriorityScratch[j] > priority ||
             (sortMovePriorityScratch[j] === priority && sortMoveScoreScratch[j] < score))
        ) {
            moves[j + 1] = moves[j];
            sortMovePriorityScratch[j + 1] = sortMovePriorityScratch[j];
            sortMoveScoreScratch[j + 1] = sortMoveScoreScratch[j];
            j--;
        }
        moves[j + 1] = move;
        sortMovePriorityScratch[j + 1] = priority;
        sortMoveScoreScratch[j + 1] = score;
    }

    if (searchProfile) perfStats.sortMovesMs += performance.now() - __t0;
    return moves;
};

// 根节点专用：着法与 rootScores / rootSeqs 同步重排。
const sortRootSearchMoves = (moves, ttMove, inCheck, scores) => {
    const moveCount = moves.length;
    fillSearchMoveSortKeys(moves, moveCount, ttMove, null, inCheck);
    for (let i = 1; i < moveCount; i++) {
        const move = moves[i];
        const scoreVal = scores[i];
        const priority = sortMovePriorityScratch[i];
        const score = sortMoveScoreScratch[i];
        let j = i - 1;
        while (
            j >= 0 &&
            (sortMovePriorityScratch[j] > priority ||
             (sortMovePriorityScratch[j] === priority && sortMoveScoreScratch[j] < score))
        ) {
            moves[j + 1] = moves[j];
            scores[j + 1] = scores[j];
            sortMovePriorityScratch[j + 1] = sortMovePriorityScratch[j];
            sortMoveScoreScratch[j + 1] = sortMoveScoreScratch[j];
            j--;
        }
        moves[j + 1] = move;
        scores[j + 1] = scoreVal;
        sortMovePriorityScratch[j + 1] = priority;
        sortMoveScoreScratch[j + 1] = score;
    }
    return moves;
};

const sortRangeStagedMoves = (moves, start, end) => {
    if (end - start <= 1) return;
    const __t0 = searchProfile ? performance.now() : 0;

    for (let i = start + 1; i < end; i++) {
        const move = moves[i];
        const score = sortMoveScoreScratch[i];
        let j = i - 1;
        while (j >= start && sortMoveScoreScratch[j] < score) {
            moves[j + 1] = moves[j];
            sortMoveScoreScratch[j + 1] = sortMoveScoreScratch[j];
            j--;
        }
        moves[j + 1] = move;
        sortMoveScoreScratch[j + 1] = score;
    }
    if (searchProfile) perfStats.sortMovesMs += performance.now() - __t0;
};


// 棋子几何方向表（预计算腿/眼偏移，热路径避免 Math.sign / dr/2）
const ORTH_DIRS = [
    [0, 1], [0, -1], [1, 0], [-1, 0]
];
const DIAG_DIRS = [
    [1, 1], [1, -1], [-1, 1], [-1, -1]
];
const ELEPHANT_DIRS = [
    { dr: 2, dc: 2, eyeDr: 1, eyeDc: 1 },
    { dr: 2, dc: -2, eyeDr: 1, eyeDc: -1 },
    { dr: -2, dc: 2, eyeDr: -1, eyeDc: 1 },
    { dr: -2, dc: -2, eyeDr: -1, eyeDc: -1 }
];
// 4 条马腿，每腿最多两个日字落点。搜索表按腿打包，热路径只判一次占格。
const HORSE_LEG_GROUPS = [
    { legDr: 1, legDc: 0, dests: [[2, 1], [2, -1]] },
    { legDr: -1, legDc: 0, dests: [[-2, 1], [-2, -1]] },
    { legDr: 0, legDc: 1, dests: [[1, 2], [-1, 2]] },
    { legDr: 0, legDc: -1, dests: [[1, -2], [-1, -2]] }
];
const HORSE_NO_DEST = 127;

// 短步子预表：与原 switch 方向顺序/宫河过滤一致；马象带 br,bc（腿/眼）
const GENERAL_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
const ADVISOR_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
const ELEPHANT_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
const HORSE_DEST = new Array(REL_SQUARES);
const SOLDIER_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];

(() => {
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const sq = r * 9 + c;
            const gRed = [], gBlack = [], aRed = [], aBlack = [];
            const eRed = [], eBlack = [], horse = [], sRed = [], sBlack = [];

            for (let i = 0; i < ORTH_DIRS.length; i++) {
                const nr = r + ORTH_DIRS[i][0], nc = c + ORTH_DIRS[i][1];
                if (nc < 3 || nc > 5) continue;
                if (nr >= 0 && nr <= 2) gRed.push({ r: nr, c: nc });
                if (nr >= 7 && nr <= 9) gBlack.push({ r: nr, c: nc });
            }
            for (let i = 0; i < DIAG_DIRS.length; i++) {
                const nr = r + DIAG_DIRS[i][0], nc = c + DIAG_DIRS[i][1];
                if (nc < 3 || nc > 5) continue;
                if (nr >= 0 && nr <= 2) aRed.push({ r: nr, c: nc });
                if (nr >= 7 && nr <= 9) aBlack.push({ r: nr, c: nc });
            }
            for (let i = 0; i < ELEPHANT_DIRS.length; i++) {
                const d = ELEPHANT_DIRS[i];
                const nr = r + d.dr, nc = c + d.dc;
                if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
                const eyeR = r + d.eyeDr, eyeC = c + d.eyeDc;
                if (nr <= 4) eRed.push({ r: nr, c: nc, br: eyeR, bc: eyeC });
                if (nr >= 5) eBlack.push({ r: nr, c: nc, br: eyeR, bc: eyeC });
            }
            for (let g = 0; g < HORSE_LEG_GROUPS.length; g++) {
                const group = HORSE_LEG_GROUPS[g];
                const legR = r + group.legDr, legC = c + group.legDc;
                if (legR < 0 || legR >= ROWS || legC < 0 || legC >= COLS) continue;
                for (let i = 0; i < group.dests.length; i++) {
                    const dest = group.dests[i];
                    const nr = r + dest[0], nc = c + dest[1];
                    if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
                    horse.push({ r: nr, c: nc, br: legR, bc: legC });
                }
            }
            {
                const fr = r + 1;
                if (fr >= 0 && fr < ROWS) sRed.push({ r: fr, c });
                if (r >= 5) {
                    if (c - 1 >= 0) sRed.push({ r, c: c - 1 });
                    if (c + 1 < COLS) sRed.push({ r, c: c + 1 });
                }
                const fbr = r - 1;
                if (fbr >= 0 && fbr < ROWS) sBlack.push({ r: fbr, c });
                if (r <= 4) {
                    if (c - 1 >= 0) sBlack.push({ r, c: c - 1 });
                    if (c + 1 < COLS) sBlack.push({ r, c: c + 1 });
                }
            }

            GENERAL_DEST[0][sq] = gRed;
            GENERAL_DEST[1][sq] = gBlack;
            ADVISOR_DEST[0][sq] = aRed;
            ADVISOR_DEST[1][sq] = aBlack;
            ELEPHANT_DEST[0][sq] = eRed;
            ELEPHANT_DEST[1][sq] = eBlack;
            HORSE_DEST[sq] = horse;
            SOLDIER_DEST[0][sq] = sRed;
            SOLDIER_DEST[1][sq] = sBlack;
        }
    }
})();

// 短步/挡腿目的地压成 data+offset，避免每格一个小 TypedArray。
const DEST_OFF_STRIDE = REL_SQUARES + 1;
const packColorShortDests = (src) => {
    const offsets = new Uint16Array(2 * DEST_OFF_STRIDE);
    const bytes = [];
    for (let color = 0; color < 2; color++) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            offsets[color * DEST_OFF_STRIDE + sq] = bytes.length;
            const dests = src[color][sq];
            for (let i = 0; i < dests.length; i++) bytes.push(dests[i].r * 9 + dests[i].c);
        }
        offsets[color * DEST_OFF_STRIDE + REL_SQUARES] = bytes.length;
    }
    return { offsets, data: new Uint8Array(bytes) };
};
const packColorBlockedDests = (src) => {
    const offsets = new Uint16Array(2 * DEST_OFF_STRIDE);
    const words = [];
    for (let color = 0; color < 2; color++) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            offsets[color * DEST_OFF_STRIDE + sq] = words.length;
            const dests = src[color][sq];
            for (let i = 0; i < dests.length; i++) {
                words.push((dests[i].br * 9 + dests[i].bc) * 128 + dests[i].r * 9 + dests[i].c);
            }
        }
        offsets[color * DEST_OFF_STRIDE + REL_SQUARES] = words.length;
    }
    return { offsets, data: new Uint16Array(words) };
};
const packHorseLegDests = () => {
    const offsets = new Uint16Array(DEST_OFF_STRIDE);
    const words = [];
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        offsets[sq] = words.length;
        const r = SQ_ROW[sq];
        const c = SQ_COL[sq];
        for (let g = 0; g < HORSE_LEG_GROUPS.length; g++) {
            const group = HORSE_LEG_GROUPS[g];
            const legR = r + group.legDr;
            const legC = c + group.legDc;
            if (legR < 0 || legR >= ROWS || legC < 0 || legC >= COLS) continue;
            let d0 = HORSE_NO_DEST;
            let d1 = HORSE_NO_DEST;
            const a = group.dests[0];
            const ar = r + a[0];
            const ac = c + a[1];
            if (ar >= 0 && ar < ROWS && ac >= 0 && ac < COLS) d0 = ar * 9 + ac;
            const b = group.dests[1];
            const br = r + b[0];
            const bc = c + b[1];
            if (br >= 0 && br < ROWS && bc >= 0 && bc < COLS) d1 = br * 9 + bc;
            if (d0 === HORSE_NO_DEST && d1 === HORSE_NO_DEST) continue;
            words.push((legR * 9 + legC) | (d0 << 7) | (d1 << 14));
        }
    }
    offsets[REL_SQUARES] = words.length;
    return { offsets, data: new Uint32Array(words) };
};
const packedGeneralDest = packColorShortDests(GENERAL_DEST);
const packedAdvisorDest = packColorShortDests(ADVISOR_DEST);
const packedSoldierDest = packColorShortDests(SOLDIER_DEST);
const packedElephantDest = packColorBlockedDests(ELEPHANT_DEST);
const packedHorseDest = packHorseLegDests();
const SEARCH_GENERAL_DEST_OFF = packedGeneralDest.offsets;
const SEARCH_GENERAL_DEST_DATA = packedGeneralDest.data;
const SEARCH_ADVISOR_DEST_OFF = packedAdvisorDest.offsets;
const SEARCH_ADVISOR_DEST_DATA = packedAdvisorDest.data;
const SEARCH_SOLDIER_DEST_OFF = packedSoldierDest.offsets;
const SEARCH_SOLDIER_DEST_DATA = packedSoldierDest.data;
const SEARCH_ELEPHANT_DEST_OFF = packedElephantDest.offsets;
const SEARCH_ELEPHANT_DEST_DATA = packedElephantDest.data;
const SEARCH_HORSE_DEST_OFF = packedHorseDest.offsets;
const SEARCH_HORSE_DEST_DATA = packedHorseDest.data;
const SEARCH_HORSE_CHECKER_OFF = new Uint16Array(DEST_OFF_STRIDE);
let SEARCH_HORSE_CHECKER_DATA = null;
const SEARCH_GIVES_CHECK_NEAR = new Uint32Array(REL_SQUARES * 3);
// [将格 * 90 + 格]：该格与将同行/同列（LINE），或处在马/兵能打将的格及其马腿上（NEAR）。
// 走子涉及的两格都为 0 时不可能改变这枚将的受攻状态，热路径只查这一张表，不必拆 r/c。
const GENERAL_REL_LINE = 1;
const GENERAL_REL_NEAR = 2;
const SEARCH_GENERAL_REL = new Uint8Array(REL_SQUARES * REL_SQUARES);
// 数值安全只查询对方将所在九宫的空格。
// bit 0: red attack is relevant (black palace); bit 1: black attack is relevant (red palace).
const SEARCH_ATTACK_TARGET = new Uint8Array(REL_SQUARES);

(() => {
    const horseCheckerWords = [];
    const markGiveCheckNear = (kingSq, target) => {
        SEARCH_GIVES_CHECK_NEAR[kingSq * 3 + (target >>> 5)] |= 1 << (target & 31);
    };

    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const r = SQ_ROW[sq];
        const c = SQ_COL[sq];
        if (c >= 3 && c <= 5) {
            if (r <= 2) SEARCH_ATTACK_TARGET[sq] = 2;
            else if (r >= 7) SEARCH_ATTACK_TARGET[sq] = 1;
        }

        SEARCH_HORSE_CHECKER_OFF[sq] = horseCheckerWords.length;
        for (let g = 0; g < HORSE_LEG_GROUPS.length; g++) {
            const group = HORSE_LEG_GROUPS[g];
            for (let i = 0; i < group.dests.length; i++) {
                const dest = group.dests[i];
                const horseR = r + dest[0];
                const horseC = c + dest[1];
                if (horseR < 0 || horseR >= ROWS || horseC < 0 || horseC >= COLS) continue;
                const legR = horseR - group.legDr;
                const legC = horseC - group.legDc;
                const entry = (legR * 9 + legC) * 128 + horseR * 9 + horseC;
                horseCheckerWords.push(entry);
                markGiveCheckNear(sq, entry & 127);
                markGiveCheckNear(sq, entry >>> 7);
            }
        }
        if (r <= 2) {
            if (r + 1 < ROWS) markGiveCheckNear(sq, (r + 1) * 9 + c);
            if (c > 0) markGiveCheckNear(sq, sq - 1);
            if (c < COLS - 1) markGiveCheckNear(sq, sq + 1);
        } else if (r >= 7) {
            if (r > 0) markGiveCheckNear(sq, (r - 1) * 9 + c);
            if (c > 0) markGiveCheckNear(sq, sq - 1);
            if (c < COLS - 1) markGiveCheckNear(sq, sq + 1);
        }
    }
    SEARCH_HORSE_CHECKER_OFF[REL_SQUARES] = horseCheckerWords.length;
    SEARCH_HORSE_CHECKER_DATA = new Uint16Array(horseCheckerWords);

    for (let kingSq = 0; kingSq < REL_SQUARES; kingSq++) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            let rel = 0;
            if (SQ_ROW[sq] === SQ_ROW[kingSq] || SQ_COL[sq] === SQ_COL[kingSq]) rel |= GENERAL_REL_LINE;
            if (SEARCH_GIVES_CHECK_NEAR[kingSq * 3 + (sq >>> 5)] & (1 << (sq & 31))) rel |= GENERAL_REL_NEAR;
            SEARCH_GENERAL_REL[kingSq * REL_SQUARES + sq] = rel;
        }
    }
})();

// Ranks use 9-bit occupancy and files use 10-bit occupancy. Each lookup returns
// the first/second blocker in both directions, empty mobility before the first
// blocker, and empty control squares before/between blockers for rook/cannon.
const createOrthogonalLineLookup = (length) => {
    const occupancyCount = 1 << length;
    const entryCount = length * occupancyCount;
    const firstLow = new Uint8Array(entryCount);
    const firstHigh = new Uint8Array(entryCount);
    const secondLow = new Uint8Array(entryCount);
    const secondHigh = new Uint8Array(entryCount);
    const thirdLow = new Uint8Array(entryCount);
    const thirdHigh = new Uint8Array(entryCount);
    const mobility = new Uint8Array(entryCount);
    const rookControl = new Uint16Array(entryCount);
    const cannonControl = new Uint16Array(entryCount);
    firstLow.fill(255);
    firstHigh.fill(255);
    secondLow.fill(255);
    secondHigh.fill(255);
    thirdLow.fill(255);
    thirdHigh.fill(255);

    for (let from = 0; from < length; from++) {
        const base = from * occupancyCount;
        for (let occupancy = 0; occupancy < occupancyCount; occupancy++) {
            const key = base + occupancy;
            let first = -1;
            let second = -1;
            for (let pos = from - 1; pos >= 0; pos--) {
                if (occupancy & (1 << pos)) {
                    if (first < 0) {
                        first = pos;
                        firstLow[key] = pos;
                    } else if (second < 0) {
                        second = pos;
                        secondLow[key] = pos;
                    } else {
                        thirdLow[key] = pos;
                        break;
                    }
                } else if (first < 0) {
                    mobility[key]++;
                    rookControl[key] |= 1 << pos;
                } else {
                    cannonControl[key] |= 1 << pos;
                }
            }

            first = -1;
            second = -1;
            for (let pos = from + 1; pos < length; pos++) {
                if (occupancy & (1 << pos)) {
                    if (first < 0) {
                        first = pos;
                        firstHigh[key] = pos;
                    } else if (second < 0) {
                        second = pos;
                        secondHigh[key] = pos;
                    } else {
                        thirdHigh[key] = pos;
                        break;
                    }
                } else if (first < 0) {
                    mobility[key]++;
                    rookControl[key] |= 1 << pos;
                } else {
                    cannonControl[key] |= 1 << pos;
                }
            }
        }
    }

    return {
        occupancyCount,
        firstLow,
        firstHigh,
        secondLow,
        secondHigh,
        thirdLow,
        thirdHigh,
        mobility,
        rookControl,
        cannonControl
    };
};

const SEARCH_RANK_LOOKUP = createOrthogonalLineLookup(COLS);
const SEARCH_FILE_LOOKUP = createOrthogonalLineLookup(ROWS);
const RANK_OCC_COUNT = SEARCH_RANK_LOOKUP.occupancyCount;
const FILE_OCC_COUNT = SEARCH_FILE_LOOKUP.occupancyCount;
const RANK_MOBILITY = SEARCH_RANK_LOOKUP.mobility;
const RANK_FIRST_HIGH = SEARCH_RANK_LOOKUP.firstHigh;
const RANK_FIRST_LOW = SEARCH_RANK_LOOKUP.firstLow;
const RANK_SECOND_HIGH = SEARCH_RANK_LOOKUP.secondHigh;
const RANK_SECOND_LOW = SEARCH_RANK_LOOKUP.secondLow;
const RANK_THIRD_HIGH = SEARCH_RANK_LOOKUP.thirdHigh;
const RANK_THIRD_LOW = SEARCH_RANK_LOOKUP.thirdLow;
const RANK_ROOK_CONTROL = SEARCH_RANK_LOOKUP.rookControl;
const RANK_CANNON_CONTROL = SEARCH_RANK_LOOKUP.cannonControl;
const FILE_MOBILITY = SEARCH_FILE_LOOKUP.mobility;
const FILE_FIRST_HIGH = SEARCH_FILE_LOOKUP.firstHigh;
const FILE_FIRST_LOW = SEARCH_FILE_LOOKUP.firstLow;
const FILE_SECOND_HIGH = SEARCH_FILE_LOOKUP.secondHigh;
const FILE_SECOND_LOW = SEARCH_FILE_LOOKUP.secondLow;
const FILE_THIRD_HIGH = SEARCH_FILE_LOOKUP.thirdHigh;
const FILE_THIRD_LOW = SEARCH_FILE_LOOKUP.thirdLow;
const FILE_ROOK_CONTROL = SEARCH_FILE_LOOKUP.rookControl;
const FILE_CANNON_CONTROL = SEARCH_FILE_LOOKUP.cannonControl;

// 车/炮在一条线上要查的全部结果压成一个字，叶关系每条线只读一次表：
// bit 0-3 高位方向的目标位置，4-7 低位方向的目标位置（LINE_NO_TARGET 表示没有），
// 8-11 空格机动力，12 起为可控制的空格位图。车的目标是第一个阻挡，炮是第二个。
const LINE_NO_TARGET = 15;
const packLineWords = (lookup, high, low, control) => {
    const words = new Uint32Array(high.length);
    for (let key = 0; key < words.length; key++) {
        words[key] = (high[key] === 255 ? LINE_NO_TARGET : high[key]) |
            ((low[key] === 255 ? LINE_NO_TARGET : low[key]) << 4) |
            (lookup.mobility[key] << 8) | (control[key] << 12);
    }
    return words;
};
const RANK_ROOK_LINE = packLineWords(SEARCH_RANK_LOOKUP, RANK_FIRST_HIGH, RANK_FIRST_LOW, RANK_ROOK_CONTROL);
const FILE_ROOK_LINE = packLineWords(SEARCH_FILE_LOOKUP, FILE_FIRST_HIGH, FILE_FIRST_LOW, FILE_ROOK_CONTROL);
const RANK_CANNON_LINE = packLineWords(SEARCH_RANK_LOOKUP, RANK_SECOND_HIGH, RANK_SECOND_LOW, RANK_CANNON_CONTROL);
const FILE_CANNON_LINE = packLineWords(SEARCH_FILE_LOOKUP, FILE_SECOND_HIGH, FILE_SECOND_LOW, FILE_CANNON_CONTROL);

// 垫将：离开钉线会发现对方将。线外失去保护；钉线上仍可反吃。
// 车/将面对面：整条横/竖线；炮隔两子：只能保那门炮；马腿：只能保那匹马。
const pinOwnGuardSlot = (
    squareCodes, squareToSlot, sq, kingIsRed, rank, file, onlySq, guardInterest
) => {
    const code = squareCodes[sq];
    if (code === 0 || (code & 7) === 1) return;
    if ((code < 8) !== kingIsRed) return;
    const slot = squareToSlot[sq];
    const bit = 1 << slot;
    if ((guardInterest & bit) === 0) return;
    if ((scratchPinnedGuardBits & bit) === 0) {
        scratchPinRank[slot] = -1;
        scratchPinFile[slot] = -1;
        scratchPinOnlySq[slot] = -1;
        scratchPinnedGuardBits |= bit;
    }
    if (rank >= 0) scratchPinRank[slot] = rank;
    if (file >= 0) scratchPinFile[slot] = file;
    if (onlySq >= 0) {
        const prev = scratchPinOnlySq[slot];
        if (prev >= 0 && prev !== onlySq) scratchPinOnlySq[slot] = -2;
        else if (prev !== -2) scratchPinOnlySq[slot] = onlySq;
    }
};

const collectPinsOnRay = (
    squareCodes, squareToSlot, first, second, third,
    firstSq, secondSq, thirdSq, kingIsRed, rank, file, guardInterest
) => {
    if (first === 255 || second === 255) return;
    const secondCode = squareCodes[secondSq];
    if (((secondCode < 8) !== kingIsRed) && (secondCode & 7) < 3) {
        pinOwnGuardSlot(squareCodes, squareToSlot, firstSq, kingIsRed, rank, file, -1, guardInterest);
    }
    if (third === 255) return;
    const thirdCode = squareCodes[thirdSq];
    if (((thirdCode < 8) !== kingIsRed) && (thirdCode & 7) === 6) {
        pinOwnGuardSlot(squareCodes, squareToSlot, firstSq, kingIsRed, -1, -1, thirdSq, guardInterest);
        pinOwnGuardSlot(squareCodes, squareToSlot, secondSq, kingIsRed, -1, -1, thirdSq, guardInterest);
    }
};

const collectPinsFromKing = (pieceState, kingSq, kingIsRed, guardInterest) => {
    if (kingSq < 0) return;
    const squareCodes = pieceState.squareCodes;
    const squareToSlot = pieceState.squareToSlot;
    const r = SQ_ROW[kingSq];
    const c = SQ_COL[kingSq];
    const fileKey = r * FILE_OCC_COUNT + pieceState.colOccupancy[c];
    let first;
    let second;

    // 横线上的垫将要有对方的车/将/炮在将所在的这条横线上。对方的子很少出现在这里，
    // 这条线上没有对方的子时整段跳过。
    const enemyRowOccupancy = kingIsRed ? pieceState.blackRowOccupancy : pieceState.redRowOccupancy;
    if (enemyRowOccupancy[r] !== 0) {
        const rankKey = c * RANK_OCC_COUNT + pieceState.rowOccupancy[r];
        const rankBase = r * 9;
        first = RANK_FIRST_HIGH[rankKey];
        second = RANK_SECOND_HIGH[rankKey];
        if (first !== 255 && second !== 255) {
            const third = RANK_THIRD_HIGH[rankKey];
            collectPinsOnRay(
                squareCodes, squareToSlot, first, second, third,
                rankBase + first, rankBase + second, rankBase + third,
                kingIsRed, r, -1, guardInterest
            );
        }
        first = RANK_FIRST_LOW[rankKey];
        second = RANK_SECOND_LOW[rankKey];
        if (first !== 255 && second !== 255) {
            const third = RANK_THIRD_LOW[rankKey];
            collectPinsOnRay(
                squareCodes, squareToSlot, first, second, third,
                rankBase + first, rankBase + second, rankBase + third,
                kingIsRed, r, -1, guardInterest
            );
        }
    }
    first = FILE_FIRST_HIGH[fileKey];
    second = FILE_SECOND_HIGH[fileKey];
    if (first !== 255 && second !== 255) {
        const third = FILE_THIRD_HIGH[fileKey];
        collectPinsOnRay(
            squareCodes, squareToSlot, first, second, third,
            first * 9 + c, second * 9 + c, third * 9 + c,
            kingIsRed, -1, c, guardInterest
        );
    }
    first = FILE_FIRST_LOW[fileKey];
    second = FILE_SECOND_LOW[fileKey];
    if (first !== 255 && second !== 255) {
        const third = FILE_THIRD_LOW[fileKey];
        collectPinsOnRay(
            squareCodes, squareToSlot, first, second, third,
            first * 9 + c, second * 9 + c, third * 9 + c,
            kingIsRed, -1, c, guardInterest
        );
    }

    const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
    for (let i = SEARCH_HORSE_CHECKER_OFF[kingSq], n = SEARCH_HORSE_CHECKER_OFF[kingSq + 1]; i < n; i++) {
        const entry = horseCheckerData[i];
        const horseSq = entry & 127;
        const horseCode = squareCodes[horseSq];
        if ((horseCode & 7) !== 3 || (horseCode < 8) === kingIsRed) continue;
        pinOwnGuardSlot(
            squareCodes, squareToSlot, entry >>> 7, kingIsRed,
            -1, -1, horseSq, guardInterest
        );
    }
};

const collectPinnedGuardSlots = (pieceState, guardInterest = 0xFFFFFFFF) => {
    scratchPinnedGuardBits = 0;
    if ((guardInterest & pieceState.redAliveMask) !== 0) {
        collectPinsFromKing(pieceState, pieceState.redGeneralSq, true, guardInterest);
    }
    if ((guardInterest & pieceState.blackAliveMask) !== 0) {
        collectPinsFromKing(pieceState, pieceState.blackGeneralSq, false, guardInterest);
    }
    return scratchPinnedGuardBits >>> 0;
};

const pinnedCanGuardSquare = (slot, targetSq) => {
    const only = scratchPinOnlySq[slot];
    if (only === -2) return false;
    if (only >= 0 && targetSq !== only) return false;
    const rank = scratchPinRank[slot];
    if (rank >= 0 && SQ_ROW[targetSq] !== rank) return false;
    const file = scratchPinFile[slot];
    if (file >= 0 && SQ_COL[targetSq] !== file) return false;
    return true;
};

const applyPinnedGuardFilterToLeaf = (pieceState) => {
    let attacked = scratchLeafAttackedTargetMask >>> 0;
    if (attacked === 0) return;
    const guardBySlot = scratchLeafGuardBySlot;
    let relevantGuards = 0;
    let targetCount = 0;
    let bits = attacked;
    while (bits !== 0) {
        const bit = bits & -bits;
        bits ^= bit;
        const target = 31 - Math.clz32(bit);
        const guards = guardBySlot[target] >>> 0;
        if (guards === 0) continue;
        scratchPinnedGuardTargets[targetCount++] = target;
        relevantGuards |= guards;
    }
    if (relevantGuards) filterPinnedLeafTargets(pieceState, relevantGuards, targetCount);
};

const filterPinnedLeafTargets = (pieceState, relevantGuards, targetCount) => {
    const pinned = collectPinnedGuardSlots(pieceState, relevantGuards);
    if (pinned === 0) return;
    const guardBySlot = scratchLeafGuardBySlot;
    const slotToSquare = pieceState.slotToSquare;
    for (let i = 0; i < targetCount; i++) {
        const target = scratchPinnedGuardTargets[i];
        const guards = guardBySlot[target] >>> 0;
        let pinnedGuards = (guards & pinned) >>> 0;
        if (pinnedGuards === 0) continue;
        let drop = 0;
        const targetSq = slotToSquare[target];
        while (pinnedGuards !== 0) {
            const bit = pinnedGuards & -pinnedGuards;
            pinnedGuards ^= bit;
            if (!pinnedCanGuardSquare(31 - Math.clz32(bit), targetSq)) drop |= bit;
        }
        if (drop) guardBySlot[target] = guards & ~drop;
    }
};


let leafWMaterial = VALUE_WEIGHTS.material;
let leafWPosition = VALUE_WEIGHTS.position;
let leafWThreat = VALUE_WEIGHTS.threat;
let leafWSafety = VALUE_WEIGHTS.safety;
let leafWMobility = VALUE_WEIGHTS.mobility;
let leafUnityWeights = true;

const snapshotLeafWeights = () => {
    leafWMaterial = VALUE_WEIGHTS.material;
    leafWPosition = VALUE_WEIGHTS.position;
    leafWThreat = VALUE_WEIGHTS.threat;
    leafWSafety = VALUE_WEIGHTS.safety;
    leafWMobility = VALUE_WEIGHTS.mobility;
    leafUnityWeights = leafWMaterial === 1 && leafWPosition === 1 &&
        leafWThreat === 1 && leafWSafety === 1 && leafWMobility === 1;
};

const collectOwnSlotsInScanOrder = (pieceState, isRed) => {
    if (
        ownScanCacheGen === occupancyScanGen &&
        ownScanCacheRed === (isRed ? 1 : 0)
    ) {
        return ownScanCacheN;
    }
    const squareToSlot = pieceState.squareToSlot;
    const rowOccupancy = isRed ? pieceState.redRowOccupancy : pieceState.blackRowOccupancy;
    const slots = scratchOwnScanSlots;
    let n = 0;
    if (isRed) {
        for (let r = 0; r < ROWS; r++) {
            let bits = rowOccupancy[r];
            if (bits === 0) continue;
            const row = r * 9;
            while (bits !== 0) {
                const bit = bits & -bits;
                bits ^= bit;
                const slot = squareToSlot[row + (31 - Math.clz32(bit))];
                slots[n++] = slot;
            }
        }
    } else {
        for (let r = ROWS - 1; r >= 0; r--) {
            let bits = rowOccupancy[r];
            if (bits === 0) continue;
            const row = r * 9;
            while (bits !== 0) {
                const bit = bits & -bits;
                bits ^= bit;
                const slot = squareToSlot[row + (31 - Math.clz32(bit))];
                slots[n++] = slot;
            }
        }
    }
    ownScanCacheGen = occupancyScanGen;
    ownScanCacheRed = isRed ? 1 : 0;
    ownScanCacheN = n;
    return n;
};

const applyOccupiedSliderHit = (
    sq, isRed, bit, squareCodes, squareToSlot, attackBySlot, guardBySlot
) => {
    const targetCode = squareCodes[sq];
    const targetSlot = squareToSlot[sq];
    if ((targetCode < 8) !== isRed) {
        attackBySlot[targetSlot] |= bit;
        return 1 << targetSlot;
    }
    if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
    return 0;
};

const appendBlockedCaptures = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed >>> 7] !== 0) continue;
        const toSq = packed & 127;
        const targetCode = squareCodes[toSq];
        if (targetCode !== 0 && (targetCode < 8) !== isRed) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendBlockedQuiets = (moves, fromSq, destData, destStart, destEnd, squareCodes) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed >>> 7] !== 0) continue;
        const toSq = packed & 127;
        if (squareCodes[toSq] === 0) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendBlockedMoves = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask) => {
    if (targetMask) {
        for (let i = destStart; i < destEnd; i++) {
            const packed = destData[i];
            if (squareCodes[packed >>> 7] !== 0) continue;
            const toSq = packed & 127;
            if (!targetMask[toSq]) continue;
            const targetCode = squareCodes[toSq];
            if (targetCode === 0 || (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | toSq;
            }
        }
        return;
    }
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed >>> 7] !== 0) continue;
        const toSq = packed & 127;
        const targetCode = squareCodes[toSq];
        if (targetCode === 0 || (targetCode < 8) !== isRed) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendUnblockedCaptures = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed) => {
    for (let i = destStart; i < destEnd; i++) {
        const toSq = destData[i];
        const targetCode = squareCodes[toSq];
        if (targetCode !== 0 && (targetCode < 8) !== isRed) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendUnblockedQuiets = (moves, fromSq, destData, destStart, destEnd, squareCodes) => {
    for (let i = destStart; i < destEnd; i++) {
        const toSq = destData[i];
        if (squareCodes[toSq] === 0) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendUnblockedMoves = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask) => {
    if (targetMask) {
        for (let i = destStart; i < destEnd; i++) {
            const toSq = destData[i];
            if (!targetMask[toSq]) continue;
            const targetCode = squareCodes[toSq];
            if (targetCode === 0 || (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | toSq;
            }
        }
        return;
    }
    for (let i = destStart; i < destEnd; i++) {
        const toSq = destData[i];
        const targetCode = squareCodes[toSq];
        if (targetCode === 0 || (targetCode < 8) !== isRed) {
            moves[scratchMoveCount++] = (fromSq << 7) | toSq;
        }
    }
};

const appendSearchShortMoves = (
    moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, capturesOnly, blocked, targetMask = null, quietsOnly = false
) => {
    if (blocked) {
        if (capturesOnly) {
            appendBlockedCaptures(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed);
            return;
        }
        if (quietsOnly) {
            appendBlockedQuiets(moves, fromSq, destData, destStart, destEnd, squareCodes);
            return;
        }
        appendBlockedMoves(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask);
        return;
    }
    if (capturesOnly) {
        appendUnblockedCaptures(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed);
        return;
    }
    if (quietsOnly) {
        appendUnblockedQuiets(moves, fromSq, destData, destStart, destEnd, squareCodes);
        return;
    }
    appendUnblockedMoves(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask);
};

const appendHorseCaptures = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed & 127] !== 0) continue;
        const d0 = (packed >>> 7) & 127;
        if (d0 !== HORSE_NO_DEST) {
            const targetCode = squareCodes[d0];
            if (targetCode !== 0 && (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | d0;
            }
        }
        const d1 = (packed >>> 14) & 127;
        if (d1 !== HORSE_NO_DEST) {
            const targetCode = squareCodes[d1];
            if (targetCode !== 0 && (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | d1;
            }
        }
    }
};

const appendHorseQuiets = (moves, fromSq, destData, destStart, destEnd, squareCodes) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed & 127] !== 0) continue;
        const d0 = (packed >>> 7) & 127;
        if (d0 !== HORSE_NO_DEST && squareCodes[d0] === 0) {
            moves[scratchMoveCount++] = (fromSq << 7) | d0;
        }
        const d1 = (packed >>> 14) & 127;
        if (d1 !== HORSE_NO_DEST && squareCodes[d1] === 0) {
            moves[scratchMoveCount++] = (fromSq << 7) | d1;
        }
    }
};

const appendHorseMoves = (moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (squareCodes[packed & 127] !== 0) continue;
        const d0 = (packed >>> 7) & 127;
        if (d0 !== HORSE_NO_DEST && (!targetMask || targetMask[d0])) {
            const targetCode = squareCodes[d0];
            if (targetCode === 0 || (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | d0;
            }
        }
        const d1 = (packed >>> 14) & 127;
        if (d1 !== HORSE_NO_DEST && (!targetMask || targetMask[d1])) {
            const targetCode = squareCodes[d1];
            if (targetCode === 0 || (targetCode < 8) !== isRed) {
                moves[scratchMoveCount++] = (fromSq << 7) | d1;
            }
        }
    }
};

const appendHorsePseudoMoves = (
    moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, capturesOnly, targetMask, quietsOnly
) => {
    if (capturesOnly) {
        appendHorseCaptures(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed);
        return;
    }
    if (quietsOnly) {
        appendHorseQuiets(moves, fromSq, destData, destStart, destEnd, squareCodes);
        return;
    }
    appendHorseMoves(moves, fromSq, destData, destStart, destEnd, squareCodes, isRed, targetMask);
};

const appendLineEmpties = (moves, fromSq, firstSq, lastSq, stride, targetMask) => {
    if (stride > 0) {
        for (let sq = firstSq; sq <= lastSq; sq += stride) {
            if (!targetMask || targetMask[sq]) {
                moves[scratchMoveCount++] = (fromSq << 7) | sq;
            }
        }
    } else {
        for (let sq = firstSq; sq >= lastSq; sq += stride) {
            if (!targetMask || targetMask[sq]) {
                moves[scratchMoveCount++] = (fromSq << 7) | sq;
            }
        }
    }
};

const appendSliderCapture = (moves, fromSq, sq, squareCodes, isRed, quietsOnly, targetMask) => {
    if (quietsOnly) return;
    const targetCode = squareCodes[sq];
    if ((targetCode < 8) !== isRed && (!targetMask || targetMask[sq])) {
        moves[scratchMoveCount++] = (fromSq << 7) | sq;
    }
};

// 方向与 ORTH_DIRS / 射线表一致：行高列、行低列、列高行、列低行。空步从本子往外走。
const appendOccupancyRookMoves = (
    moves, fromSq, pieceState, isRed, capturesOnly, quietsOnly, targetMask
) => {
    const squareCodes = pieceState.squareCodes;
    const r = SQ_ROW[fromSq];
    const c = SQ_COL[fromSq];
    const rankKey = c * RANK_OCC_COUNT + pieceState.rowOccupancy[r];
    const fileKey = r * FILE_OCC_COUNT + pieceState.colOccupancy[c];

    const t0 = RANK_FIRST_HIGH[rankKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq + 1, r * 9 + (t0 === 255 ? 8 : t0 - 1), 1, targetMask
        );
    }
    if (t0 !== 255) {
        appendSliderCapture(
            moves, fromSq, r * 9 + t0, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t1 = RANK_FIRST_LOW[rankKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq - 1, r * 9 + (t1 === 255 ? 0 : t1 + 1), -1, targetMask
        );
    }
    if (t1 !== 255) {
        appendSliderCapture(
            moves, fromSq, r * 9 + t1, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t2 = FILE_FIRST_HIGH[fileKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq + 9, (t2 === 255 ? 9 : t2 - 1) * 9 + c, 9, targetMask
        );
    }
    if (t2 !== 255) {
        appendSliderCapture(
            moves, fromSq, t2 * 9 + c, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t3 = FILE_FIRST_LOW[fileKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq - 9, (t3 === 255 ? 0 : t3 + 1) * 9 + c, -9, targetMask
        );
    }
    if (t3 !== 255) {
        appendSliderCapture(
            moves, fromSq, t3 * 9 + c, squareCodes, isRed, quietsOnly, targetMask
        );
    }
};

const appendOccupancyCannonMoves = (
    moves, fromSq, pieceState, isRed, capturesOnly, quietsOnly, targetMask
) => {
    const squareCodes = pieceState.squareCodes;
    const r = SQ_ROW[fromSq];
    const c = SQ_COL[fromSq];
    const rankKey = c * RANK_OCC_COUNT + pieceState.rowOccupancy[r];
    const fileKey = r * FILE_OCC_COUNT + pieceState.colOccupancy[c];

    const t0 = RANK_FIRST_HIGH[rankKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq + 1, r * 9 + (t0 === 255 ? 8 : t0 - 1), 1, targetMask
        );
    }
    const s0 = RANK_SECOND_HIGH[rankKey];
    if (s0 !== 255) {
        appendSliderCapture(
            moves, fromSq, r * 9 + s0, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t1 = RANK_FIRST_LOW[rankKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq - 1, r * 9 + (t1 === 255 ? 0 : t1 + 1), -1, targetMask
        );
    }
    const s1 = RANK_SECOND_LOW[rankKey];
    if (s1 !== 255) {
        appendSliderCapture(
            moves, fromSq, r * 9 + s1, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t2 = FILE_FIRST_HIGH[fileKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq + 9, (t2 === 255 ? 9 : t2 - 1) * 9 + c, 9, targetMask
        );
    }
    const s2 = FILE_SECOND_HIGH[fileKey];
    if (s2 !== 255) {
        appendSliderCapture(
            moves, fromSq, s2 * 9 + c, squareCodes, isRed, quietsOnly, targetMask
        );
    }

    const t3 = FILE_FIRST_LOW[fileKey];
    if (!capturesOnly) {
        appendLineEmpties(
            moves, fromSq, fromSq - 9, (t3 === 255 ? 0 : t3 + 1) * 9 + c, -9, targetMask
        );
    }
    const s3 = FILE_SECOND_LOW[fileKey];
    if (s3 !== 255) {
        appendSliderCapture(
            moves, fromSq, s3 * 9 + c, squareCodes, isRed, quietsOnly, targetMask
        );
    }
};

const isOccupancyRookLegal = (fromSq, toSq, targetCode, rowOccupancy, colOccupancy) => {
    const r = SQ_ROW[fromSq];
    const c = SQ_COL[fromSq];
    const toR = SQ_ROW[toSq];
    const toC = SQ_COL[toSq];
    if (toR === r) {
        const rankKey = c * RANK_OCC_COUNT + rowOccupancy[r];
        if (toC > c) {
            const first = RANK_FIRST_HIGH[rankKey];
            return targetCode === 0 ? (first === 255 || first > toC) : first === toC;
        }
        if (toC < c) {
            const first = RANK_FIRST_LOW[rankKey];
            return targetCode === 0 ? (first === 255 || first < toC) : first === toC;
        }
        return false;
    }
    if (toC === c) {
        const fileKey = r * FILE_OCC_COUNT + colOccupancy[c];
        if (toR > r) {
            const first = FILE_FIRST_HIGH[fileKey];
            return targetCode === 0 ? (first === 255 || first > toR) : first === toR;
        }
        if (toR < r) {
            const first = FILE_FIRST_LOW[fileKey];
            return targetCode === 0 ? (first === 255 || first < toR) : first === toR;
        }
    }
    return false;
};

const isOccupancyCannonLegal = (fromSq, toSq, targetCode, rowOccupancy, colOccupancy) => {
    const r = SQ_ROW[fromSq];
    const c = SQ_COL[fromSq];
    const toR = SQ_ROW[toSq];
    const toC = SQ_COL[toSq];
    if (toR === r) {
        const rankKey = c * RANK_OCC_COUNT + rowOccupancy[r];
        if (toC > c) {
            if (targetCode === 0) {
                const first = RANK_FIRST_HIGH[rankKey];
                return first === 255 || first > toC;
            }
            return RANK_SECOND_HIGH[rankKey] === toC;
        }
        if (toC < c) {
            if (targetCode === 0) {
                const first = RANK_FIRST_LOW[rankKey];
                return first === 255 || first < toC;
            }
            return RANK_SECOND_LOW[rankKey] === toC;
        }
        return false;
    }
    if (toC === c) {
        const fileKey = r * FILE_OCC_COUNT + colOccupancy[c];
        if (toR > r) {
            if (targetCode === 0) {
                const first = FILE_FIRST_HIGH[fileKey];
                return first === 255 || first > toR;
            }
            return FILE_SECOND_HIGH[fileKey] === toR;
        }
        if (toR < r) {
            if (targetCode === 0) {
                const first = FILE_FIRST_LOW[fileKey];
                return first === 255 || first < toR;
            }
            return FILE_SECOND_LOW[fileKey] === toR;
        }
    }
    return false;
};

const appendSearchPseudoMovesForPiece = (
    moves, fromSq, pieceCode, pieceState, capturesOnly = false, targetMask = null, quietsOnly = false
) => {
    const squareCodes = pieceState.squareCodes;
    const pieceType = pieceCode & 7;
    const isRed = pieceCode < 8;
    const colorIdx = isRed ? 0 : 1;

    switch (pieceType) {
        case 1: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendSearchShortMoves(
                moves, fromSq, SEARCH_GENERAL_DEST_DATA,
                SEARCH_GENERAL_DEST_OFF[destBase], SEARCH_GENERAL_DEST_OFF[destBase + 1],
                squareCodes, isRed, capturesOnly, false, targetMask, quietsOnly
            );
            break;
        }
        case 5: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendSearchShortMoves(
                moves, fromSq, SEARCH_ADVISOR_DEST_DATA,
                SEARCH_ADVISOR_DEST_OFF[destBase], SEARCH_ADVISOR_DEST_OFF[destBase + 1],
                squareCodes, isRed, capturesOnly, false, targetMask, quietsOnly
            );
            break;
        }
        case 4: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendSearchShortMoves(
                moves, fromSq, SEARCH_ELEPHANT_DEST_DATA,
                SEARCH_ELEPHANT_DEST_OFF[destBase], SEARCH_ELEPHANT_DEST_OFF[destBase + 1],
                squareCodes, isRed, capturesOnly, true, targetMask, quietsOnly
            );
            break;
        }
        case 3:
            appendHorsePseudoMoves(
                moves, fromSq, SEARCH_HORSE_DEST_DATA,
                SEARCH_HORSE_DEST_OFF[fromSq], SEARCH_HORSE_DEST_OFF[fromSq + 1],
                squareCodes, isRed, capturesOnly, targetMask, quietsOnly
            );
            break;
        case 7: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendSearchShortMoves(
                moves, fromSq, SEARCH_SOLDIER_DEST_DATA,
                SEARCH_SOLDIER_DEST_OFF[destBase], SEARCH_SOLDIER_DEST_OFF[destBase + 1],
                squareCodes, isRed, capturesOnly, false, targetMask, quietsOnly
            );
            break;
        }
        case 2:
            appendOccupancyRookMoves(
                moves, fromSq, pieceState, isRed, capturesOnly, quietsOnly, targetMask
            );
            break;
        case 6:
            appendOccupancyCannonMoves(
                moves, fromSq, pieceState, isRed, capturesOnly, quietsOnly, targetMask
            );
            break;
        default:
            break;
    }
};

const shortDestHas = (destData, destStart, destEnd, toSq) => {
    for (let i = destStart; i < destEnd; i++) {
        if (destData[i] === toSq) return true;
    }
    return false;
};

const blockedDestHas = (destData, destStart, destEnd, toSq, squareCodes) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if ((packed & 127) === toSq) return squareCodes[packed >>> 7] === 0;
    }
    return false;
};

const horseLegDestHas = (destData, destStart, destEnd, toSq, squareCodes) => {
    for (let i = destStart; i < destEnd; i++) {
        const packed = destData[i];
        if (
            ((packed >>> 7) & 127) !== toSq &&
            ((packed >>> 14) & 127) !== toSq
        ) continue;
        return squareCodes[packed & 127] === 0;
    }
    return false;
};

// 与 appendSearchPseudoMovesForPiece 同一套几何，只判单步，不生成整表。
const isSearchPseudoLegal = (fromSq, toSq, pieceCode, pieceState) => {
    const squareCodes = pieceState.squareCodes;
    const targetCode = squareCodes[toSq];
    const isRed = pieceCode < 8;
    if (targetCode !== 0 && (targetCode < 8) === isRed) return false;

    const pieceType = pieceCode & 7;
    const colorIdx = isRed ? 0 : 1;
    switch (pieceType) {
        case 1: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            return shortDestHas(
                SEARCH_GENERAL_DEST_DATA,
                SEARCH_GENERAL_DEST_OFF[destBase], SEARCH_GENERAL_DEST_OFF[destBase + 1], toSq
            );
        }
        case 5: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            return shortDestHas(
                SEARCH_ADVISOR_DEST_DATA,
                SEARCH_ADVISOR_DEST_OFF[destBase], SEARCH_ADVISOR_DEST_OFF[destBase + 1], toSq
            );
        }
        case 4: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            return blockedDestHas(
                SEARCH_ELEPHANT_DEST_DATA,
                SEARCH_ELEPHANT_DEST_OFF[destBase], SEARCH_ELEPHANT_DEST_OFF[destBase + 1],
                toSq, squareCodes
            );
        }
        case 3:
            return horseLegDestHas(
                SEARCH_HORSE_DEST_DATA,
                SEARCH_HORSE_DEST_OFF[fromSq], SEARCH_HORSE_DEST_OFF[fromSq + 1],
                toSq, squareCodes
            );
        case 7: {
            const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            return shortDestHas(
                SEARCH_SOLDIER_DEST_DATA,
                SEARCH_SOLDIER_DEST_OFF[destBase], SEARCH_SOLDIER_DEST_OFF[destBase + 1], toSq
            );
        }
        case 2:
            return isOccupancyRookLegal(
                fromSq, toSq, targetCode, pieceState.rowOccupancy, pieceState.colOccupancy
            );
        case 6:
            return isOccupancyCannonLegal(
                fromSq, toSq, targetCode, pieceState.rowOccupancy, pieceState.colOccupancy
            );
        default:
            return false;
    }
};

const markCheckerResolveSquares = (state, generalSq, checkerSq, kind, legSq, mask) => {
    let marked = 0;
    mask[checkerSq] = 1;
    marked++;
    if (kind === CHECK_KIND_HORSE) {
        mask[legSq] = 1;
        marked++;
        return marked;
    }
    if (kind === CHECK_KIND_SOLDIER) return marked;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];
    const cr = SQ_ROW[checkerSq];
    const cc = SQ_COL[checkerSq];
    const squareCodes = state.squareCodes;
    if (gr === cr) {
        const lo = gc < cc ? gc : cc;
        const hi = gc < cc ? cc : gc;
        const rowBase = gr * COLS;
        for (let c = lo + 1; c < hi; c++) {
            const sq = rowBase + c;
            if (squareCodes[sq] === 0) {
                mask[sq] = 1;
                marked++;
            }
        }
        return marked;
    }
    if (gc === cc) {
        const lo = gr < cr ? gr : cr;
        const hi = gr < cr ? cr : gr;
        for (let r = lo + 1; r < hi; r++) {
            const sq = r * COLS + gc;
            if (squareCodes[sq] === 0) {
                mask[sq] = 1;
                marked++;
            }
        }
    }
    return marked;
};

const fillResolveSquares = (state, generalSq, checkInfo, mask) => {
    mask.fill(0);
    if (checkInfo.count <= 0) return 0;
    let marked = markCheckerResolveSquares(
        state, generalSq, checkInfo.sq[0], checkInfo.kind[0], checkInfo.leg[0], mask
    );
    if (checkInfo.count === 1) return marked;
    for (let i = 1; i < checkInfo.count; i++) {
        evasionResolveScratch.fill(0);
        markCheckerResolveSquares(
            state, generalSq, checkInfo.sq[i], checkInfo.kind[i], checkInfo.leg[i], evasionResolveScratch
        );
        marked = 0;
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            if (mask[sq] && evasionResolveScratch[sq]) marked++;
            else mask[sq] = 0;
        }
    }
    return marked;
};

const isCannonScreenSquare = (sq, checkInfo) => {
    for (let i = 0; i < checkInfo.count; i++) {
        if (checkInfo.kind[i] === CHECK_KIND_CANNON && checkInfo.leg[i] === sq) return true;
    }
    return false;
};

// 与全盘子扫描同一顺序生成应将，保证合法着相对顺序不变。
const generateCheckEvasions = (moves, currentPlayer, pieceState, checkInfo) => {
    const isRed = currentPlayer === SIDE_RED;
    const generalSq = isRed ? pieceState.redGeneralSq : pieceState.blackGeneralSq;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const resolveCount = fillResolveSquares(pieceState, generalSq, checkInfo, evasionResolveMask);

    scratchMoveCount = 0;
    const n = collectOwnSlotsInScanOrder(pieceState, isRed);
    for (let i = 0; i < n; i++) {
        const slot = scratchOwnScanSlots[i];
        const sq = slotToSquare[slot];
        if (sq === generalSq || isCannonScreenSquare(sq, checkInfo)) {
            appendSearchPseudoMovesForPiece(moves, sq, slotCodes[slot], pieceState, false);
        } else if (resolveCount > 0) {
            appendSearchPseudoMovesForPiece(
                moves, sq, slotCodes[slot], pieceState, false, evasionResolveMask
            );
        }
    }
    return scratchMoveCount;
};

const appendLegalEvasions = (out, color, pieceState, checkInfo) => {
    const encoded = scratchLegalEncoded;
    const count = generateCheckEvasions(encoded, color, pieceState, checkInfo);
    for (let i = 0; i < count; i++) {
        const move = encoded[i];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = pieceState.squareCodes[fromSq];
        const capturedCode = pieceState.squareCodes[toSq];
        makeSearchMove(pieceState, fromSq, toSq, moverCode, capturedCode);
        const unsafe = moveReceivesCheck(
            pieceState, color, fromSq, toSq, true, checkInfo
        );
        unmakeSearchMove(
            pieceState, fromSq, toSq, scratchSearchUndoMoverSlot, scratchSearchUndoCapturedSlot,
            moverCode, capturedCode
        );
        if (!unsafe) out.push(move);
    }
};

const matchesStagedPrefix = (moves, start, move) =>
    (start > 0 && moves[0] === move) ||
    (start > 1 && moves[1] === move) ||
    (start > 2 && moves[2] === move);

const appendGeneratedStagedMoves = (
    moves, start, currentPlayer, pieceState, capturesOnly, quietsOnly
) => {
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const squareCodes = pieceState.squareCodes;
    const materialValues = pieceState.materialValues;
    const n = collectOwnSlotsInScanOrder(pieceState, currentPlayer === SIDE_RED);
    scratchMoveCount = start;
    if (start === 0) {
        for (let i = 0; i < n; i++) {
            const slot = scratchOwnScanSlots[i];
            const pieceStart = scratchMoveCount;
            const pieceCode = slotCodes[slot];
            appendSearchPseudoMovesForPiece(
                moves, slotToSquare[slot], pieceCode, pieceState,
                capturesOnly, null, quietsOnly
            );
            const moverValue = materialValues[pieceCode & 7];
            const pieceEnd = scratchMoveCount;
            for (let index = pieceStart; index < pieceEnd; index++) {
                const move = moves[index];
                let score = getHistoryScore(move);
                if (capturesOnly) {
                    score += materialValues[squareCodes[move & MOVE_TO_MASK] & 7] * 16 - moverValue;
                }
                sortMoveScoreScratch[index] = score;
            }
        }
        return;
    }
    const special0 = moves[0];
    const special1 = start > 1 ? moves[1] : -1;
    const special2 = start > 2 ? moves[2] : -1;
    for (let i = 0; i < n; i++) {
        const slot = scratchOwnScanSlots[i];
        const pieceStart = scratchMoveCount;
        const pieceCode = slotCodes[slot];
        appendSearchPseudoMovesForPiece(
            moves, slotToSquare[slot], pieceCode, pieceState,
            capturesOnly, null, quietsOnly
        );
        const moverValue = materialValues[pieceCode & 7];
        const pieceEnd = scratchMoveCount;
        let write = pieceStart;
        for (let read = pieceStart; read < pieceEnd; read++) {
            const move = moves[read];
            if (move === special0 || move === special1 || move === special2) continue;
            let score = getHistoryScore(move);
            if (capturesOnly) {
                score += materialValues[squareCodes[move & MOVE_TO_MASK] & 7] * 16 - moverValue;
            }
            moves[write] = move;
            sortMoveScoreScratch[write++] = score;
        }
        scratchMoveCount = write;
    }
};

const appendValidatedStagedSpecial = (moves, move, pieceState, currentPlayer, quietOnly) => {
    if (!move || matchesStagedPrefix(moves, scratchMoveCount, move)) return false;
    const fromSq = move >>> 7;
    const toSq = move & MOVE_TO_MASK;
    const pieceCode = pieceState.squareCodes[fromSq];
    if (!pieceCode) return false;
    if ((pieceCode < 8) !== (currentPlayer === SIDE_RED)) return false;
    const targetCode = pieceState.squareCodes[toSq];
    if (quietOnly && targetCode !== 0) return false;
    if (!isSearchPseudoLegal(fromSq, toSq, pieceCode, pieceState)) return false;
    moves[scratchMoveCount++] = move;
    return true;
};

// Appends exactly one stage: TT, quiet killers, captures, then quiets.
// Later stages exclude only specials that were actually validated and appended.
const appendTrueStagedMoves = (
    moves, start, stage, currentPlayer, pieceState, ttMove, killers
) => {
    scratchMoveCount = start;
    if (stage === 0) {
        if (!ttMove) return 0;
        appendValidatedStagedSpecial(moves, ttMove, pieceState, currentPlayer, false);
        return scratchMoveCount - start;
    }
    if (stage === 1) {
        appendValidatedStagedSpecial(moves, killers[0], pieceState, currentPlayer, true);
        appendValidatedStagedSpecial(moves, killers[1], pieceState, currentPlayer, true);
        const added = scratchMoveCount - start;
        if (added === 2) {
            const __t0 = searchProfile ? performance.now() : 0;
            const first = moves[start];
            const second = moves[start + 1];
            if (getHistoryScore(second) + 7000 > getHistoryScore(first) + 8000) {
                moves[start] = second;
                moves[start + 1] = first;
            }
            if (searchProfile) perfStats.sortMovesMs += performance.now() - __t0;
        }
        return added;
    } else if (stage === 2) {
        appendGeneratedStagedMoves(moves, start, currentPlayer, pieceState, true, false);
    } else if (stage === 3) {
        appendGeneratedStagedMoves(moves, start, currentPlayer, pieceState, false, true);
    }

    sortRangeStagedMoves(moves, start, scratchMoveCount);
    return scratchMoveCount - start;
};

// 追加下一个非空阶段。新的条数留在 scratchMoveCount，没有后续着法时仍等于 moveCount。
const advanceTrueStagedMoves = (
    moves, moveCount, nextStage, currentPlayer, pieceState, ttMove, killers
) => {
    scratchMoveCount = moveCount;
    while (nextStage < 4) {
        const stage = nextStage++;
        const started = searchProfile ? performance.now() : 0;
        const added = appendTrueStagedMoves(
            moves, moveCount, stage, currentPlayer, pieceState, ttMove, killers
        );
        if (searchProfile) perfStats.prepareMoveGenMs += performance.now() - started;
        if (added > 0) break;
    }
    return nextStage;
};


// SoA 关系构建。占位目标关系按目标索引，攻击关系用稳定的 piece-state 槽（最多 32）。
// 跳过空槽以保持初始槽的攻击方顺序。
const calculatePackedSearchLeafRelations = (pieceState, aliveMask) => {
    const profileRelations = searchProfile;
    const relationStart = profileRelations ? performance.now() : 0;
    const squareCodes = pieceState.squareCodes;
    const squareToSlot = pieceState.squareToSlot;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const rowOccupancy = pieceState.rowOccupancy;
    const colOccupancy = pieceState.colOccupancy;
    const attackBySlot = scratchLeafAttackBySlot;
    const guardBySlot = scratchLeafGuardBySlot;
    const attackTarget = SEARCH_ATTACK_TARGET;
    const generalDestOff = SEARCH_GENERAL_DEST_OFF;
    const generalDestData = SEARCH_GENERAL_DEST_DATA;
    const advisorDestOff = SEARCH_ADVISOR_DEST_OFF;
    const advisorDestData = SEARCH_ADVISOR_DEST_DATA;
    const soldierDestOff = SEARCH_SOLDIER_DEST_OFF;
    const soldierDestData = SEARCH_SOLDIER_DEST_DATA;
    const elephantDestOff = SEARCH_ELEPHANT_DEST_OFF;
    const elephantDestData = SEARCH_ELEPHANT_DEST_DATA;
    const horseDestOff = SEARCH_HORSE_DEST_OFF;
    const horseDestData = SEARCH_HORSE_DEST_DATA;
    scratchLeafRelationWords.fill(0);
    scratchLeafPalaceAttack[0] = 0;
    scratchLeafPalaceAttack[1] = 0;
    const leafPalaceAttack = scratchLeafPalaceAttack;
    let redMobility = 0;
    let blackMobility = 0;
    let attackedTargetMask = 0;

    const slotCount = pieceState.slotCount;
    for (let slot = 0; slot < slotCount; slot++) {
        const bit = 1 << slot;
        if ((aliveMask & bit) === 0) continue;
        const fromSq = slotToSquare[slot];
        const pieceCode = slotCodes[slot];
        const pieceType = pieceCode & 7;
        const isRed = pieceCode < 8;
        const colorIdx = isRed ? 0 : 1;
        const attackTargetBit = isRed ? 1 : 2;
        let mobilityValue = 0;

        switch (pieceType) {
            case 1: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                const destStart = generalDestOff[destBase];
                const destEnd = generalDestOff[destBase + 1];
                let occupied = 0;
                for (let i = destStart; i < destEnd; i++) {
                    const sq = generalDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = destEnd - destStart - occupied;
                if (collectSearchMetrics) perfStats.palaceMobilityAddsSaved += mobilityValue;
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 5: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                const destStart = advisorDestOff[destBase];
                const destEnd = advisorDestOff[destBase + 1];
                let occupied = 0;
                for (let i = destStart; i < destEnd; i++) {
                    const sq = advisorDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = destEnd - destStart - occupied;
                if (collectSearchMetrics) perfStats.palaceMobilityAddsSaved += mobilityValue;
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 7: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                for (let i = soldierDestOff[destBase], n = soldierDestOff[destBase + 1]; i < n; i++) {
                    const sq = soldierDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode === 0) {
                        if (attackTarget[sq] & attackTargetBit) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        mobilityValue += 1;
                    } else {
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 4: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                let openCount = 0;
                let occupied = 0;
                for (let i = elephantDestOff[destBase], n = elephantDestOff[destBase + 1]; i < n; i++) {
                    const packed = elephantDestData[i];
                    if (squareCodes[packed >>> 7] !== 0) continue;
                    openCount++;
                    const sq = packed & 127;
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = openCount - occupied;
                if (collectSearchMetrics) perfStats.palaceMobilityAddsSaved += mobilityValue;
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 3: {
                for (let i = horseDestOff[fromSq], n = horseDestOff[fromSq + 1]; i < n; i++) {
                    const packed = horseDestData[i];
                    if (squareCodes[packed & 127] !== 0) continue;
                    const d0 = (packed >>> 7) & 127;
                    if (d0 !== HORSE_NO_DEST) {
                        const targetCode = squareCodes[d0];
                        if (targetCode === 0) {
                            if (attackTarget[d0] & attackTargetBit) {
                                leafPalaceAttack[colorIdx] |= 1 << (d0 & 31);
                            }
                            mobilityValue += 1;
                        } else {
                            const targetSlot = squareToSlot[d0];
                            if ((targetCode < 8) !== isRed) {
                                attackedTargetMask |= 1 << targetSlot;
                                attackBySlot[targetSlot] |= bit;
                            }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                        }
                    }
                    const d1 = (packed >>> 14) & 127;
                    if (d1 !== HORSE_NO_DEST) {
                        const targetCode = squareCodes[d1];
                        if (targetCode === 0) {
                            if (attackTarget[d1] & attackTargetBit) {
                                leafPalaceAttack[colorIdx] |= 1 << (d1 & 31);
                            }
                            mobilityValue += 1;
                        } else {
                            const targetSlot = squareToSlot[d1];
                            if ((targetCode < 8) !== isRed) {
                                attackedTargetMask |= 1 << targetSlot;
                                attackBySlot[targetSlot] |= bit;
                            }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                        }
                    }
                }
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 2: {
                const r = SQ_ROW[fromSq];
                const c = SQ_COL[fromSq];
                const rankKey = c * RANK_OCC_COUNT + rowOccupancy[r];
                const fileKey = r * FILE_OCC_COUNT + colOccupancy[c];
                mobilityValue = RANK_MOBILITY[rankKey] + FILE_MOBILITY[fileKey];
                const t0 = RANK_FIRST_HIGH[rankKey];
                if (t0 !== 255) {
                    const _tsq = r * 9 + t0;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t1 = RANK_FIRST_LOW[rankKey];
                if (t1 !== 255) {
                    const _tsq = r * 9 + t1;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t2 = FILE_FIRST_HIGH[fileKey];
                if (t2 !== 255) {
                    const _tsq = t2 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t3 = FILE_FIRST_LOW[fileKey];
                if (t3 !== 255) {
                    const _tsq = t3 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                if (isRed ? r >= 7 : r <= 2) {
                    const rankControl = RANK_ROOK_CONTROL[rankKey];
                    if (rankControl & 0x38) {
                        if (rankControl & 8) {
                            const sq = r * 9 + 3;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        if (rankControl & 16) {
                            const sq = r * 9 + 4;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        if (rankControl & 32) {
                            const sq = r * 9 + 5;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                    }
                }
                if (c >= 3 && c <= 5) {
                    const fileControl = FILE_ROOK_CONTROL[fileKey];
                    const fileMask = isRed ? 0x380 : 0x7;
                    if (fileControl & fileMask) {
                        const firstRow = isRed ? 7 : 0;
                        let sq = firstRow * 9 + c;
                        if (fileControl & (1 << firstRow)) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 1))) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 2))) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                    }
                }
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            case 6: {
                const r = SQ_ROW[fromSq];
                const c = SQ_COL[fromSq];
                const rankKey = c * RANK_OCC_COUNT + rowOccupancy[r];
                const fileKey = r * FILE_OCC_COUNT + colOccupancy[c];
                mobilityValue = RANK_MOBILITY[rankKey] + FILE_MOBILITY[fileKey];
                const t0 = RANK_SECOND_HIGH[rankKey];
                if (t0 !== 255) {
                    const _tsq = r * 9 + t0;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t1 = RANK_SECOND_LOW[rankKey];
                if (t1 !== 255) {
                    const _tsq = r * 9 + t1;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t2 = FILE_SECOND_HIGH[fileKey];
                if (t2 !== 255) {
                    const _tsq = t2 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t3 = FILE_SECOND_LOW[fileKey];
                if (t3 !== 255) {
                    const _tsq = t3 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                if (isRed ? r >= 7 : r <= 2) {
                    const rankControl = RANK_CANNON_CONTROL[rankKey];
                    if (rankControl & 0x38) {
                        if (rankControl & 8) {
                            const sq = r * 9 + 3;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        if (rankControl & 16) {
                            const sq = r * 9 + 4;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        if (rankControl & 32) {
                            const sq = r * 9 + 5;
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                    }
                }
                if (c >= 3 && c <= 5) {
                    const fileControl = FILE_CANNON_CONTROL[fileKey];
                    const fileMask = isRed ? 0x380 : 0x7;
                    if (fileControl & fileMask) {
                        const firstRow = isRed ? 7 : 0;
                        let sq = firstRow * 9 + c;
                        if (fileControl & (1 << firstRow)) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 1))) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 2))) {
                            leafPalaceAttack[colorIdx] |= 1 << (sq & 31);
                        }
                    }
                }
                if (isRed) redMobility += mobilityValue;
                else blackMobility += mobilityValue;
                break;
            }
            default:
                break;
        }
        // 各兵种的合法空落点均计入机动；吃子只进入威胁关系。
    }
    scratchLeafTotals[2] = redMobility;
    scratchLeafTotals[5] = blackMobility;
    scratchLeafAttackedTargetMask = attackedTargetMask >>> 0;
    applyPinnedGuardFilterToLeaf(pieceState);
    if (profileRelations) perfStats.leafRelationsMs += performance.now() - relationStart;
    leafRelationScratchFresh = true;
};

// Sparse rebuild of changed slots; checkpoints also record per-piece contributions.
// 机动力按“相对 baseMobility 的差值”累加：调用方加上检查点总数即可，不必再对未变动的子求和。
const buildLeafContributions = (pieceState, sourceMask, baseMobility, snapshot = null) => {
    const squareCodes = pieceState.squareCodes;
    const squareToSlot = pieceState.squareToSlot;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const rowOccupancy = pieceState.rowOccupancy;
    const colOccupancy = pieceState.colOccupancy;
    const attackBySlot = scratchLeafAttackBySlot;
    const guardBySlot = scratchLeafGuardBySlot;
    const attackTarget = SEARCH_ATTACK_TARGET;
    const generalDestOff = SEARCH_GENERAL_DEST_OFF;
    const generalDestData = SEARCH_GENERAL_DEST_DATA;
    const advisorDestOff = SEARCH_ADVISOR_DEST_OFF;
    const advisorDestData = SEARCH_ADVISOR_DEST_DATA;
    const soldierDestOff = SEARCH_SOLDIER_DEST_OFF;
    const soldierDestData = SEARCH_SOLDIER_DEST_DATA;
    const elephantDestOff = SEARCH_ELEPHANT_DEST_OFF;
    const elephantDestData = SEARCH_ELEPHANT_DEST_DATA;
    const horseDestOff = SEARCH_HORSE_DEST_OFF;
    const horseDestData = SEARCH_HORSE_DEST_DATA;
    // 每个叶子都要清一次关系缓冲。fill() 是内建函数调用，实测比这 32 次内联写入慢；
    // 写成循环或抽成函数也都比展开慢。
    const pairs = scratchLeafRelationPairs;
    pairs[0] = 0; pairs[1] = 0; pairs[2] = 0; pairs[3] = 0;
    pairs[4] = 0; pairs[5] = 0; pairs[6] = 0; pairs[7] = 0;
    pairs[8] = 0; pairs[9] = 0; pairs[10] = 0; pairs[11] = 0;
    pairs[12] = 0; pairs[13] = 0; pairs[14] = 0; pairs[15] = 0;
    pairs[16] = 0; pairs[17] = 0; pairs[18] = 0; pairs[19] = 0;
    pairs[20] = 0; pairs[21] = 0; pairs[22] = 0; pairs[23] = 0;
    pairs[24] = 0; pairs[25] = 0; pairs[26] = 0; pairs[27] = 0;
    pairs[28] = 0; pairs[29] = 0; pairs[30] = 0; pairs[31] = 0;
    const countPalaceMobility = collectSearchMetrics && !snapshot;
    let redMobility = 0;
    let blackMobility = 0;
    let redPalace = 0;
    let blackPalace = 0;
    let attackedTargetMask = 0;
    let palaceSources = 0;

    while (sourceMask) {
        const bit = sourceMask & -sourceMask;
        sourceMask ^= bit;
        const slot = 31 - Math.clz32(bit);
        const fromSq = slotToSquare[slot];
        const pieceCode = slotCodes[slot];
        const pieceType = pieceCode & 7;
        const isRed = pieceCode < 8;
        const colorIdx = isRed ? 0 : 1;
        const attackTargetBit = isRed ? 1 : 2;
        let mobilityValue = 0;
        let palace = 0;

        switch (pieceType) {
            case 1: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                const destStart = generalDestOff[destBase];
                const destEnd = generalDestOff[destBase + 1];
                let occupied = 0;
                for (let i = destStart; i < destEnd; i++) {
                    const sq = generalDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = destEnd - destStart - occupied;
                if (countPalaceMobility) perfStats.palaceMobilityAddsSaved += mobilityValue;
                break;
            }
            case 5: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                const destStart = advisorDestOff[destBase];
                const destEnd = advisorDestOff[destBase + 1];
                let occupied = 0;
                for (let i = destStart; i < destEnd; i++) {
                    const sq = advisorDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = destEnd - destStart - occupied;
                if (countPalaceMobility) perfStats.palaceMobilityAddsSaved += mobilityValue;
                break;
            }
            case 7: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                for (let i = soldierDestOff[destBase], n = soldierDestOff[destBase + 1]; i < n; i++) {
                    const sq = soldierDestData[i];
                    const targetCode = squareCodes[sq];
                    if (targetCode === 0) {
                        if (attackTarget[sq] & attackTargetBit) {
                            palace |= 1 << (sq & 31);
                        }
                        mobilityValue += 1;
                    } else {
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                break;
            }
            case 4: {
                const destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
                let openCount = 0;
                let occupied = 0;
                for (let i = elephantDestOff[destBase], n = elephantDestOff[destBase + 1]; i < n; i++) {
                    const packed = elephantDestData[i];
                    if (squareCodes[packed >>> 7] !== 0) continue;
                    openCount++;
                    const sq = packed & 127;
                    const targetCode = squareCodes[sq];
                    if (targetCode !== 0) {
                        occupied++;
                        const targetSlot = squareToSlot[sq];
                        if ((targetCode < 8) !== isRed) {
                            attackedTargetMask |= 1 << targetSlot;
                            attackBySlot[targetSlot] |= bit;
                        }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                    }
                }
                mobilityValue = openCount - occupied;
                if (countPalaceMobility) perfStats.palaceMobilityAddsSaved += mobilityValue;
                break;
            }
            case 3: {
                for (let i = horseDestOff[fromSq], n = horseDestOff[fromSq + 1]; i < n; i++) {
                    const packed = horseDestData[i];
                    if (squareCodes[packed & 127] !== 0) continue;
                    const d0 = (packed >>> 7) & 127;
                    if (d0 !== HORSE_NO_DEST) {
                        const targetCode = squareCodes[d0];
                        if (targetCode === 0) {
                            if (attackTarget[d0] & attackTargetBit) {
                                palace |= 1 << (d0 & 31);
                            }
                            mobilityValue += 1;
                        } else {
                            const targetSlot = squareToSlot[d0];
                            if ((targetCode < 8) !== isRed) {
                                attackedTargetMask |= 1 << targetSlot;
                                attackBySlot[targetSlot] |= bit;
                            }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                        }
                    }
                    const d1 = (packed >>> 14) & 127;
                    if (d1 !== HORSE_NO_DEST) {
                        const targetCode = squareCodes[d1];
                        if (targetCode === 0) {
                            if (attackTarget[d1] & attackTargetBit) {
                                palace |= 1 << (d1 & 31);
                            }
                            mobilityValue += 1;
                        } else {
                            const targetSlot = squareToSlot[d1];
                            if ((targetCode < 8) !== isRed) {
                                attackedTargetMask |= 1 << targetSlot;
                                attackBySlot[targetSlot] |= bit;
                            }
                            else if ((targetCode & 7) !== 1) guardBySlot[targetSlot] |= bit;
                        }
                    }
                }
                break;
            }
            case 2: {
                const r = SQ_ROW[fromSq];
                const c = SQ_COL[fromSq];
                const rankLine = RANK_ROOK_LINE[c * RANK_OCC_COUNT + rowOccupancy[r]];
                const fileLine = FILE_ROOK_LINE[r * FILE_OCC_COUNT + colOccupancy[c]];
                mobilityValue = ((rankLine >>> 8) & 15) + ((fileLine >>> 8) & 15);
                const t0 = rankLine & 15;
                if (t0 !== LINE_NO_TARGET) {
                    const _tsq = r * 9 + t0;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t1 = (rankLine >>> 4) & 15;
                if (t1 !== LINE_NO_TARGET) {
                    const _tsq = r * 9 + t1;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t2 = fileLine & 15;
                if (t2 !== LINE_NO_TARGET) {
                    const _tsq = t2 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t3 = (fileLine >>> 4) & 15;
                if (t3 !== LINE_NO_TARGET) {
                    const _tsq = t3 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                if (isRed ? r >= 7 : r <= 2) {
                    const rankControl = rankLine >>> 12;
                    if (rankControl & 0x38) {
                        if (rankControl & 8) {
                            const sq = r * 9 + 3;
                            palace |= 1 << (sq & 31);
                        }
                        if (rankControl & 16) {
                            const sq = r * 9 + 4;
                            palace |= 1 << (sq & 31);
                        }
                        if (rankControl & 32) {
                            const sq = r * 9 + 5;
                            palace |= 1 << (sq & 31);
                        }
                    }
                }
                if (c >= 3 && c <= 5) {
                    const fileControl = fileLine >>> 12;
                    const fileMask = isRed ? 0x380 : 0x7;
                    if (fileControl & fileMask) {
                        const firstRow = isRed ? 7 : 0;
                        let sq = firstRow * 9 + c;
                        if (fileControl & (1 << firstRow)) {
                            palace |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 1))) {
                            palace |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 2))) {
                            palace |= 1 << (sq & 31);
                        }
                    }
                }
                break;
            }
            case 6: {
                const r = SQ_ROW[fromSq];
                const c = SQ_COL[fromSq];
                const rankLine = RANK_CANNON_LINE[c * RANK_OCC_COUNT + rowOccupancy[r]];
                const fileLine = FILE_CANNON_LINE[r * FILE_OCC_COUNT + colOccupancy[c]];
                mobilityValue = ((rankLine >>> 8) & 15) + ((fileLine >>> 8) & 15);
                const t0 = rankLine & 15;
                if (t0 !== LINE_NO_TARGET) {
                    const _tsq = r * 9 + t0;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t1 = (rankLine >>> 4) & 15;
                if (t1 !== LINE_NO_TARGET) {
                    const _tsq = r * 9 + t1;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t2 = fileLine & 15;
                if (t2 !== LINE_NO_TARGET) {
                    const _tsq = t2 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                const t3 = (fileLine >>> 4) & 15;
                if (t3 !== LINE_NO_TARGET) {
                    const _tsq = t3 * 9 + c;
                    const _tc = squareCodes[_tsq];
                    const _ts = squareToSlot[_tsq];
                    if ((_tc < 8) !== isRed) {
                        attackBySlot[_ts] |= bit;
                        attackedTargetMask |= 1 << _ts;
                    } else if ((_tc & 7) !== 1) {
                        guardBySlot[_ts] |= bit;
                    }
                }
                if (isRed ? r >= 7 : r <= 2) {
                    const rankControl = rankLine >>> 12;
                    if (rankControl & 0x38) {
                        if (rankControl & 8) {
                            const sq = r * 9 + 3;
                            palace |= 1 << (sq & 31);
                        }
                        if (rankControl & 16) {
                            const sq = r * 9 + 4;
                            palace |= 1 << (sq & 31);
                        }
                        if (rankControl & 32) {
                            const sq = r * 9 + 5;
                            palace |= 1 << (sq & 31);
                        }
                    }
                }
                if (c >= 3 && c <= 5) {
                    const fileControl = fileLine >>> 12;
                    const fileMask = isRed ? 0x380 : 0x7;
                    if (fileControl & fileMask) {
                        const firstRow = isRed ? 7 : 0;
                        let sq = firstRow * 9 + c;
                        if (fileControl & (1 << firstRow)) {
                            palace |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 1))) {
                            palace |= 1 << (sq & 31);
                        }
                        sq += 9;
                        if (fileControl & (1 << (firstRow + 2))) {
                            palace |= 1 << (sq & 31);
                        }
                    }
                }
                break;
            }
            default:
                break;
        }
        const mobilityDelta = mobilityValue - baseMobility[slot];
        if (isRed) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
        if (snapshot) {
            snapshot.mobility[slot] = mobilityValue;
            snapshot.palace[slot] = palace;
            if (palace !== 0) palaceSources |= bit;
        }
    }
    scratchLeafPalaceAttack[0] = redPalace;
    scratchLeafPalaceAttack[1] = blackPalace;
    scratchLeafPalaceSources = palaceSources;
    scratchLeafTotals[2] = redMobility;
    scratchLeafTotals[5] = blackMobility;
    scratchLeafAttackedTargetMask = attackedTargetMask >>> 0;
};

const leafDestinations = [null, GENERAL_DEST, null, HORSE_DEST, ELEPHANT_DEST, ADVISOR_DEST, null, SOLDIER_DEST];

// 全量检查点：只用于根局面。
const refreshLeafCheckpoint = (state, frameIndex) => {
    const frame = leafCheckpoints[frameIndex];
    const alive = (state.redAliveMask | state.blackAliveMask) >>> 0;
    buildLeafContributions(state, alive, LEAF_NO_BASE_MOBILITY, frame);
    frame.alive = alive;
    frame.redMobility = scratchLeafTotals[2];
    frame.blackMobility = scratchLeafTotals[5];
    frame.attackedTargets = scratchLeafAttackedTargetMask;
    frame.palaceSources = scratchLeafPalaceSources;
    frame.attacks.set(scratchLeafAttackBySlot);
    frame.guards.set(scratchLeafGuardBySlot); // Pins depend on the final child position.
    frame.watches.fill(0);
    addLeafWatches(frame, state, leafDestinations, alive);
    leafFrameAtPly[leafPly] = frameIndex;
    leafDirtySlots[leafPly] = 0;
    leafRelationScratchFresh = false;
};

// 增量检查点：在当前层所用检查点的基础上只重算脏子，写入 frameIndex。
// 未变脏的子所依赖的格子都没变，它的贡献和 watch 条目可以原样沿用。
const advanceLeafCheckpoint = (state, frameIndex) => {
    const base = leafCheckpoints[leafFrameAtPly[leafPly]];
    const frame = leafCheckpoints[frameIndex];
    const alive = (state.redAliveMask | state.blackAliveMask) >>> 0;
    const sources = alive & leafDirtySlots[leafPly];
    const keep = alive & ~sources;
    const baseMobility = base.mobility;
    frame.mobility.set(baseMobility);
    frame.palace.set(base.palace);
    buildLeafContributions(state, sources, baseMobility, frame);

    let redMobility = base.redMobility + scratchLeafTotals[2];
    let blackMobility = base.blackMobility + scratchLeafTotals[5];
    let captured = base.alive & ~alive;
    while (captured) {
        const bit = captured & -captured;
        captured ^= bit;
        const slot = 31 - Math.clz32(bit);
        if (state.slotCodes[slot] < 8) redMobility -= baseMobility[slot];
        else blackMobility -= baseMobility[slot];
    }
    frame.alive = alive;
    frame.redMobility = redMobility;
    frame.blackMobility = blackMobility;
    frame.palaceSources = (base.palaceSources & keep) | scratchLeafPalaceSources;

    const baseAttacks = base.attacks;
    const baseGuards = base.guards;
    const attacks = frame.attacks;
    const guards = frame.guards;
    let attackedTargets = 0;
    for (let slot = 0; slot < 32; slot++) {
        const attackers = scratchLeafAttackBySlot[slot] | (baseAttacks[slot] & keep);
        attacks[slot] = attackers;
        if (attackers !== 0) attackedTargets |= 1 << slot;
        guards[slot] = scratchLeafGuardBySlot[slot] | (baseGuards[slot] & keep);
    }
    frame.attackedTargets = attackedTargets >>> 0;

    const baseWatches = base.watches;
    const watches = frame.watches;
    for (let sq = 0; sq < REL_SQUARES; sq++) watches[sq] = baseWatches[sq] & keep;
    addLeafWatches(frame, state, leafDestinations, sources);
    leafFrameAtPly[leafPly] = frameIndex;
    leafDirtySlots[leafPly] = 0;
    leafRelationScratchFresh = false;
};

const calculateIncrementalLeafRelations = (pieceState, aliveMask) => {
    if (leafPly >= leafDirtySlots.length) return calculatePackedSearchLeafRelations(pieceState, aliveMask);
    const relationStart = searchProfile ? performance.now() : 0;
    const dirty = leafDirtySlots[leafPly];
    const keep = aliveMask & ~dirty;
    const frame = leafCheckpoints[leafFrameAtPly[leafPly]];
    buildLeafContributions(pieceState, aliveMask & dirty, frame.mobility);
    let targets = 0, relevantGuards = 0, targetCount = 0;
    let candidates = scratchLeafAttackedTargetMask | frame.attackedTargets;
    while (candidates) {
        const bit = candidates & -candidates;
        candidates ^= bit;
        const slot = 31 - Math.clz32(bit);
        const attacks = scratchLeafAttackBySlot[slot] | (frame.attacks[slot] & keep);
        if (!attacks) continue;
        scratchLeafAttackBySlot[slot] = attacks;
        targets |= bit;
        const guards = scratchLeafGuardBySlot[slot] | (frame.guards[slot] & keep);
        if (!guards) continue;
        scratchLeafGuardBySlot[slot] = guards;
        scratchPinnedGuardTargets[targetCount++] = slot;
        relevantGuards |= guards;
    }
    scratchLeafAttackedTargetMask = targets >>> 0;
    if (relevantGuards) filterPinnedLeafTargets(pieceState, relevantGuards, targetCount);

    // 脏子的差值已在上面累加；这里补上检查点总数，并扣掉检查点之后被吃掉的子。
    let redMobility = frame.redMobility, blackMobility = frame.blackMobility;
    let captured = frame.alive & ~aliveMask;
    while (captured) {
        const bit = captured & -captured;
        captured ^= bit;
        const slot = 31 - Math.clz32(bit);
        if (pieceState.slotCodes[slot] < 8) redMobility -= frame.mobility[slot];
        else blackMobility -= frame.mobility[slot];
    }
    scratchLeafTotals[2] += redMobility;
    scratchLeafTotals[5] += blackMobility;
    let palaceSources = keep & frame.palaceSources;
    while (palaceSources) {
        const bit = palaceSources & -palaceSources;
        palaceSources ^= bit;
        const slot = 31 - Math.clz32(bit);
        scratchLeafPalaceAttack[pieceState.slotCodes[slot] >>> 3] |= frame.palace[slot];
    }
    if (collectSearchMetrics) {
        // 将/象/士的机动力直接取自检查点、没有重算的部分。
        let saved = 0;
        for (let bits = keep; bits; ) {
            const bit = bits & -bits;
            bits ^= bit;
            const slot = 31 - Math.clz32(bit);
            const type = pieceState.slotCodes[slot] & 7;
            if (type === 1 || type === 4 || type === 5) saved += frame.mobility[slot];
        }
        perfStats.palaceMobilityAddsSaved += saved;
    }
    if (searchProfile) perfStats.leafRelationsMs += performance.now() - relationStart;
    leafRelationScratchFresh = true;
};


// SEE 排序复用缓冲，降低叶评估 GC
const seeAttackerTypeCounts = new Uint8Array(8);
const seeGuardTypeCounts = new Uint8Array(8);
const seeMaterialByType = new Int32Array(8);

// Only tree edges need checkpoint bookkeeping. Temporary legality probes and PV
// extraction restore the board before any leaf evaluation.
const makeIncrementalTreeMove = (state, from, to, mover, captured, depth) => {
    // 静搜不传 depth，不会建检查点。刷新后本层 dirty 归零，同一节点的后续着法不再重复刷新。
    if (depth >= LEAF_CHECKPOINT_MIN_DEPTH && leafPly < leafDirtySlots.length &&
        leafDirtySlots[leafPly] !== 0) {
        advanceLeafCheckpoint(state, leafFrameAtPly[leafPly] + 1);
    }
    makeSearchMove(state, from, to, mover, captured);
};

const recordLegalTreeMove = (from, to) => {
    if (++leafPly < leafDirtySlots.length) {
        const frame = leafFrameAtPly[leafPly - 1];
        const watches = leafCheckpoints[frame].watches;
        leafFrameAtPly[leafPly] = frame;
        leafDirtySlots[leafPly] = leafDirtySlots[leafPly - 1] | watches[from] | watches[to];
    }
};

// 空步不改棋盘，但子节点仍占一层：它在自己这层建检查点，不会改写父节点所用的 frame。
const recordNullTreeMove = () => {
    if (++leafPly < leafDirtySlots.length) {
        leafFrameAtPly[leafPly] = leafFrameAtPly[leafPly - 1];
        leafDirtySlots[leafPly] = leafDirtySlots[leafPly - 1];
    }
};

const unmakeIncrementalTreeMove = (state, from, to, slot, capturedSlot, mover, captured) => {
    leafPly--;
    unmakeSearchMove(state, from, to, slot, capturedSlot, mover, captured);
};

let makeTreeMove = makeSearchMove;
let unmakeTreeMove = unmakeSearchMove;
let searchLeafRelations = calculatePackedSearchLeafRelations;

const takeLowestSeeMaterial = (counts, materialByType) => {
    let bestType = 0;
    let bestValue = Infinity;
    for (let type = 1; type < counts.length; type++) {
        if (counts[type] !== 0 && materialByType[type] < bestValue) {
            bestType = type;
            bestValue = materialByType[type];
        }
    }
    if (bestType !== 0) counts[bestType]--;
    return bestValue;
};

const calculateStaticExchangeScore = (
    targetValue, attackBits, guardBits, slotCodes, materialValues
) => {
    const attackerCounts = seeAttackerTypeCounts;
    const guardCounts = seeGuardTypeCounts;
    attackerCounts.fill(0);
    guardCounts.fill(0);

    let totalAttackers = 0;
    let mask = attackBits >>> 0;
    while (mask !== 0) {
        const bit = mask & -mask;
        attackerCounts[slotCodes[31 - Math.clz32(bit)] & 7]++;
        mask ^= bit;
        totalAttackers++;
    }
    mask = guardBits >>> 0;
    while (mask !== 0) {
        const bit = mask & -mask;
        guardCounts[slotCodes[31 - Math.clz32(bit)] & 7]++;
        mask ^= bit;
    }

    let exchangeScore = targetValue;
    while (true) {
        const attackerValue = takeLowestSeeMaterial(attackerCounts, materialValues);
        if (attackerValue === Infinity) break;
        totalAttackers--;
        const guardValue = takeLowestSeeMaterial(guardCounts, materialValues);
        if (guardValue === Infinity) break;
        exchangeScore -= attackerValue;
        if (totalAttackers > 0) exchangeScore += guardValue;
    }
    return exchangeScore;
};


// --- Shared Zobrist hashing for the opening book, evaluation cache and TT ---
// Seeded LCG still draws from 53-bit ints; Int32Array stores ToInt32 of those
// values, matching what `^` already did on the old Float64 table.
class ZobristHasher {
    hashTableFlat;
    evalInitiatorKeys;

    constructor() {
        this.hashTableFlat = new Int32Array(90 * 14);
        this.evalInitiatorKeys = new Int32Array(2);
        const MAX_SAFE = 0x1FFFFFFFFFFFFF; // 2^53 - 1

        // Simple seeded RNG (LCG - Linear Congruential Generator)
        let seed = 123456789; // Fixed seed for deterministic hashing
        const seededRandom = () => {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            return seed / 0x7fffffff;
        };

        for (let sq = 0; sq < 90; sq++) {
            for (let p = 0; p < 14; p++) {
                this.hashTableFlat[sq * 14 + p] = Math.floor(seededRandom() * MAX_SAFE);
            }
        }

        this.evalInitiatorKeys[0] = Math.floor(seededRandom() * MAX_SAFE);
        this.evalInitiatorKeys[1] = Math.floor(seededRandom() * MAX_SAFE);
    }

    /**
     * 数值 TT key：把行棋方编码进最低位，避免 `hash ^ sideKey` 在 JS ToInt32
     * 下产生跨红黑碰撞（那会使 TT 误命中并改变搜索树/棋力）。
     * 等价于旧字符串 key `${hash}:${side}` 的区分能力。
     */

    /**
     * Compute hash for a board position
     */
    hash(board) {
        let h = 0;
        const table = this.hashTableFlat;
        for (let r = 0; r < 10; r++) {
            for (let c = 0; c < 9; c++) {
                const code = cellToSearchCode(board[r][c]);
                if (!code) continue;
                h ^= table[(r * 9 + c) * 14 + SEARCH_CODE_TO_ZOBRIST[code]];
            }
        }
        return h;
    }

    hashFromSquareCodes(squareCodes) {
        let h = 0;
        const table = this.hashTableFlat;
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const code = squareCodes[sq];
            if (!code) continue;
            h ^= table[sq * 14 + SEARCH_CODE_TO_ZOBRIST[code]];
        }
        return h;
    }

    hashMirroredFromSquareCodes(squareCodes) {
        let h = 0;
        const table = this.hashTableFlat;
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const code = squareCodes[sq];
            if (!code) continue;
            const mirroredSq = ((sq / 9) | 0) * 9 + (8 - (sq % 9));
            h ^= table[mirroredSq * 14 + SEARCH_CODE_TO_ZOBRIST[code]];
        }
        return h;
    }

    /**
     * Mirror a board horizontally (for symmetry detection)
     */
    mirrorBoard(board) {
        const mirrored = Array(10).fill(null).map(() => Array(9).fill(null));
        for (let r = 0; r < 10; r++) {
            for (let c = 0; c < 9; c++) {
                mirrored[r][8 - c] = board[r][c];
            }
        }
        return mirrored;
    }

    /**
     * Mirror a move horizontally
     */
    mirrorMove(move) {
        return {
            from: { r: move.from.r, c: 8 - move.from.c },
            to: { r: move.to.r, c: 8 - move.to.c }
        };
    }

    /**
     * Incrementally update hash after a move (XOR 自逆：再调用一次可还原).
     * movingPiece / capturedPiece 为搜索码。
     */
    updateHash(currentHash, move, movingPiece, capturedPiece) {
        let newHash = currentHash;
        const movingIdx = SEARCH_CODE_TO_ZOBRIST[movingPiece];
        newHash ^= this.hashTableFlat[(move.from.r * 9 + move.from.c) * 14 + movingIdx];
        newHash ^= this.hashTableFlat[(move.to.r * 9 + move.to.c) * 14 + movingIdx];
        if (capturedPiece) {
            newHash ^= this.hashTableFlat[(move.to.r * 9 + move.to.c) * 14 + SEARCH_CODE_TO_ZOBRIST[capturedPiece]];
        }
        return newHash;
    }
}


// --- Constants ---

// Initialize Opening Book. Move-table access stays injected so the book module
// does not depend on search internals.
const openingBook = new OpeningBook(
    new ZobristHasher(),
    (pieceType, colorIdx, fromSq) => pieceType === 'horse'
        ? HORSE_DEST[fromSq]
        : pieceType === 'elephant'
            ? ELEPHANT_DEST[colorIdx][fromSq]
            : ADVISOR_DEST[colorIdx][fromSq],
    12
);

// 收集全部将军者（最多 4 个）。车/将走第一子，炮走第二子，马走无腿，兵走邻格。
const collectCheckersFromState = (state, color, out) => {
    out.count = 0;
    const ownIsRed = color === SIDE_RED;
    const generalSq = ownIsRed ? state.redGeneralSq : state.blackGeneralSq;
    const squareCodes = state.squareCodes;
    const enemyIsRed = !ownIsRed;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];

    const rankKey = gc * RANK_OCC_COUNT + state.rowOccupancy[gr];
    const fileKey = gr * FILE_OCC_COUNT + state.colOccupancy[gc];
    let first = RANK_FIRST_LOW[rankKey];
    let second = RANK_SECOND_LOW[rankKey];
    if (first !== 255) {
        let pieceCode = squareCodes[gr * COLS + first];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) {
            addChecker(out, gr * COLS + first, CHECK_KIND_RAY);
        }
        if (second !== 255) {
            pieceCode = squareCodes[gr * COLS + second];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) {
                addChecker(out, gr * COLS + second, CHECK_KIND_CANNON, gr * COLS + first);
            }
        }
    }
    first = RANK_FIRST_HIGH[rankKey];
    second = RANK_SECOND_HIGH[rankKey];
    if (first !== 255) {
        let pieceCode = squareCodes[gr * COLS + first];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) {
            addChecker(out, gr * COLS + first, CHECK_KIND_RAY);
        }
        if (second !== 255) {
            pieceCode = squareCodes[gr * COLS + second];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) {
                addChecker(out, gr * COLS + second, CHECK_KIND_CANNON, gr * COLS + first);
            }
        }
    }
    first = FILE_FIRST_LOW[fileKey];
    second = FILE_SECOND_LOW[fileKey];
    if (first !== 255) {
        let pieceCode = squareCodes[first * COLS + gc];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) {
            addChecker(out, first * COLS + gc, CHECK_KIND_RAY);
        }
        if (second !== 255) {
            pieceCode = squareCodes[second * COLS + gc];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) {
                addChecker(out, second * COLS + gc, CHECK_KIND_CANNON, first * COLS + gc);
            }
        }
    }
    first = FILE_FIRST_HIGH[fileKey];
    second = FILE_SECOND_HIGH[fileKey];
    if (first !== 255) {
        let pieceCode = squareCodes[first * COLS + gc];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) {
            addChecker(out, first * COLS + gc, CHECK_KIND_RAY);
        }
        if (second !== 255) {
            pieceCode = squareCodes[second * COLS + gc];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) {
                addChecker(out, second * COLS + gc, CHECK_KIND_CANNON, first * COLS + gc);
            }
        }
    }

    const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
    for (let i = SEARCH_HORSE_CHECKER_OFF[generalSq], n = SEARCH_HORSE_CHECKER_OFF[generalSq + 1]; i < n; i++) {
        const entry = horseCheckerData[i];
        if (squareCodes[entry >>> 7] !== 0) continue;
        const horseSq = entry & 127;
        const pieceCode = squareCodes[horseSq];
        if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 3) {
            addChecker(out, horseSq, CHECK_KIND_HORSE, entry >>> 7);
        }
    }

    const enemyForward = enemyIsRed ? 1 : -1;
    const forwardR = gr - enemyForward;
    if (forwardR >= 0 && forwardR < ROWS) {
        const soldierSq = forwardR * 9 + gc;
        const pieceCode = squareCodes[soldierSq];
        if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) {
            addChecker(out, soldierSq, CHECK_KIND_SOLDIER);
        }
    }
    const crossedRiver = enemyIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver) {
        if (gc < COLS - 1) {
            const soldierSq = generalSq + 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) {
                addChecker(out, soldierSq, CHECK_KIND_SOLDIER);
            }
        }
        if (gc > 0) {
            const soldierSq = generalSq - 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) {
                addChecker(out, soldierSq, CHECK_KIND_SOLDIER);
            }
        }
    }

    return out;
};

// 占位表将军检测：occupancy 查车/将/炮，再查马和兵。白脸将算第一子为敌将。
const isKingInCheckFromState = (state, color) => {
    const ownIsRed = color === SIDE_RED;
    const generalSq = ownIsRed ? state.redGeneralSq : state.blackGeneralSq;
    const squareCodes = state.squareCodes;
    const enemyIsRed = !ownIsRed;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];

    const rankKey = gc * RANK_OCC_COUNT + state.rowOccupancy[gr];
    const fileKey = gr * FILE_OCC_COUNT + state.colOccupancy[gc];
    let first = RANK_FIRST_LOW[rankKey];
    if (first !== 255) {
        let pieceCode = squareCodes[gr * COLS + first];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) return true;
        const second = RANK_SECOND_LOW[rankKey];
        if (second !== 255) {
            pieceCode = squareCodes[gr * COLS + second];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) return true;
        }
    }
    first = RANK_FIRST_HIGH[rankKey];
    if (first !== 255) {
        let pieceCode = squareCodes[gr * COLS + first];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) return true;
        const second = RANK_SECOND_HIGH[rankKey];
        if (second !== 255) {
            pieceCode = squareCodes[gr * COLS + second];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) return true;
        }
    }
    first = FILE_FIRST_LOW[fileKey];
    if (first !== 255) {
        let pieceCode = squareCodes[first * COLS + gc];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) return true;
        const second = FILE_SECOND_LOW[fileKey];
        if (second !== 255) {
            pieceCode = squareCodes[second * COLS + gc];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) return true;
        }
    }
    first = FILE_FIRST_HIGH[fileKey];
    if (first !== 255) {
        let pieceCode = squareCodes[first * COLS + gc];
        if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) < 3) return true;
        const second = FILE_SECOND_HIGH[fileKey];
        if (second !== 255) {
            pieceCode = squareCodes[second * COLS + gc];
            if ((pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 6) return true;
        }
    }

    const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
    for (let i = SEARCH_HORSE_CHECKER_OFF[generalSq], n = SEARCH_HORSE_CHECKER_OFF[generalSq + 1]; i < n; i++) {
        const entry = horseCheckerData[i];
        if (squareCodes[entry >>> 7] !== 0) continue;
        const pieceCode = squareCodes[entry & 127];
        if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 3) return true;
    }

    const enemyForward = enemyIsRed ? 1 : -1;
    const forwardR = gr - enemyForward;
    if (forwardR >= 0 && forwardR < ROWS) {
        const pieceCode = squareCodes[forwardR * 9 + gc];
        if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) return true;
    }
    const crossedRiver = enemyIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver) {
        if (gc < COLS - 1) {
            const pieceCode = squareCodes[generalSq + 1];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) return true;
        }
        if (gc > 0) {
            const pieceCode = squareCodes[generalSq - 1];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) return true;
        }
    }

    return false;
};

// 已 make：增量判断本步是否将军。先按将线/马位腿/兵位快速否证。
const moveGivesCheck = (state, checkedColor, fromSq, toSq) => {
    const checkedIsRed = checkedColor === SIDE_RED;
    const generalSq = checkedColor === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq;
    // Capturing a general leaves a terminal child without that king.
    if (generalSq < 0) return true;
    // 起点、落点都不与对方将同线，也都不在马/兵打将的近身位：不可能将军。
    const relBase = generalSq * REL_SQUARES;
    if ((SEARCH_GENERAL_REL[relBase + fromSq] | SEARCH_GENERAL_REL[relBase + toSq]) === 0) {
        return false;
    }
    return moveTouchesLineOrUnblockedHorseCheck(
        state, !checkedIsRed, generalSq, fromSq, toSq
    ) || movedHorseOrSoldierChecksKing(state, !checkedIsRed, generalSq, toSq);
};


// 合法着法：伪合法 + 不送将/不飞将。返回落点格号（r * 9 + c），UI 再解码。
const getValidMovesFromSq = (fromSq, inCheck, checkInfo) => {
  const state = activeSearchPieceState;
  const pieceCode = state.squareCodes[fromSq];
  if (!pieceCode) return [];
  const side = pieceCode < 8 ? SIDE_RED : SIDE_BLACK;
  const encoded = scratchLegalEncoded;
  scratchMoveCount = 0;
  appendSearchPseudoMovesForPiece(encoded, fromSq, pieceCode, state, false);
  const count = scratchMoveCount;
  for (let i = 0; i < count; i++) encoded[i] &= MOVE_TO_MASK;
  return filterLegalMoves(fromSq, side, encoded, count, inCheck, checkInfo);
};



/** @returns {'early' | 'mid' | 'late'} */
const getGameStage = () => 'early';

// 实例化ZobristHasher
const zobristHasher = new ZobristHasher();
// 同一批 Zobrist 键按 (棋子码 << 7) | 格 重排：算子局面哈希时不用先查编码转换表再乘 14；
// 棋子码 0 的那一行全是 0，没有吃子时照样异或，省掉一个分支。
const ZOBRIST_BY_PIECE_SQUARE = new Int32Array(16 << 7);
for (let code = 1; code < 16; code++) {
    if (SEARCH_CODE_TO_ZOBRIST[code] < 0) continue;
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        ZOBRIST_BY_PIECE_SQUARE[(code << 7) | sq] =
            zobristHasher.hashTableFlat[sq * 14 + SEARCH_CODE_TO_ZOBRIST[code]];
    }
}


// bench / profile 用。对弈默认不采集。
let perfStats = {
    alphaBetaCalls: 0,
    legalMovesSearched: 0,
    lmrAttempts: 0,
    lmrReSearches: 0,
    pvsAttempts: 0,
    pvsReSearches: 0,
    nmpAttempts: 0,
    nmpCutoffs: 0,
    fastLeafEvalCount: 0,
    fastLeafEvalMs: 0,
    leafRelationsMs: 0,
    leafTacticalMs: 0,
    prepareCheckMs: 0,
    prepareMoveGenMs: 0,
    sortMovesCount: 0,
    sortMovesMs: 0,
    captureGenCount: 0,
    captureGenMs: 0,
    emitCapturesFromRelCount: 0,
    emitCapturesFromRelMs: 0,
    quiescenceCalls: 0,
    quiescenceCaptureMoves: 0,
    quiescenceDeltaPruned: 0,
    quiescenceDeltaLayers: 0,
    qsCaptureSortSkipped: 0,
    qsCaptureSortRan: 0,
    palaceMobilityAddsSaved: 0,
    safetyWordSkips: 0,
    safetyDestsSkipped: 0,
    staticEvalCacheHits: 0,
    staticEvalCacheMisses: 0,
    evaluateBoardMs: 0,
    prepareSearchInfoMs: 0,
    startTime: Date.now()
};

const resetPerfStats = () => {
    if (!collectSearchMetrics && !searchProfile) return;
    perfStats.alphaBetaCalls = 0;
    perfStats.legalMovesSearched = 0;
    perfStats.lmrAttempts = 0;
    perfStats.lmrReSearches = 0;
    perfStats.pvsAttempts = 0;
    perfStats.pvsReSearches = 0;
    perfStats.nmpAttempts = 0;
    perfStats.nmpCutoffs = 0;
    perfStats.fastLeafEvalCount = 0;
    perfStats.fastLeafEvalMs = 0;
    perfStats.leafRelationsMs = 0;
    perfStats.leafTacticalMs = 0;
    perfStats.prepareCheckMs = 0;
    perfStats.prepareMoveGenMs = 0;
    perfStats.sortMovesCount = 0;
    perfStats.sortMovesMs = 0;
    perfStats.captureGenCount = 0;
    perfStats.captureGenMs = 0;
    perfStats.emitCapturesFromRelCount = 0;
    perfStats.emitCapturesFromRelMs = 0;
    perfStats.quiescenceCalls = 0;
    perfStats.quiescenceCaptureMoves = 0;
    perfStats.quiescenceDeltaPruned = 0;
    perfStats.quiescenceDeltaLayers = 0;
    perfStats.qsCaptureSortSkipped = 0;
    perfStats.qsCaptureSortRan = 0;
    perfStats.palaceMobilityAddsSaved = 0;
    perfStats.safetyWordSkips = 0;
    perfStats.safetyDestsSkipped = 0;
    perfStats.staticEvalCacheHits = 0;
    perfStats.staticEvalCacheMisses = 0;
    perfStats.evaluateBoardMs = 0;
    perfStats.prepareSearchInfoMs = 0;
    perfStats.startTime = Date.now();
};

const snapshotPerfStats = () => {
    const elapsed = Date.now() - perfStats.startTime;
    const evalHits = perfStats.staticEvalCacheHits;
    const evalMisses = perfStats.staticEvalCacheMisses;
    return {
        elapsedMs: elapsed,
        profile: searchProfile,
        alphaBetaCalls: perfStats.alphaBetaCalls,
        legalMovesSearched: perfStats.legalMovesSearched,
        lmr: collectSearchMetrics ? {
            minDepth: searchLmrMinDepth,
            minMove: searchLmrMinMove,
            attempts: perfStats.lmrAttempts,
            reSearches: perfStats.lmrReSearches,
            reSearchRate: perfStats.lmrAttempts
                ? Number((perfStats.lmrReSearches / perfStats.lmrAttempts * 100).toFixed(2))
                : 0
        } : null,
        pvs: collectSearchMetrics ? {
            attempts: perfStats.pvsAttempts,
            reSearches: perfStats.pvsReSearches,
            reSearchRate: perfStats.pvsAttempts
                ? Number((perfStats.pvsReSearches / perfStats.pvsAttempts * 100).toFixed(2))
                : 0
        } : null,
        nmp: collectSearchMetrics ? {
            minDepth: searchNmpMinDepth,
            reduction: searchNmpReduction,
            attempts: perfStats.nmpAttempts,
            cutoffs: perfStats.nmpCutoffs,
            cutoffRate: perfStats.nmpAttempts
                ? Number((perfStats.nmpCutoffs / perfStats.nmpAttempts * 100).toFixed(2))
                : 0
        } : null,
        fastLeafEvalCount: perfStats.fastLeafEvalCount,
        fastLeafEvalMs: perfStats.fastLeafEvalMs,
        leafRelations: searchProfile ? {
            relationMs: perfStats.leafRelationsMs,
            tacticalMs: perfStats.leafTacticalMs
        } : null,
        prepareCheckMs: perfStats.prepareCheckMs,
        prepareMoveGenMs: perfStats.prepareMoveGenMs,
        sortMovesCount: perfStats.sortMovesCount,
        sortMovesMs: perfStats.sortMovesMs,
        captureGenCount: perfStats.captureGenCount,
        captureGenMs: perfStats.captureGenMs,
        emitCapturesFromRelCount: perfStats.emitCapturesFromRelCount,
        emitCapturesFromRelMs: perfStats.emitCapturesFromRelMs,
        quiescenceCalls: perfStats.quiescenceCalls,
        quiescenceCaptureMoves: perfStats.quiescenceCaptureMoves,
        quiescenceDeltaPruned: perfStats.quiescenceDeltaPruned,
        quiescenceDeltaLayers: perfStats.quiescenceDeltaLayers,
        workSaved: collectSearchMetrics ? {
            qsCaptureSortSkipped: perfStats.qsCaptureSortSkipped,
            qsCaptureSortRan: perfStats.qsCaptureSortRan,
            palaceMobilityAddsSaved: perfStats.palaceMobilityAddsSaved,
            safetyWordSkips: perfStats.safetyWordSkips,
            safetyDestsSkipped: perfStats.safetyDestsSkipped
        } : null,
        staticEvalCacheHits: evalHits,
        staticEvalCacheMisses: evalMisses,
        evalCacheSize: EVAL_CACHE_SIZE,
        evalCacheBytes: evalCacheKeys.byteLength +
            evalCacheValues.byteLength +
            evalCacheGenerations.byteLength,
        evaluateBoardMs: perfStats.evaluateBoardMs,
        prepareSearchInfoMs: perfStats.prepareSearchInfoMs,
        tt: transpositionTable.getStats()
    };
};

// 打印统计信息
const logPerfStats = (currentPlayer) => {
    const snap = snapshotPerfStats();
    console.log(`Search stats (${currentPlayer}): ${snap.elapsedMs}ms, nodes=${snap.alphaBetaCalls}, legal=${snap.legalMovesSearched}, leaves=${snap.fastLeafEvalCount}`);
    console.log(`TT: ${snap.tt.hits}/${snap.tt.misses} (${snap.tt.hitRate}%), stores=${snap.tt.stores}, size=${snap.tt.currentSize}`);
};

const transpositionTable = new TranspositionTable();

// 叶评估缓存（完整形势分）：定长直接映射，完整 key 校验避免槽位冲突误命中。
// generation 让每次搜索的 clear 保持 O(1)，也避免 Map 满载后的批量 delete。
// 吃子顺序已与是否命中无关，表的大小只影响速度：2^14..2^17 实测持平，再大会因 cache miss 变慢。
const EVAL_CACHE_SIZE = 1 << 16;
const EVAL_CACHE_MASK = EVAL_CACHE_SIZE - 1;
const evalCacheKeys = new Int32Array(EVAL_CACHE_SIZE);
const evalCacheValues = new Int32Array(EVAL_CACHE_SIZE);
const evalCacheGenerations = new Uint8Array(EVAL_CACHE_SIZE);
let evalCacheGeneration = 1;
const clearEvalCache = () => {
    evalCacheGeneration = (evalCacheGeneration + 1) & 0xff;
    if (evalCacheGeneration === 0) {
        evalCacheGeneration = 1;
        evalCacheGenerations.fill(0);
    }
};

// 剪枝开关：完整评估下若开局出废棋则先关，保棋力再重标定
const SEARCH_QUIESCENCE_DEPTH = 2;
const MAX_QUIESCENCE_PLY = 32;
const qsPathHashes = new Int32Array(MAX_QUIESCENCE_PLY);
const qsPathVerificationHashes = new Int32Array(MAX_QUIESCENCE_PLY);
const NULL_WINDOW = 1;
const SEARCH_INF = 0x3fffffff;
// LMR 减深：复刻 (log(d)*log(m)/ln2)|0，热路径不走 Math.log
const LMR_TABLE_DEPTH_MAX = 32;
const LMR_TABLE_MOVE_MAX = 64;
const LMR_TABLE_STRIDE = LMR_TABLE_MOVE_MAX + 1;
const LMR_REDUCTION = new Int8Array((LMR_TABLE_DEPTH_MAX + 1) * LMR_TABLE_STRIDE);
for (let depth = 1; depth <= LMR_TABLE_DEPTH_MAX; depth++) {
    for (let moveNo = 1; moveNo <= LMR_TABLE_MOVE_MAX; moveNo++) {
        LMR_REDUCTION[depth * LMR_TABLE_STRIDE + moveNo] =
            (Math.log(depth) * Math.log(moveNo) / Math.LN2) | 0;
    }
}
// True staged generation owns one move list per active alpha-beta stack level.
// Depth always decreases on recursion, including LMR/NMP probes, so siblings
// and re-searches can safely reuse the list after the previous call returns.
const playStagedMoveBuffers = [];

// 搜索启发：杀棋表 + 历史启发（每次 getBestMove 重置）
const killerMoves = [];
const HISTORY_TABLE_SIZE = REL_SQUARES << 7;
const historyTable = new Int32Array(HISTORY_TABLE_SIZE);

const resetSearchHeuristics = (maxDepth) => {
    const need = Math.max(2, (maxDepth | 0) + 2);
    fillCheckInfoPool(abCheckInfoPool, need);
    fillCheckInfoPool(qsCheckInfoPool, need);
    for (let i = killerMoves.length; i < need; i++) {
        killerMoves.push([null, null]);
    }
    for (let i = 0; i < need; i++) {
        killerMoves[i][0] = null;
        killerMoves[i][1] = null;
    }
    historyTable.fill(0);
};

const storeKillerMove = (depth, move) => {
    const slot = killerMoves[depth];
    if (slot[0] === move) return;
    slot[1] = slot[0];
    slot[0] = move;
};

const addHistoryScore = (move, depth) => {
    historyTable[move] += depth * depth;
};

const getHistoryScore = (move) => historyTable[move];

// 仅在仍有车、马或炮时允许空步，避开最容易出现 zugzwang 的低子力残局。
const hasNullMoveMaterial = (pieceState, color) => {
    const aliveMask = color === SIDE_RED
        ? pieceState.redAliveMask
        : pieceState.blackAliveMask;
    return (aliveMask & pieceState.nullMoveMaterialMask) !== 0;
};

// 走子后的子节点局面哈希（仅增量模式有意义；须在 make 前保存 movingPiece）
const childBoardHash = (boardHash, from, to, moverCode, capturedCode) => {
    const mover = moverCode << 7;
    return boardHash ^ ZOBRIST_BY_PIECE_SQUARE[mover | from] ^ ZOBRIST_BY_PIECE_SQUARE[mover | to] ^
        ZOBRIST_BY_PIECE_SQUARE[(capturedCode << 7) | to];
};

// 搜索叶：关系 + 威胁/SEE + 安全 + 汇总（要求 activeSearchPieceState 已绑定 board）
const evaluateLeaf = (pieceState) => {
    const __t0 = searchProfile ? performance.now() : 0;
    const stateCodes = pieceState.slotCodes;
    const materialValues = pieceState.materialValues;
    const squareCodes = pieceState.squareCodes;
    const aliveMask = (pieceState.redAliveMask | pieceState.blackAliveMask) >>> 0;

    searchLeafRelations(pieceState, aliveMask);

    const checkBonus = CHECK_BONUS;
    const attackBySlot = scratchLeafAttackBySlot;
    const guardBySlot = scratchLeafGuardBySlot;
    const leafPalaceAttack = scratchLeafPalaceAttack;
    const blackPalaceAttack = leafPalaceAttack[1];
    const redPalaceAttack = leafPalaceAttack[0];
    // 攻击方一定是目标的对方，净威胁按目标颜色记号即可，不必再去读攻击方的棋子码。
    let netThreat = 0;
    const threatStart = searchProfile ? performance.now() : 0;
    let attackedTargets = scratchLeafAttackedTargetMask >>> 0;
    while (attackedTargets !== 0) {
        const targetBit = attackedTargets & -attackedTargets;
        const targetSlot = 31 - Math.clz32(targetBit);
        attackedTargets ^= targetBit;
        const attackers = attackBySlot[targetSlot] >>> 0;
        const firstBit = attackers & -attackers;
        const targetCode = stateCodes[targetSlot];
        let threatValue = 0;
        if ((targetCode & 7) === 1) {
            threatValue = checkBonus;
        } else {
            const targetValue = materialValues[targetCode & 7];
            const guards = guardBySlot[targetSlot] >>> 0;
            if (guards === 0) {
                threatValue = targetValue;
            } else if (attackers === (firstBit >>> 0)) {
                const seeScore = targetValue -
                    materialValues[stateCodes[31 - Math.clz32(firstBit)] & 7];
                if (seeScore > 0) threatValue = seeScore >> 1;
            } else {
                const seeScore = calculateStaticExchangeScore(
                    targetValue, attackers, guards, stateCodes, materialValues
                );
                if (seeScore > 0) threatValue = seeScore >> 1;
            }
        }
        if (targetCode < 8) netThreat -= threatValue;
        else netThreat += threatValue;
    }
    if (searchProfile) perfStats.leafTacticalMs += performance.now() - threatStart;

    let redSafety = 0;
    let blackSafety = 0;
    const redGeneralSq = pieceState.redGeneralSq;
    // Search can inspect a terminal child immediately after a general capture.
    // Keep the guards here; unlike ordinary playable-state checks, these values
    // are intentionally allowed to be -1 by makeSearchMove.
    if (redGeneralSq >= 0) {
        const destStart = SEARCH_GENERAL_DEST_OFF[redGeneralSq];
        const destEnd = SEARCH_GENERAL_DEST_OFF[redGeneralSq + 1];
        // 红九宫：黑方 leaf u32；开局常为 0，可跳过空落点
        if (blackPalaceAttack === 0) {
            if (collectSearchMetrics) {
                perfStats.safetyWordSkips++;
                perfStats.safetyDestsSkipped += destEnd - destStart;
            }
        } else {
            for (let i = destStart; i < destEnd; i++) {
                const sq = SEARCH_GENERAL_DEST_DATA[i];
                if (squareCodes[sq] === 0 && (blackPalaceAttack & (1 << (sq & 31))) !== 0) {
                    redSafety -= 50;
                }
            }
        }
    }
    const blackGeneralSq = pieceState.blackGeneralSq;
    if (blackGeneralSq >= 0) {
        const blackDestBase = DEST_OFF_STRIDE + blackGeneralSq;
        const destStart = SEARCH_GENERAL_DEST_OFF[blackDestBase];
        const destEnd = SEARCH_GENERAL_DEST_OFF[blackDestBase + 1];
        // 黑九宫：红方 leaf u32
        if (redPalaceAttack === 0) {
            if (collectSearchMetrics) {
                perfStats.safetyWordSkips++;
                perfStats.safetyDestsSkipped += destEnd - destStart;
            }
        } else {
            for (let i = destStart; i < destEnd; i++) {
                const sq = SEARCH_GENERAL_DEST_DATA[i];
                if (squareCodes[sq] === 0 && (redPalaceAttack & (1 << (sq & 31))) !== 0) {
                    blackSafety -= 50;
                }
            }
        }
    }

    let netTotal;
    if (leafUnityWeights) {
        netTotal = pieceState.netMaterial + pieceState.netPosition +
            netThreat + (redSafety - blackSafety) +
            (scratchLeafTotals[2] - scratchLeafTotals[5]);
    } else {
        netTotal =
            pieceState.netMaterial * leafWMaterial +
            pieceState.netPosition * leafWPosition +
            netThreat * leafWThreat +
            (redSafety - blackSafety) * leafWSafety +
            (scratchLeafTotals[2] - scratchLeafTotals[5]) * leafWMobility;
    }

    if (searchProfile) {
        perfStats.fastLeafEvalCount++;
        perfStats.fastLeafEvalMs += performance.now() - __t0;
    } else if (collectSearchMetrics) {
        perfStats.fastLeafEvalCount++;
    }
    return activeSearchInitiator === SIDE_RED ? netTotal : -netTotal;
};

// 搜索用净分：完整形势评估（关系/威胁/安全/机动），仅跳过终局着法枚举；带 Zobrist 缓存
const staticSearchEval = (boardHash, state) => {
    const cacheKey = boardHash ^ zobristHasher.evalInitiatorKeys[activeSearchInitiator];
    const verificationKey = state.evalVerificationHash;
    const combinedKey = cacheKey ^ verificationKey;
    const cacheSlot = (cacheKey >>> 0) & EVAL_CACHE_MASK;
    if (evalCacheGenerations[cacheSlot] === evalCacheGeneration &&
        evalCacheKeys[cacheSlot] === combinedKey) {
        if (collectSearchMetrics) perfStats.staticEvalCacheHits++;
        leafRelationScratchFresh = false;
        return evalCacheValues[cacheSlot];
    }
    if (collectSearchMetrics) perfStats.staticEvalCacheMisses++;
    const net = evaluateLeaf(state);
    evalCacheGenerations[cacheSlot] = evalCacheGeneration;
    evalCacheKeys[cacheSlot] = combinedKey;
    evalCacheValues[cacheSlot] = net;
    return net;
};

// Generate captures for normal QS nodes, or every pseudo move when the side to
// move is in check and must search all evasions.
const quiescenceMoveBuffers = [];

const appendScoredQuiescenceCapture = (
    moves, fromSq, toSq, isRed, moverValue, pieceState
) => {
    const targetCode = pieceState.squareCodes[toSq];
    if (targetCode === 0 || (targetCode < 8) === isRed) return;
    captureSortScoreScratch[scratchMoveCount] =
        pieceState.materialValues[targetCode & 7] * 16 - moverValue;
    moves[scratchMoveCount++] = (fromSq << 7) | toSq;
};

const appendScoredQuiescenceShortCaptures = (
    moves, fromSq, pieceState, isRed, moverValue,
    destData, destStart, destEnd, blocked
) => {
    const squareCodes = pieceState.squareCodes;
    for (let i = destStart; i < destEnd; i++) {
        let toSq = destData[i];
        if (blocked) {
            if (squareCodes[toSq >>> 7] !== 0) continue;
            toSq &= MOVE_TO_MASK;
        }
        const targetCode = squareCodes[toSq];
        if (targetCode === 0 || (targetCode < 8) === isRed) continue;
        captureSortScoreScratch[scratchMoveCount] =
            pieceState.materialValues[targetCode & 7] * 16 - moverValue;
        moves[scratchMoveCount++] = (fromSq << 7) | toSq;
    }
};

const appendScoredQuiescenceHorseCaptures = (
    moves, fromSq, pieceState, isRed, moverValue
) => {
    const squareCodes = pieceState.squareCodes;
    const destData = SEARCH_HORSE_DEST_DATA;
    for (let i = SEARCH_HORSE_DEST_OFF[fromSq], n = SEARCH_HORSE_DEST_OFF[fromSq + 1]; i < n; i++) {
        const packed = destData[i];
        if (squareCodes[packed & 127] !== 0) continue;
        const d0 = (packed >>> 7) & 127;
        if (d0 !== HORSE_NO_DEST) {
            appendScoredQuiescenceCapture(moves, fromSq, d0, isRed, moverValue, pieceState);
        }
        const d1 = (packed >>> 14) & 127;
        if (d1 !== HORSE_NO_DEST) {
            appendScoredQuiescenceCapture(moves, fromSq, d1, isRed, moverValue, pieceState);
        }
    }
};

// 静搜专用吃子生成：只生成吃子，并在 push 时同步写同索引的 MVV-LVA 分数。
const appendScoredQuiescenceCapturesForPiece = (
    moves, fromSq, pieceCode, pieceState
) => {
    const isRed = pieceCode < 8;
    const colorIdx = isRed ? 0 : 1;
    const moverValue = pieceState.materialValues[pieceCode & 7];
    const pieceType = pieceCode & 7;
    let destBase;

    switch (pieceType) {
        case 1:
            destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendScoredQuiescenceShortCaptures(
                moves, fromSq, pieceState, isRed, moverValue,
                SEARCH_GENERAL_DEST_DATA,
                SEARCH_GENERAL_DEST_OFF[destBase], SEARCH_GENERAL_DEST_OFF[destBase + 1], false
            );
            break;
        case 5:
            destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendScoredQuiescenceShortCaptures(
                moves, fromSq, pieceState, isRed, moverValue,
                SEARCH_ADVISOR_DEST_DATA,
                SEARCH_ADVISOR_DEST_OFF[destBase], SEARCH_ADVISOR_DEST_OFF[destBase + 1], false
            );
            break;
        case 4:
            destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendScoredQuiescenceShortCaptures(
                moves, fromSq, pieceState, isRed, moverValue,
                SEARCH_ELEPHANT_DEST_DATA,
                SEARCH_ELEPHANT_DEST_OFF[destBase], SEARCH_ELEPHANT_DEST_OFF[destBase + 1], true
            );
            break;
        case 3:
            appendScoredQuiescenceHorseCaptures(
                moves, fromSq, pieceState, isRed, moverValue
            );
            break;
        case 7:
            destBase = colorIdx * DEST_OFF_STRIDE + fromSq;
            appendScoredQuiescenceShortCaptures(
                moves, fromSq, pieceState, isRed, moverValue,
                SEARCH_SOLDIER_DEST_DATA,
                SEARCH_SOLDIER_DEST_OFF[destBase], SEARCH_SOLDIER_DEST_OFF[destBase + 1], false
            );
            break;
        case 2: {
            const r = SQ_ROW[fromSq];
            const c = SQ_COL[fromSq];
            const rankKey = c * RANK_OCC_COUNT + pieceState.rowOccupancy[r];
            const fileKey = r * FILE_OCC_COUNT + pieceState.colOccupancy[c];
            let target = RANK_FIRST_HIGH[rankKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, r * COLS + target, isRed, moverValue, pieceState
                );
            }
            target = RANK_FIRST_LOW[rankKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, r * COLS + target, isRed, moverValue, pieceState
                );
            }
            target = FILE_FIRST_HIGH[fileKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, target * COLS + c, isRed, moverValue, pieceState
                );
            }
            target = FILE_FIRST_LOW[fileKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, target * COLS + c, isRed, moverValue, pieceState
                );
            }
            break;
        }
        case 6: {
            const r = SQ_ROW[fromSq];
            const c = SQ_COL[fromSq];
            const rankKey = c * RANK_OCC_COUNT + pieceState.rowOccupancy[r];
            const fileKey = r * FILE_OCC_COUNT + pieceState.colOccupancy[c];
            let target = RANK_SECOND_HIGH[rankKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, r * COLS + target, isRed, moverValue, pieceState
                );
            }
            target = RANK_SECOND_LOW[rankKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, r * COLS + target, isRed, moverValue, pieceState
                );
            }
            target = FILE_SECOND_HIGH[fileKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, target * COLS + c, isRed, moverValue, pieceState
                );
            }
            target = FILE_SECOND_LOW[fileKey];
            if (target !== 255) {
                appendScoredQuiescenceCapture(
                    moves, fromSq, target * COLS + c, isRed, moverValue, pieceState
                );
            }
            break;
        }
        default:
            break;
    }
};

const generateQuiescenceMoves = (currentPlayer, moves) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.captureGenCount++;
    const pieceState = activeSearchPieceState;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const isRed = currentPlayer === SIDE_RED;
    const n = collectOwnSlotsInScanOrder(pieceState, isRed);
    scratchMoveCount = 0;
    for (let i = 0; i < n; i++) {
        const slot = scratchOwnScanSlots[i];
        appendScoredQuiescenceCapturesForPiece(
            moves, slotToSquare[slot], slotCodes[slot], pieceState
        );
    }
    // 这条路径只在评估缓存命中、没有叶关系可用时走。把结果排成
    // emitCapturesFromLeafRelations 的产出顺序（被吃子槽位升序，再攻击子槽位升序），
    // 之后的稳定排序就给出同一个吃子顺序，搜索树不再取决于评估缓存是否命中。
    const count = scratchMoveCount;
    if (count > 1) {
        const squareToSlot = pieceState.squareToSlot;
        const keys = captureOrderKeyScratch;
        const scores = captureSortScoreScratch;
        for (let i = 0; i < count; i++) {
            const move = moves[i];
            keys[i] = (squareToSlot[move & MOVE_TO_MASK] << 5) | squareToSlot[move >>> 7];
        }
        for (let i = 1; i < count; i++) {
            const key = keys[i];
            if (keys[i - 1] < key) continue;
            const move = moves[i];
            const score = scores[i];
            let j = i - 1;
            while (j >= 0 && keys[j] > key) {
                keys[j + 1] = keys[j];
                moves[j + 1] = moves[j];
                scores[j + 1] = scores[j];
                j--;
            }
            keys[j + 1] = key;
            moves[j + 1] = move;
            scores[j + 1] = score;
        }
    }
    if (searchProfile) perfStats.captureGenMs += performance.now() - __t0;
    return count;
};

// 叶关系 attackBySlot 直接展开吃子；外层扫描顺序与 generateQuiescenceMoves 一致。
const emitCapturesFromLeafRelations = (moves, currentPlayer, pieceState) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.emitCapturesFromRelCount++;
    const enemyMask = currentPlayer === SIDE_RED ? pieceState.blackAliveMask : pieceState.redAliveMask;
    const slotToSquare = pieceState.slotToSquare;
    const slotCodes = pieceState.slotCodes;
    const materialValues = pieceState.materialValues;
    const attackBySlot = scratchLeafAttackBySlot;

    // Leaf attack masks contain only opponents of their target.
    let count = 0;
    let targetBits = scratchLeafAttackedTargetMask & enemyMask;
    while (targetBits !== 0) {
        const targetBit = targetBits & -targetBits;
        targetBits ^= targetBit;
        const targetSlot = 31 - Math.clz32(targetBit);
        // These values are shared by every attacker of this target. Keep the
        // inner loop focused on attacker-specific state and move emission.
        const toSq = slotToSquare[targetSlot];
        const victimScore = materialValues[slotCodes[targetSlot] & 7] * 16;
        let attackerMask = attackBySlot[targetSlot];
        while (attackerMask !== 0) {
            const attackerBit = attackerMask & -attackerMask;
            attackerMask ^= attackerBit;
            const attackerSlot = 31 - Math.clz32(attackerBit);
            const fromSq = slotToSquare[attackerSlot];
            const moverValue = materialValues[slotCodes[attackerSlot] & 7];
            captureSortScoreScratch[count] = victimScore - moverValue;
            moves[count++] = (fromSq << 7) | toSq;
        }
    }
    if (searchProfile) perfStats.emitCapturesFromRelMs += performance.now() - __t0;
    return count;
};

const quiescenceMateValue = (currentPlayer) =>
    currentPlayer === activeSearchInitiator ? -100000 : 100000;

// delta pruning 安全边界。被吃子价值加此边界仍达不到 alpha/beta 时跳过该捕获。
// 取一个兵/卒/炮/士的价值（200）——棋子价值表里最弱档，对应 chess 引擎常用的 1 兵边界。
const QUIESCENCE_DELTA_MARGIN = 200;

const maxQuiescenceVictimValue = (state, currentPlayer) => {
    if (!leafRelationScratchFresh) return state.materialValues[1];
    const enemyAliveMask = currentPlayer === SIDE_RED
        ? state.blackAliveMask
        : state.redAliveMask;
    let attacked = (scratchLeafAttackedTargetMask & enemyAliveMask) >>> 0;
    if (attacked === 0) return 0;
    const slotCodes = state.slotCodes;
    const materialValues = state.materialValues;
    let maxVictim = 0;
    while (attacked !== 0) {
        const bit = attacked & -attacked;
        attacked ^= bit;
        const code = slotCodes[31 - Math.clz32(bit)];
        const value = materialValues[code & 7];
        if (value > maxVictim) maxVictim = value;
    }
    return maxVictim;
};

// 静默搜索：stand-pat 用完整形势评估；仅对吃子延伸（QS≤3）
const sortCaptures = (captures, captureCount) => {
    if (captureCount <= 1) return;

    // Stable insertion ordering exactly matches the previous numeric comparator.
    for (let i = 1; i < captureCount; i++) {
        const move = captures[i];
        const score = captureSortScoreScratch[i];
        let j = i - 1;
        while (j >= 0 && captureSortScoreScratch[j] < score) {
            captures[j + 1] = captures[j];
            captureSortScoreScratch[j + 1] = captureSortScoreScratch[j];
            j--;
        }
        captures[j + 1] = move;
        captureSortScoreScratch[j + 1] = score;
    }
};

const quiescence = (
    alpha, beta, currentPlayer, qsDepth, boardHash, qsPly, knownInCheck
) => {
    const maximizing = currentPlayer === activeSearchInitiator;
    const state = activeSearchPieceState;
    if (searchProfile) perfStats.quiescenceCalls++;
    if (qsDepth <= 0) {
        // Only checked positions recurse past the capture horizon. Compare
        // ancestors two plies apart so the side to move also matches.
        if (qsPly >= MAX_QUIESCENCE_PLY) return 0;
        const verificationHash = state.evalVerificationHash;
        for (let ply = qsPly - 2; ply >= SEARCH_QUIESCENCE_DEPTH; ply -= 2) {
            if (qsPathHashes[ply] === boardHash &&
                qsPathVerificationHashes[ply] === verificationHash) {
                // The previous move gave check. Make the AI change its own
                // repeating check, and score an opponent's cycle as neutral.
                return maximizing ? 0 : quiescenceMateValue(activeSearchInitiator);
            }
        }
        qsPathHashes[qsPly] = boardHash;
        qsPathVerificationHashes[qsPly] = verificationHash;
    }
    let checkInfo = null;
    if (knownInCheck) {
        checkInfo = acquireCheckInfo(qsCheckInfoPool, qsPly);
        collectCheckersFromState(state, currentPlayer, checkInfo);
    }
    let standPat;
    if (!knownInCheck) {
        standPat = staticSearchEval(boardHash, state);
        if (maximizing) {
            if (standPat >= beta) return standPat;
            if (standPat > alpha) alpha = standPat;
        } else {
            if (standPat <= alpha) return standPat;
            if (standPat < beta) beta = standPat;
        }
        const maxVictim = maxQuiescenceVictimValue(state, currentPlayer);
        if (maximizing) {
            if (standPat + maxVictim + QUIESCENCE_DELTA_MARGIN < alpha) {
                if (collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                return standPat;
            }
        } else if (standPat - maxVictim - QUIESCENCE_DELTA_MARGIN > beta) {
            if (collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
            return standPat;
        }
    }

    let moves = quiescenceMoveBuffers[qsPly];
    if (!moves) {
        moves = createMoveList();
        quiescenceMoveBuffers[qsPly] = moves;
    }
    let moveCount;
    if (knownInCheck) {
        moveCount = generateCheckEvasions(moves, currentPlayer, state, checkInfo);
    } else if (leafRelationScratchFresh) {
        moveCount = emitCapturesFromLeafRelations(moves, currentPlayer, state);
    } else {
        moveCount = generateQuiescenceMoves(currentPlayer, moves);
    }
    if (searchProfile) perfStats.quiescenceCaptureMoves += moveCount;
    if (moveCount === 0) return knownInCheck
        ? quiescenceMateValue(currentPlayer)
        : standPat;

    if (knownInCheck) {
        sortSearchMoves(moves, moveCount, null, null, false);
    } else if (moveCount > 1) {
        sortCaptures(moves, moveCount);
        if (collectSearchMetrics) perfStats.qsCaptureSortRan++;
    } else if (collectSearchMetrics) {
        perfStats.qsCaptureSortSkipped++;
    }

    const nextPlayer = currentPlayer ^ 1;
    const checkedGeneralSq = knownInCheck
        ? (currentPlayer === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq)
        : -1;
    let bestEval = knownInCheck ? (maximizing ? -SEARCH_INF : SEARCH_INF) : standPat;
    let legalMovesFound = 0;
    for (let i = 0; i < moveCount; i++) {
        const move = moves[i];
        const toSq = move & MOVE_TO_MASK;
        const capturedCode = state.squareCodes[toSq];
        // delta pruning —— 仅吃子循环（!knownInCheck）剪枝。标准 alpha-based 公式：
        //   maximizing: standPat + capturedValue + margin < alpha ⇒ 无法提升 alpha
        //   minimizing: standPat - capturedValue - margin > beta  ⇒ 无法压低 beta
        // 注意：fail-soft quiescence 下不是严格 sound——被剪捕获可能改写 bestEval
        // （当 bestEval < alpha 时），导致根节点分数小幅偏差。需 SPRT 验证棋力。
        if (!knownInCheck) {
            const capturedValue = state.materialValues[capturedCode & 7];
            if (maximizing) {
                if (standPat + capturedValue + QUIESCENCE_DELTA_MARGIN < alpha) {
                    if (collectSearchMetrics) perfStats.quiescenceDeltaPruned++;
                    continue;
                }
            } else {
                if (standPat - capturedValue - QUIESCENCE_DELTA_MARGIN > beta) {
                    if (collectSearchMetrics) perfStats.quiescenceDeltaPruned++;
                    continue;
                }
            }
        }
        const fromSq = move >>> 7;
        const moverCode = state.squareCodes[fromSq];
        const knownChecksResolved = knownInCheck &&
            fromSq !== checkedGeneralSq &&
            (checkInfo.count === 1 || !isCannonScreenSquare(fromSq, checkInfo));
        makeTreeMove(state, fromSq, toSq, moverCode, capturedCode);
        const undoMoverSlot = scratchSearchUndoMoverSlot;
        const undoCapturedSlot = scratchSearchUndoCapturedSlot;
        const receivesCheck = knownChecksResolved
            ? moveReceivesCheckAfterKnownResolution(
                state, currentPlayer, fromSq, toSq
            )
            : moveReceivesCheck(
                state, currentPlayer, fromSq, toSq, knownInCheck, checkInfo
            );
        if (receivesCheck) {
            unmakeSearchMove(
                state, fromSq, toSq, undoMoverSlot, undoCapturedSlot,
                moverCode, capturedCode
            );
            continue;
        }
        if (leafPly >= 0) recordLegalTreeMove(fromSq, toSq);
        const nextHash = childBoardHash(
            boardHash, fromSq, toSq, moverCode, capturedCode
        );
        const childInCheck = moveGivesCheck(
            state, nextPlayer, fromSq, toSq
        );
        legalMovesFound++;
        if (collectSearchMetrics) perfStats.legalMovesSearched++;
        // 下一层已到静搜终点且未被将时，递归入口只会静态评估后返回。
        // 被将仍须递归搜索全部解将。
        const value = qsDepth <= 1 && !childInCheck
            ? staticSearchEval(nextHash, state)
            : quiescence(
                alpha, beta, nextPlayer, qsDepth - 1,
                nextHash, qsPly + 1, childInCheck
            );
        unmakeTreeMove(
            state, fromSq, toSq, undoMoverSlot, undoCapturedSlot,
            moverCode, capturedCode
        );

        if (maximizing) {
            if (value > bestEval) bestEval = value;
            if (value > alpha) alpha = value;
        } else {
            if (value < bestEval) bestEval = value;
            if (value < beta) beta = value;
        }
        if (beta <= alpha) break;
    }
    if (knownInCheck && legalMovesFound === 0) {
        return quiescenceMateValue(currentPlayer);
    }
    return bestEval;
};

const alphaBeta = (
    d, alpha, beta, currentPlayer, searchDepth, boardHash, allowNull, knownInCheck
) => {
    const maximizing = currentPlayer === activeSearchInitiator;
    const originalAlpha = alpha;
    const originalBeta = beta;

    if (collectSearchMetrics) perfStats.alphaBetaCalls++;

    const stagedPieceState = activeSearchPieceState;

    if (d === 0) {
        return quiescence(
            alpha, beta, currentPlayer, SEARCH_QUIESCENCE_DEPTH,
            boardHash, 0, knownInCheck
        );
    }

    const ttKey = (boardHash | 0) * 2 + currentPlayer;
    const ttBase = transpositionTable.retrieve(ttKey, stagedPieceState.evalVerificationHash);
    let ttMove = null;
    if (ttBase >= 0) {
        const ttData = transpositionTable.data;
        const ttWord0 = ttData[ttBase];
        const ttWord1 = ttData[ttBase + 1];
        ttMove = (ttWord1 >>> TT_W1_MOVE_SHIFT) || null;
        if ((ttWord0 >>> TT_W0_DEPTH_SHIFT) >= d) {
            const ttFlag = (ttWord0 >>> TT_W0_FLAG_SHIFT) & 3;
            const ttValue = (ttWord1 << 14) >> 14;
            if (ttFlag === TT_FLAG_EXACT) return ttValue;
            if (ttFlag === TT_FLAG_LOWER && ttValue >= beta) return ttValue;
            if (ttFlag === TT_FLAG_UPPER && ttValue <= alpha) return ttValue;
        }
    }

    const plyFromRoot = searchDepth - d;
    let checkInfo = null;
    const checkedGeneralSq = knownInCheck
        ? (currentPlayer === SIDE_RED
            ? stagedPieceState.redGeneralSq
            : stagedPieceState.blackGeneralSq)
        : -1;
    // TT 截断后才问是否被将。子节点带 knownInCheck；空步子节点为未将军。
    const checkStarted = searchProfile ? performance.now() : 0;
    if (knownInCheck) {
        checkInfo = acquireCheckInfo(abCheckInfoPool, plyFromRoot);
        collectCheckersFromState(stagedPieceState, currentPlayer, checkInfo);
    }
    if (searchProfile) perfStats.prepareCheckMs += performance.now() - checkStarted;

    let moves = playStagedMoveBuffers[plyFromRoot];
    if (!moves) {
        moves = createMoveList();
        playStagedMoveBuffers[plyFromRoot] = moves;
    }
    let moveCount = 0;
    if (knownInCheck) {
        const genStarted = searchProfile ? performance.now() : 0;
        moveCount = generateCheckEvasions(
            moves, currentPlayer, stagedPieceState, checkInfo
        );
        if (searchProfile) perfStats.prepareMoveGenMs += performance.now() - genStarted;
        if (moveCount === 0) {
            const isInitiatorWinner = currentPlayer !== activeSearchInitiator;
            return (isInitiatorWinner ? 100000 : -100000) +
                (isInitiatorWinner ? d : (searchDepth - d));
        }
    }

    const nextPlayer = currentPlayer ^ 1;

    // 非 PV 空窗节点采用空步裁剪。空步不改变棋盘与哈希，只切换行棋方。
        const canNmp = allowNull &&
        !knownInCheck &&
        d >= searchNmpMinDepth &&
        (beta - alpha) <= NULL_WINDOW &&
        Math.abs(alpha) < 90000 &&
        Math.abs(beta) < 90000 &&
        hasNullMoveMaterial(stagedPieceState, currentPlayer);
    if (canNmp) {
        const reduction = Math.min(searchNmpReduction, d - 1);
        const nullDepth = d - 1 - reduction;
        if (collectSearchMetrics) perfStats.nmpAttempts++;
        recordNullTreeMove();
        const nullValue = maximizing
            ? alphaBeta(
                nullDepth, beta - NULL_WINDOW, beta, nextPlayer,
                searchDepth, boardHash, false, false
            )
            : alphaBeta(
                nullDepth, alpha, alpha + NULL_WINDOW, nextPlayer,
                searchDepth, boardHash, false, false
            );
        leafPly--;
        if ((maximizing && nullValue >= beta) || (!maximizing && nullValue <= alpha)) {
            if (collectSearchMetrics) perfStats.nmpCutoffs++;
            return nullValue;
        }
    }

    const killersAtDepth = killerMoves[plyFromRoot];
    let nextTrueStagedStage = 0;
    if (!knownInCheck) {
        nextTrueStagedStage = advanceTrueStagedMoves(
            moves, 0, nextTrueStagedStage, currentPlayer, stagedPieceState,
            ttMove, killersAtDepth
        );
        moveCount = scratchMoveCount;
    } else {
        moves = sortSearchMoves(moves, moveCount, ttMove, killersAtDepth, knownInCheck);
    }

    let bestEval = maximizing ? -SEARCH_INF : SEARCH_INF;
    let bestMove = null;
    let legalMovesFound = 0;

    for (let moveIndex = 0; ; moveIndex++) {
        if (moveIndex >= moveCount) {
            if (knownInCheck) break;
            const before = moveCount;
            nextTrueStagedStage = advanceTrueStagedMoves(
                moves, before, nextTrueStagedStage, currentPlayer, stagedPieceState,
                ttMove, killersAtDepth
            );
            moveCount = scratchMoveCount;
            if (moveCount === before) break;
        }
        const move = moves[moveIndex];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = stagedPieceState.squareCodes[fromSq];
        const capturedCode = stagedPieceState.squareCodes[toSq];
        const isCapture = capturedCode !== 0;
        const knownChecksResolved = knownInCheck &&
            fromSq !== checkedGeneralSq &&
            (checkInfo.count === 1 || !isCannonScreenSquare(fromSq, checkInfo));
        makeTreeMove(stagedPieceState, fromSq, toSq, moverCode, capturedCode, d);
        const undoMoverSlot = scratchSearchUndoMoverSlot;
        const undoCapturedSlot = scratchSearchUndoCapturedSlot;
        const receivesCheck = knownChecksResolved
            ? moveReceivesCheckAfterKnownResolution(
                stagedPieceState, currentPlayer, fromSq, toSq
            )
            : moveReceivesCheck(
                stagedPieceState, currentPlayer, fromSq, toSq, knownInCheck, checkInfo
            );
        if (receivesCheck) {
            unmakeSearchMove(
                stagedPieceState, fromSq, toSq, undoMoverSlot, undoCapturedSlot,
                moverCode, capturedCode
            );
            continue;
        }
        if (leafPly >= 0) recordLegalTreeMove(fromSq, toSq);
        const nextHash = childBoardHash(
            boardHash, fromSq, toSq, moverCode, capturedCode
        );
        const childInCheck = moveGivesCheck(stagedPieceState, nextPlayer, fromSq, toSq);
        legalMovesFound++;
        if (collectSearchMetrics) perfStats.legalMovesSearched++;
        // LMR：未将军时，靠后的安静着先减深空窗；看起来能改进 α/β 再全深回搜
        const canLmr = !knownInCheck &&
            !isCapture &&
            d >= searchLmrMinDepth &&
            legalMovesFound >= searchLmrMinMove &&
            move !== ttMove &&
            move !== killersAtDepth[0] &&
            move !== killersAtDepth[1];

        // 树内 PVS：非首着且窗口够宽时先空窗；fail-high 再全窗回搜
        const pvsEligible = legalMovesFound > 1 && (beta - alpha) > NULL_WINDOW;

        let reducedDepth = d - 1;
        if (canLmr) {
            let reduction = (d <= LMR_TABLE_DEPTH_MAX && legalMovesFound <= LMR_TABLE_MOVE_MAX)
                ? LMR_REDUCTION[d * LMR_TABLE_STRIDE + legalMovesFound]
                : (Math.log(d) * Math.log(legalMovesFound) / Math.LN2) | 0;
            if (reduction < 1) reduction = 1;
            const maxReduction = Math.min(searchLmrMaxReduction, d - 2);
            if (reduction > maxReduction) reduction = maxReduction;
            reducedDepth = d - 1 - reduction;
            if (collectSearchMetrics) perfStats.lmrAttempts++;
        }

        let value;
        if (d === 1 && !canLmr) {
            // 子节点剩余深度为 0，alphaBeta 对它只做转发：这里直接进静搜，每个静搜根少一层调用。
            if (collectSearchMetrics) perfStats.alphaBetaCalls++;
            if (!pvsEligible) {
                value = quiescence(
                    alpha, beta, nextPlayer, SEARCH_QUIESCENCE_DEPTH, nextHash, 0, childInCheck
                );
            } else {
                if (collectSearchMetrics) perfStats.pvsAttempts++;
                value = quiescence(
                    maximizing ? alpha : beta - NULL_WINDOW, maximizing ? alpha + NULL_WINDOW : beta,
                    nextPlayer, SEARCH_QUIESCENCE_DEPTH, nextHash, 0, childInCheck
                );
                if (maximizing ? value > alpha : value < beta) {
                    if (collectSearchMetrics) {
                        perfStats.pvsReSearches++;
                        perfStats.alphaBetaCalls++;
                    }
                    value = quiescence(
                        alpha, beta, nextPlayer, SEARCH_QUIESCENCE_DEPTH, nextHash, 0, childInCheck
                    );
                }
            }
        } else if (!canLmr && !pvsEligible) {
            value = alphaBeta(
                d - 1, alpha, beta, nextPlayer,
                searchDepth, nextHash, true, childInCheck
            );
        } else {
            const nullAlpha = maximizing ? alpha : beta - NULL_WINDOW;
            const nullBeta = maximizing ? alpha + NULL_WINDOW : beta;
            if (canLmr) {
                value = alphaBeta(
                    reducedDepth, nullAlpha, nullBeta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck
                );
            } else {
                if (collectSearchMetrics) perfStats.pvsAttempts++;
                value = alphaBeta(
                    d - 1, nullAlpha, nullBeta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck
                );
            }
            const improves = maximizing ? value > alpha : value < beta;
            if (improves && canLmr) {
                if (collectSearchMetrics) perfStats.lmrReSearches++;
                if (pvsEligible) {
                    if (collectSearchMetrics) perfStats.pvsAttempts++;
                    value = alphaBeta(
                        d - 1, nullAlpha, nullBeta, nextPlayer,
                        searchDepth, nextHash, true, childInCheck
                    );
                    if (maximizing ? value > alpha : value < beta) {
                        if (collectSearchMetrics) perfStats.pvsReSearches++;
                        value = alphaBeta(
                            d - 1, alpha, beta, nextPlayer,
                            searchDepth, nextHash, true, childInCheck
                        );
                    }
                } else {
                    value = alphaBeta(
                        d - 1, alpha, beta, nextPlayer,
                        searchDepth, nextHash, true, childInCheck
                    );
                }
            } else if (improves) {
                if (collectSearchMetrics) perfStats.pvsReSearches++;
                value = alphaBeta(
                    d - 1, alpha, beta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck
                );
            }
        }
        unmakeTreeMove(
            stagedPieceState, fromSq, toSq, undoMoverSlot, undoCapturedSlot,
            moverCode, capturedCode
        );

        if (maximizing) {
            if (value > bestEval) {
                bestEval = value;
                bestMove = move;
            }
            alpha = Math.max(alpha, value);
        } else {
            if (value < bestEval) {
                bestEval = value;
                bestMove = move;
            }
            beta = Math.min(beta, value);
        }

        if (beta <= alpha) {
            if (!isCapture) {
                storeKillerMove(plyFromRoot, move);
                addHistoryScore(move, d);
            }
            break;
        }
    }

    if (legalMovesFound === 0) {
        const isInitiatorWinner = currentPlayer !== activeSearchInitiator;
        return (isInitiatorWinner ? 100000 : -100000) +
            (isInitiatorWinner ? d : (searchDepth - d));
    }

    let flag;
    if (bestEval <= originalAlpha) flag = TT_FLAG_UPPER;
    else if (bestEval >= originalBeta) flag = TT_FLAG_LOWER;
    else flag = TT_FLAG_EXACT;
    transpositionTable.store(ttKey, stagedPieceState.evalVerificationHash, d, bestEval, flag, bestMove);
    return bestEval;
};


// 从子节点沿 TT bestMove 追加 PV；直接复用根 PV 数组，并用追加段逆序还原走子。
const scratchPvUndo = [];
const appendPvFromTt = (sequence, turn, boardHash, maxPly) => {
  const state = activeSearchPieceState;
  const ttData = transpositionTable.data;
  const undo = scratchPvUndo;
  undo.length = 0;
  let currentTurn = turn;
  let hash = boardHash;
  const plyLimit = Math.max(0, maxPly | 0);
  for (let ply = 0; ply < plyLimit; ply++) {
    const ttBase = transpositionTable.retrieve(
      ((hash | 0) * 2 + currentTurn), state.evalVerificationHash
    );
    const move = ttBase >= 0 ? ttData[ttBase + 1] >>> TT_W1_MOVE_SHIFT : 0;
    if (!move) break;
    const from = move >>> 7;
    const to = move & MOVE_TO_MASK;
    const moverCode = state.squareCodes[from];
    const capturedCode = state.squareCodes[to];
    if (!moverCode || ((moverCode < 8) !== (currentTurn === SIDE_RED))) break;
    makeSearchMove(state, from, to, moverCode, capturedCode);
    const undoMoverSlot = scratchSearchUndoMoverSlot;
    const undoCapturedSlot = scratchSearchUndoCapturedSlot;
    if (moveReceivesCheck(state, currentTurn, from, to, true, null)) {
      unmakeSearchMove(
        state, from, to, undoMoverSlot, undoCapturedSlot,
        moverCode, capturedCode
      );
      break;
    }
    sequence.push(move);
    undo.push(
      from, to, undoMoverSlot, undoCapturedSlot, moverCode, capturedCode
    );
    hash = childBoardHash(hash, from, to, moverCode, capturedCode);
    currentTurn ^= 1;
  }
  for (let i = undo.length - 6; i >= 0; i -= 6) {
    unmakeSearchMove(
      state, undo[i], undo[i + 1], undo[i + 2], undo[i + 3], undo[i + 4], undo[i + 5]
    );
  }
};

const scratchRootCheckInfo = createCheckInfo();

const searchPlayRootMove = (scores, index, depth, alpha, side, hash, inCheck) => {
  const remaining = depth - 1;
  if (index === 0 || alpha === -SEARCH_INF) {
    scores[index] = alphaBeta(remaining, -SEARCH_INF, SEARCH_INF, side, depth, hash, true, inCheck);
    return Math.max(alpha, scores[index]);
  }
  const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, hash, true, inCheck);
  if (probe > alpha) {
    const score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, hash, true, inCheck);
    scores[index] = score;
    return Math.max(alpha, score);
  }
  // A fail-low gives an upper bound. Keep the previous iteration's ordering score.
  if (scores[index] > alpha) scores[index] = alpha - 1;
  return alpha;
};

const readExactRootScore = (ttKey, remaining, alpha) => {
  const base = transpositionTable.retrieve(ttKey, activeSearchPieceState.evalVerificationHash);
  if (base < 0) return null;
  const data = transpositionTable.data;
  const word0 = data[base];
  if (((word0 >>> TT_W0_FLAG_SHIFT) & 3) !== TT_FLAG_EXACT ||
      (word0 >>> TT_W0_DEPTH_SHIFT) < remaining) return null;
  const score = (data[base + 1] << 14) >> 14;
  return score <= alpha ? score : null;
};

const createAnalysisRootMoveSearcher = (sequences, exactRootLimit) => (
  scores, index, depth, alpha, side, hash, inCheck, move
) => {
  const remaining = depth - 1;
  if (index === 0 || alpha === -SEARCH_INF || (exactRootLimit > 0 && index >= exactRootLimit)) {
    alpha = searchPlayRootMove(scores, index, depth, alpha, side, hash, inCheck);
  } else {
    const ttKey = (hash | 0) * 2 + side;
    let score = readExactRootScore(ttKey, remaining, alpha);
    if (score == null) {
      const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, hash, true, inCheck);
      if (probe > alpha) {
        score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, hash, true, inCheck);
      } else {
        score = readExactRootScore(ttKey, remaining, alpha);
        if (score == null) {
          score = alphaBeta(remaining, -SEARCH_INF, alpha + NULL_WINDOW, side, depth, hash, true, inCheck);
          // Tight windows can disagree with the probe when NMP or TT cutoffs are involved.
          if (score > alpha) score = probe;
        }
      }
    }
    scores[index] = score;
    alpha = Math.max(alpha, score);
  }
  const sequence = [move];
  appendPvFromTt(sequence, side, hash, remaining);
  sequences.set(move, sequence);
  return alpha;
};

const sortAnalysisRootTies = (moves, scores, sequences) => {
  for (let i = 1; i < moves.length; i++) {
    const score = scores[i];
    if (score === 0 || score !== scores[i - 1]) continue;
    const move = moves[i];
    const length = sequences.get(move).length;
    let j = i - 1;
    while (j >= 0 && scores[j] === score) {
      const previousLength = sequences.get(moves[j]).length;
      if (score > 0 ? previousLength <= length : previousLength >= length) break;
      moves[j + 1] = moves[j];
      j--;
    }
    moves[j + 1] = move;
  }
};

const searchBestMove = (
  board,
  turn,
  depth,
  ply,
  excludedRootMoves,
  searchFinalRootMove,
  analysisSequences
) => {
  const excludedRootMoveSet = new Set();
  for (let i = 0; i < excludedRootMoves.length; i++) {
    const move = excludedRootMoves[i];
    if (move && move.from != null && move.to != null) {
      excludedRootMoveSet.add(encodeMove(move.from, move.to));
    }
  }

  const side = colorToSide(turn);
  const gameStage = getGameStage();
  activeSearchPieceState = loadSearchPieceState(retainedSearchPieceState, board, gameStage);
  const rootPieceState = activeSearchPieceState;
  const bookMove = openingBook.getBookMoveFromState(rootPieceState, ply);
  if (bookMove) {
    const fromSq = bookMove.from.r * 9 + bookMove.from.c;
    const toSq = bookMove.to.r * 9 + bookMove.to.c;
    const moverCode = rootPieceState.squareCodes[fromSq];
    const encodedBook = (fromSq << 7) | toSq;
    const generalSq = side === SIDE_RED ? rootPieceState.redGeneralSq : rootPieceState.blackGeneralSq;
    if (generalSq >= 0 && moverCode && ((moverCode < 8) === (side === SIDE_RED)) &&
        !excludedRootMoveSet.has(encodedBook)) {
      const inCheck = isKingInCheckFromState(rootPieceState, side);
      const checkInfo = inCheck
        ? collectCheckersFromState(rootPieceState, side, scratchRootCheckInfo)
        : null;
      const validDestinations = getValidMovesFromSq(fromSq, inCheck, checkInfo);
      if (validDestinations.includes(toSq)) {
        resetPerfStats();
        activeSearchPieceState = null;
        return {
          bestMove: encodedBook,
          bestMoveSequence: [],
          bestMoveScore: 0,
          allMovesWithScores: [],
          completedDepth: 0,
          fromBook: true,
          thinkingTime: 0
        };
      }
    }
  }

  // 根节点：迭代加深 + PVS；TT/killer/history 跨深度保留（仅开局清空一次）
  resetPerfStats();
  snapshotLeafWeights();
  const maxDepth = Math.max(1, depth | 0);
  const useSmallTt = maxDepth <= 10 && !analysisSequences;
  transpositionTable.resize(useSmallTt ? TT_SMALL_SIZE : TT_DEFAULT_SIZE);
  const startTime = Date.now();
  searchContext.reportSearchProgress({
    phase: 'root-eval',
    turn,
    maxDepth,
    completedDepth: -1,
    elapsedMs: 0
  });
  transpositionTable.resetStats();
  const ttReuseScope = searchContext.ttReuseScope == null
    ? null
    : [
        searchContext.ttReuseScope,
        turn,
        analysisSequences ? 'analysis' : 'play',
        gameStage,
        VALUE_WEIGHTS.material,
        VALUE_WEIGHTS.position,
        VALUE_WEIGHTS.threat,
        VALUE_WEIGHTS.safety,
        VALUE_WEIGHTS.mobility
      ].join(':');
  transpositionTable.beginSearch(
    true,
    searchContext.ttMaxAge,
    ttReuseScope,
    searchContext.ttSearchPly
  );
  clearEvalCache();
  activeSearchInitiator = side;
  resetSearchHeuristics(maxDepth);
  const rootInCheck = isKingInCheckFromState(rootPieceState, side);
  if (rootInCheck) collectCheckersFromState(rootPieceState, side, scratchRootCheckInfo);
  const rootCheckInfo = rootInCheck ? scratchRootCheckInfo : null;

  // 收集根节点走法（只做一次）：编码整数 + 平行分数
  const rootMoves = [];
  const rootScores = [];

  const wantRed = side === SIDE_RED;
  if (rootInCheck) {
    const evasionMoves = [];
    appendLegalEvasions(evasionMoves, side, rootPieceState, rootCheckInfo);
    for (let i = 0; i < evasionMoves.length; i++) {
      const encoded = evasionMoves[i];
      if (excludedRootMoveSet.has(encoded)) continue;
      rootMoves.push(encoded);
      rootScores.push(0);
    }
  } else {
    for (let scanRow = 0; scanRow < ROWS; scanRow++) {
      const r = side === SIDE_BLACK
        ? ROWS - 1 - scanRow
        : scanRow;
      for (let c = 0; c < COLS; c++) {
        const fromSq = r * 9 + c;
        const code = rootPieceState.squareCodes[fromSq];
        if (!code || (code < 8) !== wantRed) continue;
        const validDestinations = getValidMovesFromSq(
          fromSq, false, null
        );
        for (let di = 0; di < validDestinations.length; di++) {
          const encoded = (fromSq << 7) | validDestinations[di];
          if (excludedRootMoveSet.has(encoded)) continue;
          rootMoves.push(encoded);
          rootScores.push(0);
        }
      }
    }
  }

  if (rootMoves.length === 0) {
    activeSearchPieceState = null;
    return {
      bestMove: null,
      bestMoveSequence: [],
      bestMoveScore: 0,
      allMovesWithScores: [],
      completedDepth: 0,
      fromBook: false,
      thinkingTime: 0
    };
  }

  const emitSearchProgress = (info) => {
    searchContext.reportSearchProgress({
      turn,
      maxDepth,
      rootMoves: rootMoves.length,
      elapsedMs: Date.now() - startTime,
      ...info
    });
  };
  emitSearchProgress({ phase: 'start', completedDepth: 0 });

  const sortRootMovesByScore = () => {
    const n = rootMoves.length;
    for (let i = 1; i < n; i++) {
      const move = rootMoves[i];
      const score = rootScores[i];
      let j = i - 1;
      while (j >= 0) {
        if (rootScores[j] >= score) break;
        rootMoves[j + 1] = rootMoves[j];
        rootScores[j + 1] = rootScores[j];
        j--;
      }
      rootMoves[j + 1] = move;
      rootScores[j + 1] = score;
    }
  };

  const promoteRootMove = (preferred) => {
    if (!preferred) return;
    const idx = rootMoves.indexOf(preferred);
    if (idx <= 0) return;
    const move = rootMoves[idx];
    const score = rootScores[idx];
    for (let i = idx; i > 0; i--) {
      rootMoves[i] = rootMoves[i - 1];
      rootScores[i] = rootScores[i - 1];
    }
    rootMoves[0] = move;
    rootScores[0] = score;
  };

  const nextSide = side ^ 1;
  // 根局面哈希只算一次；增量模式整棵搜索树由此派生
  const rootHash = zobristHasher.hashFromSquareCodes(rootPieceState.squareCodes);
  const rootTTKey = (rootHash | 0) * 2 + side;
  const ttData = transpositionTable.data;

  let completedDepth = 0;

  // 整次搜索都走增量叶关系。根检查点（frame 0）只依赖根局面，各迭代深度共用一份；
  // 这些钩子由 runRootSearch 的 finally 统一还原。
  leafPly = 0;
  refreshLeafCheckpoint(rootPieceState, 0);
  makeTreeMove = makeIncrementalTreeMove;
  unmakeTreeMove = unmakeIncrementalTreeMove;
  searchLeafRelations = calculateIncrementalLeafRelations;

  const iterativeDepthLimit = Math.max(maxDepth, searchContext.iterativeDepthLimit | 0);
  for (let currentDepth = 1; currentDepth <= iterativeDepthLimit; currentDepth++) {
    // 浅层最佳着 + TT 着排到最前，供本层 PVS 第一着全窗使用
    const ttBase = transpositionTable.retrieve(rootTTKey, rootPieceState.evalVerificationHash);
    const ttMove = ttBase >= 0 ? (ttData[ttBase + 1] >>> TT_W1_MOVE_SHIFT) || null : null;
    const prevBest = rootMoves[0];
    sortRootSearchMoves(rootMoves, ttMove, rootInCheck, rootScores);
    // 上一层最佳着放第一，保证本层 PVS 首着全窗命中热路径
    promoteRootMove(prevBest);

    const searchRootMove = currentDepth === maxDepth ? searchFinalRootMove : searchPlayRootMove;
    let rootAlpha = -SEARCH_INF;

    for (let i = 0; i < rootMoves.length; i++) {
      const encodedRootMove = rootMoves[i];
      const rootFromSq = encodedRootMove >>> 7;
      const rootToSq = encodedRootMove & MOVE_TO_MASK;
      const moverCode = rootPieceState.squareCodes[rootFromSq];
      const capturedCode = rootPieceState.squareCodes[rootToSq];
      makeTreeMove(
        rootPieceState, rootFromSq, rootToSq,
        moverCode, capturedCode
      );
      if (leafPly >= 0) recordLegalTreeMove(rootFromSq, rootToSq);
      const rootUndoMoverSlot = scratchSearchUndoMoverSlot;
      const rootUndoCapturedSlot = scratchSearchUndoCapturedSlot;
      const childHash = childBoardHash(
        rootHash, rootFromSq, rootToSq, moverCode, capturedCode
      );
      const childInCheck = moveGivesCheck(
        rootPieceState, nextSide, rootFromSq, rootToSq
      );

      rootAlpha = searchRootMove(
        rootScores, i, currentDepth, rootAlpha, nextSide, childHash, childInCheck, encodedRootMove
      );

      unmakeTreeMove(
        rootPieceState, rootFromSq, rootToSq,
        rootUndoMoverSlot, rootUndoCapturedSlot, moverCode, capturedCode
      );
    }

    sortRootMovesByScore();
    if (analysisSequences && currentDepth === maxDepth) {
      sortAnalysisRootTies(rootMoves, rootScores, analysisSequences);
    }
    completedDepth = currentDepth;
    emitSearchProgress({
      phase: 'depth',
      completedDepth: currentDepth,
      bestMove: rootMoves[0] || null,
      score: rootMoves[0] != null ? rootScores[0] : 0
    });

    // 把本层最佳着写入 TT，供更深一层根排序
    transpositionTable.store(
      rootTTKey,
      rootPieceState.evalVerificationHash,
      currentDepth,
      rootScores[0],
      TT_FLAG_EXACT,
      rootMoves[0]
    );

    if (currentDepth >= maxDepth) break;

  }

  const bestMove = rootMoves.length ? rootMoves[0] : null;
  const bestMoveSequence = analysisSequences?.get(bestMove) ?? EMPTY_MOVE_SEQUENCE;
  const bestMoveScore = bestMove != null ? rootScores[0] : 0;

  const allMovesWithScores = rootMoves.map((move, index) => ({
    move,
    score: rootScores[index],
    moveSequence: analysisSequences?.get(move) ?? EMPTY_MOVE_SEQUENCE
  }));

  const result = {
    bestMove,
    bestMoveSequence,
    bestMoveScore,
    allMovesWithScores,
    completedDepth,
    fromBook: false,
    thinkingTime: Date.now() - startTime
  };
  activeSearchPieceState = null;
  return result;
};

const runRootSearch = (board, turn, depth, ply, excludedRootMoves, rootSearcher, sequences) => {
  try {
    return searchBestMove(board, turn, depth, ply, excludedRootMoves, rootSearcher, sequences);
  } finally {
    leafPly = -1;
    makeTreeMove = makeSearchMove;
    unmakeTreeMove = unmakeSearchMove;
    searchLeafRelations = calculatePackedSearchLeafRelations;
  }
};

const getPlayMove = (board, turn, depth = 10, ply = 0, excludedRootMoves = []) =>
  runRootSearch(board, turn, depth, ply, excludedRootMoves, searchPlayRootMove, null);

const getAnalysisMove = (board, turn, depth = 10, ply = 0, excludedRootMoves = []) => {
  const sequences = new Map();
  const searchRootMove = createAnalysisRootMoveSearcher(sequences, searchContext.exactRootLimit);
  return runRootSearch(board, turn, depth, ply, excludedRootMoves, searchRootMove, sequences);
};

const getBestMove = (board, turn, depth, ply, exactRootScores = false, excludedRootMoves) => {
  const search = exactRootScores ? getAnalysisMove : getPlayMove;
  return search(board, turn, depth, ply, excludedRootMoves);
};

export {
  ADVISOR_DEST,
  ELEPHANT_DEST,
  GENERAL_DEST,
  HORSE_DEST,
  ORTH_DIRS,
  SEARCH_POSITION_VALUES,
  SIDE_BLACK,
  SIDE_RED,
  SOLDIER_DEST,
  activePieceStateFor,
  activeSearchPieceState,
  calculateStaticExchangeScore,
  collectCheckersFromState,
  collectPinnedGuardSlots,
  colorToSide,
  getAnalysisMove,
  getBestMove,
  getGameStage,
  getPlayMove,
  getValidMovesFromSq,
  isKingInCheckFromState,
  logPerfStats,
  openingBook,
  perfStats,
  pinnedCanGuardSquare,
  runWithPieceState,
  scratchLegalCheckInfo,
  searchMaterialTable,
  sideToColor,
  snapshotPerfStats
};
