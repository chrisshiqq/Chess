/* eslint-disable no-restricted-globals */

import { COLS, REL_SQUARES, ROWS, SQ_COL, SQ_ROW } from './board.js';
import {
    ADVISOR_DEST,
    DEST_OFF_STRIDE,
    ELEPHANT_DEST,
    FILE_OCC_COUNT,
    FILE_ROOK_CONTROL,
    FILE_LINES,
    GENERAL_RANK_HIGH,
    GENERAL_RANK_LOW,
    GENERAL_FILE_HIGH,
    GENERAL_FILE_LOW,
    GENERAL_REL_LINE,
    GENERAL_REL_HORSE_LEG,
    HORSE_LEG_INDEX_SHIFT,
    GENERAL_REL_DIRECT,
    HORSE_DEST,
    LEAF_DEST,
    LEAF_FILE_PALACE,
    LEAF_HORSE_PAIRS,
    LEAF_OFF,
    LEAF_RANK_PALACE,
    LEAF_PIECE_SQUARE,
    RANK_OCC_COUNT,
    RANK_ROOK_CONTROL,
    RANK_LINES,
    SEARCH_GENERAL_DEST_DATA,
    SEARCH_GENERAL_DEST_OFF,
    SEARCH_GENERAL_REL,
    SEARCH_HORSE_CHECKER_DATA,
    SEARCH_HORSE_CHECKER_OFF,
    SEARCH_HORSE_LEG_BY_SOURCE,
    SEARCH_HORSES_BY_LEG,
    blockersOnRay,
    rayBlockers,
    rayDescriptor
} from './search-lookup.js';
import {
    LEAF_EMPTY_FRAME,
    LEAF_PLY_LIMIT,
    addLeafWatches,
    frameAttackedTargets,
    frameCaptureSources,
    frameMobility,
    framePalace,
    framePalaceSources,
    frameSources,
    frameWatches
} from './leaf-checkpoint.js';
import {
    SEARCH_CODE_TO_ZOBRIST,
    SEARCH_TYPE,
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
import { VALUE_WEIGHTS } from '../core/evaluation-config.js';
import { OpeningBook } from './opening-book.js';
import {
    TranspositionTable,
    TT_DEFAULT_SIZE,
    TT_FLAG_EXACT,
    TT_FLAG_LOWER,
    TT_FLAG_UPPER,
    TT_W0_FLAG_SHIFT,
    TT_W0_DEPTH_SHIFT,
    TT_W1_MOVE_SHIFT
} from './transposition-table.js';

const MOVE_TO_MASK = 0x7f;
const encodeMove = (from, to) => ((from.r * COLS + from.c) << 7) | (to.r * COLS + to.c);

// 将军：仅作小额先手加分，禁止按将/帅材料值(10000)计入威胁/SEE
const CHECK_BONUS = 50;
const CROSSED_SOLDIER_BONUS = 60;

// 威胁分的折扣，单位 1/8。受攻的子不等于丢子，双方都只按一半计。轮到走棋的一方
// 通常能走开最要紧的那个，再降到 1/8。对局验证比全额计分强得多。
const THREAT_WEIGHT = 4;
const THREAT_OWN_WORST_WEIGHT = 1;

// 行棋方：入口把 'red'/'black' 转成整数，热路径只比 0/1。
const SIDE_RED = 0;
const SIDE_BLACK = 1;
const colorToSide = (color) => (color === 'red' || color === SIDE_RED ? SIDE_RED : SIDE_BLACK);
const sideToColor = (side) => (side === SIDE_RED ? 'red' : 'black');

// Search leaves use numeric piece codes. Flatten position values once so the
// hot evaluator never has to dereference a piece object or a nested table.
const SEARCH_POSITION_VALUES = Array.from({ length: 16 }, () => new Int16Array(90));
(() => {
    const typeTables = [
        null, null,
        // chariot
        [[5,10,10,10,10,10,10,10,5],[10,15,20,20,20,20,20,15,10],[10,15,20,20,20,20,20,15,10],[10,15,20,20,20,20,20,15,10],[10,15,20,20,20,20,20,15,10],[10,12,15,15,15,15,15,12,10],[10,12,15,15,15,15,15,12,10],[5,10,8,10,5,10,8,10,5],[10,10,5,15,0,15,5,10,10],[0,5,10,5,5,5,10,5,0]],
        // horse
        [[0,-5,0,0,0,0,0,-5,0],[0,5,25,10,10,10,25,5,0],[5,5,20,25,25,25,20,5,5],[5,20,10,25,0,25,10,20,5],[0,5,15,20,20,20,15,5,0],[0,5,25,20,0,20,25,5,0],[0,5,10,15,15,15,10,5,0],[5,0,5,5,0,5,5,0,5],[0,0,0,5,-20,5,0,0,0],[0,0,0,5,0,5,0,0,0]],
        // elephant
        [[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,10,0,0,0,10,0,0],[0,0,0,0,0,0,0,0,0],[5,0,0,0,20,0,0,0,5],[0,0,0,0,0,0,0,0,0],[0,0,10,0,0,0,10,0,0]],
        // advisor
        [[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,5,0,5,0,0,0],[0,0,0,0,10,0,0,0,0],[0,0,0,10,0,10,0,0,0]],
        // cannon
        [[10,20,15,10,0,10,15,20,10],[0,5,5,10,10,10,5,5,0],[0,5,5,10,10,10,5,5,0],[5,5,15,5,25,5,15,5,5],[0,5,5,5,5,5,5,5,0],[0,15,5,5,10,5,5,15,0],[0,5,5,5,5,5,5,5,0],[10,10,15,20,30,20,15,10,10],[0,5,5,10,10,10,5,5,0],[0,0,0,0,0,0,0,0,0]],
        // soldier
        [[0,5,10,15,20,15,10,5,0],[5,15,20,25,25,25,20,15,5],[10,15,20,25,25,25,20,15,10],[10,15,25,30,30,30,25,15,10],[10,15,20,25,25,25,20,15,10],[5,0,5,0,5,0,5,0,5],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0]]
    ];
    for (let pieceCode = 1; pieceCode < 16; pieceCode++) {
        const table = typeTables[pieceCode & 7];
        if (!table) continue;
        const isRed = pieceCode < 8;
        const values = SEARCH_POSITION_VALUES[pieceCode];
        for (let sq = 0; sq < 90; sq++) {
            const r = (sq / 9) | 0;
            const advance = isRed ? r : 9 - r;
            // 子力表里兵过不过河都一样。过河且未到底线的兵能横走，在位置分里补上差价。
            const crossed = (pieceCode & 7) === 7 && advance >= 5 && advance < 9 ? CROSSED_SOLDIER_BONUS : 0;
            values[sq] = (table[isRed ? 9 - r : r][sq % 9] || 0) + crossed;
        }
    }
})();

// 每方用 32 位掩码记录打到对方九宫的空格，bit = sq & 31。
const scratchLeafPalaceAttack = new Int32Array(2);
// Packed destinations/rays and inlined relation writes for search leaves.
// 搜索期间维护紧凑棋子表，避免叶评估/着法准备反复扫描 10x9 对象棋盘。
// 仅基准诊断开启：额外 performance.now 会影响绝对耗时，正式对弈保持关闭。

// 关系 mask：最多 32 子（中国象棋满盘），bit i = piecesInfo[i]
let leafRelationScratchFresh = false;
// 关系位图用有符号 32 位字，与 JS 位运算一致。槽 31 占符号位，遍历只判断掩码是否为零。
const LEAF_NO_SLOT = 32;
const LEAF_SIDE_STRIDE = 34;
// 每个目标只存一个来源掩码，结算时按目标颜色区分攻守。空格 -1、无目标 32
// 写到两端的哨兵。有效区从第 2 项开始，以便用 8 字节视图成对清零。
const scratchSourceBuffer = new Int32Array(35);
const scratchLeafSources = scratchSourceBuffer.subarray(2, 34);
const scratchLeafRelationPairs = new Float64Array(scratchSourceBuffer.buffer, 8, 16);
// 每层先引用父层的检查点，需要重建时才写入帧号等于 leafPly 的自己那一帧。
// 祖先的帧不会被覆盖，回溯时只需退一层。
const LEAF_CHECKPOINT_MIN_DEPTH = 2;
const leafDirtySlots = new Int32Array(LEAF_PLY_LIMIT);
// 吃子时，落点换色但仍被占。目标槽及需转移的来源与完整脏掩码分开保存。
// 检查点和走法生成仍要看到所有受影响的来源。
const leafTransferSources = new Int32Array(LEAF_PLY_LIMIT);
const leafTransferTarget = new Uint8Array(LEAF_PLY_LIMIT);
// 每层保存检查点中尚存棋子的机动总数。红黑各用 16 位，无需在叶节点回扫被吃子。
const leafMobility = new Int32Array(LEAF_PLY_LIMIT);
// 一帧 32 个 Uint8 机动值，可按 8 个字复制，不创建临时视图。
const mobilityWords = new Int32Array(frameMobility.buffer);
const leafFrameAtPly = new Uint8Array(LEAF_PLY_LIMIT);
let scratchLeafPalaceSources = 0;
let leafPly = -1; // Active only during searches using incremental leaf relations.
const scratchPinRank = new Int8Array(32);
const scratchPinFile = new Int8Array(32);
const scratchPinOnlySq = new Int8Array(32);
const scratchLeafTotals = new Int32Array(6);
let scratchLeafAttackedTargetMask = 0;
// 最近一次未命中评估缓存的叶节点中，仍可沿用检查点关系的来源。仅在 leafRelationScratchFresh 时读取。
let scratchLeafKeep = 0;
const scratchOwnScanSlots = new Uint8Array(32);

let activeSearchPieceState = null;
let activeSearchInitiator = SIDE_RED;
let activeEvalKey = 0;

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

// 每组连续四项为校验哈希、带符号的位置分、主哈希和叶评估查表字，走子时共用下标。
const SEARCH_PIECE_SQUARE = new Int32Array(16 * REL_SQUARES * 4);
for (let code = 1; code < 16; code++) {
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const index = (code * REL_SQUARES + sq) * 4;
        SEARCH_PIECE_SQUARE[index + 3] = LEAF_PIECE_SQUARE[code * REL_SQUARES + sq];
        SEARCH_PIECE_SQUARE[index] = EVAL_VERIFY_HASH_BY_CODE[code][sq];
        SEARCH_PIECE_SQUARE[index + 1] = code < 8
            ? SEARCH_POSITION_VALUES[code][sq]
            : -SEARCH_POSITION_VALUES[code][sq];
    }
}

// 搜索和点棋共用这一份局面。对象和其中的数组从不替换，JSC 可以把它们的地址、长度当作常量，
// 热路径不必反复检查类型、加载指针。
const occupancy = new Uint16Array(ROWS + COLS);
const searchState = {
    board: null,
    // 行首或列首 + REL_SQUARES 均落到后半段，始终读到 LEAF_NO_SLOT。
    squareToSlot: new Int8Array(REL_SQUARES * 2),
    attackBits: new Int32Array(2 * LEAF_SIDE_STRIDE),
    // 将线没有阻挡时，行首或列首加 REL_SQUARES 指向固定为空的后半段。
    squareCodes: new Uint8Array(REL_SQUARES * 2),
    // 行、列共用一段占位表，将线可直接按预计算下标读取。
    occupancy,
    rowOccupancy: occupancy.subarray(0, ROWS),
    colOccupancy: occupancy.subarray(ROWS),
    slotCodes: new Uint8Array(32),
    slotMaterial: new Int16Array(32),
    signedMaterial: new Int16Array(32),
    // 红方视角的带符号威胁值：受攻的是红子为负，黑子为正。
    unguardedThreat: new Int16Array(32),
    singleThreat: new Int16Array(32 * 32),
    slotToSquare: new Uint8Array(32),
    // 各子在当前位置的叶评估查表字，随走子更新。叶评估每个局面平均重算 5 到 6 个子，不必每次反查。
    slotWord: new Int32Array(32),
    // 每种棋子的槽位在一次搜索中固定。吃子、撤销只翻转 alive 中的一位。
    typeSlots: new Int32Array(8),
    redSlots: 0,
    alive: 0,
    nullMoveMaterialMask: 0,
    sliderMask: 0,
    generalSlotMask: 0,
    materialValues: new Int16Array(8),
    netMaterial: 0,
    netPosition: 0,
    redGeneralSq: -1,
    blackGeneralSq: -1,
    evalVerificationHash: 0,
    slotCount: 0
};

const loadSearchPieceState = (board, gameStage = 'mid') => {
    const state = searchState;
    const squareToSlot = state.squareToSlot;
    const squareCodes = state.squareCodes;
    const rowOccupancy = state.rowOccupancy;
    const colOccupancy = state.colOccupancy;
    const slotCodes = state.slotCodes;
    const typeSlots = state.typeSlots;
    const slotMaterial = state.slotMaterial;
    const slotToSquare = state.slotToSquare;
    const materialValues = searchMaterialTable(gameStage);
    squareToSlot.fill(-1, 0, REL_SQUARES);
    squareToSlot.fill(LEAF_NO_SLOT, REL_SQUARES);
    state.attackBits.fill(0);
    squareCodes.fill(0);
    state.occupancy.fill(0);
    slotCodes.fill(0);
    typeSlots.fill(0);
    slotMaterial.fill(0);
    slotToSquare.fill(0);
    state.materialValues.set(materialValues);
    let slotCount = 0;
    let netMaterial = 0;
    let netPosition = 0;
    let redGeneralSq = -1;
    let blackGeneralSq = -1;
    let evalVerificationHash = 0;
    let redSlots = 0;
    let alive = 0;
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const code = cellToSearchCode(board[r][c]);
            if (!code) continue;
            const sq = r * 9 + c;
            const slot = slotCount++;
            const pieceType = code & 7;
            const slotBit = 1 << slot;
            alive |= slotBit;
            typeSlots[pieceType] |= slotBit;
            slotCodes[slot] = code;
            const side = code >>> 3;
            // 仅敌方目标需要参与攻击结算，空格和哨兵对应零。
            state.attackBits[1 + (side ^ 1) * LEAF_SIDE_STRIDE + slot] = slotBit;
            slotToSquare[slot] = sq;
            state.slotWord[slot] = LEAF_PIECE_SQUARE[code * REL_SQUARES + sq];
            squareToSlot[sq] = slot;
            squareCodes[sq] = code;
            rowOccupancy[r] |= 1 << c;
            colOccupancy[c] |= 1 << r;
            evalVerificationHash ^= EVAL_VERIFY_HASH_BY_CODE[code][sq];
            const materialValue = materialValues[pieceType];
            // 槽位的颜色、兵种、子力在一次搜索里不变：这里存好，热路径按槽位直接取。
            slotMaterial[slot] = materialValue;
            state.signedMaterial[slot] = code < 8 ? materialValue : -materialValue;
            state.unguardedThreat[slot] = code < 8 ? -materialValue : materialValue;
            const positionValue = SEARCH_POSITION_VALUES[code][sq];
            if (code < 8) {
                if (pieceType === 1) redGeneralSq = sq;
                redSlots |= slotBit;
                netMaterial += materialValue;
                netPosition += positionValue;
            } else {
                if (pieceType === 1) blackGeneralSq = sq;
                netMaterial -= materialValue;
                netPosition -= positionValue;
            }
        }
    }
    state.board = board;
    state.redSlots = redSlots;
    state.alive = alive;
    state.sliderMask = typeSlots[SEARCH_TYPE.chariot] | typeSlots[SEARCH_TYPE.cannon];
    state.nullMoveMaterialMask = state.sliderMask | typeSlots[SEARCH_TYPE.horse];
    state.generalSlotMask = typeSlots[SEARCH_TYPE.general];
    state.netMaterial = netMaterial;
    state.netPosition = netPosition;
    state.redGeneralSq = redGeneralSq;
    state.blackGeneralSq = blackGeneralSq;
    state.evalVerificationHash = evalVerificationHash;
    state.slotCount = slotCount;
    return state;
};

// 槽位的兵种在搜索中固定。仅在根局面预计算，点棋与合法性探测无需填表。
const prepareLeafThreats = () => {
    const state = searchState;
    const { slotCount, slotCodes, slotMaterial } = state;
    // 单攻且有守时，交换收益只由目标和攻击者的固定子力决定。
    for (let target = 0; target < slotCount; target++) {
        const sign = slotCodes[target] < 8 ? -1 : 1;
        for (let attacker = 0; attacker < slotCount; attacker++) {
            const gain = slotMaterial[target] - slotMaterial[attacker];
            state.singleThreat[(target << 5) | attacker] = gain > 0 ? sign * (gain >> 1) : 0;
        }
    }
};

const activePieceStateFor = (board) => {
    const state = activeSearchPieceState;
    return state && state.board === board ? state : null;
};

// 点棋/根着法/终局判定：无绑定时直接载入。已绑定其它局面时先保存，结束后原样写回。
const runWithPieceState = (board, fn) => {
    if (activePieceStateFor(board)) return fn();
    const previous = activeSearchPieceState;
    const saved = previous && Object.entries(previous).map(([key, value]) =>
        [key, ArrayBuffer.isView(value) ? value.slice() : value]);
    activeSearchPieceState = loadSearchPieceState(board, 'mid');
    const result = fn();
    if (saved) {
        for (const [key, value] of saved) {
            if (ArrayBuffer.isView(value)) searchState[key].set(value);
            else searchState[key] = value;
        }
    }
    activeSearchPieceState = previous;
    return result;
};

// 主搜和静搜在确认走子合法后读取本步的哈希增量，递归前就保存子局面的完整哈希。
let moveHashDelta = 0;

// 每格用低两组 4 位存行列号，第 8、18 位起分别是行、列占位表中需翻转的位。
const SQUARE_OCCUPANCY = Int32Array.from(SQ_ROW, (r, sq) =>
    r | (SQ_COL[sq] << 4) | ((1 << SQ_COL[sq]) << 8) | ((1 << r) << 18));

// 返回被吃子槽号（空着为 -1）。走子槽号在撤销时直接从落点取。
const makeSearchMove = (fromSq, toSq, moverCode, capturedCode) => {
    const state = searchState;
    const src = SQUARE_OCCUPANCY[fromSq];
    const moverSlot = state.squareToSlot[fromSq];
    const capturedSlot = state.squareToSlot[toSq];
    state.rowOccupancy[src & 15] ^= (src >>> 8) & 511;
    state.colOccupancy[(src >>> 4) & 15] ^= src >>> 18;
    const moverBase = moverCode * REL_SQUARES;
    const moverFrom = (moverBase + fromSq) * 4;
    const moverTo = (moverBase + toSq) * 4;
    let hashDelta = SEARCH_PIECE_SQUARE[moverFrom + 2] ^ SEARCH_PIECE_SQUARE[moverTo + 2];
    state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[moverFrom] ^ SEARCH_PIECE_SQUARE[moverTo];
    state.netPosition += SEARCH_PIECE_SQUARE[moverTo + 1] - SEARCH_PIECE_SQUARE[moverFrom + 1];
    if (capturedSlot >= 0) {
        state.alive ^= 1 << capturedSlot;
        const capturedAt = (capturedCode * REL_SQUARES + toSq) * 4;
        hashDelta ^= SEARCH_PIECE_SQUARE[capturedAt + 2];
        state.evalVerificationHash ^= SEARCH_PIECE_SQUARE[capturedAt];
        state.netPosition -= SEARCH_PIECE_SQUARE[capturedAt + 1];
        state.netMaterial -= state.signedMaterial[capturedSlot];
        if ((capturedCode & 7) === 1) {
            if (capturedCode < 8) state.redGeneralSq = -1;
            else state.blackGeneralSq = -1;
        }
    } else {
        const dst = SQUARE_OCCUPANCY[toSq];
        state.rowOccupancy[dst & 15] ^= (dst >>> 8) & 511;
        state.colOccupancy[(dst >>> 4) & 15] ^= dst >>> 18;
    }
    state.slotToSquare[moverSlot] = toSq;
    state.slotWord[moverSlot] = SEARCH_PIECE_SQUARE[moverTo + 3];
    state.squareToSlot[fromSq] = -1;
    state.squareToSlot[toSq] = moverSlot;
    state.squareCodes[fromSq] = 0;
    state.squareCodes[toSq] = moverCode;
    if ((moverCode & 7) === 1) {
        if (moverCode < 8) state.redGeneralSq = toSq;
        else state.blackGeneralSq = toSq;
    }
    moveHashDelta = hashDelta;
    return capturedSlot;
};

const unmakeSearchMove = (
    fromSq, toSq, capturedSlot, moverCode, capturedCode, parentVerifyHash, parentPosition
) => {
    const state = searchState;
    const moverSlot = state.squareToSlot[toSq];
    const src = SQUARE_OCCUPANCY[fromSq];
    state.rowOccupancy[src & 15] ^= (src >>> 8) & 511;
    state.colOccupancy[(src >>> 4) & 15] ^= src >>> 18;
    // 同一父局面的各着法共用原校验哈希和位置分，撤销时不再反查棋子位置表。
    state.evalVerificationHash = parentVerifyHash;
    state.netPosition = parentPosition;
    if (capturedSlot >= 0) {
        state.alive ^= 1 << capturedSlot;
        state.netMaterial += state.signedMaterial[capturedSlot];
        if ((capturedCode & 7) === 1) {
            if (capturedCode < 8) state.redGeneralSq = toSq;
            else state.blackGeneralSq = toSq;
        }
    } else {
        const dst = SQUARE_OCCUPANCY[toSq];
        state.rowOccupancy[dst & 15] ^= (dst >>> 8) & 511;
        state.colOccupancy[(dst >>> 4) & 15] ^= dst >>> 18;
    }
    state.squareToSlot[toSq] = capturedSlot;
    state.squareCodes[toSq] = capturedCode;
    state.slotToSquare[moverSlot] = fromSq;
    state.slotWord[moverSlot] = SEARCH_PIECE_SQUARE[(moverCode * REL_SQUARES + fromSq) * 4 + 3];
    state.squareToSlot[fromSq] = moverSlot;
    state.squareCodes[fromSq] = moverCode;
    if ((moverCode & 7) === 1) {
        if (moverCode < 8) state.redGeneralSq = fromSq;
        else state.blackGeneralSq = fromSq;
    }
};

// 起点和落点可以同时改变炮架。同一方向合并后，只查走子后的第一、第二个阻挡。
const touchedLineChecksKing = (attackerIsRed, generalSq, lines) => {
    const state = searchState;
    const codes = state.squareCodes;
    const enemyGeneral = attackerIsRed ? 1 : 9;
    do {
        const pair = rayBlockers(state.occupancy, generalSq, lines);
        const first = codes[pair & 255];
        // 同色的将帅和车编码相邻。
        if (((first - enemyGeneral) >>> 0) <= 1 ||
            codes[pair >>> 8] === enemyGeneral + 5) return true;
        lines &= lines - 1;
    } while (lines);
    return false;
};

const unblockedHorseChecksKing = (squareCodes, attackerIsRed, generalSq, fromRel) => {
    const horses = SEARCH_HORSES_BY_LEG[generalSq * 4 + (fromRel >>> HORSE_LEG_INDEX_SHIFT)];
    const horseCode = attackerIsRed ? 3 : 11;
    return squareCodes[horses & 127] === horseCode || squareCodes[horses >>> 7] === horseCode;
};

const movedHorseOrSoldierChecksKing = (squareCodes, attackerIsRed, generalSq, toSq, toKey, moverCode) => {
    const pieceType = moverCode & 7;
    if (pieceType === 3) {
        const leg = SEARCH_HORSE_LEG_BY_SOURCE[toKey];
        return leg >= 0 && squareCodes[leg] === 0;
    }
    if (pieceType !== 7) return false;
    const gr = SQ_ROW[generalSq];
    const distance = generalSq - toSq;
    if (distance === (attackerIsRed ? COLS : -COLS)) return true;
    return (attackerIsRed ? gr >= 5 : gr <= 4) && SQ_ROW[toSq] === gr && Math.abs(distance) === 1;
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

// 未被将时传这一份空记录，而不是 null。JSC 会把循环内的对象检查提到循环外，遇到 null 就得作废重编。
const NO_CHECK_INFO = createCheckInfo();

const addChecker = (out, sq, kind, leg) => {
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
const allEvasionSources = new Int32Array(REL_SQUARES).fill(-1);
const evasionResolveMask = new Uint8Array(REL_SQUARES);
const evasionResolveScratch = new Uint8Array(REL_SQUARES);
const ALL_SQUARES = new Uint8Array(REL_SQUARES).fill(1);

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

const recordKingScan = (generalMove) => {
    perfStats.kingSafetyFullChecks++;
    if (generalMove) perfStats.kingSafetyFullReasons.generalMove++;
    else perfStats.kingSafetyFullReasons.inCheck++;
};

const recordExposedLines = (affected, evasion) => {
    if (!affected) {
        perfStats.kingSafetyFastSkips++;
        return;
    }
    perfStats.kingSafetyFullChecks++;
    if (evasion) perfStats.kingSafetyFullReasons.evasionDiscover++;
    else perfStats.kingSafetyFullReasons.lineOrHorse++;
};

// 走子后是否使己方将不安全。调用前须已 makeSearchMove。
const moveReceivesCheck = (color, fromSq, toSq, wasInCheck, checkInfo, capturedCode, openLines = GENERAL_REL_LINE) => {
    const state = searchState;
    const generalSq = color === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq;
    if (generalSq === toSq || (wasInCheck && checkInfo.count === 0)) {
        if (collectSearchMetrics) recordKingScan(generalSq === toSq);
        return isKingInCheckAtSquare(color, generalSq);
    }
    if (wasInCheck && !moveResolvesKnownChecks(fromSq, toSq, generalSq, checkInfo)) {
        if (collectSearchMetrics) {
            perfStats.kingSafetyFastSkips++;
            perfStats.kingSafetyFullReasons.evasionReject++;
        }
        return true;
    }
    return moveExposesCheck(color, generalSq, fromSq, toSq, !wasInCheck && capturedCode !== 0, wasInCheck, openLines);
};

// 己方非将帅走子后，只可能新增直线攻击或腾腿马将。
const moveExposesCheck = (color, generalSq, fromSq, toSq, capture, evasion, openLines) => {
    const state = searchState;
    const base = generalSq * REL_SQUARES;
    const fromRel = SEARCH_GENERAL_REL[base + fromSq];
    // 吃子后落点仍被占，且换成己方子。原本安全的将只需检查起点腾出的射线和马腿。
    const affected = (fromRel & (openLines | GENERAL_REL_HORSE_LEG)) |
        (capture ? 0 : SEARCH_GENERAL_REL[base + toSq] & openLines);
    if (collectSearchMetrics) recordExposedLines(affected, evasion);
    if (!affected) return false;
    const lines = affected & GENERAL_REL_LINE;
    const attackerIsRed = color !== SIDE_RED;
    return (lines !== 0 && touchedLineChecksKing(attackerIsRed, generalSq, lines)) ||
        ((fromRel & GENERAL_REL_HORSE_LEG) !== 0 &&
            unblockedHorseChecksKing(state.squareCodes, attackerIsRed, generalSq, fromRel));
};

// generateCheckEvasions 已确认该非将帅着法能解除所有已知将军；这里只检查走子后新暴露的攻击。
const moveReceivesCheckAfterKnownResolution = (color, fromSq, toSq) => {
    const state = searchState;
    const generalSq = color === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq;
    return moveExposesCheck(color, generalSq, fromSq, toSq, false, true, GENERAL_REL_LINE);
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
    const state = searchState;
    const moverCode = state.squareCodes[fromSq];
    const parentVerifyHash = state.evalVerificationHash;
    const parentPosition = state.netPosition;
    for (let i = 0; i < destCount; i++) {
        const toSq = destSquares[i];
        const capturedCode = state.squareCodes[toSq];
        const undoCapturedSlot = makeSearchMove(fromSq, toSq, moverCode, capturedCode);
        const illegal = moveReceivesCheck(
            color, fromSq, toSq, wasInCheck, checkInfo ?? NO_CHECK_INFO, 0
        );
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot,
            moverCode, capturedCode, parentVerifyHash, parentPosition
        );
        if (!illegal) validMoves.push(toSq);
    }
    return validMoves;
};

const sortMovePriorityScratch = new Int8Array(MOVE_LIST_CAPACITY);
// 分数 = 历史分（本身就存在 Int32Array 里）加上至多十几万的吃子/杀手加分，Int32 放得下。
const sortMoveScoreScratch = new Int32Array(MOVE_LIST_CAPACITY);
const captureSortScoreScratch = new Int32Array(MOVE_LIST_CAPACITY);

// 未将军：吃子(MVV-LVA, pri=2)、killer quiet(pri=2)、history。被将：吃子(pri=2)、走将(pri=3)。
// 同一 priority 组内按 score 降序；killer 加分(8000/7000)远大于吃子(MVV-LVA 最大~1440)，
// 所以无论 inCheck 值如何，killer 稳定排在吃子前。
// 注意 quiescence 被将场景（不传杀手着）传 inCheck=false — 让 history score 能影响走将排序。
const fillSearchMoveSortKeys = (moves, moveCount, ttMove, killer0, killer1, inCheck) => {
    const pieceState = searchState;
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
        } else if (inCheck && !hasTarget && (squareCodes[fromSq] & 7) === 1) {
            // 走将解将
            priority = 3;
            score = materialValues[squareCodes[fromSq] & 7];
        } else if (hasTarget) {
            // 吃子统一 pri=2，和 killer 同组；killer 加分(8000/7000)远大于吃子(MVV-LVA 最大~1440)，稳定排在吃子前
            priority = 2;
            score = materialValues[targetCode & 7] * 16 -
                materialValues[squareCodes[fromSq] & 7];
        }

        if (priority >= 0) {
            if (!hasTarget && move === killer0) {
                priority = 2;
                score += 8000;
            } else if (!hasTarget && move === killer1) {
                priority = 2;
                score += 7000;
            }
            score += getHistoryScore(move);
        }

        sortMovePriorityScratch[index] = priority;
        sortMoveScoreScratch[index] = score;
    }
};

const sortSearchMoves = (moves, moveCount, ttMove, killer0, killer1, inCheck) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.sortMovesCount++;
    if (moveCount > 1) fillSearchMoveSortKeys(moves, moveCount, ttMove, killer0, killer1, inCheck);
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
};

// 根节点专用：着法与 rootScores / rootSeqs 同步重排。
const sortRootSearchMoves = (moves, ttMove, inCheck, scores) => {
    const moveCount = moves.length;
    // 根着法是普通数组。先抄进 Int32Array 再算键，避免树内共用的打分函数见到两种数组。
    scratchLegalEncoded.set(moves);
    fillSearchMoveSortKeys(scratchLegalEncoded, moveCount, ttMove, 0, 0, inCheck);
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

// 垫将：离开钉线会发现对方将。线外失去保护；钉线上仍可反吃。
// 车/将面对面：整条横/竖线；炮隔两子：只能保那门炮；马腿：只能保那匹马。
// 按将与保护子的位置查钉子。低 3 位是方向；高位是同线两者之间的格，或共用这条马腿的两个马位。
const PIN_GUARD_GEOMETRY = new Int32Array(REL_SQUARES * REL_SQUARES);
const PIN_RANK_HIGH = 1, PIN_RANK_LOW = 2, PIN_FILE_HIGH = 3, PIN_FILE_LOW = 4;
const PIN_HORSE = 5;
for (let king = 0; king < REL_SQUARES; king++) {
    const base = king * REL_SQUARES, r = SQ_ROW[king], c = SQ_COL[king];
    for (let guard = 0; guard < REL_SQUARES; guard++) {
        if (guard === king) continue;
        const gr = SQ_ROW[guard], gc = SQ_COL[guard];
        if (gr !== r && gc !== c) continue;
        const rank = gr === r;
        const kingAxis = rank ? c : r;
        const guardAxis = rank ? gc : gr;
        const between = (1 << Math.max(kingAxis, guardAxis)) - (2 << Math.min(kingAxis, guardAxis));
        const high = guardAxis > kingAxis;
        const dir = rank
            ? (high ? PIN_RANK_HIGH : PIN_RANK_LOW)
            : (high ? PIN_FILE_HIGH : PIN_FILE_LOW);
        PIN_GUARD_GEOMETRY[base + guard] = (between << 3) | dir;
    }
    for (let i = SEARCH_HORSE_CHECKER_OFF[king], n = SEARCH_HORSE_CHECKER_OFF[king + 1]; i < n; i++) {
        const entry = SEARCH_HORSE_CHECKER_DATA[i];
        const legIndex = base + (entry >>> 7);
        const horse = entry & 127;
        const previous = PIN_GUARD_GEOMETRY[legIndex];
        const firstHorse = previous ? (previous >>> 3) & 127 : horse;
        PIN_GUARD_GEOMETRY[legIndex] = PIN_HORSE | (firstHorse << 3) | (horse << 10);
    }
}

// 同线时，从保护子向外（背离将）的射线描述。
const PIN_GUARD_RAY = Int32Array.from(PIN_GUARD_GEOMETRY, (geometry, index) => {
    const dir = geometry & 7;
    // 不对齐时为零，查表得到两个空阻挡。马的牵制另记 -1。
    return dir === PIN_HORSE ? -1 : dir ? rayDescriptor(index % REL_SQUARES, 1 << (dir - 1)) : 0;
});
// 能构成直线牵制的外侧子：第一子是车、炮、将，或第二子是炮（下标加 16）。红子记 1，黑子记 2。
const LINE_PINNER = new Uint8Array(32);
for (const color of [0, 8]) {
    for (const type of [1, 2, 6]) LINE_PINNER[color + type] = color ? 2 : 1;
    LINE_PINNER[16 + color + 6] = color ? 2 : 1;
}

// 各兵种走到落点后能直接产生将军的关系。
const MOVER_CHECK_REL = Uint8Array.from({ length: 16 }, (_, code) =>
    LINE_PINNER[code] ? GENERAL_REL_LINE : (code & 3) === 3 ? GENERAL_REL_DIRECT : 0);

// 只检查一个存活的非将帅守子。若被牵制，记录它仍能保护的方向或格子。
const isPinnedGuard = (slot) => {
    if (collectSearchMetrics) perfStats.pinChecks++;
    const state = searchState;
    const squareCodes = state.squareCodes;
    const ownRed = (state.redSlots & (1 << slot)) !== 0;
    const king = ownRed ? state.redGeneralSq : state.blackGeneralSq;
    if (king < 0) return false;
    const sq = state.slotToSquare[slot];
    const index = king * REL_SQUARES + sq;
    const ray = PIN_GUARD_RAY[index];
    const enemyGeneral = ownRed ? 9 : 1;
    const enemyCannon = enemyGeneral + 5;
    let onlySq = -1, rank = -1, file = -1;
    if (ray < 0) {
        const geometry = PIN_GUARD_GEOMETRY[index];
        const firstHorse = (geometry >>> 3) & 127;
        const secondHorse = geometry >>> 10;
        const horseCode = enemyGeneral + 2;
        if (squareCodes[firstHorse] === horseCode) {
            onlySq = secondHorse !== firstHorse && squareCodes[secondHorse] === horseCode ? -2 : firstHorse;
        } else if (squareCodes[secondHorse] === horseCode) {
            onlySq = secondHorse;
        } else return false;
    } else {
        // 外侧通常没有能牵制的敌子，先排除这种情况，再看将与保护子之间。
        const occ = state.occupancy[ray & 31];
        const pair = blockersOnRay(ray, occ);
        const first = pair & 255;
        const second = pair >>> 8;
        const pinners = LINE_PINNER[squareCodes[first]] | LINE_PINNER[16 + squareCodes[second]];
        if ((pinners & (ownRed ? 2 : 1)) === 0) return false;
        const geometry = PIN_GUARD_GEOMETRY[index];
        const between = occ & (geometry >>> 3);
        if ((between & (between - 1)) !== 0) return false;
        // 将与保护子之间已有一子时，外侧第一子必须是敌炮。中间为空时还可能被车或将钉住。
        if (between) {
            if (squareCodes[first] !== enemyCannon) return false;
            onlySq = first;
        } else {
            const firstCode = squareCodes[first];
            if (firstCode === enemyGeneral || firstCode === enemyGeneral + 1) {
                if ((geometry & 7) <= PIN_RANK_LOW) rank = SQ_ROW[sq];
                else file = SQ_COL[sq];
            }
            if (squareCodes[second] === enemyCannon) onlySq = second;
            else if (rank < 0 && file < 0) return false;
        }
    }
    scratchPinRank[slot] = rank;
    scratchPinFile[slot] = file;
    scratchPinOnlySq[slot] = onlySq;
    return true;
};

const collectPinnedGuardSlots = (interest = 0xffffffff) => {
    const state = searchState;
    let guards = interest & state.alive & ~state.generalSlotMask;
    let pins = 0;
    while (guards) {
        const slot = 31 - Math.clz32(guards);
        const bit = 1 << slot;
        guards ^= bit;
        if (isPinnedGuard(slot)) pins |= bit;
    }
    return pins >>> 0;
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

// 安静着需要扫描己方棋子。按原行列顺序遍历占位格，避免每步维护两份分色行表。
// 占位格必为活子。对方棋子不推进写指针，下一项会覆盖它。
const collectOwnSlotsInScanOrder = (isRed) => {
    const state = searchState;
    const own = isRed ? state.redSlots : ~state.redSlots;
    let n = 0;
    for (let i = 0; i < ROWS; i++) {
        const r = isRed ? i : ROWS - 1 - i;
        let bits = state.rowOccupancy[r];
        while (bits) {
            const bit = bits & -bits;
            bits ^= bit;
            const slot = state.squareToSlot[r * COLS + 31 - Math.clz32(bit)];
            scratchOwnScanSlots[n] = slot;
            n += (own >>> slot) & 1;
        }
    }
    return n;
};

// 点棋和应将需要同时生成空着、吃子，车炮按每个方向先空着后吃子的顺序。
const appendSearchPseudoMovesForPiece = (moves, from, code, targetMask) => {
    const state = searchState;
    const codes = state.squareCodes;
    const isRed = code < 8;
    const prefix = from << 7;
    let end = scratchMoveCount;
    if ((code & 3) === 2) { // 车、炮
        const r = SQ_ROW[from], c = SQ_COL[from];
        const cannon = (code >>> 2) & 1;
        const rowBits = state.rowOccupancy[r], colBits = state.colOccupancy[c];
        const rank = RANK_LINES[(c + cannon * COLS) * RANK_OCC_COUNT + rowBits];
        const file = FILE_LINES[(r + cannon * ROWS) * FILE_OCC_COUNT + colBits];
        const rankMask = RANK_ROOK_CONTROL[c * RANK_OCC_COUNT + rowBits];
        const fileMask = FILE_ROOK_CONTROL[r * FILE_OCC_COUNT + colBits];
        const rowBase = r * COLS;
        // targetMask 只有 0 和 1，不在其中的落点会被下一条覆盖。
        for (let j = c + 1; rankMask & (1 << j); j++) { moves[end] = prefix | (rowBase + j); end += targetMask[rowBase + j]; }
        let to = rowBase + (rank & 127);
        if (to < REL_SQUARES && targetMask[to] && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let j = c - 1; rankMask & (1 << j); j--) { moves[end] = prefix | (rowBase + j); end += targetMask[rowBase + j]; }
        to = rowBase + ((rank >>> 7) & 127);
        if (to < REL_SQUARES && targetMask[to] && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let sq = from + COLS, j = r + 1; fileMask & (1 << j); j++, sq += COLS) { moves[end] = prefix | sq; end += targetMask[sq]; }
        to = c + (file & 127);
        if (to < REL_SQUARES && targetMask[to] && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let sq = from - COLS, j = r - 1; fileMask & (1 << j); j--, sq -= COLS) { moves[end] = prefix | sq; end += targetMask[sq]; }
        to = c + ((file >>> 7) & 127);
        if (to < REL_SQUARES && targetMask[to] && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        scratchMoveCount = end;
        return;
    }
    const key = code * REL_SQUARES + from;
    for (let i = LEAF_OFF[key], n = LEAF_OFF[key + 1]; i < n; i++) {
        const packed = LEAF_DEST[i], to = packed & 127;
        if (!targetMask[to] || codes[(packed >>> 7) & 127]) continue;
        if (!codes[to] || (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
    }
    scratchMoveCount = end;
};

// TT 和杀手着的单步验证。车炮复用牵制表中的两格间掩码，其余棋子与生成器共用短步表。
const isSearchPseudoLegal = (fromSq, toSq, pieceCode) => {
    const pieceState = searchState;
    const codes = pieceState.squareCodes;
    const target = codes[toSq];
    if (target !== 0 && (target < 8) === (pieceCode < 8)) return false;
    const type = pieceCode & 7;
    if (type === 2 || type === 6) {
        const geometry = PIN_GUARD_GEOMETRY[fromSq * REL_SQUARES + toSq];
        const dir = geometry & 7;
        if (!dir || dir === PIN_HORSE) return false;
        const occ = dir <= PIN_RANK_LOW
            ? pieceState.rowOccupancy[SQ_ROW[fromSq]]
            : pieceState.colOccupancy[SQ_COL[fromSq]];
        const between = occ & (geometry >>> 3);
        // 炮吃子恰好需要一个炮架，其他情况均不能有阻挡。
        if (type === 6 && target) return between !== 0 && (between & (between - 1)) === 0;
        return between === 0;
    }

    const key = pieceCode * REL_SQUARES + fromSq;
    for (let i = LEAF_OFF[key], n = LEAF_OFF[key + 1]; i < n; i++) {
        const packed = LEAF_DEST[i];
        if ((packed & 127) === toSq) return codes[(packed >>> 7) & 127] === 0;
    }
    return false;
};

// 若棋子及其依赖格均未变，能到达的格子一定在检查点的 watches 中。
// 标出吃将军子、垫子、堵马腿的落点时，同时收集这些格的候选来源。
const markCheckerResolveSquares = (generalSq, checkerSq, kind, legSq, mask, watches, base) => {
    const state = searchState;
    mask[checkerSq] = 1;
    let sources = watches[base + checkerSq];
    if (kind === CHECK_KIND_HORSE) {
        mask[legSq] = 1;
        return sources | watches[base + legSq];
    }
    if (kind === CHECK_KIND_SOLDIER) return sources;

    const step = SQ_ROW[generalSq] === SQ_ROW[checkerSq] ? 1 : COLS;
    const lo = Math.min(generalSq, checkerSq);
    const hi = Math.max(generalSq, checkerSq);
    for (let sq = lo + step; sq < hi; sq += step) {
        if (state.squareCodes[sq]) continue;
        mask[sq] = 1;
        sources |= watches[base + sq];
    }
    return sources;
};

const fillResolveSquares = (generalSq, checkInfo, mask) => {
    mask.fill(0);
    if (checkInfo.count <= 0) return 0;
    // 根节点生成或超过检查点栈时，没有可用的依赖信息，保留全部来源。
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const watches = tracked ? frameWatches : allEvasionSources;
    const base = tracked ? leafFrameAtPly[leafPly] * REL_SQUARES : 0;
    let sources = markCheckerResolveSquares(
        generalSq, checkInfo.sq[0], checkInfo.kind[0], checkInfo.leg[0], mask, watches, base
    );
    for (let i = 1; i < checkInfo.count; i++) {
        evasionResolveScratch.fill(0);
        sources &= markCheckerResolveSquares(
            generalSq, checkInfo.sq[i], checkInfo.kind[i], checkInfo.leg[i], evasionResolveScratch, watches, base
        );
        for (let sq = 0; sq < REL_SQUARES; sq++) mask[sq] &= evasionResolveScratch[sq];
    }
    // 脏子的可达格可能已变化，必须全保留。多重将军仍按落点交集过滤。
    return tracked ? sources | leafDirtySlots[leafPly] : sources;
};

const isCannonScreenSquare = (sq, checkInfo) => {
    for (let i = 0; i < checkInfo.count; i++) {
        if (checkInfo.kind[i] === CHECK_KIND_CANNON && checkInfo.leg[i] === sq) return true;
    }
    return false;
};

// 与全盘子扫描同一顺序生成应将，保证合法着相对顺序不变。
const generateCheckEvasions = (moves, currentPlayer, checkInfo) => {
    const pieceState = searchState;
    const isRed = currentPlayer === SIDE_RED;
    const generalSq = isRed ? pieceState.redGeneralSq : pieceState.blackGeneralSq;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const sources = fillResolveSquares(generalSq, checkInfo, evasionResolveMask);
    // 走将和移开炮架不受上述落点限制，留给试走后的合法性检查。
    let unrestricted = generalSq < 0 ? 0 : 1 << pieceState.squareToSlot[generalSq];
    for (let i = 0; i < checkInfo.count; i++) {
        if (checkInfo.kind[i] === CHECK_KIND_CANNON) {
            unrestricted |= 1 << pieceState.squareToSlot[checkInfo.leg[i]];
        }
    }
    const own = isRed ? pieceState.redSlots : ~pieceState.redSlots;
    const candidates = (sources | unrestricted) & pieceState.alive & own;
    const n = collectSlotsInScanOrder(isRed, candidates);
    scratchMoveCount = 0;
    for (let i = 0; i < n; i++) {
        const slot = candidateSlots[i];
        const mask = (unrestricted & (1 << slot)) ? ALL_SQUARES : evasionResolveMask;
        appendSearchPseudoMovesForPiece(moves, slotToSquare[slot], slotCodes[slot], mask);
    }
    return scratchMoveCount;
};

const appendLegalEvasions = (out, color, checkInfo) => {
    const pieceState = searchState;
    const encoded = scratchLegalEncoded;
    const parentVerifyHash = pieceState.evalVerificationHash;
    const parentPosition = pieceState.netPosition;
    const count = generateCheckEvasions(encoded, color, checkInfo);
    for (let i = 0; i < count; i++) {
        const move = encoded[i];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = pieceState.squareCodes[fromSq];
        const capturedCode = pieceState.squareCodes[toSq];
        const undoCapturedSlot = makeSearchMove(fromSq, toSq, moverCode, capturedCode);
        const unsafe = moveReceivesCheck(
            color, fromSq, toSq, true, checkInfo, 0
        );
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot,
            moverCode, capturedCode, parentVerifyHash, parentPosition
        );
        if (!unsafe) out.push(move);
    }
};

const matchesStagedPrefix = (moves, start, move) =>
    (start > 0 && moves[0] === move) ||
    (start > 1 && moves[1] === move) ||
    (start > 2 && moves[2] === move);

// 检查点上有吃子的棋子和之后变脏的棋子，才可能在当前局面吃子。
const captureSourceMask = (isRed) => {
    const state = searchState;
    const alive = state.alive & (isRed ? state.redSlots : ~state.redSlots);
    if (leafPly < 0 || leafPly >= LEAF_PLY_LIMIT) return alive;
    return alive & (leafDirtySlots[leafPly] | frameCaptureSources[leafFrameAtPly[leafPly]]);
};

const candidateSlots = new Uint8Array(32);
const candidateKeys = new Uint8Array(32);
const blackScanOrder = Uint8Array.from(SQ_ROW, (r, sq) => (ROWS - 1 - r) * COLS + SQ_COL[sq]);

// 应将沿用原棋盘扫描顺序：红方从小行号开始，黑方从大行号开始，均按列升序。
const collectSlotsInScanOrder = (isRed, candidates) => {
    const state = searchState;
    let n = 0;
    while (candidates) {
        const bit = candidates & -candidates;
        candidates ^= bit;
        const slot = 31 - Math.clz32(bit);
        const sq = state.slotToSquare[slot];
        const key = isRed ? sq : blackScanOrder[sq];
        let i = n++;
        while (i > 0 && candidateKeys[i - 1] > key) {
            candidateKeys[i] = candidateKeys[i - 1];
            candidateSlots[i] = candidateSlots[i - 1];
            i--;
        }
        candidateKeys[i] = key;
        candidateSlots[i] = slot;
    }
    return n;
};

// 分阶段搜索复用叶评估的射线和短步表。保留扫描及方向顺序，保证同分时的稳定排序。
const appendCaptures = (moves, end, isRed, candidates) => {
    const state = searchState;
    const codes = state.squareCodes;
    // 目标码 1..7 为红、9..15 为黑。黑方吃子时加 7 即可从第 3 位读出敌我，
    // 空格和射线哨兵的编码均为零，不推进写指针。无效着由下一次写入覆盖。
    const bias = isRed ? 0 : 7;
    while (candidates) {
        const bit = candidates & -candidates;
        candidates ^= bit;
        const slot = 31 - Math.clz32(bit);
        const from = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const prefix = from << 7;
        if ((code & 3) === 2) { // 车、炮
            const lineBase = state.slotWord[slot];
            const r = lineBase & 15, c = (lineBase >>> 4) & 15;
            const rank = RANK_LINES[(lineBase & 0xfe00) | state.rowOccupancy[r]];
            const file = FILE_LINES[(lineBase >>> 16) | state.colOccupancy[c]];
            const right = r * COLS + (rank & 127), left = r * COLS + ((rank >>> 7) & 127);
            const down = c + (file & 127), up = c + ((file >>> 7) & 127);
            moves[end] = prefix | right;
            end += ((codes[right] + bias) >>> 3) & 1;
            moves[end] = prefix | left;
            end += ((codes[left] + bias) >>> 3) & 1;
            moves[end] = prefix | down;
            end += ((codes[down] + bias) >>> 3) & 1;
            moves[end] = prefix | up;
            end += ((codes[up] + bias) >>> 3) & 1;
        } else {
            const key = code * REL_SQUARES + from;
            for (let j = LEAF_OFF[key], limit = LEAF_OFF[key + 1]; j < limit; j++) {
                const packed = LEAF_DEST[j];
                const to = packed & 127;
                moves[end] = prefix | to;
                end += ((codes[to] + bias) >>> 3) & (codes[(packed >>> 7) & 127] === 0);
            }
        }
    }
    return end;
};

const appendQuiets = (moves, end, slots, n) => {
    const state = searchState;
    const codes = state.squareCodes;
    for (let i = 0; i < n; i++) {
        const slot = slots[i];
        const from = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const prefix = from << 7;
        if ((code & 3) === 2) { // 车、炮
            const r = SQ_ROW[from], c = SQ_COL[from];
            // 车炮的空着相同，按行正、行负、列正、列负从近到远生成。
            const rankMask = RANK_ROOK_CONTROL[c * RANK_OCC_COUNT + state.rowOccupancy[r]];
            const fileMask = FILE_ROOK_CONTROL[r * FILE_OCC_COUNT + state.colOccupancy[c]];
            for (let j = c + 1; rankMask & (1 << j); j++) moves[end++] = prefix | (r * COLS + j);
            for (let j = c - 1; rankMask & (1 << j); j--) moves[end++] = prefix | (r * COLS + j);
            for (let j = r + 1; fileMask & (1 << j); j++) moves[end++] = prefix | (c + j * COLS);
            for (let j = r - 1; fileMask & (1 << j); j--) moves[end++] = prefix | (c + j * COLS);
        } else {
            const key = code * REL_SQUARES + from;
            for (let j = LEAF_OFF[key], limit = LEAF_OFF[key + 1]; j < limit; j++) {
                const packed = LEAF_DEST[j];
                const to = packed & 127;
                // 目标和马腿、象眼都为空时才推进写指针，下一条着法覆盖无效项。
                moves[end] = prefix | to;
                end += (codes[to] | codes[(packed >>> 7) & 127]) === 0;
            }
        }
    }
    return end;
};

// 只在实际生成多条吃子时排序，候选来源无需排序。同分时还原起点扫描顺序，
// 同一起点仍按原方向顺序。32 位有符号分数加 7 位格号可由 Float64 精确表示。
const stagedCaptureKeys = new Float64Array(MOVE_LIST_CAPACITY);
const appendStagedCaptures = (moves, start, isRed) => {
    const state = searchState;
    const candidates = captureSourceMask(isRed);
    const end = appendCaptures(moves, start, isRed, candidates);
    // 前缀至多一条 TT 着可能也是吃子，两条杀手着都经过空着验证。
    const special = start > 0 ? moves[0] : -1;
    if (end <= start + 1) {
        scratchMoveCount = end > start && moves[start] === special ? start : end;
        return;
    }
    const started = searchProfile ? performance.now() : 0;
    const codes = state.squareCodes;
    const values = state.materialValues;
    let write = start;
    for (let read = start; read < end; read++) {
        const move = moves[read];
        if (move === special) continue;
        const from = move >>> 7;
        const bonus = values[codes[move & MOVE_TO_MASK] & 7] * 16 - values[codes[from] & 7];
        const score = (getHistoryScore(move) + bonus) | 0;
        const key = score * 128 - (isRed ? from : blackScanOrder[from]);
        let j = write++;
        while (j > start && stagedCaptureKeys[j - 1] < key) {
            moves[j] = moves[j - 1];
            stagedCaptureKeys[j] = stagedCaptureKeys[j - 1];
            j--;
        }
        moves[j] = move;
        stagedCaptureKeys[j] = key;
    }
    if (searchProfile) perfStats.sortMovesMs += performance.now() - started;
    scratchMoveCount = write;
};

const zeroHistoryQuiets = new Int32Array(MOVE_LIST_CAPACITY);
const appendStagedQuiets = (moves, start, isRed) => {
    const n = collectOwnSlotsInScanOrder(isRed);
    const end = appendQuiets(moves, start, scratchOwnScanSlots, n);
    // 安静着保留原扫描顺序。零分着先顺序收集，避免正分着反复搬移整段零分。
    const special0 = start > 0 ? moves[0] : -1;
    const special1 = start > 1 ? moves[1] : -1;
    const special2 = start > 2 ? moves[2] : -1;
    const started = searchProfile ? performance.now() : 0;
    let write = start;
    let zeros = 0;
    for (let read = start; read < end; read++) {
        const move = moves[read];
        if (move === special0 || move === special1 || move === special2) continue;
        const score = getHistoryScore(move);
        if (score === 0) {
            zeroHistoryQuiets[zeros++] = move;
            continue;
        }
        let j = write++;
        while (j > start && sortMoveScoreScratch[j - 1] < score) {
            moves[j] = moves[j - 1];
            sortMoveScoreScratch[j] = sortMoveScoreScratch[j - 1];
            j--;
        }
        moves[j] = move;
        sortMoveScoreScratch[j] = score;
    }
    if (zeros) {
        // 极深搜索时 Int32 历史分可能溢出。负分仍须排在零分之后。
        let j = write;
        while (j > start && sortMoveScoreScratch[j - 1] < 0) {
            j--;
            moves[j + zeros] = moves[j];
        }
        for (let i = 0; i < zeros; i++) moves[j++] = zeroHistoryQuiets[i];
        write += zeros;
    }
    if (searchProfile) perfStats.sortMovesMs += performance.now() - started;
    scratchMoveCount = write;
};

const appendValidatedStagedSpecial = (moves, move, currentPlayer, quietOnly) => {
    const pieceState = searchState;
    if (!move || matchesStagedPrefix(moves, scratchMoveCount, move)) return false;
    const fromSq = move >>> 7;
    const toSq = move & MOVE_TO_MASK;
    const pieceCode = pieceState.squareCodes[fromSq];
    if (!pieceCode) return false;
    if ((pieceCode < 8) !== (currentPlayer === SIDE_RED)) return false;
    const targetCode = pieceState.squareCodes[toSq];
    if (quietOnly && targetCode !== 0) return false;
    if (!isSearchPseudoLegal(fromSq, toSq, pieceCode)) return false;
    moves[scratchMoveCount++] = move;
    return true;
};

// Appends exactly one stage: TT, quiet killers, captures, then quiets.
// Later stages exclude only specials that were actually validated and appended.
const appendTrueStagedMoves = (
    moves, start, stage, currentPlayer, ttMove, killer0, killer1
) => {
    scratchMoveCount = start;
    if (stage === 0) {
        if (!ttMove) return 0;
        appendValidatedStagedSpecial(moves, ttMove, currentPlayer, false);
        return scratchMoveCount - start;
    }
    if (stage === 1) {
        appendValidatedStagedSpecial(moves, killer0, currentPlayer, true);
        appendValidatedStagedSpecial(moves, killer1, currentPlayer, true);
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
        appendStagedCaptures(moves, start, currentPlayer === SIDE_RED);
    } else if (stage === 3) {
        // 到安静着阶段才为浅层节点建立检查点，摊薄同一父局面下多次叶评估的成本。
        // 深层节点若已刷新，dirty 已归零。这里不改变候选着法和顺序。
        if (leafPly >= 0 && leafPly < LEAF_PLY_LIMIT && leafDirtySlots[leafPly]) {
            advanceLeafCheckpoint();
        }
        appendStagedQuiets(moves, start, currentPlayer === SIDE_RED);
    }

    return scratchMoveCount - start;
};

// 追加下一个非空阶段。新的条数留在 scratchMoveCount，没有后续着法时仍等于 moveCount。
const advanceTrueStagedMoves = (
    moves, moveCount, nextStage, currentPlayer, ttMove, killer0, killer1
) => {
    scratchMoveCount = moveCount;
    while (nextStage < 4) {
        const stage = nextStage++;
        const started = searchProfile ? performance.now() : 0;
        const added = appendTrueStagedMoves(
            moves, moveCount, stage, currentPlayer, ttMove, killer0, killer1
        );
        if (searchProfile) perfStats.prepareMoveGenMs += performance.now() - started;
        if (collectSearchMetrics) {
            perfStats.stagedGeneration.stages[stage]++;
            perfStats.stagedGeneration.generated[stage] += added;
        }
        if (added > 0) break;
    }
    return nextStage;
};

const recordTopMoveSource = (moves, moveCount, ttMove, killer0, killer1) => {
    if (moveCount <= 0) return;
    const move = moves[0];
    const sources = perfStats.moveOrdering.topMoveSources;
    if (move === ttMove) sources.tt++;
    else if (move === killer0 || move === killer1) sources.killer++;
    else if (searchState.squareCodes[move & MOVE_TO_MASK] !== 0) sources.capture++;
    else sources.quiet++;
};

const recordFirstLegalMove = (depth, moveIndex) => {
    const ordering = perfStats.moveOrdering;
    ordering.firstLegalMovesByDepth[depth] =
        (ordering.firstLegalMovesByDepth[depth] || 0) + 1;
    ordering.firstLegalMoveIndexTotalByDepth[depth] =
        (ordering.firstLegalMoveIndexTotalByDepth[depth] || 0) + moveIndex;
};

const recordFirstLegalCutoff = (depth) => {
    const cutoffs = perfStats.moveOrdering.firstLegalCutoffsByDepth;
    cutoffs[depth] = (cutoffs[depth] || 0) + 1;
};

// 机动力按相对 baseFrame 的差值累加：调用方加上检查点总数即可，不必再对未变动的子求和。
// 逐子的机动力和九宫控制写入 frame。
const buildLeafContributions = (sourceMask, baseFrame, frame) => {
    const baseSlots = baseFrame * 32;
    const frameSlots = frame * 32;
    const pieceState = searchState;
    const squareCodes = pieceState.squareCodes;
    const squareToSlot = pieceState.squareToSlot;
    const slotCodes = pieceState.slotCodes;
    const slotWord = pieceState.slotWord;
    const rowOccupancy = pieceState.rowOccupancy;
    const colOccupancy = pieceState.colOccupancy;
    const relations = scratchSourceBuffer;
    const attacks = pieceState.attackBits;
    // 每次清零 32 个来源掩码。两端的哨兵从不参与结算。
    const pairs = scratchLeafRelationPairs;
    pairs[0] = 0; pairs[1] = 0; pairs[2] = 0; pairs[3] = 0;
    pairs[4] = 0; pairs[5] = 0; pairs[6] = 0; pairs[7] = 0;
    pairs[8] = 0; pairs[9] = 0; pairs[10] = 0; pairs[11] = 0;
    pairs[12] = 0; pairs[13] = 0; pairs[14] = 0; pairs[15] = 0;
    let redMobility = 0;
    let blackMobility = 0;
    let redPalace = 0;
    let blackPalace = 0;
    let attackedTargetMask = 0;
    let palaceSources = 0;

    // 车炮的行列索引基址已按起点存好，低位留给对应行列的占位掩码。
    let sliders = sourceMask & pieceState.sliderMask;
    sourceMask ^= sliders;
    while (sliders) {
        const slot = 31 - Math.clz32(sliders);
        const bit = 1 << slot;
        sliders ^= bit;
        const lineBase = slotWord[slot];
        const color = (lineBase >>> 8) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rankLine = RANK_LINES[(lineBase & 0xfe00) | rowOccupancy[r]];
        const fileLine = FILE_LINES[(lineBase >>> 16) | colOccupancy[c]];
        const mobilityValue = ((rankLine >>> 14) & 15) + ((fileLine >>> 14) & 15);
        const t0 = squareToSlot[r * COLS + (rankLine & 127)];
        const t1 = squareToSlot[r * COLS + ((rankLine >>> 7) & 127)];
        const t2 = squareToSlot[c + (fileLine & 127)];
        const t3 = squareToSlot[c + ((fileLine >>> 7) & 127)];
        relations[2 + t0] |= bit;
        relations[2 + t1] |= bit;
        relations[2 + t2] |= bit;
        relations[2 + t3] |= bit;
        attackedTargetMask |= attacks[side + t0] | attacks[side + t1] | attacks[side + t2] | attacks[side + t3];
        // 控制位图从第 18 位起。横线取列 3..5，竖线红攻行 7..9，黑攻行 0..2。
        const fileBits = (fileLine >>> (25 - color * 7)) & 7;
        const palace = Math.imul((rankLine >>> 21) & 7, LEAF_RANK_PALACE[color * ROWS + r]) |
            LEAF_FILE_PALACE[(color * COLS + c) * 8 + fileBits];
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
        frameMobility[frameSlots + slot] = mobilityValue;
        framePalace[frameSlots + slot] = palace;
        if (palace !== 0) palaceSources |= bit;
    }
    // sourceMask 已排除被吃的子。每条马腿只查一次，边线可能只有一个落点。
    let horses = sourceMask & pieceState.typeSlots[SEARCH_TYPE.horse];
    sourceMask ^= horses;
    while (horses) {
        const slot = 31 - Math.clz32(horses);
        const bit = 1 << slot;
        horses ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let palace = 0, mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const pair = LEAF_HORSE_PAIRS[i];
            if (squareCodes[pair & 127]) continue;
            const d0 = (pair >>> 7) & 127;
            const t0 = squareToSlot[d0];
            const empty0 = t0 >>> 31;
            mobilityValue += empty0;
            palace |= (empty0 & (pair >>> (21 + color))) << (d0 & 31);
            relations[2 + t0] |= bit;
            attackedTargetMask |= attacks[side + t0];

            // 边线缺少第二个落点时，127 指向无目标哨兵，不计机动力或攻防。
            const d1 = (pair >>> 14) & 127;
            const t1 = squareToSlot[d1];
            const empty1 = t1 >>> 31;
            mobilityValue += empty1;
            palace |= (empty1 & (pair >>> (23 + color))) << (d1 & 31);
            relations[2 + t1] |= bit;
            attackedTargetMask |= attacks[side + t1];
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
        frameMobility[frameSlots + slot] = mobilityValue;
        framePalace[frameSlots + slot] = palace;
        if (palace !== 0) palaceSources |= bit;
    }
    // 象眼与落点同时查表。象不过河，九宫贡献恒为零。
    let elephants = sourceMask & pieceState.typeSlots[SEARCH_TYPE.elephant];
    sourceMask ^= elephants;
    while (elephants) {
        const slot = 31 - Math.clz32(elephants);
        const bit = 1 << slot;
        elephants ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const packed = LEAF_DEST[i];
            if (squareCodes[packed >>> 7]) continue;
            const target = squareToSlot[packed & 127];
            mobilityValue += target >>> 31;
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) redMobility += mobilityDelta;
        else blackMobility += mobilityDelta;
        frameMobility[frameSlots + slot] = mobilityValue;
        framePalace[frameSlots + slot] = 0;
    }
    while (sourceMask) {
        const slot = 31 - Math.clz32(sourceMask);
        const bit = 1 << slot;
        sourceMask ^= bit;
        const pieceCode = slotCodes[slot];
        const color = pieceCode >>> 3;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let palace = 0;
        let mobilityValue = 0;
        let word = slotWord[slot];
        while (word) {
            const sq = (word & 127) - 1;
            const target = squareToSlot[sq];
            const empty = target >>> 31;
            mobilityValue += empty;
            palace |= (empty & (word >>> 7)) << (sq & 31);
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
            word >>>= 8;
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
        frameMobility[frameSlots + slot] = mobilityValue;
        framePalace[frameSlots + slot] = palace;
        if (palace !== 0) palaceSources |= bit;
    }
    scratchLeafPalaceAttack[0] = redPalace;
    scratchLeafPalaceAttack[1] = blackPalace;
    scratchLeafPalaceSources = palaceSources;
    scratchLeafTotals[2] = redMobility;
    scratchLeafTotals[5] = blackMobility;
    scratchLeafAttackedTargetMask = attackedTargetMask;
};

// 叶评估直接累加保留来源和脏子贡献，不回写检查点。脏子的攻守计算与 buildLeafContributions 同步。
const sumLeafContributions = (sourceMask, baseFrame, mobility, keep) => {
    const baseSlots = baseFrame * 32;
    const pieceState = searchState;
    const squareCodes = pieceState.squareCodes;
    const squareToSlot = pieceState.squareToSlot;
    const slotCodes = pieceState.slotCodes;
    const slotWord = pieceState.slotWord;
    const rowOccupancy = pieceState.rowOccupancy;
    const colOccupancy = pieceState.colOccupancy;
    const relations = scratchSourceBuffer;
    const attacks = pieceState.attackBits;
    // 每次清零 32 个来源掩码。两端的哨兵从不参与结算。
    const pairs = scratchLeafRelationPairs;
    pairs[0] = 0; pairs[1] = 0; pairs[2] = 0; pairs[3] = 0;
    pairs[4] = 0; pairs[5] = 0; pairs[6] = 0; pairs[7] = 0;
    pairs[8] = 0; pairs[9] = 0; pairs[10] = 0; pairs[11] = 0;
    pairs[12] = 0; pairs[13] = 0; pairs[14] = 0; pairs[15] = 0;
    // 父帧保留的机动力已排除被吃的子，只需再加脏子的差值。
    let redMobility = mobility & 0xffff;
    let blackMobility = mobility >>> 16;
    let redPalace = 0;
    let blackPalace = 0;
    let palaceSources = keep & framePalaceSources[baseFrame];
    while (palaceSources) {
        const slot = 31 - Math.clz32(palaceSources);
        palaceSources ^= 1 << slot;
        if (slotCodes[slot] < 8) redPalace |= framePalace[baseSlots + slot];
        else blackPalace |= framePalace[baseSlots + slot];
    }
    let attackedTargetMask = 0;

    // 车炮的行列索引基址已按起点存好，低位留给对应行列的占位掩码。
    let sliders = sourceMask & pieceState.sliderMask;
    sourceMask ^= sliders;
    while (sliders) {
        const slot = 31 - Math.clz32(sliders);
        const bit = 1 << slot;
        sliders ^= bit;
        const lineBase = slotWord[slot];
        const color = (lineBase >>> 8) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rankLine = RANK_LINES[(lineBase & 0xfe00) | rowOccupancy[r]];
        const fileLine = FILE_LINES[(lineBase >>> 16) | colOccupancy[c]];
        const mobilityValue = ((rankLine >>> 14) & 15) + ((fileLine >>> 14) & 15);
        const t0 = squareToSlot[r * COLS + (rankLine & 127)];
        const t1 = squareToSlot[r * COLS + ((rankLine >>> 7) & 127)];
        const t2 = squareToSlot[c + (fileLine & 127)];
        const t3 = squareToSlot[c + ((fileLine >>> 7) & 127)];
        relations[2 + t0] |= bit;
        relations[2 + t1] |= bit;
        relations[2 + t2] |= bit;
        relations[2 + t3] |= bit;
        attackedTargetMask |= attacks[side + t0] | attacks[side + t1] | attacks[side + t2] | attacks[side + t3];
        // 控制位图从第 18 位起。横线取列 3..5，竖线红攻行 7..9，黑攻行 0..2。
        const fileBits = (fileLine >>> (25 - color * 7)) & 7;
        const palace = Math.imul((rankLine >>> 21) & 7, LEAF_RANK_PALACE[color * ROWS + r]) |
            LEAF_FILE_PALACE[(color * COLS + c) * 8 + fileBits];
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
    }
    // sourceMask 已排除被吃的子。每条马腿只查一次，边线可能只有一个落点。
    let horses = sourceMask & pieceState.typeSlots[SEARCH_TYPE.horse];
    sourceMask ^= horses;
    while (horses) {
        const slot = 31 - Math.clz32(horses);
        const bit = 1 << slot;
        horses ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let palace = 0, mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const pair = LEAF_HORSE_PAIRS[i];
            if (squareCodes[pair & 127]) continue;
            const d0 = (pair >>> 7) & 127;
            const t0 = squareToSlot[d0];
            const empty0 = t0 >>> 31;
            mobilityValue += empty0;
            palace |= (empty0 & (pair >>> (21 + color))) << (d0 & 31);
            relations[2 + t0] |= bit;
            attackedTargetMask |= attacks[side + t0];

            // 边线缺少第二个落点时，127 指向无目标哨兵，不计机动力或攻防。
            const d1 = (pair >>> 14) & 127;
            const t1 = squareToSlot[d1];
            const empty1 = t1 >>> 31;
            mobilityValue += empty1;
            palace |= (empty1 & (pair >>> (23 + color))) << (d1 & 31);
            relations[2 + t1] |= bit;
            attackedTargetMask |= attacks[side + t1];
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
    }
    // 象眼与落点同时查表。象不过河，九宫贡献恒为零。
    let elephants = sourceMask & pieceState.typeSlots[SEARCH_TYPE.elephant];
    sourceMask ^= elephants;
    while (elephants) {
        const slot = 31 - Math.clz32(elephants);
        const bit = 1 << slot;
        elephants ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const packed = LEAF_DEST[i];
            if (squareCodes[packed >>> 7]) continue;
            const target = squareToSlot[packed & 127];
            mobilityValue += target >>> 31;
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) redMobility += mobilityDelta;
        else blackMobility += mobilityDelta;
    }
    while (sourceMask) {
        const slot = 31 - Math.clz32(sourceMask);
        const bit = 1 << slot;
        sourceMask ^= bit;
        const pieceCode = slotCodes[slot];
        const color = pieceCode >>> 3;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let palace = 0;
        let mobilityValue = 0;
        let word = slotWord[slot];
        while (word) {
            const sq = (word & 127) - 1;
            const target = squareToSlot[sq];
            const empty = target >>> 31;
            mobilityValue += empty;
            palace |= (empty & (word >>> 7)) << (sq & 31);
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
            word >>>= 8;
        }
        const mobilityDelta = mobilityValue - frameMobility[baseSlots + slot];
        if (color === 0) {
            redMobility += mobilityDelta;
            redPalace |= palace;
        } else {
            blackMobility += mobilityDelta;
            blackPalace |= palace;
        }
    }
    scratchLeafPalaceAttack[0] = redPalace;
    scratchLeafPalaceAttack[1] = blackPalace;
    scratchLeafTotals[2] = redMobility;
    scratchLeafTotals[5] = blackMobility;
    scratchLeafAttackedTargetMask = attackedTargetMask;
};

// 全量检查点：只用于根局面。
const refreshLeafCheckpoint = () => {
    const state = searchState;
    const frame = leafPly;
    const alive = state.alive;
    buildLeafContributions(alive, LEAF_EMPTY_FRAME, frame);
    leafMobility[frame] = scratchLeafTotals[2] | (scratchLeafTotals[5] << 16);
    frameAttackedTargets[frame] = scratchLeafAttackedTargetMask;
    framePalaceSources[frame] = scratchLeafPalaceSources;
    frameSources.set(scratchLeafSources, frame * 32);
    const redSlots = state.redSlots;
    let captureSources = 0;
    for (let slot = 0; slot < state.slotCount; slot++) {
        captureSources |= scratchLeafSources[slot] & ((redSlots & (1 << slot)) ? ~redSlots : redSlots);
    }
    frameCaptureSources[frame] = captureSources;
    frameWatches.fill(0, frame * REL_SQUARES, (frame + 1) * REL_SQUARES);
    addLeafWatches(frame, state, alive);
    leafFrameAtPly[leafPly] = frame;
    leafDirtySlots[leafPly] = 0;
    leafTransferSources[leafPly] = 0;
    leafRelationScratchFresh = false;
};

// 增量检查点：在当前层所用检查点的基础上只重算脏子，写入本层的检查点。
// 未变脏的子所依赖的格子都没变，它的贡献和 watch 条目可以原样沿用。
const advanceLeafCheckpoint = () => {
    const state = searchState;
    if (collectSearchMetrics) perfStats.checkpointAdvances++;
    const base = leafFrameAtPly[leafPly];
    const frame = leafPly;
    const baseSlots = base * 32;
    const frameSlots = frame * 32;
    const slotCount = state.slotCount;
    const alive = state.alive;
    const sources = alive & leafDirtySlots[leafPly];
    const keep = alive ^ sources;
    for (let i = 0; i < 8; i++) {
        mobilityWords[frame * 8 + i] = mobilityWords[base * 8 + i];
    }
    // 只有保留且实际控制九宫的来源将被读取，其他槽位无需复制。
    const keptPalace = framePalaceSources[base] & keep;
    let pending = keptPalace;
    while (pending) {
        const slot = 31 - Math.clz32(pending);
        pending ^= 1 << slot;
        framePalace[frameSlots + slot] = framePalace[baseSlots + slot];
    }
    buildLeafContributions(sources, base, frame);

    const mobility = leafMobility[leafPly];
    const redMobility = (mobility & 0xffff) + scratchLeafTotals[2];
    const blackMobility = (mobility >>> 16) + scratchLeafTotals[5];
    leafMobility[frame] = redMobility | (blackMobility << 16);
    framePalaceSources[frame] = keptPalace | scratchLeafPalaceSources;

    const redSlots = state.redSlots;
    // 无守分的符号对应目标颜色，与增量叶评估使用同一攻守筛选方式。
    const unguarded = state.unguardedThreat;
    let attackedTargets = 0;
    let captureSources = 0;
    for (let slot = 0; slot < slotCount; slot++) {
        const related = scratchLeafSources[slot] | (frameSources[baseSlots + slot] & keep);
        frameSources[frameSlots + slot] = related;
        const attackers = related & (redSlots ^ (unguarded[slot] >> 31));
        captureSources |= attackers;
        attackedTargets |= (attackers !== 0) << slot;
    }
    frameAttackedTargets[frame] = attackedTargets;
    frameCaptureSources[frame] = captureSources;

    const baseSquares = base * REL_SQUARES;
    const frameSquares = frame * REL_SQUARES;
    // 一次处理三个格，棋盘共 90 格。
    for (let sq = 0; sq < REL_SQUARES; sq += 3) {
        frameWatches[frameSquares + sq] = frameWatches[baseSquares + sq] & keep;
        frameWatches[frameSquares + sq + 1] = frameWatches[baseSquares + sq + 1] & keep;
        frameWatches[frameSquares + sq + 2] = frameWatches[baseSquares + sq + 2] & keep;
    }
    addLeafWatches(frame, state, sources);
    leafFrameAtPly[leafPly] = frame;
    leafDirtySlots[leafPly] = 0;
    leafTransferSources[leafPly] = 0;
    leafRelationScratchFresh = false;
};

// 单攻时只需确认有没有有效守子。与 collectPinnedGuardSlots 一致，将帅不参与牵制过滤。
const hasLegalLeafGuard = (target, guards) => {
    const state = searchState;
    if (guards & state.generalSlotMask) return true;
    while (guards) {
        const slot = 31 - Math.clz32(guards);
        if (!isPinnedGuard(slot) || pinnedCanGuardSquare(slot, state.slotToSquare[target])) return true;
        guards ^= 1 << slot;
    }
    return false;
};

// 仅多攻有守时检查这一个目标的牵制，直接结算，避免写回守子表和重新遍历。
const multiAttackThreat = (target, attacks, guards, unguarded) => {
    const state = searchState;
    let check = guards & ~state.generalSlotMask;
    while (check) {
        const bit = check & -check;
        check ^= bit;
        const source = 31 - Math.clz32(bit);
        if (isPinnedGuard(source) && !pinnedCanGuardSquare(source, state.slotToSquare[target])) {
            guards ^= bit;
        }
    }
    if (!guards) return unguarded;
    const material = state.slotMaterial;
    const score = calculateSlotExchangeScore(material[target], attacks, guards, material);
    if (score <= 0) return 0;
    return unguarded < 0 ? -(score >> 1) : score >> 1;
};

const recordLeafStats = (sources, targets, keep, frameSlots) => {
    const pieceState = searchState;
    const generals = pieceState.generalSlotMask;
    let dirtyCount = 0;
    let dirty = sources >>> 0;
    while (dirty) {
        dirty &= dirty - 1;
        dirtyCount++;
    }
    perfStats.leafRelationCalls++;
    perfStats.leafDirtySlotCount += dirtyCount;
    if (dirtyCount > perfStats.leafDirtySlotMax) perfStats.leafDirtySlotMax = dirtyCount;
    let palace = keep & (generals | pieceState.typeSlots[SEARCH_TYPE.advisor] |
        pieceState.typeSlots[SEARCH_TYPE.elephant]);
    while (palace) {
        const slot = 31 - Math.clz32(palace);
        palace ^= 1 << slot;
        perfStats.workSaved.palaceMobilityAddsSaved += frameMobility[frameSlots + slot];
    }
    let attacked = targets >>> 0;
    while (attacked) {
        attacked &= attacked - 1;
        perfStats.leafAttackedTargets++;
    }
};

// 返回红方视角的威胁净分。evalSide 是轮到走棋的一方。
const calculateIncrementalLeafRelations = (aliveMask, evalSide) => {
    const pieceState = searchState;
    const relationStart = searchProfile ? performance.now() : 0;
    let tacticalMs = 0;
    const redSlots = pieceState.redSlots;
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const frame = tracked ? leafFrameAtPly[leafPly] : LEAF_EMPTY_FRAME;
    const frameSlots = frame * 32;
    const transfer = tracked ? leafTransferSources[leafPly] & aliveMask : 0;
    // 转移来源是存活脏子的子集，这些子仍保留其余关系。
    const sources = tracked ? (leafDirtySlots[leafPly] & aliveMask) ^ transfer : aliveMask;
    const keep = aliveMask ^ sources;
    sumLeafContributions(sources, frame, tracked ? leafMobility[leafPly] : 0, keep);
    if (transfer) {
        // 落点仍被占，将关系转给新目标。攻守和牵制均在合并后按当前局面判断。
        const mover = leafTransferTarget[leafPly];
        scratchLeafSources[mover] |= transfer;
        if (transfer & (redSlots ^ (pieceState.unguardedThreat[mover] >> 31))) {
            scratchLeafAttackedTargetMask |= 1 << mover;
        }
    }
    let targets = 0;
    const unguardedThreat = pieceState.unguardedThreat;
    let checkThreat = 0;
    // 红方视角的净威胁，以及走棋方受攻最重的一项。红方走时 flip 为 -1，威胁值取反后己方损失为正，
    // 对方受攻的项为负，不会影响最大值。
    let netThreat = 0, ownWorst = 0;
    const flip = evalSide - 1;
    // 转移关系的棋子仍在 keep 中，须排除它们原先攻击的已被吃目标。
    const generals = pieceState.generalSlotMask;
    let candidates = scratchLeafAttackedTargetMask | (frameAttackedTargets[frame] & aliveMask);
    while (candidates) {
        const slot = 31 - Math.clz32(candidates);
        const bit = 1 << slot;
        candidates ^= bit;
        const related = scratchLeafSources[slot] | (frameSources[frameSlots + slot] & keep);
        // 无守分的符号表示目标颜色。将帅也有非零子力，但只计将军分。
        const value = unguardedThreat[slot];
        const attacks = related & (redSlots ^ (value >> 31));
        if (!attacks) continue;
        targets |= bit;
        // 攻守来源按颜色互斥。将帅自身不记保护，但仍可保护其他棋子。
        const guards = related ^ attacks;
        if (generals & bit) {
            checkThreat += value < 0 ? -CHECK_BONUS : CHECK_BONUS;
            continue;
        }
        if (!guards) {
            netThreat += value;
            ownWorst = Math.max(ownWorst, (value ^ flip) - flip);
            continue;
        }
        // 单攻的交换分与守子价值无关。多攻才需要收齐守子并比较出子顺序。
        if ((attacks & (attacks - 1)) === 0) {
            const threat = hasLegalLeafGuard(slot, guards)
                ? pieceState.singleThreat[(slot << 5) | (31 - Math.clz32(attacks))]
                : value;
            netThreat += threat;
            ownWorst = Math.max(ownWorst, (threat ^ flip) - flip);
            continue;
        }
        const tacticalStart = searchProfile ? performance.now() : 0;
        const threat = multiAttackThreat(slot, attacks, guards, value);
        netThreat += threat;
        ownWorst = Math.max(ownWorst, (threat ^ flip) - flip);
        if (searchProfile) tacticalMs += performance.now() - tacticalStart;
    }
    scratchLeafAttackedTargetMask = targets;
    scratchLeafKeep = keep;

    if (collectSearchMetrics) recordLeafStats(sources, targets, keep, frameSlots);

    if (searchProfile) {
        perfStats.leafTacticalMs += tacticalMs;
        perfStats.leafRelationsMs += performance.now() - relationStart - tacticalMs;
    }
    leafRelationScratchFresh = true;
    // 换算视角一律用 0 - x，不用 -x：x 为 0 时 -x 得到 -0，JSC 会把整条评估链退化成浮点，d12 慢约 6%。
    // 先换成走棋方视角再取整，保证红黑对称。
    const sideThreat = (
        (evalSide === SIDE_RED ? netThreat : 0 - netThreat) * THREAT_WEIGHT +
        ownWorst * (THREAT_WEIGHT - THREAT_OWN_WORST_WEIGHT)
    ) >> 3;
    return checkThreat + (evalSide === SIDE_RED ? sideThreat : 0 - sideThreat);
};

// SEE 排序复用缓冲，降低叶评估 GC
const seeAttackerTypeCounts = new Uint8Array(8);
const seeGuardTypeCounts = new Uint8Array(8);
const seeMaterialByType = new Int32Array(8);

const recordLegalTreeMove = (from, to, capturedSlot, capturedCode) => {
    if (++leafPly < LEAF_PLY_LIMIT) {
        const base = leafFrameAtPly[leafPly - 1];
        const watches = base * REL_SQUARES;
        const dirty = leafDirtySlots[leafPly - 1] | frameWatches[watches + from];
        let affected;
        let transfer = 0;
        let mobility = leafMobility[leafPly - 1];
        if (capturedSlot >= 0) {
            const index = base * 32 + capturedSlot;
            // 仅扣除检查点里的原始值。曾移动过的被吃子也不会再计入存活脏子。
            const color = capturedCode >>> 3;
            mobility -= frameMobility[index] << (color * 16);
            if ((capturedCode & 7) !== 1) {
                affected = frameSources[index];
                transfer = affected & ~dirty;
                leafTransferTarget[leafPly] = searchState.squareToSlot[to];
            } else {
                affected = frameWatches[watches + to];
            }
        } else {
            affected = frameWatches[watches + to];
        }
        leafMobility[leafPly] = mobility;
        // 吃子落点仍被占。攻守来源可直接指向移动子，走法生成和新检查点仍使用完整脏掩码。
        leafFrameAtPly[leafPly] = base;
        leafDirtySlots[leafPly] = dirty | affected;
        leafTransferSources[leafPly] = transfer;
    }
};

// 空步不改棋盘，但子节点仍占一层：它在自己这层建检查点，不会改写父节点所用的 frame。
const recordNullTreeMove = () => {
    if (++leafPly < LEAF_PLY_LIMIT) {
        leafFrameAtPly[leafPly] = leafFrameAtPly[leafPly - 1];
        leafDirtySlots[leafPly] = leafDirtySlots[leafPly - 1];
        leafTransferSources[leafPly] = leafTransferSources[leafPly - 1];
        leafMobility[leafPly] = leafMobility[leafPly - 1];
        leafTransferTarget[leafPly] = leafTransferTarget[leafPly - 1];
    }
};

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
const CHECK_RAY_ORDER = [GENERAL_RANK_LOW, GENERAL_RANK_HIGH, GENERAL_FILE_LOW, GENERAL_FILE_HIGH];
const collectCheckersFromState = (color, out) => {
    const state = searchState;
    out.count = 0;
    const ownIsRed = color === SIDE_RED;
    const generalSq = ownIsRed ? state.redGeneralSq : state.blackGeneralSq;
    if (generalSq < 0) return out;
    const squareCodes = state.squareCodes;
    const enemyIsRed = !ownIsRed;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];

    const enemyGeneral = enemyIsRed ? 1 : 9;
    for (let i = 0; i < CHECK_RAY_ORDER.length; i++) {
        const pair = rayBlockers(state.occupancy, generalSq, CHECK_RAY_ORDER[i]);
        const first = pair & 255;
        const second = pair >>> 8;
        const pieceCode = squareCodes[first];
        if (pieceCode === enemyGeneral || pieceCode === enemyGeneral + 1) {
            addChecker(out, first, CHECK_KIND_RAY, -1);
        }
        if (squareCodes[second] === enemyGeneral + 5) {
            addChecker(out, second, CHECK_KIND_CANNON, first);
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
            addChecker(out, soldierSq, CHECK_KIND_SOLDIER, -1);
        }
    }
    const crossedRiver = enemyIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver) {
        if (gc < COLS - 1) {
            const soldierSq = generalSq + 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) {
                addChecker(out, soldierSq, CHECK_KIND_SOLDIER, -1);
            }
        }
        if (gc > 0) {
            const soldierSq = generalSq - 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode !== 0 && (pieceCode < 8) === enemyIsRed && (pieceCode & 7) === 7) {
                addChecker(out, soldierSq, CHECK_KIND_SOLDIER, -1);
            }
        }
    }

    return out;
};

// 占位表将军检测：occupancy 查车/将/炮，再查马和兵。白脸将算第一子为敌将。
const isKingInCheckAtSquare = (color, generalSq) => {
    const state = searchState;
    const ownIsRed = color === SIDE_RED;
    // 缺将的摆棋局面不在射线表内。保留旧搜索入口的判定（缺帅为真，缺将为假）。
    // UI 的摆棋检查在调用前已单独处理缺将。
    if (generalSq < 0) return ownIsRed;
    const squareCodes = state.squareCodes;
    const enemyIsRed = !ownIsRed;
    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];

    if (touchedLineChecksKing(enemyIsRed, generalSq, GENERAL_REL_LINE)) return true;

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

const isKingInCheckFromState = (color) => isKingInCheckAtSquare(
    color, color === SIDE_RED ? searchState.redGeneralSq : searchState.blackGeneralSq
);

// 一步棋至多从将线上拿走一子、放上一子。前两子中没有进攻方的车、炮、将，第三子也不是进攻方的炮时，
// 除非进攻方的线性子自己走到线上，否则这条线不会形成将军。返回仍需逐着检查的将线。
const openGeneralLines = (generalSq, attackerIsRed) => {
    if (generalSq < 0) return GENERAL_REL_LINE;
    const state = searchState;
    const codes = state.squareCodes;
    const side = attackerIsRed ? 1 : 2;
    let open = 0;
    for (let line = 1; line <= GENERAL_FILE_LOW; line <<= 1) {
        const pair = rayBlockers(state.occupancy, generalSq, line);
        const second = pair >>> 8;
        let pinners = LINE_PINNER[codes[pair & 255]] | LINE_PINNER[codes[second]];
        if (codes[second]) pinners |= LINE_PINNER[16 + codes[rayBlockers(state.occupancy, second, line) & 255]];
        if (pinners & side) open |= line;
    }
    return open;
};

// 已 make：增量判断本步是否将军。先按将线/马位腿/兵位快速否证。
const moveGivesCheck = (checkedColor, fromSq, toSq, moverCode, openLines = GENERAL_REL_LINE) => {
    const state = searchState;
    const attackerIsRed = checkedColor === SIDE_BLACK;
    const generalSq = attackerIsRed ? state.blackGeneralSq : state.redGeneralSq;
    // Capturing a general leaves a terminal child without that king.
    if (generalSq < 0) {
        if (collectSearchMetrics) perfStats.checkFilterFullTrue++;
        return true;
    }
    const base = generalSq * REL_SQUARES;
    const fromRel = SEARCH_GENERAL_REL[base + fromSq];
    const toKey = base + toSq;
    const toRel = SEARCH_GENERAL_REL[toKey];
    // GENERAL_REL_DIRECT 只标记马和兵卒的攻击，车炮、将帅由射线检查。
    const affected = (fromRel & (openLines | GENERAL_REL_HORSE_LEG)) |
        (toRel & (openLines | MOVER_CHECK_REL[moverCode]));
    if (affected === 0) {
        if (collectSearchMetrics) perfStats.checkFilterRejects++;
        return false;
    }
    const lines = affected & GENERAL_REL_LINE;
    const givesCheck = (lines !== 0 && touchedLineChecksKing(attackerIsRed, generalSq, lines)) ||
        ((fromRel & GENERAL_REL_HORSE_LEG) !== 0 &&
            unblockedHorseChecksKing(state.squareCodes, attackerIsRed, generalSq, fromRel)) ||
        ((affected & GENERAL_REL_DIRECT) !== 0 &&
            movedHorseOrSoldierChecksKing(state.squareCodes, attackerIsRed, generalSq, toSq, toKey, moverCode));
    if (collectSearchMetrics) {
        if (givesCheck) perfStats.checkFilterFullTrue++;
        else perfStats.checkFilterFullFalse++;
    }
    return givesCheck;
};


// 合法着法：伪合法 + 不送将/不飞将。返回落点格号（r * 9 + c），UI 再解码。
const getValidMovesFromSq = (fromSq, inCheck, checkInfo) => {
  const state = searchState;
  const pieceCode = state.squareCodes[fromSq];
  if (!pieceCode) return [];
  const side = pieceCode < 8 ? SIDE_RED : SIDE_BLACK;
  const encoded = scratchLegalEncoded;
  scratchMoveCount = 0;
  appendSearchPseudoMovesForPiece(encoded, fromSq, pieceCode, ALL_SQUARES);
  const count = scratchMoveCount;
  for (let i = 0; i < count; i++) encoded[i] &= MOVE_TO_MASK;
  return filterLegalMoves(fromSq, side, encoded, count, inCheck, checkInfo);
};



/** @returns {'early' | 'mid' | 'late'} */
const getGameStage = () => 'early';

// 实例化ZobristHasher
const zobristHasher = new ZobristHasher();
// 走子时与位置分共用索引。
for (let code = 1; code < 16; code++) {
    if (SEARCH_CODE_TO_ZOBRIST[code] < 0) continue;
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        SEARCH_PIECE_SQUARE[(code * REL_SQUARES + sq) * 4 + 2] =
            zobristHasher.hashTableFlat[sq * 14 + SEARCH_CODE_TO_ZOBRIST[code]];
    }
}


// bench / profile 用。对弈默认不采集。
const createPerfStats = () => ({
    alphaBetaCalls: 0,
    legalMovesSearched: 0,
    legalityCheckMs: 0,
    illegalMovesSkipped: 0,
    kingSafetyFullChecks: 0,
    kingSafetyFastSkips: 0,
    kingSafetyFullReasons: { inCheck: 0, generalMove: 0, lineOrHorse: 0, evasionReject: 0, evasionDiscover: 0 },
    isCheckFromStateCalls: 0,
    checkFilterRejects: 0,
    checkFilterFullTrue: 0,
    checkFilterFullFalse: 0,
    nmpProbeNodes: 0,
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
    leafRelationCalls: 0,
    leafDirtySlotCount: 0,
    leafDirtySlotMax: 0,
    leafAttackedTargets: 0,
    pinChecks: 0,
    checkpointAdvances: 0,
    depthMs: {},
    moveOrdering: {
        topMoveSources: { tt: 0, killer: 0, capture: 0, quiet: 0 },
        firstLegalMovesByDepth: {},
        firstLegalCutoffsByDepth: {},
        firstLegalMoveIndexTotalByDepth: {}
    },
    stagedGeneration: {
        nodes: 0,
        stages: [0, 0, 0, 0],
        generated: [0, 0, 0, 0],
        quietSkipped: 0
    },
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
    staticEvalCacheHits: 0,
    staticEvalCacheMisses: 0,
    evaluateBoardMs: 0,
    workSaved: {
        qsCaptureSortSkipped: 0, qsCaptureSortRan: 0,
        palaceMobilityAddsSaved: 0, safetyWordSkips: 0, safetyDestsSkipped: 0
    },
    startTime: Date.now()
});

const perfStats = createPerfStats();
const resetPerfStats = () => {
    if (collectSearchMetrics) Object.assign(perfStats, createPerfStats());
};

const snapshotPerfStats = () => {
    const elapsed = Date.now() - perfStats.startTime;
    const checkFilterFallthrough = perfStats.checkFilterFullTrue + perfStats.checkFilterFullFalse;
    const checkFilterAttempts = perfStats.checkFilterRejects + checkFilterFallthrough;
    const legalityChecks = perfStats.kingSafetyFastSkips + perfStats.kingSafetyFullChecks;
    const evalHits = perfStats.staticEvalCacheHits;
    const evalMisses = perfStats.staticEvalCacheMisses;
    return {
        elapsedMs: elapsed,
        profile: searchProfile,
        alphaBetaCalls: perfStats.alphaBetaCalls,
        legalMovesSearched: perfStats.legalMovesSearched,
        legalityChecks,
        legalityCheckMs: perfStats.legalityCheckMs,
        illegalMovesSkipped: perfStats.illegalMovesSkipped,
        kingSafety: collectSearchMetrics ? {
            fullChecks: perfStats.kingSafetyFullChecks,
            fastSkips: perfStats.kingSafetyFastSkips,
            skipRate: legalityChecks
                ? Number((perfStats.kingSafetyFastSkips / legalityChecks * 100).toFixed(2))
                : 0,
            fullReasons: { ...perfStats.kingSafetyFullReasons },
            isCheckFromStateCalls: perfStats.isCheckFromStateCalls,
            isCheckFromStateSkipped: checkFilterAttempts
        } : null,
        checkFilter: collectSearchMetrics ? {
            attempts: checkFilterAttempts,
            rejects: perfStats.checkFilterRejects,
            fallthrough: checkFilterFallthrough,
            rejectRate: checkFilterAttempts
                ? Number((perfStats.checkFilterRejects / checkFilterAttempts * 100).toFixed(2))
                : 0,
            fullTrue: perfStats.checkFilterFullTrue,
            fullFalse: perfStats.checkFilterFullFalse
        } : null,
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
            probeNodes: perfStats.nmpProbeNodes,
            cutoffs: perfStats.nmpCutoffs,
            cutoffRate: perfStats.nmpAttempts
                ? Number((perfStats.nmpCutoffs / perfStats.nmpAttempts * 100).toFixed(2))
                : 0
        } : null,
        fastLeafEvalCount: perfStats.fastLeafEvalCount,
        fastLeafEvalMs: perfStats.fastLeafEvalMs,
        leafRelations: collectSearchMetrics ? {
            relationMs: perfStats.leafRelationsMs,
            tacticalMs: perfStats.leafTacticalMs,
            calls: perfStats.leafRelationCalls,
            dirtySlotCount: perfStats.leafDirtySlotCount,
            averageDirtySlots: perfStats.leafRelationCalls
                ? Number((perfStats.leafDirtySlotCount / perfStats.leafRelationCalls).toFixed(2))
                : 0,
            maxDirtySlots: perfStats.leafDirtySlotMax,
            attackedTargets: perfStats.leafAttackedTargets,
            averageAttackedTargets: perfStats.leafRelationCalls
                ? Number((perfStats.leafAttackedTargets / perfStats.leafRelationCalls).toFixed(2))
                : 0,
            pinChecks: perfStats.pinChecks
        } : null,
        checkpointAdvances: perfStats.checkpointAdvances,
        depthMs: collectSearchMetrics ? { ...perfStats.depthMs } : null,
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
        staticEvalCacheHits: evalHits,
        staticEvalCacheMisses: evalMisses,
        evalCacheSize: EVAL_CACHE_SIZE,
        evalCacheBytes: evalCacheKeys.byteLength + evalCacheValues.byteLength + zeroKeyValid.byteLength,
        evaluateBoardMs: perfStats.evaluateBoardMs,
        prepareSearchInfoMs: perfStats.prepareCheckMs + perfStats.prepareMoveGenMs,
        workSaved: collectSearchMetrics ? { ...perfStats.workSaved } : null,
        moveOrdering: collectSearchMetrics ? {
            topMoveSources: { ...perfStats.moveOrdering.topMoveSources },
            byDepth: Object.fromEntries(Object.keys(perfStats.moveOrdering.firstLegalMovesByDepth).map((d) => {
                const firstLegalMoves = perfStats.moveOrdering.firstLegalMovesByDepth[d] || 0;
                const firstLegalCutoffs = perfStats.moveOrdering.firstLegalCutoffsByDepth[d] || 0;
                return [d, {
                    firstLegalMoves,
                    firstLegalCutoffs,
                    firstLegalCutoffRate: firstLegalMoves
                        ? Number((firstLegalCutoffs / firstLegalMoves * 100).toFixed(2))
                        : 0,
                    averageFirstLegalMoveIndex: firstLegalMoves
                        ? Number((perfStats.moveOrdering.firstLegalMoveIndexTotalByDepth[d] / firstLegalMoves).toFixed(2))
                        : 0
                }];
            }))
        } : null,
        stagedGeneration: collectSearchMetrics ? {
            nodes: perfStats.stagedGeneration.nodes,
            stages: [...perfStats.stagedGeneration.stages],
            generated: [...perfStats.stagedGeneration.generated],
            quietSkipped: perfStats.stagedGeneration.quietSkipped,
            quietSkipRate: perfStats.stagedGeneration.nodes
                ? Number((perfStats.stagedGeneration.quietSkipped /
                    perfStats.stagedGeneration.nodes * 100).toFixed(2))
                : 0
        } : null,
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
// 吃子顺序已与是否命中无关，表的大小只影响速度：2^14..2^17 实测持平，再大会因 cache miss 变慢。
const EVAL_CACHE_SIZE = 1 << 16;
const EVAL_CACHE_MASK = EVAL_CACHE_SIZE - 1;
const evalCacheKeys = new Int32Array(EVAL_CACHE_SIZE);
const evalCacheValues = new Int32Array(EVAL_CACHE_SIZE);
// 只在校验值本身为零时需要补查有效位，避免把清空的空槽当作命中。
const zeroKeyValid = new Uint8Array(EVAL_CACHE_SIZE);
const clearEvalCache = () => {
    // 开搜时一次清空键和零键标记，热路径中的非零键无需读写代次。
    evalCacheKeys.fill(0);
    zeroKeyValid.fill(0);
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
// 每层两条，0 表示没有。着法编码的起点与落点不同，不会等于 0。
const killerMoves = new Int32Array(2 * 512);
const HISTORY_TABLE_SIZE = REL_SQUARES << 7;
const historyTable = new Int32Array(HISTORY_TABLE_SIZE);

const resetSearchHeuristics = (maxDepth) => {
    const need = Math.max(2, (maxDepth | 0) + 2);
    fillCheckInfoPool(abCheckInfoPool, need);
    fillCheckInfoPool(qsCheckInfoPool, need);
    killerMoves.fill(0);
    historyTable.fill(0);
};

// Only called between searches. Invalidate the TT by generation so a new
// game keeps the allocated buffers but cannot reuse entries from the last one.
export const resetGameSearchState = () => {
    activeSearchPieceState = null;
    searchState.board = null;
    leafPly = -1;
    transpositionTable.clear();
    transpositionTable.resetStats();
    clearEvalCache();
    resetSearchHeuristics(0);
    Object.assign(perfStats, createPerfStats());
};

const storeKillerMove = (depth, move) => {
    const index = depth * 2;
    const first = killerMoves[index];
    if (first === move) return;
    killerMoves[index + 1] = first;
    killerMoves[index] = move;
};

const addHistoryScore = (move, depth) => {
    historyTable[move] += depth * depth;
};

const getHistoryScore = (move) => historyTable[move];

// 仅在仍有车、马或炮时允许空步，避开最容易出现 zugzwang 的低子力残局。
const hasNullMoveMaterial = (color) => {
    const pieceState = searchState;
    const own = color === SIDE_RED ? pieceState.redSlots : ~pieceState.redSlots;
    return (own & pieceState.alive & pieceState.nullMoveMaterialMask) !== 0;
};

// 叶评估用的交换计算：双方都按子力从小到大出子。攻防掩码已经给出参与的槽位，
// 按槽位直接取子力，不必先解码兵种再逐类计数。结果与 calculateStaticExchangeScore 相同。
let scratchSeeTakenBit = 0;
const takeLowestSlotMaterial = (mask, slotMaterial) => {
    let bestBit = mask & -mask;
    let best = slotMaterial[31 - Math.clz32(bestBit)];
    mask ^= bestBit;
    while (mask !== 0) {
        const bit = mask & -mask;
        mask ^= bit;
        const value = slotMaterial[31 - Math.clz32(bit)];
        if (value < best) {
            best = value;
            bestBit = bit;
        }
    }
    scratchSeeTakenBit = bestBit;
    return best;
};

const calculateSlotExchangeScore = (targetValue, attackers, guards, slotMaterial) => {
    let score = targetValue;
    while (attackers !== 0 && guards !== 0) {
        const attackerValue = takeLowestSlotMaterial(attackers, slotMaterial);
        attackers ^= scratchSeeTakenBit;
        score -= attackerValue;
        if (!attackers) break;
        score += takeLowestSlotMaterial(guards, slotMaterial);
        guards ^= scratchSeeTakenBit;
    }
    return score;
};

// 每方在格 0 前留一项 0，对应将帅已被吃掉的 -1。
const ESCAPE_STRIDE = REL_SQUARES + 1;
const GENERAL_ESCAPE_MASK = new Int32Array(2 * ESCAPE_STRIDE);
for (let side = 0; side < 2; side++) {
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const base = side * DEST_OFF_STRIDE + sq;
        let mask = 0;
        for (let i = SEARCH_GENERAL_DEST_OFF[base]; i < SEARCH_GENERAL_DEST_OFF[base + 1]; i++) {
            mask |= 1 << (SEARCH_GENERAL_DEST_DATA[i] & 31);
        }
        GENERAL_ESCAPE_MASK[side * ESCAPE_STRIDE + sq + 1] = mask;
    }
}

const recordSkippedEscapes = (mask) => {
    perfStats.workSaved.safetyWordSkips++;
    while (mask) {
        mask &= mask - 1;
        perfStats.workSaved.safetyDestsSkipped++;
    }
};

const recordSafetyStats = (blackPalaceAttack, redPalaceAttack) => {
    const pieceState = searchState;
    if (!blackPalaceAttack && pieceState.redGeneralSq >= 0) {
        recordSkippedEscapes(GENERAL_ESCAPE_MASK[pieceState.redGeneralSq + 1]);
    }
    if (!redPalaceAttack && pieceState.blackGeneralSq >= 0) {
        recordSkippedEscapes(GENERAL_ESCAPE_MASK[ESCAPE_STRIDE + pieceState.blackGeneralSq + 1]);
    }
};

const leafSafety = () => {
    const pieceState = searchState;
    const blackPalaceAttack = scratchLeafPalaceAttack[1];
    const redPalaceAttack = scratchLeafPalaceAttack[0];

    // 九宫控制位图只记录空格。将帅可走方向固定，取交集后每个置位扣 50 分。
    if (collectSearchMetrics) recordSafetyStats(blackPalaceAttack, redPalaceAttack);
    let netSafety = 0;
    if (blackPalaceAttack) {
        let bits = blackPalaceAttack & GENERAL_ESCAPE_MASK[pieceState.redGeneralSq + 1];
        while (bits) {
            bits &= bits - 1;
            netSafety -= 50;
        }
    }
    if (redPalaceAttack) {
        let bits = redPalaceAttack & GENERAL_ESCAPE_MASK[ESCAPE_STRIDE + pieceState.blackGeneralSq + 1];
        while (bits) {
            bits &= bits - 1;
            netSafety += 50;
        }
    }
    return netSafety;
};

// 搜索叶：关系 + 威胁/SEE + 安全 + 汇总（要求 searchState 已载入当前局面）
const evaluateLeaf = (evalSide) => {
    const pieceState = searchState;
    const __t0 = searchProfile ? performance.now() : 0;
    const netThreat = calculateIncrementalLeafRelations(pieceState.alive, evalSide);
    const netSafety = leafSafety();

    let netTotal;
    if (leafUnityWeights) {
        netTotal = pieceState.netMaterial + pieceState.netPosition +
            netThreat + netSafety +
            (scratchLeafTotals[2] - scratchLeafTotals[5]);
    } else {
        netTotal =
            pieceState.netMaterial * leafWMaterial +
            pieceState.netPosition * leafWPosition +
            netThreat * leafWThreat +
            netSafety * leafWSafety +
            (scratchLeafTotals[2] - scratchLeafTotals[5]) * leafWMobility;
    }

    if (searchProfile) {
        perfStats.fastLeafEvalCount++;
        perfStats.fastLeafEvalMs += performance.now() - __t0;
    } else if (collectSearchMetrics) {
        perfStats.fastLeafEvalCount++;
    }
    return activeSearchInitiator === SIDE_RED ? netTotal : 0 - netTotal;
};

// 仅供测试。沿同一条路径保留槽号和检查点，逐步对照未跟踪路径的全量评估。
// 不在搜索中切换策略，也不把恒零的 LEAF_EMPTY_FRAME 用作输出帧。
export function inspectLeafPathForTest(board, moves, checkpointInterval = 0) {
    if (activeSearchPieceState || leafPly !== -1) throw new Error('Search in progress');
    const state = loadSearchPieceState(board, getGameStage());
    const initialSide = activeSearchInitiator;
    const snapshot = (side) => {
        const score = evaluateLeaf(side);
        const safety = leafSafety();
        const threat = calculateIncrementalLeafRelations(state.alive, side);
        const base = (leafPly >= 0 && leafPly < LEAF_PLY_LIMIT ? leafFrameAtPly[leafPly] : LEAF_EMPTY_FRAME) * 32;
        const sources = scratchLeafSources.map((mask, slot) => state.alive & (1 << slot)
            ? mask | (frameSources[base + slot] & scratchLeafKeep) : 0);
        return {
            threat, safety, score, sources,
            mobility: [scratchLeafTotals[2], scratchLeafTotals[5]],
            palace: [...scratchLeafPalaceAttack], attacked: scratchLeafAttackedTargetMask
        };
    };
    try {
        activeSearchInitiator = SIDE_RED;
        prepareLeafThreats();
        snapshotLeafWeights();
        leafPly = 0;
        refreshLeafCheckpoint();
        return moves.map((move, i) => {
            if (move === null) recordNullTreeMove();
            else {
                const { from, to } = move;
                const captured = state.squareCodes[to];
                const slot = makeSearchMove(from, to, state.squareCodes[from], captured);
                recordLegalTreeMove(from, to, slot, captured);
            }
            const ply = leafPly;
            const side = (i + 1) & 1;
            const incremental = snapshot(side);
            leafPly = -1;
            const full = snapshot(side);
            leafPly = ply;
            if (checkpointInterval && ply % checkpointInterval === 0 && ply < LEAF_PLY_LIMIT && leafDirtySlots[ply]) {
                advanceLeafCheckpoint();
            }
            return { incremental, full };
        });
    } finally {
        leafPly = -1;
        activeSearchInitiator = initialSide;
        leafRelationScratchFresh = false;
    }
}

// 搜索用净分：完整形势评估（关系/威胁/安全/机动），仅跳过终局着法枚举；带 Zobrist 缓存
// 威胁分与轮到谁走有关，缓存键须区分行棋方。
const EVAL_BLACK_KEY = 0x5bd1e995;
const staticSearchEval = (boardHash, evalSide) => {
    const state = searchState;
    const cacheKey = boardHash ^ activeEvalKey ^ (-evalSide & EVAL_BLACK_KEY);
    const verificationKey = state.evalVerificationHash;
    const combinedKey = cacheKey ^ verificationKey;
    const cacheSlot = cacheKey & EVAL_CACHE_MASK;
    if (evalCacheKeys[cacheSlot] === combinedKey && (combinedKey !== 0 || zeroKeyValid[cacheSlot])) {
        if (collectSearchMetrics) perfStats.staticEvalCacheHits++;
        leafRelationScratchFresh = false;
        return evalCacheValues[cacheSlot];
    }
    if (collectSearchMetrics) perfStats.staticEvalCacheMisses++;
    const net = evaluateLeaf(evalSide);
    // 非零键覆盖此槽时，查找只比较键，无需复位这个标记。
    if (combinedKey === 0) zeroKeyValid[cacheSlot] = 1;
    evalCacheKeys[cacheSlot] = combinedKey;
    evalCacheValues[cacheSlot] = net;
    return net;
};

// Generate captures for normal QS nodes, or every pseudo move when the side to
// move is in check and must search all evasions.
const quiescenceMoveBuffers = [];

// 吃子打分时就按降序插入已排好的前缀，同分保留原顺序。
const insertScoredCapture = (moves, end, move, score) => {
    let i = end;
    while (i > 0 && captureSortScoreScratch[i - 1] < score) {
        moves[i] = moves[i - 1];
        captureSortScoreScratch[i] = captureSortScoreScratch[i - 1];
        i--;
    }
    moves[i] = move;
    captureSortScoreScratch[i] = score;
};

// 评估缓存命中时没有可复用的叶关系，沿用主搜的吃子生成器。
const generateQuiescenceMoves = (currentPlayer, moves) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.captureGenCount++;
    const state = searchState;
    const isRed = currentPlayer === SIDE_RED;
    const count = appendCaptures(moves, 0, isRed, captureSourceMask(isRed));
    if (count > 1) {
        const squareToSlot = state.squareToSlot;
        const material = state.slotMaterial;
        for (let i = 0; i < count; i++) {
            const move = moves[i];
            const target = squareToSlot[move & MOVE_TO_MASK];
            const attacker = squareToSlot[move >>> 7];
            // MVV-LVA 降序，同分时按叶关系的目标槽、攻击槽升序，各占 5 位。
            const score = material[target] * 16 - material[attacker];
            insertScoredCapture(moves, i, move, (score << 10) - ((target << 5) | attacker));
        }
    }
    if (searchProfile) perfStats.captureGenMs += performance.now() - __t0;
    return count;
};

// 按叶关系展开吃子，同分时保留目标槽、攻击槽升序。
const emitCapturesFromLeafRelations = (moves, targetBits) => {
    const pieceState = searchState;
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.emitCapturesFromRelCount++;
    const slotToSquare = pieceState.slotToSquare;
    const slotMaterial = pieceState.slotMaterial;
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const base = tracked ? leafFrameAtPly[leafPly] * 32 : LEAF_EMPTY_FRAME * 32;
    const keep = scratchLeafKeep;
    const own = (targetBits & pieceState.redSlots) ? ~pieceState.redSlots : pieceState.redSlots;

    // 同一批目标都属于对方，只有通过静态截断和剪枝的目标才需还原攻击者。
    let count = 0;
    while (targetBits !== 0) {
        const targetBit = targetBits & -targetBits;
        targetBits ^= targetBit;
        const targetSlot = 31 - Math.clz32(targetBit);
        // These values are shared by every attacker of this target. Keep the
        // inner loop focused on attacker-specific state and move emission.
        const toSq = slotToSquare[targetSlot];
        let attackerMask = (scratchLeafSources[targetSlot] | (frameSources[base + targetSlot] & keep)) & own;
        // 全层只有一着时无需给它打分。
        if (!targetBits && count === 0 && !(attackerMask & (attackerMask - 1))) {
            moves[count++] = (slotToSquare[31 - Math.clz32(attackerMask)] << 7) | toSq;
            break;
        }
        const victimScore = slotMaterial[targetSlot] * 16;
        while (attackerMask !== 0) {
            const attackerBit = attackerMask & -attackerMask;
            attackerMask ^= attackerBit;
            const attackerSlot = 31 - Math.clz32(attackerBit);
            const fromSq = slotToSquare[attackerSlot];
            const moverValue = slotMaterial[attackerSlot];
            insertScoredCapture(moves, count++, (fromSq << 7) | toSq, victimScore - moverValue);
        }
    }
    if (searchProfile) perfStats.emitCapturesFromRelMs += performance.now() - __t0;
    return count;
};

const QS_MATE_LOSS = -100000;
const QS_MATE_WIN = 100000;
// 按本次搜索发起方预计算，静搜无解时直接按行棋方读取。
const qsMateBySide = new Int32Array(2);

// delta pruning 安全边界。被吃子价值加此边界仍达不到 alpha/beta 时跳过该捕获。
// 取一个兵/卒/炮/士的价值（200）——棋子价值表里最弱档，对应 chess 引擎常用的 1 兵边界。
const QUIESCENCE_DELTA_MARGIN = 200;

// 找到一个能通过 delta 的目标即可停止，无需计算最大值。
const allCapturesPruned = (targetBits, slotMaterial, standPat, maximizing, alpha, beta) => {
    while (targetBits) {
        const bit = targetBits & -targetBits;
        targetBits ^= bit;
        const victim = slotMaterial[31 - Math.clz32(bit)];
        if (maximizing
            ? standPat + victim + QUIESCENCE_DELTA_MARGIN >= alpha
            : standPat - victim - QUIESCENCE_DELTA_MARGIN <= beta) return false;
    }
    return true;
};

const recordCaptureSort = (moveCount) => {
    perfStats.quiescenceCaptureMoves += moveCount;
    if (moveCount > 1) perfStats.workSaved.qsCaptureSortRan++;
    else perfStats.workSaved.qsCaptureSortSkipped++;
};

const quiescence = (
    alpha, beta, currentPlayer, boardHash, qsPly, knownInCheck
) => {
    const maximizing = currentPlayer === activeSearchInitiator;
    if (collectSearchMetrics) perfStats.quiescenceCalls++;
    // 未被将时只估分一次，达到边界就不进入走子循环。被将时没有静态截断。
    let standPat = 0;
    if (!knownInCheck) {
        standPat = staticSearchEval(boardHash, currentPlayer);
        if (maximizing ? standPat >= beta : standPat <= alpha) return standPat;
    }
    return continueQuiescence(
        alpha, beta, currentPlayer, boardHash, qsPly, knownInCheck, maximizing, standPat
    );
};

const continueQuiescence = (
    alpha, beta, currentPlayer, boardHash, qsPly, knownInCheck, maximizing, standPat
) => {
    const state = searchState;
    if (qsPly >= SEARCH_QUIESCENCE_DEPTH) {
        // Only checked positions recurse past the capture horizon. Compare
        // ancestors two plies apart so the side to move also matches.
        if (qsPly >= MAX_QUIESCENCE_PLY) return 0;
        const verificationHash = state.evalVerificationHash;
        for (let ply = qsPly - 2; ply >= SEARCH_QUIESCENCE_DEPTH; ply -= 2) {
            if (qsPathHashes[ply] === boardHash &&
                qsPathVerificationHashes[ply] === verificationHash) {
                // The previous move gave check. Make the AI change its own
                // repeating check, and score an opponent's cycle as neutral.
                return maximizing ? 0 : QS_MATE_LOSS;
            }
        }
        qsPathHashes[qsPly] = boardHash;
        qsPathVerificationHashes[qsPly] = verificationHash;
    }
    let checkInfo = NO_CHECK_INFO;
    if (knownInCheck) {
        checkInfo = acquireCheckInfo(qsCheckInfoPool, qsPly);
        collectCheckersFromState(currentPlayer, checkInfo);
    }
    let targetBits = 0;
    let canPruneCapture = false;
    if (!knownInCheck) {
        if (maximizing) {
            if (standPat > alpha) alpha = standPat;
        } else if (standPat < beta) beta = standPat;
        // 子力价值非负。连零价值吃子都不会被剪时，可以跳过本层的子力扫描。
        canPruneCapture = maximizing
            ? standPat + QUIESCENCE_DELTA_MARGIN < alpha
            : standPat - QUIESCENCE_DELTA_MARGIN > beta;
        if (leafRelationScratchFresh) {
            targetBits = scratchLeafAttackedTargetMask &
                (currentPlayer === SIDE_RED ? ~state.redSlots : state.redSlots);
            if (!targetBits) {
                if (canPruneCapture && collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                return standPat;
            }
            if (canPruneCapture) {
                if (allCapturesPruned(targetBits, state.slotMaterial, standPat, maximizing, alpha, beta)) {
                    if (collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                    return standPat;
                }
                // 只有一个目标时，所有攻击子都通过了当前边界。窗口收紧后再检查。
                canPruneCapture = (targetBits & (targetBits - 1)) !== 0;
            }
        } else if (canPruneCapture) {
            // 缓存命中时沿用将帅价值作为上界。
            const maxVictim = state.materialValues[1];
            if (maximizing
                ? standPat + maxVictim + QUIESCENCE_DELTA_MARGIN < alpha
                : standPat - maxVictim - QUIESCENCE_DELTA_MARGIN > beta) {
                if (collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                return standPat;
            }
        }
    }

    let moves = quiescenceMoveBuffers[qsPly];
    if (!moves) {
        moves = createMoveList();
        quiescenceMoveBuffers[qsPly] = moves;
    }
    let moveCount;
    if (knownInCheck) {
        moveCount = generateCheckEvasions(moves, currentPlayer, checkInfo);
    } else if (targetBits) {
        moveCount = emitCapturesFromLeafRelations(moves, targetBits);
    } else {
        moveCount = generateQuiescenceMoves(currentPlayer, moves);
    }
    if (collectSearchMetrics && !knownInCheck) recordCaptureSort(moveCount);
    if (moveCount === 0) return knownInCheck ? qsMateBySide[currentPlayer] : standPat;

    if (knownInCheck) {
        sortSearchMoves(moves, moveCount, 0, 0, 0, false);
    }

    const nextPlayer = currentPlayer ^ 1;
    const checkedGeneralSq = knownInCheck
        ? (currentPlayer === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq)
        : -1;
    let bestEval = knownInCheck ? (maximizing ? -SEARCH_INF : SEARCH_INF) : standPat;
    const parentVerifyHash = state.evalVerificationHash;
    const parentPosition = state.netPosition;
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
        if (canPruneCapture) {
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
        // 静搜沿用上层检查点，确认合法后再记录本步影响的格子。
        const undoCapturedSlot = makeSearchMove(fromSq, toSq, moverCode, capturedCode);
        const checkStart = searchProfile ? performance.now() : 0;
        const receivesCheck = knownChecksResolved
            ? moveReceivesCheckAfterKnownResolution(
                currentPlayer, fromSq, toSq
            )
            : moveReceivesCheck(
                currentPlayer, fromSq, toSq, knownInCheck, checkInfo, capturedCode
            );
        if (searchProfile) perfStats.legalityCheckMs += performance.now() - checkStart;
        if (receivesCheck) {
            if (collectSearchMetrics) perfStats.illegalMovesSkipped++;
            unmakeSearchMove(
                fromSq, toSq, undoCapturedSlot,
                moverCode, capturedCode, parentVerifyHash, parentPosition
            );
            continue;
        }
        recordLegalTreeMove(fromSq, toSq, undoCapturedSlot, capturedCode);
        const nextHash = boardHash ^ moveHashDelta;
        const childInCheck = moveGivesCheck(
            nextPlayer, fromSq, toSq, moverCode
        );
        legalMovesFound++;
        if (collectSearchMetrics) perfStats.legalMovesSearched++;
        // 下一层已到静搜终点且未被将时，递归入口只会静态评估后返回。
        // 被将仍须递归搜索全部解将。
        const value = qsPly + 1 >= SEARCH_QUIESCENCE_DEPTH && !childInCheck
            ? staticSearchEval(nextHash, nextPlayer)
            : quiescence(
                alpha, beta, nextPlayer, nextHash, qsPly + 1, childInCheck
            );
        leafPly--;
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot,
            moverCode, capturedCode, parentVerifyHash, parentPosition
        );

        if (maximizing) {
            if (value > bestEval) bestEval = value;
            if (value > alpha) {
                alpha = value;
                canPruneCapture = !knownInCheck && standPat + QUIESCENCE_DELTA_MARGIN < alpha;
            }
        } else {
            if (value < bestEval) bestEval = value;
            if (value < beta) {
                beta = value;
                canPruneCapture = !knownInCheck && standPat - QUIESCENCE_DELTA_MARGIN > beta;
            }
        }
        if (beta <= alpha) break;
    }
    if (knownInCheck && legalMovesFound === 0) {
        return qsMateBySide[currentPlayer];
    }
    return bestEval;
};

const ANALYSIS_PV_CACHE_SIZE = 1 << 12;

class AnalysisPv {
    constructor(stride) {
        this.stride = stride;
        this.moves = new Uint16Array(stride * stride);
        this.lengths = new Uint32Array(stride);
        this.entries = new Float64Array(ANALYSIS_PV_CACHE_SIZE * 6);
        this.cachedMoves = new Uint16Array(ANALYSIS_PV_CACHE_SIZE * stride);
    }

    prepend(depth, move) {
        const offset = depth * this.stride;
        const childOffset = offset - this.stride;
        const length = this.lengths[depth - 1];
        this.moves[offset] = move;
        for (let i = 0; i < length; i++) this.moves[offset + 1 + i] = this.moves[childOffset + i];
        this.lengths[depth] = length + 1;
    }

    read(key, check, depth, score, flag, move) {
        const slot = (key + check) & (ANALYSIS_PV_CACHE_SIZE - 1);
        const entry = slot * 6;
        const source = slot * this.stride;
        const data = this.entries;
        if (data[entry] !== depth || data[entry + 1] !== key ||
            data[entry + 2] !== check || data[entry + 3] !== score ||
            data[entry + 4] !== flag || this.cachedMoves[source] !== move) return false;
        const target = depth * this.stride;
        const length = data[entry + 5];
        for (let i = 0; i < length; i++) this.moves[target + i] = this.cachedMoves[source + i];
        this.lengths[depth] = length;
        return true;
    }

    store(key, check, depth, score, flag) {
        const slot = (key + check) & (ANALYSIS_PV_CACHE_SIZE - 1);
        const entry = slot * 6;
        const target = slot * this.stride;
        const source = depth * this.stride;
        const data = this.entries;
        const length = this.lengths[depth];
        data[entry] = depth;
        data[entry + 1] = key;
        data[entry + 2] = check;
        data[entry + 3] = score;
        data[entry + 4] = flag;
        data[entry + 5] = length;
        for (let i = 0; i < length; i++) this.cachedMoves[target + i] = this.moves[source + i];
    }
}

// searchFrontier 的统计。单独成函数，让热循环的字节码保持短小。
const recordFrontierNode = (moves, moveCount, ttMove, killer0, killer1) => {
    perfStats.stagedGeneration.nodes++;
    recordTopMoveSource(moves, moveCount, ttMove, killer0, killer1);
};

const recordFrontierMove = (legalMovesFound, moveIndex) => {
    perfStats.legalMovesSearched++;
    if (legalMovesFound === 1) recordFirstLegalMove(1, moveIndex);
};

const recordFrontierCutoff = (legalMovesFound, nextStage) => {
    if (legalMovesFound === 1) recordFirstLegalCutoff(1);
    if (nextStage < 4) perfStats.stagedGeneration.quietSkipped++;
};

// 剩余深度为 1、未被将且不记主变的节点。约七成着法在这里试走，它用不到空步、减深、检查点和主搜递归。
// 单独成函数后机器码小得多。逻辑与 alphaBeta 在 d = 1 时完全相同，改动其中一个时另一个必须同步。
const searchFrontier = (alpha, beta, currentPlayer, searchDepth, boardHash) => {
    const state = searchState;
    const parentVerifyHash = state.evalVerificationHash;
    const ttKey = (boardHash << 1) | currentPlayer;
    const ttBase = transpositionTable.retrieve(ttKey, parentVerifyHash);
    let ttMove = 0;
    if (ttBase >= 0) {
        const ttData = transpositionTable.data;
        const ttWord0 = ttData[ttBase];
        const ttWord1 = ttData[ttBase + 1];
        ttMove = ttWord1 >>> TT_W1_MOVE_SHIFT;
        if ((ttWord0 >>> TT_W0_DEPTH_SHIFT) >= 1) {
            const ttFlag = (ttWord0 >>> TT_W0_FLAG_SHIFT) & 3;
            const ttValue = (ttWord1 << 14) >> 14;
            if (ttFlag === TT_FLAG_EXACT ||
                (ttFlag === TT_FLAG_LOWER && ttValue >= beta) ||
                (ttFlag === TT_FLAG_UPPER && ttValue <= alpha)) return ttValue;
        }
    }

    const maximizing = currentPlayer === activeSearchInitiator;
    const originalAlpha = alpha;
    const originalBeta = beta;
    const plyFromRoot = searchDepth - 1;
    let moves = playStagedMoveBuffers[plyFromRoot];
    if (!moves) {
        moves = createMoveList();
        playStagedMoveBuffers[plyFromRoot] = moves;
    }
    const nextPlayer = currentPlayer ^ 1;
    const killer0 = killerMoves[plyFromRoot * 2];
    const killer1 = killerMoves[plyFromRoot * 2 + 1];
    let nextStage = ttMove ? 0 : killer0 ? 1 : 2;
    let moveCount = 0;
    let bestEval = maximizing ? -SEARCH_INF : SEARCH_INF;
    let bestMove = 0;
    let legalMovesFound = 0;
    let ownLines = GENERAL_REL_LINE, enemyLines = GENERAL_REL_LINE;
    const parentPosition = state.netPosition;
    const codes = state.squareCodes;
    for (let moveIndex = 0; ; moveIndex++) {
        if (moveIndex >= moveCount) {
            if (nextStage >= 4) break;
            nextStage = advanceTrueStagedMoves(
                moves, moveCount, nextStage, currentPlayer, ttMove, killer0, killer1
            );
            if (collectSearchMetrics && moveCount === 0) {
                recordFrontierNode(moves, scratchMoveCount, ttMove, killer0, killer1);
            }
            if (scratchMoveCount === moveCount) break;
            moveCount = scratchMoveCount;
            if (nextStage === 4) {
                // 安静着通常要全部试完，将线状况只查一次，供各着共用。
                const red = currentPlayer === SIDE_RED;
                ownLines = openGeneralLines(red ? state.redGeneralSq : state.blackGeneralSq, !red);
                enemyLines = openGeneralLines(red ? state.blackGeneralSq : state.redGeneralSq, red);
            }
        }
        const move = moves[moveIndex];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = codes[fromSq];
        const capturedCode = codes[toSq];
        const undoCapturedSlot = makeSearchMove(fromSq, toSq, moverCode, capturedCode);
        const checkStart = searchProfile ? performance.now() : 0;
        const receivesCheck = moveReceivesCheck(
            currentPlayer, fromSq, toSq, false, NO_CHECK_INFO, capturedCode, ownLines
        );
        if (searchProfile) perfStats.legalityCheckMs += performance.now() - checkStart;
        if (receivesCheck) {
            if (collectSearchMetrics) perfStats.illegalMovesSkipped++;
            unmakeSearchMove(
                fromSq, toSq, undoCapturedSlot,
                moverCode, capturedCode, parentVerifyHash, parentPosition
            );
            continue;
        }
        recordLegalTreeMove(fromSq, toSq, undoCapturedSlot, capturedCode);
        const nextHash = boardHash ^ moveHashDelta;
        const childInCheck = moveGivesCheck(nextPlayer, fromSq, toSq, moverCode, enemyLines);
        legalMovesFound++;
        if (collectSearchMetrics) recordFrontierMove(legalMovesFound, moveIndex);

        // 非首着且窗口够宽时先空窗，看起来能改进再全窗回搜。循环只为让静搜保持一个调用点。
        let probe = legalMovesFound > 1 && (beta - alpha) > NULL_WINDOW;
        if (collectSearchMetrics && probe) perfStats.pvsAttempts++;
        let value;
        for (;;) {
            if (collectSearchMetrics) perfStats.alphaBetaCalls++;
            value = quiescence(
                probe && !maximizing ? beta - NULL_WINDOW : alpha,
                probe && maximizing ? alpha + NULL_WINDOW : beta,
                nextPlayer, nextHash, 0, childInCheck
            );
            if (!probe || (maximizing ? value <= alpha : value >= beta)) break;
            probe = false;
            if (collectSearchMetrics) perfStats.pvsReSearches++;
        }
        leafPly--;
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot,
            moverCode, capturedCode, parentVerifyHash, parentPosition
        );

        if (maximizing ? value <= bestEval : value >= bestEval) continue;
        bestEval = value;
        bestMove = move;
        if (maximizing) alpha = Math.max(alpha, value);
        else beta = Math.min(beta, value);
        if (beta <= alpha) {
            if (collectSearchMetrics) recordFrontierCutoff(legalMovesFound, nextStage);
            if (capturedCode === 0) {
                storeKillerMove(plyFromRoot, move);
                addHistoryScore(move, 1);
            }
            break;
        }
    }

    if (legalMovesFound === 0) return maximizing ? -100000 + plyFromRoot : 100001;
    const flag = bestEval <= originalAlpha ? TT_FLAG_UPPER
        : bestEval >= originalBeta ? TT_FLAG_LOWER : TT_FLAG_EXACT;
    transpositionTable.store(ttKey, parentVerifyHash, 1, bestEval, flag, bestMove);
    return bestEval;
};

const alphaBeta = (
    d, alpha, beta, currentPlayer, searchDepth, boardHash, allowNull, knownInCheck, pv
) => {
    if (collectSearchMetrics) perfStats.alphaBetaCalls++;
    if (pv) pv.lengths[d] = 0;

    if (d === 0) {
        return quiescence(
            alpha, beta, currentPlayer, boardHash, 0, knownInCheck
        );
    }
    if (d === 1 && !knownInCheck && !pv) {
        return searchFrontier(alpha, beta, currentPlayer, searchDepth, boardHash);
    }

    const stagedPieceState = searchState;
    const parentVerifyHash = stagedPieceState.evalVerificationHash;
    // TT 只取低位索引，分析模式的主变缓存还会比较完整的 33 位键。
    const ttKey = pv ? (boardHash | 0) * 2 + currentPlayer : (boardHash << 1) | currentPlayer;
    const ttBase = transpositionTable.retrieve(ttKey, parentVerifyHash);
    let ttMove = 0;
    if (ttBase >= 0) {
        const ttData = transpositionTable.data;
        const ttWord0 = ttData[ttBase];
        const ttWord1 = ttData[ttBase + 1];
        ttMove = ttWord1 >>> TT_W1_MOVE_SHIFT;
        const ttDepth = ttWord0 >>> TT_W0_DEPTH_SHIFT;
        if (ttDepth >= d) {
            const ttFlag = (ttWord0 >>> TT_W0_FLAG_SHIFT) & 3;
            const ttValue = (ttWord1 << 14) >> 14;
            const cutoff = ttFlag === TT_FLAG_EXACT ||
                (ttFlag === TT_FLAG_LOWER && ttValue >= beta) ||
                (ttFlag === TT_FLAG_UPPER && ttValue <= alpha);
            if (cutoff && (!pv || (ttDepth === d && ttMove !== 0 && pv.read(
                ttKey, parentVerifyHash, d, ttValue, ttFlag, ttMove
            )))) return ttValue;
        }
    }

    const maximizing = currentPlayer === activeSearchInitiator;
    const originalAlpha = alpha;
    const originalBeta = beta;
    const plyFromRoot = searchDepth - d;
    let checkInfo = NO_CHECK_INFO;
    const checkedGeneralSq = knownInCheck
        ? (currentPlayer === SIDE_RED
            ? stagedPieceState.redGeneralSq
            : stagedPieceState.blackGeneralSq)
        : -1;
    // TT 截断后才问是否被将。子节点带 knownInCheck；空步子节点为未将军。
    const checkStarted = searchProfile ? performance.now() : 0;
    if (knownInCheck) {
        checkInfo = acquireCheckInfo(abCheckInfoPool, plyFromRoot);
        collectCheckersFromState(currentPlayer, checkInfo);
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
            moves, currentPlayer, checkInfo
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
    const canNmp = allowNull && !pv &&
        !knownInCheck &&
        d >= searchNmpMinDepth &&
        (beta - alpha) <= NULL_WINDOW &&
        Math.abs(alpha) < 90000 &&
        Math.abs(beta) < 90000 &&
        hasNullMoveMaterial(currentPlayer);
    if (canNmp) {
        const reduction = Math.min(searchNmpReduction, d - 1);
        const nullDepth = d - 1 - reduction;
        const probeStartNodes = collectSearchMetrics ? perfStats.alphaBetaCalls : 0;
        if (collectSearchMetrics) perfStats.nmpAttempts++;
        recordNullTreeMove();
        const nullValue = maximizing
            ? alphaBeta(
                nullDepth, beta - NULL_WINDOW, beta, nextPlayer,
                searchDepth, boardHash, false, false, null
            )
            : alphaBeta(
                nullDepth, alpha, alpha + NULL_WINDOW, nextPlayer,
                searchDepth, boardHash, false, false, null
            );
        if (collectSearchMetrics) perfStats.nmpProbeNodes += perfStats.alphaBetaCalls - probeStartNodes;
        leafPly--;
        if ((maximizing && nullValue >= beta) || (!maximizing && nullValue <= alpha)) {
            if (collectSearchMetrics) perfStats.nmpCutoffs++;
            return nullValue;
        }
    }

    // 子树只会改写更深层的杀手着，本层的两条在整个循环中不变。
    const killer0 = killerMoves[plyFromRoot * 2];
    const killer1 = killerMoves[plyFromRoot * 2 + 1];
    let nextTrueStagedStage = 4;
    if (!knownInCheck) {
        if (collectSearchMetrics) perfStats.stagedGeneration.nodes++;
        // 杀手着成对清空，新着总是写入第一项。跳过必为空的前缀阶段。
        const firstStage = ttMove ? 0 : killer0 ? 1 : 2;
        nextTrueStagedStage = advanceTrueStagedMoves(
            moves, 0, firstStage, currentPlayer,
            ttMove, killer0, killer1
        );
        moveCount = scratchMoveCount;
    } else {
        sortSearchMoves(moves, moveCount, ttMove, killer0, killer1, knownInCheck);
    }
    if (collectSearchMetrics) recordTopMoveSource(moves, moveCount, ttMove, killer0, killer1);

    let bestEval = maximizing ? -SEARCH_INF : SEARCH_INF;
    let bestMove = 0;
    let legalMovesFound = 0;

    // 在首批着法生成后、首次试走前刷新一次，后续兄弟着共享这个检查点。
    if (d >= LEAF_CHECKPOINT_MIN_DEPTH && moveCount && leafPly < LEAF_PLY_LIMIT &&
        leafDirtySlots[leafPly] !== 0) {
        advanceLeafCheckpoint();
    }
    const parentPosition = stagedPieceState.netPosition;
    const codes = stagedPieceState.squareCodes;
    const lmrAllowed = !knownInCheck && d >= searchLmrMinDepth;
    const childDepth = d - 1;
    for (let moveIndex = 0; ; moveIndex++) {
        if (moveIndex >= moveCount) {
            // 应将一次生成全部着法。普通节点完成安静着阶段后同样无需再请求下一批。
            if (nextTrueStagedStage >= 4) break;
            const before = moveCount;
            nextTrueStagedStage = advanceTrueStagedMoves(
                moves, before, nextTrueStagedStage, currentPlayer,
                ttMove, killer0, killer1
            );
            moveCount = scratchMoveCount;
            if (moveCount === before) break;
        }
        const move = moves[moveIndex];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = codes[fromSq];
        const capturedCode = codes[toSq];
        const isCapture = capturedCode !== 0;
        const knownChecksResolved = knownInCheck &&
            fromSq !== checkedGeneralSq &&
            (checkInfo.count === 1 || !isCannonScreenSquare(fromSq, checkInfo));
        const undoCapturedSlot = makeSearchMove(
            fromSq, toSq, moverCode, capturedCode
        );
        const checkStart = searchProfile ? performance.now() : 0;
        const receivesCheck = knownChecksResolved
            ? moveReceivesCheckAfterKnownResolution(
                currentPlayer, fromSq, toSq
            )
            : moveReceivesCheck(
                currentPlayer, fromSq, toSq, knownInCheck, checkInfo, capturedCode
            );
        if (searchProfile) perfStats.legalityCheckMs += performance.now() - checkStart;
        if (receivesCheck) {
            if (collectSearchMetrics) perfStats.illegalMovesSkipped++;
            unmakeSearchMove(
                fromSq, toSq, undoCapturedSlot,
                moverCode, capturedCode, parentVerifyHash, parentPosition
            );
            continue;
        }
        recordLegalTreeMove(fromSq, toSq, undoCapturedSlot, capturedCode);
        const nextHash = boardHash ^ moveHashDelta;
        const childInCheck = moveGivesCheck(nextPlayer, fromSq, toSq, moverCode);
        legalMovesFound++;
        if (collectSearchMetrics && legalMovesFound === 1) recordFirstLegalMove(d, moveIndex);
        if (collectSearchMetrics) perfStats.legalMovesSearched++;
        // LMR：未将军时，靠后的安静着先减深空窗；看起来能改进 α/β 再全深回搜
        const canLmr = lmrAllowed &&
            !isCapture &&
            legalMovesFound >= searchLmrMinMove &&
            move !== ttMove &&
            move !== killer0 &&
            move !== killer1;

        // 树内 PVS：非首着且窗口够宽时先空窗；fail-high 再全窗回搜
        const pvsEligible = legalMovesFound > 1 && (beta - alpha) > NULL_WINDOW;

        let reducedDepth = childDepth;
        if (canLmr) {
            let reduction = (d <= LMR_TABLE_DEPTH_MAX && legalMovesFound <= LMR_TABLE_MOVE_MAX)
                ? LMR_REDUCTION[d * LMR_TABLE_STRIDE + legalMovesFound]
                : (Math.log(d) * Math.log(legalMovesFound) / Math.LN2) | 0;
            if (reduction < 1) reduction = 1;
            const maxReduction = Math.min(searchLmrMaxReduction, d - 2);
            if (reduction > maxReduction) reduction = maxReduction;
            reducedDepth -= reduction;
            if (collectSearchMetrics) perfStats.lmrAttempts++;
        }

        let value;
        let childRecorded = true;
        if (!canLmr && !pvsEligible) {
            value = alphaBeta(
                childDepth, alpha, beta, nextPlayer,
                searchDepth, nextHash, true, childInCheck, pv
            );
        } else {
            // 静搜不产生主变，空窗结果可以直接使用。
            childRecorded = childDepth === 0;
            const nullAlpha = maximizing ? alpha : beta - NULL_WINDOW;
            const nullBeta = maximizing ? alpha + NULL_WINDOW : beta;
            if (canLmr) {
                value = alphaBeta(
                    reducedDepth, nullAlpha, nullBeta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck, null
                );
            } else {
                if (collectSearchMetrics) perfStats.pvsAttempts++;
                value = alphaBeta(
                    childDepth, nullAlpha, nullBeta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck, null
                );
            }
            const improves = maximizing ? value > alpha : value < beta;
            if (improves && canLmr) {
                if (collectSearchMetrics) perfStats.lmrReSearches++;
                if (pvsEligible) {
                    if (collectSearchMetrics) perfStats.pvsAttempts++;
                    value = alphaBeta(
                        childDepth, nullAlpha, nullBeta, nextPlayer,
                        searchDepth, nextHash, true, childInCheck, null
                    );
                    if (maximizing ? value > alpha : value < beta) {
                        if (collectSearchMetrics) perfStats.pvsReSearches++;
                        value = alphaBeta(
                            childDepth, alpha, beta, nextPlayer,
                            searchDepth, nextHash, true, childInCheck, pv
                        );
                        childRecorded = true;
                    }
                } else {
                    value = alphaBeta(
                        childDepth, alpha, beta, nextPlayer,
                        searchDepth, nextHash, true, childInCheck, pv
                    );
                    childRecorded = true;
                }
            } else if (improves) {
                if (collectSearchMetrics) perfStats.pvsReSearches++;
                value = alphaBeta(
                    childDepth, alpha, beta, nextPlayer,
                    searchDepth, nextHash, true, childInCheck, pv
                );
                childRecorded = true;
            }
        }
        // A reduced or null-window probe can improve the recorded line even
        // when it fails against the inherited window.
        if (pv && !childRecorded && (maximizing ? value > bestEval : value < bestEval)) {
            value = alphaBeta(
                childDepth, alpha, beta, nextPlayer, searchDepth, nextHash, true, childInCheck, pv
            );
        }
        leafPly--;
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot,
            moverCode, capturedCode, parentVerifyHash, parentPosition
        );

        // 已搜过的最佳值已用于收紧窗口，未改进的子节点不必再更新边界。
        if (maximizing ? value <= bestEval : value >= bestEval) continue;
        bestEval = value;
        bestMove = move;
        if (pv) pv.prepend(d, move);
        if (maximizing) alpha = Math.max(alpha, value);
        else beta = Math.min(beta, value);

        if (beta <= alpha) {
            if (collectSearchMetrics) {
                if (legalMovesFound === 1) recordFirstLegalCutoff(d);
                if (nextTrueStagedStage < 4) perfStats.stagedGeneration.quietSkipped++;
            }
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
    transpositionTable.store(ttKey, parentVerifyHash, d, bestEval, flag, bestMove);
    if (pv) pv.store(ttKey, parentVerifyHash, d, bestEval, flag);
    return bestEval;
};


const scratchRootCheckInfo = createCheckInfo();

const searchPlayRootMove = (scores, index, depth, alpha, side, hash, inCheck) => {
  const remaining = depth - 1;
  if (index === 0 || alpha === -SEARCH_INF) {
    scores[index] = alphaBeta(remaining, -SEARCH_INF, SEARCH_INF, side, depth, hash, true, inCheck, null);
    return Math.max(alpha, scores[index]);
  }
  const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, hash, true, inCheck, null);
  if (probe > alpha) {
    const score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, hash, true, inCheck, null);
    scores[index] = score;
    return Math.max(alpha, score);
  }
  // A fail-low gives an upper bound. Keep the previous iteration's ordering score.
  if (scores[index] > alpha) scores[index] = alpha - 1;
  return alpha;
};

const createAnalysisRootMoveSearcher = (sequences, exactRootLimit) => {
  let pv;
  return (scores, index, depth, alpha, side, hash, inCheck, move) => {
    pv ??= new AnalysisPv(depth);
    const remaining = depth - 1;
    let score;
    if (index === 0 || alpha === -SEARCH_INF) {
      score = alphaBeta(remaining, -SEARCH_INF, SEARCH_INF, side, depth, hash, false, inCheck, pv);
      scores[index] = score;
    } else if (exactRootLimit > 0 && index >= exactRootLimit) {
      score = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, hash, false, inCheck, pv);
      if (score > alpha) {
        score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, hash, false, inCheck, pv);
        scores[index] = score;
      } else if (scores[index] > alpha) {
        scores[index] = alpha - 1;
      }
    } else {
      const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, hash, true, inCheck, null);
      score = probe;
      if (probe <= alpha) {
        score = alphaBeta(remaining, -SEARCH_INF, alpha + NULL_WINDOW, side, depth, hash, false, inCheck, pv);
      }
      if (score > alpha) {
        score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, hash, false, inCheck, pv);
      }
      scores[index] = score;
    }

    const sequence = [move];
    const offset = remaining * depth;
    for (let i = 0; i < pv.lengths[remaining]; i++) sequence.push(pv.moves[offset + i]);
    sequences.set(move, sequence);
    return Math.max(alpha, score);
  };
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
  activeSearchPieceState = loadSearchPieceState(board, gameStage);
  const rootPieceState = searchState;
  const rootGeneralSq = side === SIDE_RED
    ? rootPieceState.redGeneralSq : rootPieceState.blackGeneralSq;
  const bookMove = openingBook.getBookMoveFromState(rootPieceState, ply);
  if (bookMove) {
    const fromSq = bookMove.from.r * 9 + bookMove.from.c;
    const toSq = bookMove.to.r * 9 + bookMove.to.c;
    const moverCode = rootPieceState.squareCodes[fromSq];
    const encodedBook = (fromSq << 7) | toSq;
    if (rootGeneralSq >= 0 && moverCode && ((moverCode < 8) === (side === SIDE_RED)) &&
        !excludedRootMoveSet.has(encodedBook)) {
      const inCheck = isKingInCheckAtSquare(side, rootGeneralSq);
      const checkInfo = inCheck
        ? collectCheckersFromState(side, scratchRootCheckInfo)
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
  prepareLeafThreats();
  const maxDepth = Math.max(1, depth | 0);
  transpositionTable.resize(TT_DEFAULT_SIZE);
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
        VALUE_WEIGHTS.mobility,
        searchLmrMinDepth
      ].join(':');
  transpositionTable.beginSearch(
    true,
    searchContext.ttMaxAge,
    ttReuseScope,
    searchContext.ttSearchPly
  );
  clearEvalCache();
  activeSearchInitiator = side;
  qsMateBySide[side] = QS_MATE_LOSS;
  qsMateBySide[side ^ 1] = QS_MATE_WIN;
  activeEvalKey = zobristHasher.evalInitiatorKeys[side];
  resetSearchHeuristics(maxDepth);
  // 根节点扫描一次，子节点从父着的增量判将复用结果。
  if (collectSearchMetrics) perfStats.isCheckFromStateCalls++;
  const rootInCheck = isKingInCheckAtSquare(side, rootGeneralSq);
  if (rootInCheck) collectCheckersFromState(side, scratchRootCheckInfo);
  const rootCheckInfo = rootInCheck ? scratchRootCheckInfo : null;

  // 收集根节点走法（只做一次）：编码整数 + 平行分数
  const rootMoves = [];
  const rootScores = [];

  const wantRed = side === SIDE_RED;
  if (rootInCheck) {
    const evasionMoves = [];
    appendLegalEvasions(evasionMoves, side, rootCheckInfo);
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
  const parentVerifyHash = rootPieceState.evalVerificationHash;
  const parentPosition = rootPieceState.netPosition;
  const rootHash = zobristHasher.hashFromSquareCodes(rootPieceState.squareCodes);
  const rootTTKey = (rootHash | 0) * 2 + side;
  const ttData = transpositionTable.data;

  let completedDepth = 0;

  // 各迭代深度共用同一根检查点。
  leafPly = 0;
  refreshLeafCheckpoint();

  const iterativeDepthLimit = Math.max(maxDepth, searchContext.iterativeDepthLimit | 0);
  for (let currentDepth = 1; currentDepth <= iterativeDepthLimit; currentDepth++) {
    const depthStarted = collectSearchMetrics ? performance.now() : 0;
    // 浅层最佳着 + TT 着排到最前，供本层 PVS 第一着全窗使用
    const ttBase = transpositionTable.retrieve(rootTTKey, parentVerifyHash);
    const ttMove = ttBase >= 0 ? ttData[ttBase + 1] >>> TT_W1_MOVE_SHIFT : 0;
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
      const undoCapturedSlot = makeSearchMove(
        rootFromSq, rootToSq,
        moverCode, capturedCode
      );
      recordLegalTreeMove(rootFromSq, rootToSq, undoCapturedSlot, capturedCode);
      const childHash = rootHash ^ moveHashDelta;
      const childInCheck = moveGivesCheck(
        nextSide, rootFromSq, rootToSq, moverCode
      );

      rootAlpha = searchRootMove(
        rootScores, i, currentDepth, rootAlpha, nextSide, childHash, childInCheck, encodedRootMove
      );

      leafPly--;
      unmakeSearchMove(
        rootFromSq, rootToSq,
        undoCapturedSlot, moverCode, capturedCode, parentVerifyHash, parentPosition
      );
    }

    sortRootMovesByScore();
    if (collectSearchMetrics) perfStats.depthMs[currentDepth] = performance.now() - depthStarted;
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
      parentVerifyHash,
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
  CHECK_BONUS,
  SEARCH_POSITION_VALUES,
  SIDE_BLACK,
  SIDE_RED,
  THREAT_OWN_WORST_WEIGHT,
  THREAT_WEIGHT,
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
