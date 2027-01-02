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
    SEARCH_HORSE_DEST_DATA,
    SEARCH_HORSES_BY_LEG,
    blockersOnRay,
    rayBlockers,
    rayThreeBlockers,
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
    framePinCandidates,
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
    TT_KEY_BITS,
    TT_W0_CHECK_MASK,
    TT_W0_DEPTH_SHIFT,
    TT_W1_MOVE_SHIFT
} from './transposition-table.js';

const MOVE_TO_MASK = 0x7f;
// V8 把 64 字节以内的类型化数组放在自己的堆里，地址会随垃圾回收移动，优化代码每次都要重新取。
// 先建 ArrayBuffer 再建视图，地址就固定，可以当作常量。
const fixedArray = (Type, length) => new Type(new ArrayBuffer(length * Type.BYTES_PER_ELEMENT));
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

// 两宫共用一个字。红方攻入黑宫的位号为 sq & 31，从位 2、11、20 各占三位。
// 黑方攻入红宫的位号再加 2，从位 5、14、23 各占三位，正好接在后面。
const RED_PALACE_ATTACK = (7 << 2) | (7 << 11) | (7 << 20);
const BLACK_PALACE_ATTACK = RED_PALACE_ATTACK << 3;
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
// 每层一字，低 8 位为检查点帧号，接着 8 位为转移目标槽，高 16 位有符号数为机动力净值。
// 安静着和空步原样继承。仅在 leafTransferSources 非零时才读取转移目标。
// 即使 32 子都有 17 步，机动力绝对值也不超过 544。
const leafInfo = new Int32Array(LEAF_PLY_LIMIT);
// 一帧 32 个 Int8 机动值，红正黑负，可按 8 个字复制，不创建临时视图。
const mobilityWords = new Int32Array(frameMobility.buffer);
let leafPly = -1; // Active only during searches using incremental leaf relations.
const scratchPinRank = fixedArray(Int8Array, 32);
const scratchPinFile = fixedArray(Int8Array, 32);
const scratchPinOnlySq = fixedArray(Int8Array, 32);

let activeSearchPieceState = null;
let activeSearchInitiator = SIDE_RED;
// 每次开搜时，按行棋方预计算评估缓存键的固定部分。
const evalKeyBySide = fixedArray(Int32Array, 2);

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
const occupancy = fixedArray(Uint16Array, ROWS + COLS);
// 局面的哈希、槽位掩码和累加值都放在这里。Chrome 和 Edge 的 V8 只有 31 位小整数，
// 这些 32 位的值若存进对象字段、模块变量，或作为参数、返回值跨函数传递，超出范围就要新建堆对象，
// d12 因此慢约 11%。类型化数组读写的是原始整数，不产生垃圾。Node 的小整数是 32 位，测不出这个差别。
const VAR_ALIVE = 0, VAR_RED_SLOTS = 1, VAR_SLIDERS = 2, VAR_GENERALS = 3, VAR_NULL_MATERIAL = 4;
const VAR_MATERIAL = 5, VAR_POSITION = 6, VAR_HASH = 7, VAR_VERIFY = 8;
// 最近一次未命中评估缓存的叶节点：沿用检查点关系的来源、受攻目标。仅在 leafRelationScratchFresh 时读取。
const VAR_LEAF_KEEP = 9, VAR_LEAF_TARGETS = 10;
// 函数之间传递的掩码：静搜要生成吃子的目标、交换计算刚取走的子、控制九宫的来源。
const VAR_CAPTURE_TARGETS = 11, VAR_SEE_TAKEN = 12, VAR_PALACE_SOURCES = 13, VAR_OWN_WORST = 14;
// 叶评估或检查点算出的机动力净值，红减黑。
const VAR_MOBILITY = 15, VAR_PALACE_ATTACK = 16;
const searchVars = new Int32Array(17);
const searchState = {
    vars: searchVars,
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
    slotCodes: fixedArray(Uint8Array, 32),
    slotMaterial: fixedArray(Int16Array, 32),
    // 无守子受攻的威胁值等于吃掉该子时的子力增量。红方视角下红子为负，黑子为正。
    unguardedThreat: fixedArray(Int16Array, 32),
    // 每个目标的敌方槽掩码在根局面确定，后续只需和当前攻守来源求交。
    enemies: fixedArray(Int32Array, 32),
    // 单攻时按攻击位的前导零数反向排表，查表可直接用 Math.clz32(attacks)。
    // 每行末尾另存无守分，下标 32 对应 Math.clz32(0)。
    singleThreat: new Int16Array(32 * 33),
    slotToSquare: fixedArray(Uint8Array, 32),
    // 各子在当前位置的叶评估查表字，随走子更新。叶评估每个局面平均重算 5 到 6 个子，不必每次反查。
    slotWord: fixedArray(Int32Array, 32),
    // 每种棋子的槽位在一次搜索中固定。吃子、撤销只翻转 alive 中的一位。
    typeSlots: fixedArray(Int32Array, 8),
    materialValues: fixedArray(Int16Array, 8),
    redGeneralSq: -1,
    blackGeneralSq: -1,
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
    searchVars[VAR_RED_SLOTS] = redSlots;
    searchVars[VAR_ALIVE] = alive;
    searchVars[VAR_SLIDERS] = typeSlots[SEARCH_TYPE.chariot] | typeSlots[SEARCH_TYPE.cannon];
    searchVars[VAR_NULL_MATERIAL] = searchVars[VAR_SLIDERS] | typeSlots[SEARCH_TYPE.horse];
    searchVars[VAR_GENERALS] = typeSlots[SEARCH_TYPE.general];
    searchVars[VAR_MATERIAL] = netMaterial;
    searchVars[VAR_POSITION] = netPosition;
    state.redGeneralSq = redGeneralSq;
    state.blackGeneralSq = blackGeneralSq;
    searchVars[VAR_VERIFY] = evalVerificationHash;
    state.slotCount = slotCount;
    return state;
};

// 槽位的兵种在搜索中固定。仅在根局面预计算，点棋与合法性探测无需填表。
const prepareLeafThreats = () => {
    const state = searchState;
    const { slotCount, slotCodes, slotMaterial } = state;
    const redSlots = searchVars[VAR_RED_SLOTS];
    // 单攻且有守时，交换收益只由目标和攻击者的固定子力决定。
    for (let target = 0; target < slotCount; target++) {
        const sign = slotCodes[target] < 8 ? -1 : 1;
        state.enemies[target] = sign < 0 ? ~redSlots : redSlots;
        state.singleThreat[target * 33 + 32] = state.unguardedThreat[target];
        for (let attacker = 0; attacker < slotCount; attacker++) {
            const gain = slotMaterial[target] - slotMaterial[attacker];
            state.singleThreat[target * 33 + 31 - attacker] = gain > 0 ? sign * (gain >> 1) : 0;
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


// 位 0..3 和 4..8 存行、列在 occupancy 中的下标，位 9..17 和 18..27 存各自的翻转掩码。
const SQUARE_OCCUPANCY = Int32Array.from(SQ_ROW, (r, sq) =>
    r | ((ROWS + SQ_COL[sq]) << 4) | ((1 << SQ_COL[sq]) << 9) | ((1 << r) << 18));

// 返回被吃子槽号（空着为 -1）。走子槽号在撤销时直接从落点取。
const makeSearchMove = (fromSq, toSq, moverCode, capturedCode) => {
    const pieces = SEARCH_PIECE_SQUARE;
    const moverBase = moverCode * REL_SQUARES;
    const moverFrom = (moverBase + fromSq) * 4;
    const moverTo = (moverBase + toSq) * 4;
    let hash = searchVars[VAR_HASH] ^ pieces[moverFrom + 2] ^ pieces[moverTo + 2];
    let verify = searchVars[VAR_VERIFY] ^ pieces[moverFrom] ^ pieces[moverTo];
    let position = searchVars[VAR_POSITION] + pieces[moverTo + 1] - pieces[moverFrom + 1];
    if (capturedCode) {
        const capturedAt = (capturedCode * REL_SQUARES + toSq) * 4;
        hash ^= pieces[capturedAt + 2];
        verify ^= pieces[capturedAt];
        position -= pieces[capturedAt + 1];
    }
    searchVars[VAR_HASH] = hash;
    searchVars[VAR_VERIFY] = verify;
    searchVars[VAR_POSITION] = position;
    return placeSearchPiece(fromSq, toSq, moverCode, capturedCode, moverTo);
};

// 主搜和静搜各自计算哈希，这里只更新棋盘和子力。
const placeSearchPiece = (fromSq, toSq, moverCode, capturedCode, moverTo) => {
    const state = searchState;
    const pieces = SEARCH_PIECE_SQUARE;
    const squareToSlot = state.squareToSlot;
    const squareCodes = state.squareCodes;
    const src = SQUARE_OCCUPANCY[fromSq];
    const moverSlot = squareToSlot[fromSq];
    const capturedSlot = squareToSlot[toSq];
    occupancy[src & 15] ^= (src >>> 9) & 511;
    occupancy[(src >>> 4) & 31] ^= src >>> 18;
    if (capturedSlot >= 0) {
        searchVars[VAR_ALIVE] ^= 1 << capturedSlot;
        searchVars[VAR_MATERIAL] += state.unguardedThreat[capturedSlot];
        if ((capturedCode & 7) === 1) {
            if (capturedCode < 8) state.redGeneralSq = -1;
            else state.blackGeneralSq = -1;
        }
    } else {
        const dst = SQUARE_OCCUPANCY[toSq];
        occupancy[dst & 15] ^= (dst >>> 9) & 511;
        occupancy[(dst >>> 4) & 31] ^= dst >>> 18;
    }
    state.slotToSquare[moverSlot] = toSq;
    state.slotWord[moverSlot] = pieces[moverTo + 3];
    squareToSlot[fromSq] = -1;
    squareToSlot[toSq] = moverSlot;
    squareCodes[fromSq] = 0;
    squareCodes[toSq] = moverCode;
    if ((moverCode & 7) === 1) {
        if (moverCode < 8) state.redGeneralSq = toSq;
        else state.blackGeneralSq = toSq;
    }
    return capturedSlot;
};

const unmakeSearchMove = (
    fromSq, toSq, capturedSlot, moverCode, capturedCode
) => {
    const state = searchState;
    const pieces = SEARCH_PIECE_SQUARE;
    const squareToSlot = state.squareToSlot;
    const squareCodes = state.squareCodes;
    const moverSlot = squareToSlot[toSq];
    const src = SQUARE_OCCUPANCY[fromSq];
    occupancy[src & 15] ^= (src >>> 9) & 511;
    occupancy[(src >>> 4) & 31] ^= src >>> 18;
    if (capturedSlot >= 0) {
        searchVars[VAR_ALIVE] ^= 1 << capturedSlot;
        searchVars[VAR_MATERIAL] -= state.unguardedThreat[capturedSlot];
        if ((capturedCode & 7) === 1) {
            if (capturedCode < 8) state.redGeneralSq = toSq;
            else state.blackGeneralSq = toSq;
        }
    } else {
        const dst = SQUARE_OCCUPANCY[toSq];
        occupancy[dst & 15] ^= (dst >>> 9) & 511;
        occupancy[(dst >>> 4) & 31] ^= dst >>> 18;
    }
    squareToSlot[toSq] = capturedSlot;
    squareCodes[toSq] = capturedCode;
    state.slotToSquare[moverSlot] = fromSq;
    state.slotWord[moverSlot] = pieces[(moverCode * REL_SQUARES + fromSq) * 4 + 3];
    squareToSlot[fromSq] = moverSlot;
    squareCodes[fromSq] = moverCode;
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

// 复用 TT 着验证表，直接查落点到将位的兵种许可。马还须检查马腿。
const movedHorseOrSoldierChecksKing = (squareCodes, generalSq, toSq, moverCode) => {
    const geometry = SPECIAL_GEOMETRY[(toSq << 7) | generalSq];
    return (geometry & (1 << moverCode)) !== 0 &&
        ((moverCode & 7) !== 3 || squareCodes[geometry >>> 16] === 0);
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

const abCheckInfoPool = [];
const allEvasionSources = new Int32Array(REL_SQUARES).fill(-1);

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
const moveReceivesCheck = (color, fromSq, toSq, wasInCheck, checkInfo, capturedCode) => {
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
    return moveExposesCheck(color, generalSq, fromSq, toSq, !wasInCheck && capturedCode !== 0, wasInCheck);
};

// 己方非将帅走子后，只可能新增直线攻击或腾腿马将。
const moveExposesCheck = (color, generalSq, fromSq, toSq, capture, evasion) => {
    const base = generalSq * REL_SQUARES;
    const fromRel = SEARCH_GENERAL_REL[base + fromSq];
    // 吃子后落点仍被占，且换成己方子。原本安全的将只需检查起点腾出的射线和马腿。
    const affected = (fromRel & (GENERAL_REL_LINE | GENERAL_REL_HORSE_LEG)) |
        (capture ? 0 : SEARCH_GENERAL_REL[base + toSq] & GENERAL_REL_LINE);
    if (collectSearchMetrics) recordExposedLines(affected, evasion);
    return affected !== 0 && exposedKingInCheck(color !== SIDE_RED, generalSq, fromRel, affected);
};

const exposedKingInCheck = (attackerIsRed, generalSq, fromRel, affected) => {
    const lines = affected & GENERAL_REL_LINE;
    return (lines !== 0 && touchedLineChecksKing(attackerIsRed, generalSq, lines)) ||
        ((fromRel & GENERAL_REL_HORSE_LEG) !== 0 &&
            unblockedHorseChecksKing(searchState.squareCodes, attackerIsRed, generalSq, fromRel));
};

// generateCheckEvasions 已确认该非将帅着法能解除所有已知将军；这里只检查走子后新暴露的攻击。
const moveReceivesCheckAfterKnownResolution = (color, fromSq, toSq) => {
    const state = searchState;
    const generalSq = color === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq;
    return moveExposesCheck(color, generalSq, fromSq, toSq, false, true);
};

// 从伪合法着法中过滤出不送将/不飞将的合法着法（UI/根节点/开局库校验）
// 搜索热路径使用延迟合法性（试走时检测），避免对剪枝未触及的着法做全量过滤
const EMPTY_MOVE_LIST = [];
const EMPTY_MOVE_SEQUENCE = [];

// 着法列表：每层一块预分配的 Uint16Array，条数由使用方自己持有。
// 生成函数统一往 moves[scratchMoveCount++] 追加：入口处把它置为列表当前条数，
// 返回后读回。普通数组的 length = 0 / length = n 会进运行时并丢弃或裁剪底层存储，
// 等于每个节点重新分配一次着法表。
// 容量按“32 个槽位全是车/炮、每子 17 步”的上界留足，标准子力远用不到这么多。
const MOVE_LIST_CAPACITY = 32 * 17;
// 着法是两个 7 位格号，16 位已足够。
const createMoveList = () => new Uint16Array(MOVE_LIST_CAPACITY);
let scratchMoveCount = 0;

const scratchLegalDests = [];
const scratchLegalEncoded = createMoveList();
const scratchLegalCheckInfo = createCheckInfo();
const filterLegalMoves = (fromSq, color, destSquares, destCount, wasInCheck, checkInfo) => {
    const validMoves = scratchLegalDests;
    validMoves.length = 0;
    const state = searchState;
    const moverCode = state.squareCodes[fromSq];
    const boardHash = searchVars[VAR_HASH];
    const parentVerifyHash = searchVars[VAR_VERIFY];
    const parentPosition = searchVars[VAR_POSITION];
    for (let i = 0; i < destCount; i++) {
        const toSq = destSquares[i];
        const capturedCode = state.squareCodes[toSq];
        const undoCapturedSlot = makeSearchMove(fromSq, toSq, moverCode, capturedCode);
        const illegal = moveReceivesCheck(
            color, fromSq, toSq, wasInCheck, checkInfo ?? NO_CHECK_INFO, 0
        );
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot, moverCode, capturedCode
        );
        searchVars[VAR_HASH] = boardHash;
        searchVars[VAR_VERIFY] = parentVerifyHash;
        searchVars[VAR_POSITION] = parentPosition;
        if (!illegal) validMoves.push(toSq);
    }
    return validMoves;
};

const captureSortScoreScratch = new Int32Array(MOVE_LIST_CAPACITY);

// 优先级越小越靠前，组内按分数降序。保留原 Int32 分数的截断语义，
// 相邻优先级间隔 2^32，合成的排序键在双精度整数精确范围内。
const searchSortKey = (move, ttMove, killer0, killer1, inCheck) => {
    const squareCodes = searchState.squareCodes;
    const materialValues = searchState.materialValues;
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
        // 吃子和非吃子杀手着同组。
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

    return (score | 0) - priority * 0x100000000;
};

// 边算键边插入。相同键保持原生成顺序。
const searchSortKeys = new Float64Array(MOVE_LIST_CAPACITY);
const sortSearchMoves = (moves, moveCount, ttMove, killer0, killer1, inCheck) => {
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.sortMovesCount++;
    if (moveCount > 1) {
        for (let i = 0; i < moveCount; i++) {
            const move = moves[i];
            const key = searchSortKey(move, ttMove, killer0, killer1, inCheck);
            let j = i;
            while (j && searchSortKeys[j - 1] < key) {
                moves[j] = moves[j - 1];
                searchSortKeys[j] = searchSortKeys[j - 1];
                j--;
            }
            moves[j] = move;
            searchSortKeys[j] = key;
        }
    }
    if (searchProfile) perfStats.sortMovesMs += performance.now() - __t0;
};

// 静搜应将时所有吃子排在安静着之前。先按主搜同样的分数和扫描顺序只排吃子。
// 将帅和炮架可以吃任意敌子。其他棋子只能吃将军子，多重将军时没有共同的吃子落点。
const generateEvasionCaptures = (moves, currentPlayer, checkInfo) => {
    const state = searchState;
    const red = currentPlayer === SIDE_RED;
    const own = searchVars[VAR_ALIVE] & (red ? searchVars[VAR_RED_SLOTS] : ~searchVars[VAR_RED_SLOTS]);
    const free = unrestrictedEvasionSlots(red ? state.redGeneralSq : state.blackGeneralSq, checkInfo);
    scratchMoveCount = appendCapturesForSlots(moves, 0, red, free & own);
    if (checkInfo.count === 1) {
        const to = checkInfo.sq[0];
        let sources = own & ~free;
        if (leafPly >= 0 && leafPly < LEAF_PLY_LIMIT) {
            const base = (leafInfo[leafPly] & 255) * REL_SQUARES;
            sources &= leafDirtySlots[leafPly] | frameWatches[base + to];
        }
        while (sources) {
            const slot = 31 - Math.clz32(sources);
            sources ^= 1 << slot;
            const move = (state.slotToSquare[slot] << 7) | to;
            appendValidatedSpecial(moves, move, currentPlayer);
        }
    }
    if (scratchMoveCount > 1) sortStagedCaptures(moves, 0, scratchMoveCount, -1, red);
    return scratchMoveCount;
};

// 吃子未截断时才生成其余应将。历史分相同时保留生成顺序。
const generateEvasionQuiets = (moves, currentPlayer, checkInfo) => {
    const count = generateCheckEvasions(moves, currentPlayer, checkInfo, true);
    return count > 1 ? insertQuiets(moves, 0, moves, count) : count;
};

// 根节点专用，着法与分数同步移动。
const sortRootSearchMoves = (moves, ttMove, inCheck, scores) => {
    for (let i = 0; i < moves.length; i++) {
        const move = moves[i];
        const score = scores[i];
        const key = searchSortKey(move, ttMove, 0, 0, inCheck);
        let j = i;
        while (j && searchSortKeys[j - 1] < key) {
            moves[j] = moves[j - 1];
            scores[j] = scores[j - 1];
            searchSortKeys[j] = searchSortKeys[j - 1];
            j--;
        }
        moves[j] = move;
        scores[j] = score;
        searchSortKeys[j] = key;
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
    // 零表示无牵制关系。马腿用符号位标记，低位保留两个马位。
    if (dir === PIN_HORSE) return geometry | 0x80000000;
    if (!dir) return 0;
    const sq = index % REL_SQUARES;
    // 棋盘边沿朝外的射线上没有牵制子。
    if ((dir === PIN_RANK_HIGH && SQ_COL[sq] === COLS - 1) ||
        (dir === PIN_RANK_LOW && SQ_COL[sq] === 0) ||
        (dir === PIN_FILE_HIGH && SQ_ROW[sq] === ROWS - 1) ||
        (dir === PIN_FILE_LOW && SQ_ROW[sq] === 0)) return 0;
    return rayDescriptor(sq, 1 << (dir - 1));
});
// 能构成直线牵制的外侧子：第一子是车、炮、将，或第二子是炮（下标加 16）。红子记 1，黑子记 2。
const LINE_PINNER = fixedArray(Uint8Array, 32);
for (const color of [0, 8]) {
    for (const type of [1, 2, 6]) LINE_PINNER[color + type] = color ? 2 : 1;
    LINE_PINNER[16 + color + 6] = color ? 2 : 1;
}

// 两个阻挡子码各占 4 位，一次取出可能构成直线牵制的双方标志。
const BLOCKER_PINNERS = new Uint8Array(256);
for (let pair = 0; pair < 256; pair++) {
    BLOCKER_PINNERS[pair] = LINE_PINNER[pair & 15] | LINE_PINNER[16 + (pair >>> 4)];
}

// 各兵种走到落点后能直接产生将军的关系。
const MOVER_CHECK_REL = fixedArray(Uint8Array, 16);
for (let code = 0; code < 16; code++) {
    MOVER_CHECK_REL[code] = LINE_PINNER[code] ? GENERAL_REL_LINE : (code & 3) === 3 ? GENERAL_REL_DIRECT : 0;
}

// 只检查一个存活的非将帅守子。若被牵制，记录它仍能保护的方向或格子。
const isPinnedGuard = (slot, ownRed) => {
    if (collectSearchMetrics) perfStats.pinChecks++;
    const state = searchState;
    const king = ownRed ? state.redGeneralSq : state.blackGeneralSq;
    if (king < 0) return false;
    const sq = state.slotToSquare[slot];
    const index = king * REL_SQUARES + sq;
    const ray = PIN_GUARD_RAY[index];
    // 既不与将同线，也不在马腿上，无法被牵制。
    if (!ray) return false;
    return checkGuardRay(slot, ownRed, index, ray, sq);
};

const checkGuardRay = (slot, ownRed, index, ray, sq) => {
    const state = searchState;
    const squareCodes = state.squareCodes;
    const enemyGeneral = ownRed ? 9 : 1;
    const enemyCannon = enemyGeneral + 5;
    let onlySq = -1, rank = -1, file = -1;
    if (ray < 0) {
        const firstHorse = (ray >>> 3) & 127;
        const secondHorse = (ray >>> 10) & 127;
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
        const firstCode = squareCodes[first];
        const secondCode = squareCodes[second];
        const pinners = BLOCKER_PINNERS[firstCode | (secondCode << 4)];
        if ((pinners & (ownRed ? 2 : 1)) === 0) return false;
        const geometry = PIN_GUARD_GEOMETRY[index];
        const between = occ & (geometry >>> 3);
        if ((between & (between - 1)) !== 0) return false;
        // 将与保护子之间已有一子时，外侧第一子必须是敌炮。中间为空时还可能被车或将钉住。
        if (between) {
            if (firstCode !== enemyCannon) return false;
            onlySq = first;
        } else {
            if (firstCode === enemyGeneral || firstCode === enemyGeneral + 1) {
                if ((geometry & 7) <= PIN_RANK_LOW) rank = SQ_ROW[sq];
                else file = SQ_COL[sq];
            }
            if (secondCode === enemyCannon) onlySq = second;
            else if (rank < 0 && file < 0) return false;
        }
    }
    scratchPinRank[slot] = rank;
    scratchPinFile[slot] = file;
    scratchPinOnlySq[slot] = onlySq;
    return true;
};

const collectPinnedGuardSlots = (interest = 0xffffffff) => {
    let guards = interest & searchVars[VAR_ALIVE] & ~searchVars[VAR_GENERALS];
    let pins = 0;
    while (guards) {
        const slot = 31 - Math.clz32(guards);
        const bit = 1 << slot;
        guards ^= bit;
        if (isPinnedGuard(slot, (searchVars[VAR_RED_SLOTS] & bit) !== 0)) pins |= bit;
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

// 点棋和应将需要同时生成空着、吃子，车炮按每个方向先空着后吃子的顺序。
const appendSearchPseudoMovesForPiece = (moves, from, code) => {
    const state = searchState;
    const codes = state.squareCodes;
    const isRed = code < 8;
    const prefix = from << 7;
    let end = scratchMoveCount;
    if ((code & 3) === 2) { // 车、炮
        const lineBase = LEAF_PIECE_SQUARE[code * REL_SQUARES + from];
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rowBits = state.rowOccupancy[r], colBits = state.colOccupancy[c];
        const rank = RANK_LINES[(lineBase & 0xfe00) | rowBits];
        const file = FILE_LINES[(lineBase >>> 16) | colBits];
        const rankMask = RANK_ROOK_CONTROL[c * RANK_OCC_COUNT + rowBits];
        const fileMask = FILE_ROOK_CONTROL[r * FILE_OCC_COUNT + colBits];
        const rowBase = r * COLS;
        for (let j = c + 1; rankMask & (1 << j); j++) moves[end++] = prefix | (rowBase + j);
        let to = rowBase + (rank < 0 ? REL_SQUARES : rank & 127);
        if (to < REL_SQUARES && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let j = c - 1; rankMask & (1 << j); j--) moves[end++] = prefix | (rowBase + j);
        to = rowBase + ((rank >>> 7) & 127);
        if (to < REL_SQUARES && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let sq = from + COLS, j = r + 1; fileMask & (1 << j); j++, sq += COLS) moves[end++] = prefix | sq;
        to = c + (file < 0 ? REL_SQUARES : file & 127);
        if (to < REL_SQUARES && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        for (let sq = from - COLS, j = r - 1; fileMask & (1 << j); j--, sq -= COLS) moves[end++] = prefix | sq;
        to = c + ((file >>> 7) & 127);
        if (to < REL_SQUARES && (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
        scratchMoveCount = end;
        return;
    }
    const key = code * REL_SQUARES + from;
    for (let i = LEAF_OFF[key], n = LEAF_OFF[key + 1]; i < n; i++) {
        const packed = LEAF_DEST[i], to = packed & 127;
        if (codes[(packed >>> 7) & 127]) continue;
        if (!codes[to] || (codes[to] < 8) !== isRed) moves[end++] = prefix | to;
    }
    scratchMoveCount = end;
};

// 直接以着法编码查 TT 着和杀手着的几何条件。低 16 位标记能走这一步的棋子码。
// 高位存车炮的行列下标和中间格掩码，或马腿、象眼。车炮与马、象的落点互斥。
const SLIDER_CODES = (1 << 2) | (1 << 6) | (1 << 10) | (1 << 14);
const SPECIAL_GEOMETRY = new Int32Array(REL_SQUARES << 7);
for (let code = 1; code < 16; code++) {
    for (let from = 0; from < REL_SQUARES; from++) {
        const key = code * REL_SQUARES + from;
        for (let i = LEAF_OFF[key]; i < LEAF_OFF[key + 1]; i++) {
            const packed = LEAF_DEST[i];
            const leg = (packed >>> 7) & 127;
            SPECIAL_GEOMETRY[(from << 7) | (packed & 127)] |=
                (1 << code) | (leg === REL_SQUARES ? 0 : leg << 16);
        }
    }
}
for (let from = 0; from < REL_SQUARES; from++) {
    for (let to = 0; to < REL_SQUARES; to++) {
        const geometry = PIN_GUARD_GEOMETRY[from * REL_SQUARES + to];
        const dir = geometry & 7;
        if (!dir || dir === PIN_HORSE) continue;
        const axis = dir <= PIN_RANK_LOW ? SQ_ROW[from] : ROWS + SQ_COL[from];
        SPECIAL_GEOMETRY[(from << 7) | to] |= SLIDER_CODES | (axis << 16) | ((geometry >>> 3) << 21);
    }
}

// 能解除将军的落点：吃将军子、垫子、堵马腿。按格存三个字，另按行、列各存一份，排列与占位表相同。
// 3 个格掩码和 19 个 16 位行列掩码共 50 字节，补齐至 56 字节。按 8 字节清零，按 4 字节取交集。
const resolveMasks = fixedArray(Int32Array, 14);
const resolvePairs = new Float64Array(resolveMasks.buffer);
const resolveWords = resolveMasks.subarray(0, 3);
const resolveLines = new Uint16Array(resolveMasks.buffer, resolveWords.byteLength, ROWS + COLS);
const resolveScratch = fixedArray(Int32Array, resolveMasks.length);

const addResolveSquare = (sq) => {
    const r = SQ_ROW[sq], c = SQ_COL[sq];
    resolveWords[sq >>> 5] |= 1 << sq;
    resolveLines[r] |= 1 << c;
    resolveLines[ROWS + c] |= 1 << r;
};

const clearResolveSquares = () => {
    resolvePairs[0] = 0; resolvePairs[1] = 0; resolvePairs[2] = 0; resolvePairs[3] = 0;
    resolvePairs[4] = 0; resolvePairs[5] = 0; resolvePairs[6] = 0;
};

// 若棋子及其依赖格均未变，能到达的格子一定在检查点的 watches 中。
// 标出落点时，同时收集这些格的候选来源。
const markCheckerResolveSquares = (generalSq, checkerSq, kind, legSq, watches, base, quietOnly) => {
    const state = searchState;
    let sources = 0;
    if (!quietOnly) {
        addResolveSquare(checkerSq);
        sources = watches[base + checkerSq];
    }
    if (kind === CHECK_KIND_HORSE) {
        addResolveSquare(legSq);
        return sources | watches[base + legSq];
    }
    if (kind === CHECK_KIND_SOLDIER) return sources;

    const step = SQ_ROW[generalSq] === SQ_ROW[checkerSq] ? 1 : COLS;
    const lo = Math.min(generalSq, checkerSq);
    const hi = Math.max(generalSq, checkerSq);
    for (let sq = lo + step; sq < hi; sq += step) {
        if (state.squareCodes[sq]) continue;
        addResolveSquare(sq);
        sources |= watches[base + sq];
    }
    return sources;
};

const fillResolveSquares = (generalSq, checkInfo, quietOnly) => {
    clearResolveSquares();
    if (checkInfo.count <= 0) return 0;
    // 根节点生成或超过检查点栈时，没有可用的依赖信息，保留全部来源。
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const watches = tracked ? frameWatches : allEvasionSources;
    const base = tracked ? (leafInfo[leafPly] & 255) * REL_SQUARES : 0;
    let sources = markCheckerResolveSquares(
        generalSq, checkInfo.sq[0], checkInfo.kind[0], checkInfo.leg[0], watches, base, quietOnly
    );
    for (let i = 1; i < checkInfo.count; i++) {
        resolveScratch.set(resolveMasks);
        clearResolveSquares();
        sources &= markCheckerResolveSquares(
            generalSq, checkInfo.sq[i], checkInfo.kind[i], checkInfo.leg[i], watches, base, quietOnly
        );
        for (let word = 0; word < resolveMasks.length; word++) resolveMasks[word] &= resolveScratch[word];
    }
    // 没有可垫子或堵马腿的空格时，安静应将只需考虑将帅和炮架。
    if (quietOnly && !(resolveWords[0] | resolveWords[1] | resolveWords[2])) return 0;
    // 脏子的可达格可能已变化，必须全保留。多重将军仍按落点交集过滤。
    return tracked ? sources | leafDirtySlots[leafPly] : sources;
};

// 短步棋子在各格的全部落点，按格存三个字（第四个字补齐）。
const SHORT_REACH = new Int32Array(16 * REL_SQUARES * 4);
for (let key = REL_SQUARES; key < 16 * REL_SQUARES; key++) {
    for (let i = LEAF_OFF[key]; i < LEAF_OFF[key + 1]; i++) {
        const to = LEAF_DEST[i] & 127;
        SHORT_REACH[key * 4 + (to >>> 5)] |= 1 << to;
    }
}

// 红方从小行号开始，黑方从大行号开始，均按列升序。把顺序与槽号合在一起，插入时只移动一项。
const candidateSlots = fixedArray(Uint16Array, 32);
const blackScanOrder = Uint8Array.from(SQ_ROW, (r, sq) => (ROWS - 1 - r) * COLS + SQ_COL[sq]);

// 过滤不可能解围的棋子时直接插入扫描序列，不再遍历一次筛过的候选掩码。
const collectResolvingSlots = (isRed, candidates, unrestricted) => {
    const state = searchState;
    const w0 = resolveWords[0], w1 = resolveWords[1], w2 = resolveWords[2];
    let n = 0;
    while (candidates) {
        const slot = 31 - Math.clz32(candidates);
        const bit = 1 << slot;
        candidates ^= bit;
        const sq = state.slotToSquare[slot];
        if (!(unrestricted & bit)) {
            const code = state.slotCodes[slot];
            if ((code & 3) === 2) {
                const lineBase = state.slotWord[slot];
                if (!(resolveLines[lineBase & 15] | resolveLines[ROWS + ((lineBase >>> 4) & 15)])) continue;
            } else {
                const base = (code * REL_SQUARES + sq) * 4;
                if (!((SHORT_REACH[base] & w0) | (SHORT_REACH[base + 1] & w1) | (SHORT_REACH[base + 2] & w2))) continue;
            }
        }
        const key = ((isRed ? sq : blackScanOrder[sq]) << 5) | slot;
        let i = n++;
        while (i > 0 && candidateSlots[i - 1] > key) {
            candidateSlots[i] = candidateSlots[i - 1];
            i--;
        }
        candidateSlots[i] = key;
    }
    return n;
};

// 只生成落在解围格上的着法。这些格要么为空，要么是将军的敌子，无需再判断颜色。
// 次序与 appendSearchPseudoMovesForPiece 相同：行正、行负、列正、列负，均从近到远。
const appendResolvingMoves = (moves, end, slot) => {
    const state = searchState;
    const from = state.slotToSquare[slot];
    const code = state.slotCodes[slot];
    const prefix = from << 7;
    if ((code & 3) === 2) { // 车、炮
        const lineBase = state.slotWord[slot];
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rowGoal = resolveLines[r], colGoal = resolveLines[ROWS + c];
        if (rowGoal !== 0) {
            const rowBits = state.rowOccupancy[r];
            const rank = RANK_LINES[(lineBase & 0xfe00) | rowBits];
            // 只取目标集合，反向偏移重复不影响结果。无目标时的偏移 90 移位后落在棋盘列之外。
            const hits = rowGoal & (RANK_ROOK_CONTROL[c * RANK_OCC_COUNT + rowBits] |
                (1 << (rank & 127)) | (1 << ((rank >>> 7) & 127)));
            const rowBase = prefix + r * COLS;
            let bits = hits & (-2 << c);
            while (bits) {
                const bit = bits & -bits;
                bits ^= bit;
                moves[end++] = rowBase + 31 - Math.clz32(bit);
            }
            bits = hits & ((1 << c) - 1);
            while (bits) {
                const col = 31 - Math.clz32(bits);
                bits ^= 1 << col;
                moves[end++] = rowBase + col;
            }
        }
        if (colGoal !== 0) {
            const colBits = state.colOccupancy[c];
            const file = FILE_LINES[(lineBase >>> 16) | colBits];
            // 列偏移是 9 的倍数，乘 57 再右移 9 位等于除以 9；90 得到 10，落在棋盘行之外。
            const hits = colGoal & (FILE_ROOK_CONTROL[r * FILE_OCC_COUNT + colBits] |
                (1 << (((file & 127) * 57) >>> 9)) | (1 << ((((file >>> 7) & 127) * 57) >>> 9)));
            let bits = hits & (-2 << r);
            while (bits) {
                const bit = bits & -bits;
                bits ^= bit;
                moves[end++] = prefix | (c + (31 - Math.clz32(bit)) * COLS);
            }
            bits = hits & ((1 << r) - 1);
            while (bits) {
                const row = 31 - Math.clz32(bits);
                bits ^= 1 << row;
                moves[end++] = prefix | (c + row * COLS);
            }
        }
        return end;
    }
    const codes = state.squareCodes;
    const key = code * REL_SQUARES + from;
    for (let i = LEAF_OFF[key], n = LEAF_OFF[key + 1]; i < n; i++) {
        const packed = LEAF_DEST[i], to = packed & 127;
        moves[end] = prefix | to;
        end += (resolveWords[to >>> 5] >>> to) & 1 & (codes[(packed >>> 7) & 127] === 0);
    }
    return end;
};

const isCannonScreenSquare = (sq, checkInfo) => {
    for (let i = 0; i < checkInfo.count; i++) {
        if (checkInfo.kind[i] === CHECK_KIND_CANNON && checkInfo.leg[i] === sq) return true;
    }
    return false;
};

// 走将和移开炮架不受解围格限制，留给试走后的合法性检查。
const unrestrictedEvasionSlots = (generalSq, checkInfo) => {
    const pieceState = searchState;
    let unrestricted = generalSq < 0 ? 0 : 1 << pieceState.squareToSlot[generalSq];
    for (let i = 0; i < checkInfo.count; i++) {
        if (checkInfo.kind[i] === CHECK_KIND_CANNON) {
            unrestricted |= 1 << pieceState.squareToSlot[checkInfo.leg[i]];
        }
    }
    return unrestricted;
};

// 与全盘子扫描同一顺序生成应将，保证合法着相对顺序不变。
const generateCheckEvasions = (moves, currentPlayer, checkInfo, quietOnly = false) => {
    const pieceState = searchState;
    const isRed = currentPlayer === SIDE_RED;
    const generalSq = isRed ? pieceState.redGeneralSq : pieceState.blackGeneralSq;
    const slotCodes = pieceState.slotCodes;
    const slotToSquare = pieceState.slotToSquare;
    const sources = fillResolveSquares(generalSq, checkInfo, quietOnly);
    const unrestricted = unrestrictedEvasionSlots(generalSq, checkInfo);
    const own = isRed ? searchVars[VAR_RED_SLOTS] : ~searchVars[VAR_RED_SLOTS];
    const movable = searchVars[VAR_ALIVE] & own;
    const n = collectResolvingSlots(isRed, (unrestricted | sources) & movable, unrestricted);
    scratchMoveCount = 0;
    for (let i = 0; i < n; i++) {
        const slot = candidateSlots[i] & 31;
        if (!(unrestricted & (1 << slot))) scratchMoveCount = appendResolvingMoves(moves, scratchMoveCount, slot);
        else if (quietOnly) scratchMoveCount = appendPieceQuiets(moves, scratchMoveCount, slot);
        else appendSearchPseudoMovesForPiece(moves, slotToSquare[slot], slotCodes[slot]);
    }
    return scratchMoveCount;
};

const appendLegalEvasions = (out, color, checkInfo) => {
    const pieceState = searchState;
    const encoded = scratchLegalEncoded;
    const boardHash = searchVars[VAR_HASH];
    const parentVerifyHash = searchVars[VAR_VERIFY];
    const parentPosition = searchVars[VAR_POSITION];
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
            fromSq, toSq, undoCapturedSlot, moverCode, capturedCode
        );
        searchVars[VAR_HASH] = boardHash;
        searchVars[VAR_VERIFY] = parentVerifyHash;
        searchVars[VAR_POSITION] = parentPosition;
        if (!unsafe) out.push(move);
    }
};

// 检查点上有吃子的棋子和之后变脏的棋子，才可能在当前局面吃子。
const captureSourceMask = (isRed) => {
    const alive = searchVars[VAR_ALIVE] & (isRed ? searchVars[VAR_RED_SLOTS] : ~searchVars[VAR_RED_SLOTS]);
    if (leafPly < 0 || leafPly >= LEAF_PLY_LIMIT) return alive;
    return alive & (leafDirtySlots[leafPly] | frameCaptureSources[leafInfo[leafPly] & 255]);
};

// 分阶段搜索复用叶评估的射线和短步表。保留扫描及方向顺序，保证同分时的稳定排序。
const appendCaptures = (moves, end, isRed) =>
    appendCapturesForSlots(moves, end, isRed, captureSourceMask(isRed));

const appendCapturesForSlots = (moves, end, isRed, candidates) => {
    const state = searchState;
    const codes = state.squareCodes;
    // 目标码 1..7 为红、9..15 为黑。黑方吃子时加 7 即可从第 3 位读出敌我，
    // 空格和射线哨兵的编码均为零，不推进写指针。无效着由下一次写入覆盖。
    const bias = isRed ? 0 : 7;
    while (candidates) {
        const slot = 31 - Math.clz32(candidates);
        candidates ^= 1 << slot;
        const from = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const prefix = from << 7;
        if ((code & 3) === 2) { // 车、炮
            const lineBase = state.slotWord[slot];
            const r = lineBase & 15, c = (lineBase >>> 4) & 15;
            const rank = RANK_LINES[(lineBase & 0xfe00) | state.rowOccupancy[r]];
            const file = FILE_LINES[(lineBase >>> 16) | state.colOccupancy[c]];
            const right = r * COLS + (rank < 0 ? REL_SQUARES : rank & 127), left = r * COLS + ((rank >>> 7) & 127);
            const down = c + (file < 0 ? REL_SQUARES : file & 127), up = c + ((file >>> 7) & 127);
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

// 车炮的空着：按（位置，占位）查出落点串，次序为正向由近到远，再反向由近到远。
// 同一起点、相同空格掩码共用落点串。行、列分别只需 660 和 990 个偏移，
// 低 12 位存起始下标，高 4 位存着法数。偏移相对起点，两个方向可共用着法基址。
const packQuietRays = (control, length, occCount, step) => {
    const index = new Uint16Array(length * occCount), data = [];
    const seen = new Int32Array(occCount);
    for (let from = 0; from < length; from++) {
        seen.fill(-1);
        for (let key = from * occCount, end = key + occCount; key < end; key++) {
            const mask = control[key];
            if (seen[mask] < 0) {
                const start = data.length;
                for (let j = from + 1; mask & (1 << j); j++) data.push((j - from) * step);
                for (let j = from - 1; j >= 0 && (mask & (1 << j)); j--) data.push((j - from) * step);
                seen[mask] = start | ((data.length - start) << 12);
            }
            index[key] = seen[mask];
        }
    }
    return [index, Int8Array.from(data)];
};
const [RANK_QUIET_INDEX, RANK_QUIET_DATA] = packQuietRays(RANK_ROOK_CONTROL, COLS, RANK_OCC_COUNT, 1);
const [FILE_QUIET_INDEX, FILE_QUIET_DATA] = packQuietRays(FILE_ROOK_CONTROL, ROWS, FILE_OCC_COUNT, COLS);

const appendPieceQuiets = (moves, end, slot) => {
    const state = searchState;
    const codes = state.squareCodes;
    const from = state.slotToSquare[slot];
    const code = state.slotCodes[slot];
    const prefix = from << 7;
    if ((code & 3) === 2) { // 车、炮
        const lineBase = state.slotWord[slot];
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        // 车炮的空着相同，按行正、行负、列正、列负从近到远生成。
        const rank = RANK_QUIET_INDEX[c * RANK_OCC_COUNT + state.rowOccupancy[r]];
        const file = FILE_QUIET_INDEX[r * FILE_OCC_COUNT + state.colOccupancy[c]];
        const base = prefix | from;
        for (let j = rank & 4095, stop = j + (rank >>> 12); j < stop; j++) moves[end++] = base + RANK_QUIET_DATA[j];
        for (let j = file & 4095, stop = j + (file >>> 12); j < stop; j++) moves[end++] = base + FILE_QUIET_DATA[j];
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
    return end;
};

// 按棋盘顺序扫描占位格，遇到己子直接生成安静着，同分时保留此顺序。
const appendQuiets = (moves, isRed) => {
    const state = searchState;
    const own = isRed ? searchVars[VAR_RED_SLOTS] : ~searchVars[VAR_RED_SLOTS];
    let end = 0;
    for (let i = 0; i < ROWS; i++) {
        const row = isRed ? i : ROWS - 1 - i;
        const base = row * COLS + 31;
        let bits = state.rowOccupancy[row];
        while (bits) {
            const bit = bits & -bits;
            bits ^= bit;
            const slot = state.squareToSlot[base - Math.clz32(bit)];
            if (own & (1 << slot)) end = appendPieceQuiets(moves, end, slot);
        }
    }
    return end;
};

// 只在实际生成多条吃子时排序，候选来源无需排序。同分时还原起点扫描顺序，
// 同一起点仍按原方向顺序。32 位有符号分数加 7 位格号可由 Float64 精确表示。
const stagedCaptureKeys = new Float64Array(MOVE_LIST_CAPACITY);
const appendStagedCaptures = (moves, start, isRed) => {
    const end = appendCaptures(moves, start, isRed);
    // 前缀至多一条 TT 着可能也是吃子，两条杀手着都经过空着验证。
    const special = start > 0 ? moves[0] : -1;
    if (end <= start + 1) {
        scratchMoveCount = end > start && moves[start] === special ? start : end;
        return;
    }
    const started = searchProfile ? performance.now() : 0;
    sortStagedCaptures(moves, start, end, special, isRed);
    if (searchProfile) perfStats.sortMovesMs += performance.now() - started;
};

const sortStagedCaptures = (moves, start, end, special, isRed) => {
    const codes = searchState.squareCodes;
    const values = searchState.materialValues;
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
    scratchMoveCount = write;
};

const QUIET_BUCKET_CAPACITY = 64;
const quietScratch = createMoveList();
const quietKeys = new Int32Array(MOVE_LIST_CAPACITY);

// 静搜的少量安静应将直接原位插入。主搜条数超过 64 或历史分放不进合成键时也走这里。
const insertQuiets = (moves, start, quiets, end) => {
    const special0 = start > 0 ? moves[0] : -1;
    const special1 = start > 1 ? moves[1] : -1;
    const special2 = start > 2 ? moves[2] : -1;
    let write = start;
    for (let read = 0; read < end; read++) {
        const move = quiets[read];
        if (move === special0 || move === special1 || move === special2) continue;
        const score = getHistoryScore(move);
        let j = write++;
        while (j > start && quietKeys[j - 1] < score) {
            moves[j] = moves[j - 1];
            quietKeys[j] = quietKeys[j - 1];
            j--;
        }
        moves[j] = move;
        quietKeys[j] = score;
    }
    return write;
};

// 按历史分的有效位数分桶，零分单独一桶。桶间已有序，桶内稳定插入。
const quietBucketSizes = fixedArray(Uint8Array, 33);
// 各桶头部放一个最大值哨兵，插入时免查桶的边界。
const QUIET_BUCKET_STRIDE = QUIET_BUCKET_CAPACITY + 1;
const quietBucketKeys = new Int32Array(33 * QUIET_BUCKET_STRIDE);
for (let i = 0; i < quietBucketKeys.length; i += QUIET_BUCKET_STRIDE) quietBucketKeys[i] = 0x7fffffff;

// 按历史分降序排到 moves[start..]，同分保留生成次序，跳过前面已经试过的 TT 着和杀手着。返回新的条数。
const sortQuiets = (moves, start, quiets, end) => {
    const special0 = start > 0 ? moves[0] : -1;
    const special1 = start > 1 ? moves[1] : -1;
    const special2 = start > 2 ? moves[2] : -1;
    if (end > QUIET_BUCKET_CAPACITY) return insertQuiets(moves, start, quiets, end);
    const keys = quietBucketKeys;
    let occupied = 0;
    let scores = 0;
    for (let read = 0; read < end; read++) {
        const move = quiets[read];
        if (move === special0 || move === special1 || move === special2) continue;
        const score = getHistoryScore(move);
        scores |= score;
        const bucket = 32 - Math.clz32(score);
        occupied |= 1 << bucket;
        let i = bucket * QUIET_BUCKET_STRIDE + ++quietBucketSizes[bucket];
        // 同分时先生成的着法具有更大的键。每桶最多 64 项。
        const key = (score << 6) | (63 - read);
        while (keys[i - 1] < key) {
            keys[i] = keys[i - 1];
            i--;
        }
        keys[i] = key;
    }
    // 负数或超过 25 位时，清掉本轮计数，退回按完整分数排序。
    if ((scores >>> 25) !== 0) {
        quietBucketSizes.fill(0);
        return insertQuiets(moves, start, quiets, end);
    }
    let write = start;
    while (occupied) {
        const bucket = 31 - Math.clz32(occupied);
        occupied ^= 1 << bucket;
        const base = bucket * QUIET_BUCKET_STRIDE + 1;
        const count = quietBucketSizes[bucket];
        quietBucketSizes[bucket] = 0;
        for (let i = base; i < base + count; i++) moves[write++] = quiets[63 - (keys[i] & 63)];
    }
    return write;
};

const appendStagedQuiets = (moves, start, isRed) => {
    const end = appendQuiets(quietScratch, isRed);
    const started = searchProfile ? performance.now() : 0;
    scratchMoveCount = sortQuiets(moves, start, quietScratch, end);
    if (searchProfile) perfStats.sortMovesMs += performance.now() - started;
};

const appendValidatedSpecial = (moves, move, currentPlayer) => {
    const codes = searchState.squareCodes;
    const code = codes[move >>> 7];
    const geometry = SPECIAL_GEOMETRY[move];
    // 位 0 恒为零，起点为空也会被拒绝。
    if ((code >>> 3) !== currentPlayer || !(geometry & (1 << code))) return;
    const target = codes[move & MOVE_TO_MASK];
    if (target && (target >>> 3) === currentPlayer) return;
    const type = code & 7;
    if ((type & 3) === 2) {
        const between = searchState.occupancy[(geometry >>> 16) & 31] & (geometry >>> 21);
        if (type === 6 && target) {
            if (!between || (between & (between - 1))) return;
        } else if (between) return;
    } else if ((type === 3 || type === 4) && codes[geometry >>> 16]) return;
    moves[scratchMoveCount++] = move;
};

// 杀手着必须落在空格，车炮均不能隔子。零着和空起点均不在许可位中。
const validKiller = (move, currentPlayer) => {
    const codes = searchState.squareCodes;
    const code = codes[move >>> 7];
    const target = codes[move & MOVE_TO_MASK];
    if (target | ((code >>> 3) ^ currentPlayer)) return false;
    const geometry = SPECIAL_GEOMETRY[move];
    if (!(geometry & (1 << code))) return false;
    if ((code & 3) === 2) return (occupancy[(geometry >>> 16) & 31] & (geometry >>> 21)) === 0;
    const type = code & 7;
    return (type !== 3 && type !== 4) || codes[geometry >>> 16] === 0;
};

// 追加第一个非空阶段，依次尝试 TT 着、杀手着、吃子和安静着。
const advanceTrueStagedMoves = (
    moves, start, nextStage, currentPlayer, ttMove, killer0, killer1
) => {
    scratchMoveCount = start;
    while (nextStage < 4) {
        const stage = nextStage++;
        const started = searchProfile ? performance.now() : 0;
        if (stage === 0) {
            appendValidatedSpecial(moves, ttMove, currentPlayer);
        } else if (stage === 1) {
            // storeKillerMove 保证两条杀手着不同，只与更早的 TT 着判重。
            // TT 验证失败时，同一步也不可能通过更严格的安静着验证。
            const valid0 = killer0 !== ttMove && validKiller(killer0, currentPlayer);
            const valid1 = killer1 !== ttMove && validKiller(killer1, currentPlayer);
            // 无效着不推进写指针，后续着法会覆盖它。
            moves[start] = killer0;
            moves[start + valid0] = killer1;
            scratchMoveCount = start + valid0 + valid1;
            if (valid0 && valid1) {
                const sortStart = searchProfile ? performance.now() : 0;
                if (getHistoryScore(killer1) + 7000 > getHistoryScore(killer0) + 8000) {
                    moves[start] = killer1;
                    moves[start + 1] = killer0;
                }
                if (searchProfile) perfStats.sortMovesMs += performance.now() - sortStart;
            }
        } else if (stage === 2) {
            appendStagedCaptures(moves, start, currentPlayer === SIDE_RED);
        } else {
            // 到安静着阶段才为浅层节点建立检查点，深层节点若已刷新，dirty 已归零。
            if (leafPly >= 0 && leafPly < LEAF_PLY_LIMIT && leafDirtySlots[leafPly]) {
                advanceLeafCheckpoint();
            }
            appendStagedQuiets(moves, start, currentPlayer === SIDE_RED);
        }
        if (searchProfile) perfStats.prepareMoveGenMs += performance.now() - started;
        if (collectSearchMetrics) {
            perfStats.stagedGeneration.stages[stage]++;
            perfStats.stagedGeneration.generated[stage] += scratchMoveCount - start;
        }
        if (scratchMoveCount !== start) break;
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

// 仅在马、兵等短步子的落点可能进入对方九宫时，才检查宫内空格。
const shortPalaceAttack = (slot) => {
    const state = searchState;
    const code = state.slotCodes[slot];
    const key = code * REL_SQUARES + state.slotToSquare[slot];
    const codes = state.squareCodes;
    let palace = 0;
    for (let i = LEAF_OFF[key]; i < LEAF_OFF[key + 1]; i++) {
        const packed = LEAF_DEST[i];
        if ((packed & 0x4000) && !codes[packed & 127] && !codes[(packed >>> 7) & 127]) {
            palace |= 1 << (packed & 31);
        }
    }
    return palace << ((code >>> 3) * 2);
};

// 机动力按相对 baseFrame 的差值累加：调用方加上检查点总数即可，不必再对未变动的子求和。
// 只写检查点需要的逐子机动力和非零九宫控制。受攻目标由调用方合并攻守来源时一起计算。
const buildLeafContributions = (sourceMask, baseFrame, frame) => {
    const baseSlots = baseFrame * 32;
    const frameSlots = frame * 32;
    const pieceState = searchState;
    const squareToSlot = pieceState.squareToSlot;
    const redSlots = searchVars[VAR_RED_SLOTS];
    const slotWord = pieceState.slotWord;
    const rowOccupancy = pieceState.rowOccupancy;
    const colOccupancy = pieceState.colOccupancy;
    const relations = scratchSourceBuffer;
    // 每次清零 32 个来源掩码。两端的哨兵从不参与结算。
    const pairs = scratchLeafRelationPairs;
    pairs[0] = 0; pairs[1] = 0; pairs[2] = 0; pairs[3] = 0;
    pairs[4] = 0; pairs[5] = 0; pairs[6] = 0; pairs[7] = 0;
    pairs[8] = 0; pairs[9] = 0; pairs[10] = 0; pairs[11] = 0;
    pairs[12] = 0; pairs[13] = 0; pairs[14] = 0; pairs[15] = 0;
    let mobility = 0;
    let palaceSources = 0;

    // 车炮的行列索引基址已按起点存好，低位留给对应行列的占位掩码。
    let sliders = sourceMask & searchVars[VAR_SLIDERS];
    sourceMask ^= sliders;
    while (sliders) {
        const slot = 31 - Math.clz32(sliders);
        const bit = 1 << slot;
        sliders ^= bit;
        const lineBase = slotWord[slot];
        const color = (lineBase >>> 8) & 1;
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rankLine = RANK_LINES[(lineBase & 0xfe00) | rowOccupancy[r]];
        const fileLine = FILE_LINES[(lineBase >>> 16) | colOccupancy[c]];
        // 机动力只占 4 位。行列合计最多 17，分别屏蔽低位后相加，避免目标偏移进位。
        const mobilityValue = ((rankLine & 0x3c000) + (fileLine & 0x3c000)) >>> 14;
        const rowBase = r * COLS;
        // 先取每轴的第一个有效目标。只有至少一轴存在双目标时才补查第二组。
        const t0 = squareToSlot[rowBase + (rankLine & 127)];
        const t2 = squareToSlot[c + (fileLine & 127)];
        relations[2 + t0] |= bit;
        relations[2 + t2] |= bit;
        if ((rankLine | fileLine) & (1 << 28)) {
            const t1 = squareToSlot[rowBase + ((rankLine >>> 7) & 127)];
            const t3 = squareToSlot[c + ((fileLine >>> 7) & 127)];
            relations[2 + t1] |= bit;
            relations[2 + t3] |= bit;
        }
        // 控制位图从第 18 位起。横线取列 3..5，竖线红攻行 7..9，黑攻行 0..2。
        const fileBits = (fileLine >>> (25 - color * 7)) & 7;
        const palace = Math.imul((rankLine >>> 21) & 7, LEAF_RANK_PALACE[lineBase & 0x10f]) |
            LEAF_FILE_PALACE[((lineBase >>> 1) & 0xf8) | fileBits];
        const signedMobility = Math.imul(mobilityValue, 1 - color * 2);
        mobility += signedMobility - frameMobility[baseSlots + slot];
        frameMobility[frameSlots + slot] = signedMobility;
        if (palace !== 0) {
            framePalace[frameSlots + slot] = palace;
            palaceSources |= bit;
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
        let mobilityValue = 0;
        for (let i = word & 16383, n = word >>> 16; i < n; i++) {
            const pair = SEARCH_HORSE_DEST_DATA[i];
            if (squareToSlot[pair & 127] >= 0) continue;
            const d0 = (pair >>> 7) & 127;
            const t0 = squareToSlot[d0];
            const empty0 = t0 >>> 31;
            relations[2 + t0] |= bit;

            // 边线缺少第二个落点时，127 指向无目标哨兵，不计机动力或攻防。
            const d1 = (pair >>> 14) & 127;
            const t1 = squareToSlot[d1];
            const empty1 = t1 >>> 31;
            mobilityValue += empty0 + empty1;
            relations[2 + t1] |= bit;
        }
        const signedMobility = Math.imul(mobilityValue, 1 - color * 2);
        mobility += signedMobility - frameMobility[baseSlots + slot];
        frameMobility[frameSlots + slot] = signedMobility;
        if (word & 0x4000) {
            const palace = shortPalaceAttack(slot);
            if (palace) {
                framePalace[frameSlots + slot] = palace;
                palaceSources |= bit;
            }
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
        let mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const packed = LEAF_DEST[i];
            if (squareToSlot[packed >>> 7] >= 0) continue;
            const target = squareToSlot[packed & 127];
            mobilityValue += target >>> 31;
            relations[2 + target] |= bit;
        }
        const signedMobility = Math.imul(mobilityValue, 1 - color * 2);
        mobility += signedMobility - frameMobility[baseSlots + slot];
        frameMobility[frameSlots + slot] = signedMobility;
    }
    while (sourceMask) {
        const slot = 31 - Math.clz32(sourceMask);
        const bit = 1 << slot;
        sourceMask ^= bit;
        const color = (~redSlots >>> slot) & 1;
        let mobilityValue = 0;
        const dests = slotWord[slot];
        let word = dests;
        while (word) {
            const sq = (word & 127) - 1;
            const target = squareToSlot[sq];
            const empty = target >>> 31;
            mobilityValue += empty;
            relations[2 + target] |= bit;
            word >>>= 8;
        }
        const signedMobility = Math.imul(mobilityValue, 1 - color * 2);
        mobility += signedMobility - frameMobility[baseSlots + slot];
        frameMobility[frameSlots + slot] = signedMobility;
        if (dests & 0x80808080) {
            const palace = shortPalaceAttack(slot);
            if (palace) {
                framePalace[frameSlots + slot] = palace;
                palaceSources |= bit;
            }
        }
    }
    searchVars[VAR_PALACE_SOURCES] = palaceSources;
    searchVars[VAR_MOBILITY] = mobility;
};

// 保护子仅在与己将同线或位于马腿时才有可能被牵制。将位没变时，沿用检查点
// 中未移动子的几何筛选结果。此处不看外侧阻挡，走子后阻挡可能改变。
const refreshPinCandidates = (frame, base, sources, keep) => {
    const state = searchState;
    if ((state.redGeneralSq | state.blackGeneralSq) < 0) {
        framePinCandidates[frame] = -1;
        return;
    }
    if (sources & searchVars[VAR_GENERALS]) {
        sources |= keep;
        keep = 0;
    }
    let candidates = framePinCandidates[base] & keep;
    const redSlots = searchVars[VAR_RED_SLOTS];
    const bases = state.blackGeneralSq * REL_SQUARES | ((state.redGeneralSq * REL_SQUARES) << 16);
    while (sources) {
        const slot = 31 - Math.clz32(sources);
        const bit = 1 << slot;
        sources ^= bit;
        const own = (redSlots >>> slot) & 1;
        const ray = PIN_GUARD_RAY[((bases >>> (own << 4)) & 65535) + state.slotToSquare[slot]];
        candidates |= bit & (0 - (ray !== 0));
    }
    framePinCandidates[frame] = candidates;
};

// 全量检查点：只用于根局面。
const refreshLeafCheckpoint = () => {
    const state = searchState;
    const frame = leafPly;
    const alive = searchVars[VAR_ALIVE];
    buildLeafContributions(alive, LEAF_EMPTY_FRAME, frame);
    leafInfo[frame] = frame | (searchVars[VAR_MOBILITY] << 16);
    framePalaceSources[frame] = searchVars[VAR_PALACE_SOURCES];
    frameSources.set(scratchLeafSources, frame * 32);
    let captureSources = 0, attackedTargets = 0;
    for (let slot = 0; slot < state.slotCount; slot++) {
        const attackers = scratchLeafSources[slot] & state.enemies[slot];
        captureSources |= attackers;
        attackedTargets |= (attackers !== 0) << slot;
    }
    frameAttackedTargets[frame] = attackedTargets;
    frameCaptureSources[frame] = captureSources;
    frameWatches.fill(0, frame * REL_SQUARES, (frame + 1) * REL_SQUARES);
    addLeafWatches(frame, state, alive);
    refreshPinCandidates(frame, LEAF_EMPTY_FRAME, alive, 0);
    leafDirtySlots[leafPly] = 0;
    leafTransferSources[leafPly] = 0;
    leafRelationScratchFresh = false;
};

// 增量检查点：在当前层所用检查点的基础上只重算脏子，写入本层的检查点。
// 未变脏的子所依赖的格子都没变，它的贡献和 watch 条目可以原样沿用。
const advanceLeafCheckpoint = () => {
    const state = searchState;
    if (collectSearchMetrics) perfStats.checkpointAdvances++;
    const base = leafInfo[leafPly] & 255;
    const frame = leafPly;
    const baseSlots = base * 32;
    const frameSlots = frame * 32;
    const slotCount = state.slotCount;
    const alive = searchVars[VAR_ALIVE];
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

    leafInfo[frame] = frame | (((leafInfo[frame] >> 16) + searchVars[VAR_MOBILITY]) << 16);
    framePalaceSources[frame] = keptPalace | searchVars[VAR_PALACE_SOURCES];

    const enemies = state.enemies;
    let attackedTargets = 0;
    let captureSources = 0;
    for (let slot = 0; slot < slotCount; slot++) {
        const related = scratchLeafSources[slot] | (frameSources[baseSlots + slot] & keep);
        frameSources[frameSlots + slot] = related;
        const attackers = related & enemies[slot];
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
    refreshPinCandidates(frame, base, sources, keep);
    leafDirtySlots[leafPly] = 0;
    leafTransferSources[leafPly] = 0;
    leafRelationScratchFresh = false;
};

// 单攻时只需确认有没有有效守子。与 collectPinnedGuardSlots 一致，将帅不参与牵制过滤。
const hasLegalLeafGuard = (target, guards, ownRed) => {
    const state = searchState;
    if (guards & searchVars[VAR_GENERALS]) return true;
    while (guards) {
        const slot = 31 - Math.clz32(guards);
        if (!isPinnedGuard(slot, ownRed) || pinnedCanGuardSquare(slot, state.slotToSquare[target])) return true;
        guards ^= 1 << slot;
    }
    return false;
};

// 仅多攻有守时检查这一个目标的牵制，直接结算，避免写回守子表和重新遍历。
const multiAttackThreat = (target, attacks, guards, unguarded) => {
    const state = searchState;
    let check = guards & ~searchVars[VAR_GENERALS];
    while (check) {
        const source = 31 - Math.clz32(check);
        const bit = 1 << source;
        check ^= bit;
        if (isPinnedGuard(source, unguarded < 0) && !pinnedCanGuardSquare(source, state.slotToSquare[target])) {
            guards ^= bit;
        }
    }
    if (!guards) return unguarded;
    const material = state.slotMaterial;
    const score = calculateSlotExchangeScore(material[target], attacks, guards, material);
    if (score <= 0) return 0;
    return unguarded < 0 ? -(score >> 1) : score >> 1;
};

// 守子的外侧有没有能牵制它的敌子。不与将同线时描述字为零，查到的是棋盘外的空白，结果自然为否。
// 只要有可能就返回真，由 settlePinnedTargets 精确判断。
const guardsMayBePinned = (guards) => {
    const state = searchState;
    if ((state.redGeneralSq | state.blackGeneralSq) < 0) return true;
    const slotToSquare = state.slotToSquare;
    const codes = state.squareCodes;
    const redSlots = searchVars[VAR_RED_SLOTS];
    // 两个将位的查表基址都只需 13 位，以守方颜色选取低或高半字。
    const bases = state.blackGeneralSq * REL_SQUARES | ((state.redGeneralSq * REL_SQUARES) << 16);
    let found = 0;
    do {
        const slot = 31 - Math.clz32(guards);
        guards ^= 1 << slot;
        const own = (redSlots >>> slot) & 1;
        const ray = PIN_GUARD_RAY[((bases >>> (own << 4)) & 65535) + slotToSquare[slot]];
        // 马腿上的守子较少见，直接交给精确判断。
        if (ray < 0) return true;
        const pair = blockersOnRay(ray, state.occupancy[ray & 31]);
        found |= BLOCKER_PINNERS[codes[pair & 255] | (codes[pair >>> 8] << 4)] & (1 + own);
    } while (guards !== 0);
    return found !== 0;
};

// 逐个目标按牵制精确结算。返回净威胁，走棋方受攻最重的一项写入 VAR_OWN_WORST。
const settlePinnedTargets = (pending, frameSlots, keep, flip) => {
    const state = searchState;
    const enemies = state.enemies;
    let netThreat = 0, ownWorst = 0;
    while (pending !== 0) {
        const slot = 31 - Math.clz32(pending);
        pending ^= 1 << slot;
        const related = scratchLeafSources[slot] | (frameSources[frameSlots + slot] & keep);
        const value = state.unguardedThreat[slot];
        const attacks = related & enemies[slot];
        const guards = related ^ attacks;
        let threat = value;
        if (guards !== 0) {
            const leading = Math.clz32(attacks);
            if ((attacks ^ (1 << (31 - leading))) !== 0) threat = multiAttackThreat(slot, attacks, guards, value);
            else if (hasLegalLeafGuard(slot, guards, value < 0)) threat = state.singleThreat[slot * 33 + leading];
        }
        netThreat += threat;
        const gap = ownWorst - ((threat ^ flip) - flip);
        ownWorst -= gap & (gap >> 31);
    }
    searchVars[VAR_OWN_WORST] = ownWorst;
    return netThreat;
};

const recordLeafStats = (sources, targets, keep, frameSlots) => {
    const pieceState = searchState;
    const generals = searchVars[VAR_GENERALS];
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
        perfStats.workSaved.palaceMobilityAddsSaved += Math.abs(frameMobility[frameSlots + slot]);
    }
    let attacked = targets >>> 0;
    while (attacked) {
        attacked &= attacked - 1;
        perfStats.leafAttackedTargets++;
    }
};

// 叶评估主体，返回红方视角的威胁净分。evalSide 是轮到走棋的一方。
// 先合并检查点里保留的来源与脏子的贡献，再逐个结算受攻目标。不回写检查点，
// 脏子的攻守、机动和九宫计算与 buildLeafContributions 同步。
const calculateIncrementalLeafRelations = (evalSide) => {
    const pieceState = searchState;
    const aliveMask = searchVars[VAR_ALIVE];
    const relationStart = searchProfile ? performance.now() : 0;
    let tacticalMs = 0;
    const redSlots = searchVars[VAR_RED_SLOTS];
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const info = tracked ? leafInfo[leafPly] : LEAF_EMPTY_FRAME;
    const frame = info & 255;
    const frameSlots = frame * 32;
    const transfer = tracked ? leafTransferSources[leafPly] & aliveMask : 0;
    // 转移来源是存活脏子的子集，这些子仍保留其余关系。
    const sources = tracked ? (leafDirtySlots[leafPly] & aliveMask) ^ transfer : aliveMask;
    const keep = aliveMask ^ sources;
    searchVars[VAR_LEAF_KEEP] = keep;
    let sourceMask = sources;
    const squareToSlot = pieceState.squareToSlot;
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
    // 父帧的机动力已排除被吃的子。新旧值都用红正黑负，直接累加差值。
    let mobility = info >> 16;
    let palaceAttack = 0;
    let palaceSources = keep & framePalaceSources[frame];
    while (palaceSources !== 0) {
        const slot = 31 - Math.clz32(palaceSources | 0);
        palaceSources ^= 1 << slot;
        palaceAttack |= framePalace[frameSlots + slot];
    }
    let attackedTargetMask = 0;

    // 车炮的行列索引基址已按起点存好，低位留给对应行列的占位掩码。
    let sliders = sourceMask & searchVars[VAR_SLIDERS];
    sourceMask ^= sliders;
    while (sliders !== 0) {
        const slot = 31 - Math.clz32(sliders | 0);
        const bit = 1 << slot;
        sliders ^= bit;
        const lineBase = slotWord[slot];
        const color = (lineBase >>> 8) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        const r = lineBase & 15, c = (lineBase >>> 4) & 15;
        const rankLine = RANK_LINES[(lineBase & 0xfe00) | rowOccupancy[r]];
        const fileLine = FILE_LINES[(lineBase >>> 16) | colOccupancy[c]];
        // 机动力只占 4 位。行列合计最多 17，分别屏蔽低位后相加，避免目标偏移进位。
        const mobilityValue = ((rankLine & 0x3c000) + (fileLine & 0x3c000)) >>> 14;
        const rowBase = r * COLS;
        // 先取每轴的第一个有效目标。只有至少一轴存在双目标时才补查第二组。
        const t0 = squareToSlot[rowBase + (rankLine & 127)];
        const t2 = squareToSlot[c + (fileLine & 127)];
        relations[2 + t0] |= bit;
        relations[2 + t2] |= bit;
        attackedTargetMask |= attacks[side + t0] | attacks[side + t2];
        if ((rankLine | fileLine) & (1 << 28)) {
            const t1 = squareToSlot[rowBase + ((rankLine >>> 7) & 127)];
            const t3 = squareToSlot[c + ((fileLine >>> 7) & 127)];
            relations[2 + t1] |= bit;
            relations[2 + t3] |= bit;
            attackedTargetMask |= attacks[side + t1] | attacks[side + t3];
        }
        // 控制位图从第 18 位起。横线取列 3..5，竖线红攻行 7..9，黑攻行 0..2。
        const fileBits = (fileLine >>> (25 - color * 7)) & 7;
        const palace = Math.imul((rankLine >>> 21) & 7, LEAF_RANK_PALACE[lineBase & 0x10f]) |
            LEAF_FILE_PALACE[((lineBase >>> 1) & 0xf8) | fileBits];
        mobility += Math.imul(mobilityValue, 1 - color * 2) - frameMobility[frameSlots + slot];
        palaceAttack |= palace;
    }
    // sourceMask 已排除被吃的子。每条马腿只查一次，边线可能只有一个落点。
    let horses = sourceMask & pieceState.typeSlots[SEARCH_TYPE.horse];
    sourceMask ^= horses;
    while (horses !== 0) {
        const slot = 31 - Math.clz32(horses | 0);
        const bit = 1 << slot;
        horses ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let mobilityValue = 0;
        for (let i = word & 16383, n = word >>> 16; i < n; i++) {
            const raw = SEARCH_HORSE_DEST_DATA[i];
            // 被堵时两个落点都改为 127，与边线缺失的落点共用哨兵。
            const pair = raw | ~(squareToSlot[raw & 127] >> 31);
            const d0 = (pair >>> 7) & 127;
            const t0 = squareToSlot[d0];
            const empty0 = t0 >>> 31;
            relations[2 + t0] |= bit;

            // 边线缺少第二个落点时，127 指向无目标哨兵，不计机动力或攻防。
            const d1 = (pair >>> 14) & 127;
            const t1 = squareToSlot[d1];
            const empty1 = t1 >>> 31;
            mobilityValue += empty0 + empty1;
            relations[2 + t1] |= bit;
            attackedTargetMask |= attacks[side + t0] | attacks[side + t1];
        }
        mobility += Math.imul(mobilityValue, 1 - color * 2) - frameMobility[frameSlots + slot];
        if (word & 0x4000) palaceAttack |= shortPalaceAttack(slot);
    }
    // 象眼与落点同时查表。象不过河，九宫贡献恒为零。
    let elephants = sourceMask & pieceState.typeSlots[SEARCH_TYPE.elephant];
    sourceMask ^= elephants;
    while (elephants !== 0) {
        const slot = 31 - Math.clz32(elephants | 0);
        const bit = 1 << slot;
        elephants ^= bit;
        const word = slotWord[slot];
        const color = (word >>> 15) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let mobilityValue = 0;
        for (let i = word & 32767, n = word >>> 16; i < n; i++) {
            const packed = LEAF_DEST[i];
            const open = squareToSlot[packed >>> 7] >> 31;
            const target = squareToSlot[(packed | ~open) & 127];
            mobilityValue += target >>> 31;
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
        }
        mobility += Math.imul(mobilityValue, 1 - color * 2) - frameMobility[frameSlots + slot];
    }
    while (sourceMask !== 0) {
        const slot = 31 - Math.clz32(sourceMask | 0);
        const bit = 1 << slot;
        sourceMask ^= bit;
        const color = (~redSlots >>> slot) & 1;
        const side = 1 + color * LEAF_SIDE_STRIDE;
        let mobilityValue = 0;
        const dests = slotWord[slot];
        let word = dests;
        while (word !== 0) {
            const sq = (word & 127) - 1;
            const target = squareToSlot[sq];
            const empty = target >>> 31;
            mobilityValue += empty;
            relations[2 + target] |= bit;
            attackedTargetMask |= attacks[side + target];
            word >>>= 8;
        }
        mobility += Math.imul(mobilityValue, 1 - color * 2) - frameMobility[frameSlots + slot];
        if (dests & 0x80808080) palaceAttack |= shortPalaceAttack(slot);
    }
    searchVars[VAR_PALACE_ATTACK] = palaceAttack;
    searchVars[VAR_MOBILITY] = mobility;
    let candidates = attackedTargetMask;
    if (transfer) {
        // 落点仍被占，将关系转给新目标。攻守和牵制均在合并后按当前局面判断。
        const mover = (info >>> 8) & 31;
        scratchLeafSources[mover] |= transfer;
        // 无论转移攻或守，都在下面统一按目标颜色判断。
        candidates |= 1 << mover;
    }
    let targets = 0;
    const enemies = pieceState.enemies;
    let checkThreat = 0;
    // 红方视角的净威胁，以及走棋方受攻最重的一项。红方走时 flip 为 -1，威胁值取反后己方损失为正，
    // 对方受攻的项为负，不会影响最大值。
    let netThreat = 0, ownWorst = 0;
    const flip = evalSide - 1;
    // 转移关系的棋子仍在 keep 中，须排除它们原先攻击的已被吃目标。
    const generals = searchVars[VAR_GENERALS];
    candidates |= frameAttackedTargets[frame] & aliveMask;
    // 先合并单攻目标的守子，存在可能的牵制时才逐目标精算。
    let guardUnion = 0;
    while (candidates !== 0) {
        const slot = 31 - Math.clz32(candidates | 0);
        const bit = 1 << slot;
        candidates ^= bit;
        const related = scratchLeafSources[slot] | (frameSources[frameSlots + slot] & keep);
        const attacks = related & enemies[slot];
        const hit = 0 - (attacks !== 0);
        targets |= bit & hit;
        // 攻守来源按颜色互斥。将帅自身不记保护，但仍可保护其他棋子。
        const guards = (related ^ attacks) & hit;
        if (generals & bit & hit) {
            checkThreat += pieceState.unguardedThreat[slot] < 0 ? -CHECK_BONUS : CHECK_BONUS;
            continue;
        }
        let threat;
        // 无守时查第 32 列，只有多攻且有守才进入交换计算。
        const guardedAttack = attacks & (0 - (guards !== 0));
        if ((guardedAttack & (guardedAttack - 1)) !== 0) {
            const tacticalStart = searchProfile ? performance.now() : 0;
            threat = multiAttackThreat(slot, attacks, guards, pieceState.unguardedThreat[slot]);
            if (searchProfile) tacticalMs += performance.now() - tacticalStart;
        } else {
            // 有没有守子几乎各占一半，用掩码选取，不走分支。此处先假定守子都没被牵制。
            guardUnion |= guards;
            threat = pieceState.singleThreat[slot * 33 + Math.clz32(guardedAttack)] & hit;
        }
        netThreat += threat;
        // 无分支取较大值，全程保持整数。
        const gap = ownWorst - ((threat ^ flip) - flip);
        ownWorst -= gap & (gap >> 31);
    }
    // 将帅变脏或被吃时保留全部守子。将位不变时，沿用检查点的几何筛选并补查脏子。
    if ((generals & ~keep) === 0) guardUnion &= framePinCandidates[frame] | sources;
    if (guardUnion !== 0 && guardsMayBePinned(guardUnion)) {
        netThreat = settlePinnedTargets(targets & ~generals, frameSlots, keep, flip);
        ownWorst = searchVars[VAR_OWN_WORST];
    }
    searchVars[VAR_LEAF_TARGETS] = targets;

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
const seeAttackerTypeCounts = fixedArray(Uint8Array, 8);
const seeGuardTypeCounts = fixedArray(Uint8Array, 8);
const seeMaterialByType = fixedArray(Int32Array, 8);

const recordLegalTreeMove = (from, to, capturedSlot, capturedCode) => {
    const parent = leafPly;
    const child = ++leafPly;
    if (child < LEAF_PLY_LIMIT) {
        let info = leafInfo[parent];
        const base = info & 255;
        const watches = base * REL_SQUARES;
        const dirty = leafDirtySlots[parent] | frameWatches[watches + from];
        let affected;
        let transfer = 0;
        if (capturedSlot >= 0) {
            const index = base * 32 + capturedSlot;
            // 仅扣除检查点里的原始值。曾移动过的被吃子也不会再计入存活脏子。
            info = (info & 0xffff00ff) - (frameMobility[index] << 16);
            if ((capturedCode & 7) !== 1) {
                affected = frameSources[index];
                transfer = affected & ~dirty;
                info |= searchState.squareToSlot[to] << 8;
            } else {
                affected = frameWatches[watches + to];
            }
        } else {
            affected = frameWatches[watches + to];
        }
        // 吃子落点仍被占。攻守来源可直接指向移动子，走法生成和新检查点仍使用完整脏掩码。
        leafInfo[child] = info;
        leafDirtySlots[child] = dirty | affected;
        leafTransferSources[child] = transfer;
    }
};

// 空步不改棋盘，但子节点仍占一层：它在自己这层建检查点，不会改写父节点所用的 frame。
const recordNullTreeMove = () => {
    const parent = leafPly;
    const child = ++leafPly;
    if (child < LEAF_PLY_LIMIT) {
        leafInfo[child] = leafInfo[parent];
        leafDirtySlots[child] = leafDirtySlots[parent];
        leafTransferSources[child] = leafTransferSources[parent];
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
    constructor() {
        this.hashTableFlat = new Int32Array(90 * 14);
        this.evalInitiatorKeys = fixedArray(Int32Array, 2);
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

// 走子前对方未被将，将军只可能来自本步碰过的将线、腾开的马腿，或走到位的马、兵。
// moveGivesCheck 按层记下这些关系，子节点找将军子时只查它们。-1 表示全部要查。
const checkTouchedAtPly = new Int8Array(256).fill(-1);

// 收集全部将军者（最多 4 个）。车/将走第一子，炮走第二子，马走无腿，兵走邻格。
const CHECK_RAY_ORDER = [GENERAL_RANK_LOW, GENERAL_RANK_HIGH, GENERAL_FILE_LOW, GENERAL_FILE_HIGH];
const collectCheckersFromState = (color, out, touched = -1) => {
    const state = searchState;
    out.count = 0;
    const ownIsRed = color === SIDE_RED;
    const generalSq = ownIsRed ? state.redGeneralSq : state.blackGeneralSq;
    if (generalSq < 0) return out;
    const squareCodes = state.squareCodes;
    const enemyIsRed = !ownIsRed;
    const enemyGeneral = enemyIsRed ? 1 : 9;
    for (let i = 0; i < 4; i++) {
        if ((touched & CHECK_RAY_ORDER[i]) === 0) continue;
        const pair = rayBlockers(state.occupancy, generalSq, CHECK_RAY_ORDER[i]);
        const first = pair & 255;
        const second = pair >>> 8;
        const pieceCode = squareCodes[first];
        if (((pieceCode - enemyGeneral) >>> 0) <= 1) {
            addChecker(out, first, CHECK_KIND_RAY, -1);
        }
        if (squareCodes[second] === enemyGeneral + 5) {
            addChecker(out, second, CHECK_KIND_CANNON, first);
        }
    }
    if ((touched & (GENERAL_REL_HORSE_LEG | GENERAL_REL_DIRECT)) === 0) return out;

    const horseCheckerData = SEARCH_HORSE_CHECKER_DATA;
    for (let i = SEARCH_HORSE_CHECKER_OFF[generalSq], n = SEARCH_HORSE_CHECKER_OFF[generalSq + 1]; i < n; i++) {
        const entry = horseCheckerData[i];
        if (squareCodes[entry >>> 7] !== 0) continue;
        const horseSq = entry & 127;
        const pieceCode = squareCodes[horseSq];
        if (pieceCode === (enemyIsRed ? 3 : 11)) {
            addChecker(out, horseSq, CHECK_KIND_HORSE, entry >>> 7);
        }
    }

    const gr = SQ_ROW[generalSq];
    const gc = SQ_COL[generalSq];
    const enemyForward = enemyIsRed ? 1 : -1;
    const forwardR = gr - enemyForward;
    if (forwardR >= 0 && forwardR < ROWS) {
        const soldierSq = forwardR * 9 + gc;
        const pieceCode = squareCodes[soldierSq];
        if (pieceCode === (enemyIsRed ? 7 : 15)) {
            addChecker(out, soldierSq, CHECK_KIND_SOLDIER, -1);
        }
    }
    const crossedRiver = enemyIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver) {
        if (gc < COLS - 1) {
            const soldierSq = generalSq + 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode === (enemyIsRed ? 7 : 15)) {
                addChecker(out, soldierSq, CHECK_KIND_SOLDIER, -1);
            }
        }
        if (gc > 0) {
            const soldierSq = generalSq - 1;
            const pieceCode = squareCodes[soldierSq];
            if (pieceCode === (enemyIsRed ? 7 : 15)) {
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
        if (pieceCode === (enemyIsRed ? 3 : 11)) return true;
    }

    const enemyForward = enemyIsRed ? 1 : -1;
    const forwardR = gr - enemyForward;
    if (forwardR >= 0 && forwardR < ROWS) {
        const pieceCode = squareCodes[forwardR * 9 + gc];
        if (pieceCode === (enemyIsRed ? 7 : 15)) return true;
    }
    const crossedRiver = enemyIsRed ? gr >= 5 : gr <= 4;
    if (crossedRiver) {
        if (gc < COLS - 1) {
            const pieceCode = squareCodes[generalSq + 1];
            if (pieceCode === (enemyIsRed ? 7 : 15)) return true;
        }
        if (gc > 0) {
            const pieceCode = squareCodes[generalSq - 1];
            if (pieceCode === (enemyIsRed ? 7 : 15)) return true;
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
        const blockers = rayThreeBlockers(state.occupancy, generalSq, line);
        const pinners = LINE_PINNER[codes[blockers & 255]] |
            LINE_PINNER[codes[(blockers >>> 8) & 255]] |
            LINE_PINNER[16 + codes[blockers >>> 16]];
        open |= (pinners & side) ? line : 0;
    }
    return open;
};

// 已 make：增量判断本步是否将军。先按将线/马位腿/兵位快速否证。
const moveGivesCheck = (checkedColor, fromSq, toSq, moverCode) => {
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
    const toRel = SEARCH_GENERAL_REL[base + toSq];
    // GENERAL_REL_DIRECT 只标记马和兵卒的攻击，车炮、将帅由射线检查。
    const affected = (fromRel & (GENERAL_REL_LINE | GENERAL_REL_HORSE_LEG)) |
        (toRel & (GENERAL_REL_LINE | MOVER_CHECK_REL[moverCode]));
    if (affected === 0) {
        if (collectSearchMetrics) perfStats.checkFilterRejects++;
        return false;
    }
    return checkAffectedLines(attackerIsRed, generalSq, toSq, moverCode, fromRel, affected);
};

const checkAffectedLines = (attackerIsRed, generalSq, toSq, moverCode, fromRel, affected) => {
    const state = searchState;
    const givesCheck = exposedKingInCheck(attackerIsRed, generalSq, fromRel, affected) ||
        ((affected & GENERAL_REL_DIRECT) !== 0 &&
            movedHorseOrSoldierChecksKing(state.squareCodes, generalSq, toSq, moverCode));
    // 仅被将的子节点才会收集将军子。
    if (givesCheck) checkTouchedAtPly[leafPly] = affected;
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
  appendSearchPseudoMovesForPiece(encoded, fromSq, pieceCode);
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
        evalCacheBytes: evalCache.byteLength + zeroKeyValid.byteLength,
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
// 同一槽的校验值和评分相邻。未命中时连续写回两个 32 位整数。
const evalCache = new Int32Array(EVAL_CACHE_SIZE * 2);
// 只在校验值本身为零时需要补查有效位，避免把清空的空槽当作命中。
const zeroKeyValid = new Uint8Array(EVAL_CACHE_SIZE);
const clearEvalCache = () => {
    // 开搜时一次清空所有槽和零键标记，热路径中的非零键无需读写代次。
    evalCache.fill(0);
    zeroKeyValid.fill(0);
};

// 剪枝开关：完整评估下若开局出废棋则先关，保棋力再重标定
const SEARCH_QUIESCENCE_DEPTH = 2;
const MAX_QUIESCENCE_PLY = 32;
// 静搜层数有硬上限，重复使用固定数量的将军记录。collectCheckersFromState 会重置 count。
const qsCheckInfoPool = Array.from({ length: MAX_QUIESCENCE_PLY }, createCheckInfo);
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
// 默认参数下允许减深的着法总能达到上限。d=2、3 时上限为 0、1；
// d>=4 且 m>=3 时，log(4)*log(3)/ln(2)>2，后面只增不减。
const lmrReduction = (depth, moveNumber) => {
    const limit = Math.min(searchLmrMaxReduction, depth - 2);
    if (searchLmrMaxReduction <= 2 && searchLmrMinMove >= 3) return limit;
    const reduction = depth <= LMR_TABLE_DEPTH_MAX && moveNumber <= LMR_TABLE_MOVE_MAX
        ? LMR_REDUCTION[depth * LMR_TABLE_STRIDE + moveNumber]
        : (Math.log(depth) * Math.log(moveNumber) / Math.LN2) | 0;
    return Math.min(limit, Math.max(1, reduction));
};

// True staged generation owns one move list per active alpha-beta stack level.
// Depth always decreases on recursion, including LMR/NMP probes, so siblings
// and re-searches can safely reuse the list after the previous call returns.
const playStagedMoveBuffers = [];

// 搜索启发：杀棋表 + 历史启发（每次 getBestMove 重置）
// 每层两条，0 表示没有。着法编码的起点与落点不同，不会等于 0。
const killerMoves = new Uint16Array(2 * 512);
const HISTORY_TABLE_SIZE = REL_SQUARES << 7;
const historyTable = new Int32Array(HISTORY_TABLE_SIZE);

const resetSearchHeuristics = (maxDepth) => {
    const need = Math.max(2, (maxDepth | 0) + 2);
    // 每层一份着法缓冲。递归只取已分配的列表，不再逐节点检查。
    while (playStagedMoveBuffers.length < need) {
        playStagedMoveBuffers.push(createMoveList());
        abCheckInfoPool.push(createCheckInfo());
    }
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
    const own = color === SIDE_RED ? searchVars[VAR_RED_SLOTS] : ~searchVars[VAR_RED_SLOTS];
    return (own & searchVars[VAR_ALIVE] & searchVars[VAR_NULL_MATERIAL]) !== 0;
};

// 叶评估用的交换计算：双方都按子力从小到大出子。攻防掩码已经给出参与的槽位，
// 按槽位直接取子力，不必先解码兵种再逐类计数。结果与 calculateStaticExchangeScore 相同。
const takeLowestSlotMaterial = (mask, slotMaterial) => {
    const first = 31 - Math.clz32(mask);
    let bestBit = 1 << first;
    let best = slotMaterial[first];
    mask ^= bestBit;
    while (mask !== 0) {
        const slot = 31 - Math.clz32(mask);
        const bit = 1 << slot;
        mask ^= bit;
        const value = slotMaterial[slot];
        if (value < best) {
            best = value;
            bestBit = bit;
        }
    }
    searchVars[VAR_SEE_TAKEN] = bestBit;
    return best;
};

const calculateSlotExchangeScore = (targetValue, attackers, guards, slotMaterial) => {
    // 调用方已保证至少两攻一守。双攻单守时只交换一轮，直接取较轻的攻击子。
    const rest = attackers & (attackers - 1);
    if (((rest & (rest - 1)) | (guards & (guards - 1))) === 0) {
        const first = slotMaterial[31 - Math.clz32(attackers ^ rest)];
        const second = slotMaterial[31 - Math.clz32(rest)];
        return targetValue - Math.min(first, second) + slotMaterial[31 - Math.clz32(guards)];
    }
    let score = targetValue;
    while (attackers !== 0 && guards !== 0) {
        const attackerValue = takeLowestSlotMaterial(attackers, slotMaterial);
        attackers ^= searchVars[VAR_SEE_TAKEN];
        score -= attackerValue;
        if (!attackers) break;
        score += takeLowestSlotMaterial(guards, slotMaterial);
        guards ^= searchVars[VAR_SEE_TAKEN];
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

// 每组低三位为红方控制的黑将空格，高三位为黑方控制的红帅空格。
const ESCAPE_SCORE = new Int16Array(64);
for (let mask = 1; mask < ESCAPE_SCORE.length; mask++) {
    const bit = mask & -mask;
    ESCAPE_SCORE[mask] = ESCAPE_SCORE[mask ^ bit] + (bit < 8 ? 50 : -50);
}

const leafSafety = () => {
    const attacks = searchVars[VAR_PALACE_ATTACK];
    if (collectSearchMetrics) recordSafetyStats(attacks & BLACK_PALACE_ATTACK, attacks & RED_PALACE_ATTACK);
    const escapes = (GENERAL_ESCAPE_MASK[searchState.redGeneralSq + 1] << 2) |
        GENERAL_ESCAPE_MASK[ESCAPE_STRIDE + searchState.blackGeneralSq + 1];
    const unsafe = escapes & attacks;
    if (!unsafe) return 0;
    return ESCAPE_SCORE[(unsafe >>> 2) & 63] + ESCAPE_SCORE[(unsafe >>> 11) & 63] + ESCAPE_SCORE[unsafe >>> 20];
};

// 搜索叶：关系 + 威胁/SEE + 安全 + 汇总（要求 searchState 已载入当前局面）
const evaluateLeaf = (evalSide) => {
    const __t0 = searchProfile ? performance.now() : 0;
    const netThreat = calculateIncrementalLeafRelations(evalSide);
    const netSafety = leafSafety();

    let netTotal;
    if (leafUnityWeights) {
        netTotal = searchVars[VAR_MATERIAL] + searchVars[VAR_POSITION] +
            netThreat + netSafety + searchVars[VAR_MOBILITY];
    } else {
        netTotal =
            searchVars[VAR_MATERIAL] * leafWMaterial +
            searchVars[VAR_POSITION] * leafWPosition +
            netThreat * leafWThreat +
            netSafety * leafWSafety +
            searchVars[VAR_MOBILITY] * leafWMobility;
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
        const threat = calculateIncrementalLeafRelations(side);
        const base = (leafPly >= 0 && leafPly < LEAF_PLY_LIMIT ? (leafInfo[leafPly] & 255) : LEAF_EMPTY_FRAME) * 32;
        const sources = scratchLeafSources.map((mask, slot) => searchVars[VAR_ALIVE] & (1 << slot)
            ? mask | (frameSources[base + slot] & searchVars[VAR_LEAF_KEEP]) : 0);
        return {
            threat, safety, score, sources,
            mobility: searchVars[VAR_MOBILITY],
            palace: [
                searchVars[VAR_PALACE_ATTACK] & RED_PALACE_ATTACK,
                (searchVars[VAR_PALACE_ATTACK] & BLACK_PALACE_ATTACK) >>> 2
            ],
            attacked: searchVars[VAR_LEAF_TARGETS]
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
const staticSearchEval = (evalSide, hash, verify) => {
    const cacheKey = hash ^ evalKeyBySide[evalSide];
    const combinedKey = cacheKey ^ verify;
    const cacheSlot = (cacheKey & EVAL_CACHE_MASK) << 1;
    if (evalCache[cacheSlot] !== combinedKey || (combinedKey === 0 && !zeroKeyValid[cacheSlot >>> 1])) {
        return evaluateUncached(evalSide, cacheSlot, combinedKey);
    }
    if (collectSearchMetrics) perfStats.staticEvalCacheHits++;
    leafRelationScratchFresh = false;
    return evalCache[cacheSlot + 1];
};

// 未命中时单独成函数，让缓存查询足够小，能内联到各层搜索里。
const evaluateUncached = (evalSide, cacheSlot, combinedKey) => {
    if (collectSearchMetrics) perfStats.staticEvalCacheMisses++;
    const net = evaluateLeaf(evalSide);
    // 非零键覆盖此槽时，查找只比较键，无需复位这个标记。
    if (combinedKey === 0) zeroKeyValid[cacheSlot >>> 1] = 1;
    evalCache[cacheSlot] = combinedKey;
    evalCache[cacheSlot + 1] = net;
    return net;
};

// Generate captures for normal QS nodes, or every pseudo move when the side to
// move is in check and must search all evasions.
const quiescenceMoveBuffers = Array.from({ length: MAX_QUIESCENCE_PLY }, createMoveList);

// 吃子打分时就按降序插入已排好的前缀。调用方从高槽位往低槽位生成，同分时后来的排在前面。
const insertScoredCapture = (moves, end, move, score) => {
    let i = end;
    while (i > 0 && captureSortScoreScratch[i - 1] <= score) {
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
    const count = appendCaptures(moves, 0, isRed);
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
const emitCapturesFromLeafRelations = (moves) => {
    let targetBits = searchVars[VAR_CAPTURE_TARGETS];
    const pieceState = searchState;
    const __t0 = searchProfile ? performance.now() : 0;
    if (searchProfile) perfStats.emitCapturesFromRelCount++;
    const slotToSquare = pieceState.slotToSquare;
    const slotMaterial = pieceState.slotMaterial;
    const tracked = leafPly >= 0 && leafPly < LEAF_PLY_LIMIT;
    const base = tracked ? (leafInfo[leafPly] & 255) * 32 : LEAF_EMPTY_FRAME * 32;
    const keep = searchVars[VAR_LEAF_KEEP];
    const enemies = pieceState.enemies;

    // 同一批目标都属于对方，只有通过静态截断和剪枝的目标才需还原攻击者。
    let count = 0;
    while (targetBits !== 0) {
        const targetSlot = 31 - Math.clz32(targetBits);
        targetBits ^= 1 << targetSlot;
        // These values are shared by every attacker of this target. Keep the
        // inner loop focused on attacker-specific state and move emission.
        const toSq = slotToSquare[targetSlot];
        let attackerMask = (scratchLeafSources[targetSlot] | (frameSources[base + targetSlot] & keep)) & enemies[targetSlot];
        // 全层只有一着时无需给它打分。
        if (targetBits === 0 && count === 0) {
            const attackerSlot = 31 - Math.clz32(attackerMask);
            if ((attackerMask ^ (1 << attackerSlot)) === 0) {
                moves[0] = (slotToSquare[attackerSlot] << 7) | toSq;
                count = 1;
                break;
            }
        }
        const victimScore = slotMaterial[targetSlot] * 16;
        while (attackerMask !== 0) {
            const attackerSlot = 31 - Math.clz32(attackerMask);
            attackerMask ^= 1 << attackerSlot;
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
const qsMateBySide = fixedArray(Int32Array, 2);

// delta pruning 安全边界。被吃子价值加此边界仍达不到 alpha/beta 时跳过该捕获。
// 取一个兵/卒/炮/士的价值（200）——棋子价值表里最弱档，对应 chess 引擎常用的 1 兵边界。
const QUIESCENCE_DELTA_MARGIN = 200;

// 找到一个能通过 delta 的目标即可停止，无需计算最大值。
const allCapturesPruned = (slotMaterial, standPat, maximizing, alpha, beta) => {
    let targetBits = searchVars[VAR_CAPTURE_TARGETS];
    while (targetBits) {
        const slot = 31 - Math.clz32(targetBits);
        targetBits ^= 1 << slot;
        const victim = slotMaterial[slot];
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
    alpha, beta, currentPlayer, qsPly, knownInCheck
) => {
    const maximizing = currentPlayer === activeSearchInitiator;
    if (collectSearchMetrics) perfStats.quiescenceCalls++;
    // 未被将时只估分一次，达到边界就不进入走子循环。被将时没有静态截断。
    let standPat = 0;
    if (!knownInCheck) {
        standPat = staticSearchEval(currentPlayer, searchVars[VAR_HASH], searchVars[VAR_VERIFY]);
        if (maximizing ? standPat >= beta : standPat <= alpha) return standPat;
    }
    return continueQuiescence(
        alpha, beta, currentPlayer, qsPly, knownInCheck, maximizing, standPat
    );
};

// 超出吃子深度后只有连续将军能再展开。同一方每隔两层走一次，只比较这一段的双哈希。
const repeatsCheckedPosition = (qsPly, hash, verify) => {
    for (let ply = qsPly - 2; ply >= SEARCH_QUIESCENCE_DEPTH; ply -= 2) {
        if (qsPathHashes[ply] === hash && qsPathVerificationHashes[ply] === verify) return true;
    }
    return false;
};

const continueQuiescence = (
    alpha, beta, currentPlayer, qsPly, knownInCheck, maximizing, standPat
) => {
    const state = searchState;
    const boardHash = searchVars[VAR_HASH];
    const parentVerifyHash = searchVars[VAR_VERIFY];
    let checkInfo = NO_CHECK_INFO;
    let targetBits = 0;
    let canPruneCapture = false;
    let moveCount;
    let moves;
    let pendingQuiets = knownInCheck;
    if (knownInCheck) {
        if (qsPly >= SEARCH_QUIESCENCE_DEPTH + 2) {
            if (qsPly >= MAX_QUIESCENCE_PLY) return 0;
            // 上一步为我方将军则按负分处理，对方重复将军按和棋处理。
            if (repeatsCheckedPosition(qsPly, boardHash, parentVerifyHash)) return maximizing ? 0 : QS_MATE_LOSS;
        }
        moves = quiescenceMoveBuffers[qsPly];
        checkInfo = qsCheckInfoPool[qsPly];
        collectCheckersFromState(currentPlayer, checkInfo, checkTouchedAtPly[leafPly]);
        moveCount = generateEvasionCaptures(moves, currentPlayer, checkInfo);
    } else {
        if (maximizing) {
            if (standPat > alpha) alpha = standPat;
        } else if (standPat < beta) beta = standPat;
        // 子力价值非负。连零价值吃子都不会被剪时，可以跳过本层的子力扫描。
        canPruneCapture = maximizing
            ? standPat + QUIESCENCE_DELTA_MARGIN < alpha
            : standPat - QUIESCENCE_DELTA_MARGIN > beta;
        if (leafRelationScratchFresh) {
            targetBits = searchVars[VAR_LEAF_TARGETS] &
                (currentPlayer === SIDE_RED ? ~searchVars[VAR_RED_SLOTS] : searchVars[VAR_RED_SLOTS]);
            searchVars[VAR_CAPTURE_TARGETS] = targetBits;
            if (!targetBits) {
                if (canPruneCapture && collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                return standPat;
            }
            if (canPruneCapture) {
                if (allCapturesPruned(state.slotMaterial, standPat, maximizing, alpha, beta)) {
                    if (collectSearchMetrics) perfStats.quiescenceDeltaLayers++;
                    return standPat;
                }
                // 只有一个目标时，所有攻击子都通过了当前边界。窗口收紧后再检查。
                canPruneCapture = (targetBits ^ (1 << (31 - Math.clz32(targetBits)))) !== 0;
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
        moves = quiescenceMoveBuffers[qsPly];
        moveCount = targetBits ? emitCapturesFromLeafRelations(moves) : generateQuiescenceMoves(currentPlayer, moves);
        if (collectSearchMetrics) recordCaptureSort(moveCount);
        if (moveCount === 0) return standPat;
    }

    const nextPlayer = currentPlayer ^ 1;
    const checkedGeneralSq = currentPlayer === SIDE_RED ? state.redGeneralSq : state.blackGeneralSq;
    const nextPly = qsPly + 1;
    const extendCaptures = nextPly < SEARCH_QUIESCENCE_DEPTH;
    let bestEval = knownInCheck ? (maximizing ? -SEARCH_INF : SEARCH_INF) : standPat;
    const parentPosition = searchVars[VAR_POSITION];
    const codes = state.squareCodes;
    const pieces = SEARCH_PIECE_SQUARE;
    let hasLegalMove = false;
    for (let i = 0; ; i++) {
        if (i === moveCount) {
            if (!pendingQuiets) break;
            pendingQuiets = false;
            moveCount = generateEvasionQuiets(moves, currentPlayer, checkInfo);
            if (moveCount === 0) break;
            i = 0;
        }
        const move = moves[i];
        const toSq = move & MOVE_TO_MASK;
        const capturedCode = codes[toSq];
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
        const moverCode = codes[fromSq];
        const moverBase = moverCode * REL_SQUARES;
        const moverTo = (moverBase + toSq) * 4;
        // 判将只依赖棋盘。通过合法性检查后才计算哈希和位置分。
        const undoCapturedSlot = placeSearchPiece(fromSq, toSq, moverCode, capturedCode, moverTo);
        const checkStart = searchProfile ? performance.now() : 0;
        let receivesCheck;
        if (fromSq === checkedGeneralSq) {
            if (collectSearchMetrics) recordKingScan(true);
            receivesCheck = isKingInCheckAtSquare(currentPlayer, toSq);
        } else if (knownInCheck && checkInfo.count > 1 && isCannonScreenSquare(fromSq, checkInfo)) {
            receivesCheck = moveReceivesCheck(currentPlayer, fromSq, toSq, true, checkInfo, capturedCode);
        } else {
            receivesCheck = moveExposesCheck(
                currentPlayer, checkedGeneralSq, fromSq, toSq, !knownInCheck, knownInCheck
            );
        }
        if (searchProfile) perfStats.legalityCheckMs += performance.now() - checkStart;
        let value = 0;
        if (receivesCheck) {
            if (collectSearchMetrics) perfStats.illegalMovesSkipped++;
        } else {
            const moverFrom = (moverBase + fromSq) * 4;
            let hash = boardHash ^ pieces[moverFrom + 2] ^ pieces[moverTo + 2];
            let verify = parentVerifyHash ^ pieces[moverFrom] ^ pieces[moverTo];
            let position = parentPosition + pieces[moverTo + 1] - pieces[moverFrom + 1];
            if (capturedCode) {
                const capturedAt = (capturedCode * REL_SQUARES + toSq) * 4;
                hash ^= pieces[capturedAt + 2];
                verify ^= pieces[capturedAt];
                position -= pieces[capturedAt + 1];
            }
            searchVars[VAR_POSITION] = position;
            recordLegalTreeMove(fromSq, toSq, undoCapturedSlot, capturedCode);
            const childInCheck = moveGivesCheck(nextPlayer, fromSq, toSq, moverCode);
            hasLegalMove = true;
            if (collectSearchMetrics) {
                perfStats.legalMovesSearched++;
                if (childInCheck || extendCaptures) perfStats.quiescenceCalls++;
            }
            if (!childInCheck) value = staticSearchEval(nextPlayer, hash, verify);
            if (childInCheck || (extendCaptures && (maximizing ? value > alpha : value < beta))) {
                // 与末层一致，仅递归时写入子局面哈希，父局面在整层结束时恢复。
                searchVars[VAR_HASH] = hash;
                searchVars[VAR_VERIFY] = verify;
                if (qsPly >= SEARCH_QUIESCENCE_DEPTH) {
                    qsPathHashes[qsPly] = boardHash;
                    qsPathVerificationHashes[qsPly] = parentVerifyHash;
                }
                value = continueQuiescence(
                    alpha, beta, nextPlayer, nextPly, childInCheck, !maximizing, value
                );
            }
            leafPly--;
        }
        unmakeSearchMove(fromSq, toSq, undoCapturedSlot, moverCode, capturedCode);
        if (receivesCheck) continue;

        // 未改善最佳值时，搜索窗口和吃子剪枝边界都不会变化。
        if (maximizing) {
            if (value <= bestEval) continue;
            bestEval = value;
            if (value <= alpha) continue;
            if (value >= beta) break;
            alpha = value;
            canPruneCapture = !knownInCheck && standPat + QUIESCENCE_DELTA_MARGIN < alpha;
        } else {
            if (value >= bestEval) continue;
            bestEval = value;
            if (value >= beta) continue;
            if (value <= alpha) break;
            beta = value;
            canPruneCapture = !knownInCheck && standPat - QUIESCENCE_DELTA_MARGIN > beta;
        }
    }
    searchVars[VAR_HASH] = boardHash;
    searchVars[VAR_VERIFY] = parentVerifyHash;
    searchVars[VAR_POSITION] = parentPosition;
    if (knownInCheck && !hasLegalMove) {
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

// 末层只有在首着之后、窗口仍宽时才需要 PVS。让这条低频路径独立，保留静搜回搜的完整入口。
const probeFrontier = (alpha, beta, nextPlayer, childInCheck, maximizing, standPat) => {
    if (collectSearchMetrics) perfStats.pvsAttempts++;
    const value = continueQuiescence(
        maximizing ? alpha : beta - NULL_WINDOW,
        maximizing ? alpha + NULL_WINDOW : beta,
        nextPlayer, 0, childInCheck, !maximizing, standPat
    );
    if (maximizing ? value <= alpha : value >= beta) return value;
    if (collectSearchMetrics) {
        perfStats.pvsReSearches++;
        perfStats.alphaBetaCalls++;
    }
    return quiescence(alpha, beta, nextPlayer, 0, childInCheck);
};

// 父节点走子前会先替子节点查置换表，结果随参数传下去，免得再查一次。没查过时传这个值。
const TT_UNKNOWN = -2;

// 没有走子就定分的着法，节点和着法计数与走子时相同。
const recordFrontierCached = (legalMovesFound, moveIndex, window) => {
    recordFrontierMove(legalMovesFound, moveIndex);
    perfStats.kingSafetyFastSkips++;
    perfStats.checkFilterRejects++;
    perfStats.alphaBetaCalls++;
    perfStats.quiescenceCalls++;
    perfStats.staticEvalCacheHits++;
    if (legalMovesFound > 1 && window > NULL_WINDOW) perfStats.pvsAttempts++;
};

// 剩余深度为 1、未被将且不记主变的节点。约七成着法在这里试走，它用不到空步、减深、检查点和主搜递归。
// 单独成函数后机器码小得多。逻辑与 alphaBeta 在 d = 1 时完全相同，改动其中一个时另一个必须同步。
// ttHint 是父节点替本节点查到的置换表槽位基址，没查过则为 TT_UNKNOWN。
const searchFrontier = (alpha, beta, currentPlayer, searchDepth, ttHint) => {
    const state = searchState;
    const boardHash = searchVars[VAR_HASH];
    const parentVerifyHash = searchVars[VAR_VERIFY];
    const ttKey = ((boardHash << 1) | currentPlayer) & TT_KEY_BITS;
    const ttCheck = parentVerifyHash & TT_W0_CHECK_MASK;
    const ttBase = ttHint === TT_UNKNOWN ? transpositionTable.retrieve(ttKey, ttCheck) : ttHint;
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
    const moves = playStagedMoveBuffers[plyFromRoot];
    const nextPlayer = currentPlayer ^ 1;
    const killer0 = killerMoves[plyFromRoot * 2];
    const killer1 = killerMoves[plyFromRoot * 2 + 1];
    let nextStage = ttMove ? 0 : killer0 ? 1 : 2;
    let moveCount = 0;
    let bestEval = maximizing ? -SEARCH_INF : SEARCH_INF;
    let bestMove = 0;
    let legalMovesFound = 0;
    // 末层只处理未被将的节点，所有着法共用父局面的双方将位。
    const red = currentPlayer === SIDE_RED;
    const ownGeneral = red ? state.redGeneralSq : state.blackGeneralSq;
    let ownLines = GENERAL_REL_LINE, enemyLines = GENERAL_REL_LINE;
    const parentPosition = searchVars[VAR_POSITION];
    const codes = state.squareCodes;
    const pieces = SEARCH_PIECE_SQUARE;
    const squareToSlot = state.squareToSlot;
    const slotToSquare = state.slotToSquare;
    const slotWord = state.slotWord;
    const parentAlive = searchVars[VAR_ALIVE];
    const parentMaterial = searchVars[VAR_MATERIAL];
    const enemyGeneral = red ? state.blackGeneralSq : state.redGeneralSq;
    const ownBase = ownGeneral * REL_SQUARES, enemyBase = enemyGeneral * REL_SQUARES;
    const bothGenerals = ownGeneral >= 0 && enemyGeneral >= 0;
    const childEvalKey = evalKeyBySide[nextPlayer];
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
                ownLines = openGeneralLines(ownGeneral, !red);
                enemyLines = openGeneralLines(enemyGeneral, red);
            }
        }
        const move = moves[moveIndex];
        const fromSq = move >>> 7;
        const toSq = move & MOVE_TO_MASK;
        const moverCode = codes[fromSq];
        const capturedCode = codes[toSq];
        // 末层试走的着法最多，走子和撤销在这里直接展开。父局面的哈希、位置分和子力保存在局部变量。
        // 生成着法和刷新检查点都不读哈希和位置分，哈希仅在进入静搜前写入，二者在本节点结束时统一恢复。
        const moverSlot = squareToSlot[fromSq];
        const capturedSlot = squareToSlot[toSq];
        const moverBase = moverCode * REL_SQUARES;
        const moverFrom = (moverBase + fromSq) * 4;
        const moverTo = (moverBase + toSq) * 4;
        let hash = boardHash ^ pieces[moverFrom + 2] ^ pieces[moverTo + 2];
        let verifyHash = parentVerifyHash ^ pieces[moverFrom] ^ pieces[moverTo];
        let position = parentPosition;
        if (capturedSlot >= 0) {
            const capturedAt = (capturedCode * REL_SQUARES + toSq) * 4;
            hash ^= pieces[capturedAt + 2];
            verifyHash ^= pieces[capturedAt];
            position -= pieces[capturedAt + 1];
        }
        const generalMove = (moverCode & 7) === 1;
        // 先查静评缓存。未触及将线、马腿或直接将军的安静着，命中且静态截断时可省去试走。
        const cacheKey = hash ^ childEvalKey;
        const combinedKey = cacheKey ^ verifyHash;
        const cacheSlot = (cacheKey & EVAL_CACHE_MASK) << 1;
        const cacheHit = evalCache[cacheSlot] === combinedKey &&
            (combinedKey !== 0 || zeroKeyValid[cacheSlot >>> 1] !== 0);
        // 两位将帅在父节点的位置固定。吃子时落点仍有子，己方只需检查起点。
        const ownFrom = SEARCH_GENERAL_REL[ownBase + fromSq];
        const enemyFrom = SEARCH_GENERAL_REL[enemyBase + fromSq];
        const ownTouched = (ownFrom & (ownLines | GENERAL_REL_HORSE_LEG)) |
            (capturedCode ? 0 : SEARCH_GENERAL_REL[ownBase + toSq] & ownLines);
        const enemyTouched = (enemyFrom & (enemyLines | GENERAL_REL_HORSE_LEG)) |
            (SEARCH_GENERAL_REL[enemyBase + toSq] & (enemyLines | MOVER_CHECK_REL[moverCode]));
        if (cacheHit && (ownTouched | enemyTouched) === 0 && nextStage === 4 &&
            bothGenerals && !generalMove && combinedKey !== 0) {
            const cached = evalCache[cacheSlot + 1];
            if (maximizing ? cached <= alpha : cached >= beta) {
                legalMovesFound++;
                if (collectSearchMetrics) recordFrontierCached(legalMovesFound, moveIndex, beta - alpha);
                if (maximizing ? cached > bestEval : cached < bestEval) {
                    bestEval = cached;
                    bestMove = move;
                }
                continue;
            }
        }
        const src = SQUARE_OCCUPANCY[fromSq];
        // 吃子时落点始终被占，走子和撤销均无需翻转它。
        const dst = SQUARE_OCCUPANCY[toSq];
        occupancy[src & 15] ^= (src >>> 9) & 511;
        occupancy[(src >>> 4) & 31] ^= src >>> 18;
        if (capturedSlot >= 0) {
            searchVars[VAR_ALIVE] = parentAlive ^ (1 << capturedSlot);
            searchVars[VAR_MATERIAL] = parentMaterial + state.unguardedThreat[capturedSlot];
            if ((capturedCode & 7) === 1) {
                if (red) state.blackGeneralSq = -1;
                else state.redGeneralSq = -1;
            }
        } else {
            occupancy[dst & 15] ^= (dst >>> 9) & 511;
            occupancy[(dst >>> 4) & 31] ^= dst >>> 18;
        }
        searchVars[VAR_POSITION] = position + pieces[moverTo + 1] - pieces[moverFrom + 1];
        slotToSquare[moverSlot] = toSq;
        slotWord[moverSlot] = pieces[moverTo + 3];
        squareToSlot[fromSq] = -1;
        squareToSlot[toSq] = moverSlot;
        codes[fromSq] = 0;
        codes[toSq] = moverCode;
        const checkStart = searchProfile ? performance.now() : 0;
        if (generalMove) {
            if (red) state.redGeneralSq = toSq;
            else state.blackGeneralSq = toSq;
        }
        const receivesCheck = generalMove
            ? isKingInCheckAtSquare(currentPlayer, toSq)
            : ownTouched !== 0 && exposedKingInCheck(!red, ownGeneral, ownFrom, ownTouched);
        if (collectSearchMetrics && !generalMove) recordExposedLines(ownTouched, false);
        if (collectSearchMetrics && generalMove) recordKingScan(true);
        if (searchProfile) perfStats.legalityCheckMs += performance.now() - checkStart;
        let value = 0;
        if (receivesCheck) {
            if (collectSearchMetrics) perfStats.illegalMovesSkipped++;
        } else {
            recordLegalTreeMove(fromSq, toSq, capturedSlot, capturedCode);
            let childInCheck = false;
            if (enemyGeneral < 0 || (capturedCode & 7) === 1) {
                childInCheck = true;
                if (collectSearchMetrics) perfStats.checkFilterFullTrue++;
            } else if (enemyTouched) {
                childInCheck = checkAffectedLines(red, enemyGeneral, toSq, moverCode, enemyFrom, enemyTouched);
            } else if (collectSearchMetrics) perfStats.checkFilterRejects++;
            legalMovesFound++;
            if (collectSearchMetrics) recordFrontierMove(legalMovesFound, moveIndex);

            // 子节点的静态截断只看父节点的 alpha（极大）或 beta（极小）。
            // PVS 探测只收窄另一侧，通过静态截断的着法才需要构造探测窗口。
            if (collectSearchMetrics) {
                perfStats.alphaBetaCalls++;
                perfStats.quiescenceCalls++;
            }
            if (!childInCheck) {
                if (cacheHit) {
                    if (collectSearchMetrics) perfStats.staticEvalCacheHits++;
                    leafRelationScratchFresh = false;
                    value = evalCache[cacheSlot + 1];
                } else {
                    value = evaluateUncached(nextPlayer, cacheSlot, combinedKey);
                }
            }
            if (childInCheck || (maximizing ? value > alpha : value < beta)) {
                searchVars[VAR_HASH] = hash;
                searchVars[VAR_VERIFY] = verifyHash;
                value = legalMovesFound > 1 && beta - alpha > NULL_WINDOW
                    ? probeFrontier(alpha, beta, nextPlayer, childInCheck, maximizing, value)
                    : continueQuiescence(alpha, beta, nextPlayer, 0, childInCheck, !maximizing, value);
            } else if (collectSearchMetrics && legalMovesFound > 1 && beta - alpha > NULL_WINDOW) {
                perfStats.pvsAttempts++;
            }
            leafPly--;
        }
        occupancy[src & 15] ^= (src >>> 9) & 511;
        occupancy[(src >>> 4) & 31] ^= src >>> 18;
        if (capturedSlot >= 0) {
            searchVars[VAR_ALIVE] = parentAlive;
            searchVars[VAR_MATERIAL] = parentMaterial;
            if ((capturedCode & 7) === 1) {
                if (red) state.blackGeneralSq = toSq;
                else state.redGeneralSq = toSq;
            }
        } else {
            occupancy[dst & 15] ^= (dst >>> 9) & 511;
            occupancy[(dst >>> 4) & 31] ^= dst >>> 18;
        }
        if (generalMove) {
            if (red) state.redGeneralSq = fromSq;
            else state.blackGeneralSq = fromSq;
        }
        slotToSquare[moverSlot] = fromSq;
        slotWord[moverSlot] = pieces[moverFrom + 3];
        squareToSlot[toSq] = capturedSlot;
        squareToSlot[fromSq] = moverSlot;
        codes[toSq] = capturedCode;
        codes[fromSq] = moverCode;
        if (receivesCheck) continue;

        if (maximizing ? value <= bestEval : value >= bestEval) continue;
        bestEval = value;
        bestMove = move;
        if (maximizing) {
            if (value > alpha) alpha = value;
        } else if (value < beta) beta = value;
        if (beta <= alpha) {
            if (collectSearchMetrics) recordFrontierCutoff(legalMovesFound, nextStage);
            if (capturedCode === 0) {
                storeKillerMove(plyFromRoot, move);
                addHistoryScore(move, 1);
            }
            break;
        }
    }

    searchVars[VAR_HASH] = boardHash;
    searchVars[VAR_VERIFY] = parentVerifyHash;
    searchVars[VAR_POSITION] = parentPosition;
    if (legalMovesFound === 0) return maximizing ? -100000 + plyFromRoot : 100001;
    const flag = bestEval <= originalAlpha ? TT_FLAG_UPPER
        : bestEval >= originalBeta ? TT_FLAG_LOWER : TT_FLAG_EXACT;
    transpositionTable.store(ttKey, ttCheck, 1, bestEval, flag, bestMove);
    return bestEval;
};

// 子节点的置换表条目已足以截断、没有走子的着法。节点和着法计数与走子时相同。
const recordProbedMove = (d, moveIndex, moveNumber, canLmr, pvsEligible) => {
    if (moveNumber === 1) recordFirstLegalMove(d, moveIndex);
    perfStats.legalMovesSearched++;
    perfStats.alphaBetaCalls++;
    perfStats.kingSafetyFastSkips++;
    perfStats.checkFilterRejects++;
    if (canLmr) perfStats.lmrAttempts++;
    else if (pvsEligible) perfStats.pvsAttempts++;
};

const alphaBeta = (
    d, alpha, beta, currentPlayer, searchDepth, allowNull, knownInCheck, pv, ttHint
) => {
    if (collectSearchMetrics) perfStats.alphaBetaCalls++;
    if (pv) pv.lengths[d] = 0;

    if (d === 0) {
        return quiescence(
            alpha, beta, currentPlayer, 0, knownInCheck
        );
    }
    if (d === 1 && !knownInCheck && !pv) {
        return searchFrontier(alpha, beta, currentPlayer, searchDepth, ttHint);
    }

    const stagedPieceState = searchState;
    const boardHash = searchVars[VAR_HASH];
    const parentVerifyHash = searchVars[VAR_VERIFY];
    const ttKey = ((boardHash << 1) | currentPlayer) & TT_KEY_BITS;
    const ttCheck = parentVerifyHash & TT_W0_CHECK_MASK;
    const ttBase = ttHint === TT_UNKNOWN ? transpositionTable.retrieve(ttKey, ttCheck) : ttHint;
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
                boardHash * 2 + currentPlayer, parentVerifyHash, d, ttValue, ttFlag, ttMove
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
        checkInfo = abCheckInfoPool[plyFromRoot];
        collectCheckersFromState(currentPlayer, checkInfo, checkTouchedAtPly[leafPly]);
    }
    if (searchProfile) perfStats.prepareCheckMs += performance.now() - checkStarted;

    const moves = playStagedMoveBuffers[plyFromRoot];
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
        const nullValue = alphaBeta(
            nullDepth, maximizing ? beta - NULL_WINDOW : alpha, maximizing ? beta : alpha + NULL_WINDOW,
            nextPlayer, searchDepth, false, false, null, TT_UNKNOWN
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
    const parentPosition = searchVars[VAR_POSITION];
    const codes = stagedPieceState.squareCodes;
    const lmrAllowed = !knownInCheck && d >= searchLmrMinDepth;
    const childDepth = d - 1;
    const pieces = SEARCH_PIECE_SQUARE;
    const ttData = transpositionTable.data;
    const ownGeneral = currentPlayer === SIDE_RED ? stagedPieceState.redGeneralSq : stagedPieceState.blackGeneralSq;
    const ownBase = ownGeneral * REL_SQUARES;
    // 子节点不进静搜时才查置换表。记录主变时须完整进入子节点。
    const probeFirst = d >= 2 && !knownInCheck && !pv && ownGeneral >= 0;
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
        const moveNumber = legalMovesFound + 1;
        // 非应将节点只有最后一批是安静着，已排除 TT 着和两条杀手着。
        const canLmr = lmrAllowed && nextTrueStagedStage === 4 && moveNumber >= searchLmrMinMove;

        // 树内 PVS：非首着且窗口够宽时先空窗；fail-high 再全窗回搜
        const pvsEligible = moveNumber > 1 && (beta - alpha) > NULL_WINDOW;

        const reducedDepth = canLmr ? childDepth - lmrReduction(d, moveNumber) : childDepth;

        const moverBase = moverCode * REL_SQUARES;
        const from = (moverBase + fromSq) * 4;
        const to = (moverBase + toSq) * 4;
        // 预查 TT 和实际走子共用这组增量。提前截断时棋盘及全局哈希均未修改。
        let hash = boardHash ^ pieces[from + 2] ^ pieces[to + 2];
        let verifyHash = parentVerifyHash ^ pieces[from] ^ pieces[to];
        let position = parentPosition;
        if (isCapture) {
            const captured = (capturedCode * REL_SQUARES + toSq) * 4;
            hash ^= pieces[captured + 2];
            verifyHash ^= pieces[captured];
            position -= pieces[captured + 1];
        }
        let ttHint = TT_UNKNOWN;
        if (probeFirst && (moverCode & 7) !== 1) {
            const childBase = transpositionTable.retrieve(((hash << 1) | nextPlayer) & TT_KEY_BITS, verifyHash & TT_W0_CHECK_MASK);
            ttHint = childBase;
            // 不碰己方将线的着法必然合法。子节点的条目足以截断、又达不到边界时，不必走子。
            if (childBase >= 0 &&
                ((SEARCH_GENERAL_REL[ownBase + fromSq] & (GENERAL_REL_LINE | GENERAL_REL_HORSE_LEG)) |
                    (isCapture ? 0 : SEARCH_GENERAL_REL[ownBase + toSq] & GENERAL_REL_LINE)) === 0) {
                const childWord0 = ttData[childBase];
                const childValue = (ttData[childBase + 1] << 14) >> 14;
                const childFlag = (childWord0 >>> TT_W0_FLAG_SHIFT) & 3;
                if ((childWord0 >>> TT_W0_DEPTH_SHIFT) >= reducedDepth &&
                    (maximizing ? childValue <= alpha && childFlag !== TT_FLAG_LOWER
                        : childValue >= beta && childFlag !== TT_FLAG_UPPER)) {
                    legalMovesFound = moveNumber;
                    if (collectSearchMetrics) recordProbedMove(d, moveIndex, moveNumber, canLmr, pvsEligible);
                    if (maximizing ? childValue > bestEval : childValue < bestEval) {
                        bestEval = childValue;
                        bestMove = move;
                    }
                    continue;
                }
            }
        }
        const knownChecksResolved = knownInCheck &&
            fromSq !== checkedGeneralSq &&
            (checkInfo.count === 1 || !isCannonScreenSquare(fromSq, checkInfo));
        const undoCapturedSlot = placeSearchPiece(fromSq, toSq, moverCode, capturedCode, to);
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
                fromSq, toSq, undoCapturedSlot, moverCode, capturedCode
            );
            continue;
        }
        searchVars[VAR_HASH] = hash;
        searchVars[VAR_VERIFY] = verifyHash;
        searchVars[VAR_POSITION] = position + pieces[to + 1] - pieces[from + 1];
        recordLegalTreeMove(fromSq, toSq, undoCapturedSlot, capturedCode);
        const childInCheck = moveGivesCheck(nextPlayer, fromSq, toSq, moverCode);
        legalMovesFound++;
        if (collectSearchMetrics && legalMovesFound === 1) recordFirstLegalMove(d, moveIndex);
        if (collectSearchMetrics) perfStats.legalMovesSearched++;
        if (collectSearchMetrics && canLmr) perfStats.lmrAttempts++;

        // LMR 与 PVS 首次探测都走空窗，无减深时 reducedDepth 就是完整子深度。
        let value;
        let fullSearch = true;
        if (canLmr || pvsEligible) {
            const nullAlpha = maximizing ? alpha : beta - NULL_WINDOW;
            const nullBeta = maximizing ? alpha + NULL_WINDOW : beta;
            if (collectSearchMetrics && !canLmr) perfStats.pvsAttempts++;
            value = alphaBeta(
                reducedDepth, nullAlpha, nullBeta, nextPlayer,
                searchDepth, true, childInCheck, null, ttHint
            );
            let improves = maximizing ? value > alpha : value < beta;
            if (canLmr && improves) {
                if (collectSearchMetrics) perfStats.lmrReSearches++;
                if (pvsEligible) {
                    if (collectSearchMetrics) perfStats.pvsAttempts++;
                    value = alphaBeta(
                        childDepth, nullAlpha, nullBeta, nextPlayer,
                        searchDepth, true, childInCheck, null, TT_UNKNOWN
                    );
                    improves = maximizing ? value > alpha : value < beta;
                }
            }
            if (collectSearchMetrics && improves && pvsEligible) perfStats.pvsReSearches++;
            // 空窗未提高边界但改进了主变时也要回搜。静搜无主变。
            fullSearch = improves || (pv && childDepth !== 0 &&
                (maximizing ? value > bestEval : value < bestEval));
        }
        if (fullSearch) {
            value = alphaBeta(
                childDepth, alpha, beta, nextPlayer,
                searchDepth, true, childInCheck, pv, canLmr || pvsEligible ? TT_UNKNOWN : ttHint
            );
        }
        leafPly--;
        unmakeSearchMove(
            fromSq, toSq, undoCapturedSlot, moverCode, capturedCode
        );

        // 已搜过的最佳值已用于收紧窗口，未改进的子节点不必再更新边界。
        if (maximizing ? value <= bestEval : value >= bestEval) continue;
        bestEval = value;
        bestMove = move;
        if (pv) pv.prepend(d, move);
        if (maximizing) {
            if (value > alpha) alpha = value;
        } else if (value < beta) beta = value;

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

    // 兄弟节点共用本层的局部哈希和位置分，退出时恢复一次。
    searchVars[VAR_HASH] = boardHash;
    searchVars[VAR_VERIFY] = parentVerifyHash;
    searchVars[VAR_POSITION] = parentPosition;
    if (legalMovesFound === 0) {
        const isInitiatorWinner = currentPlayer !== activeSearchInitiator;
        return (isInitiatorWinner ? 100000 : -100000) +
            (isInitiatorWinner ? d : (searchDepth - d));
    }

    let flag;
    if (bestEval <= originalAlpha) flag = TT_FLAG_UPPER;
    else if (bestEval >= originalBeta) flag = TT_FLAG_LOWER;
    else flag = TT_FLAG_EXACT;
    transpositionTable.store(ttKey, ttCheck, d, bestEval, flag, bestMove);
    if (pv) pv.store(boardHash * 2 + currentPlayer, parentVerifyHash, d, bestEval, flag);
    return bestEval;
};


const scratchRootCheckInfo = createCheckInfo();

const searchPlayRootMove = (scores, index, depth, alpha, side, inCheck) => {
  const remaining = depth - 1;
  if (index === 0 || alpha === -SEARCH_INF) {
    scores[index] = alphaBeta(remaining, -SEARCH_INF, SEARCH_INF, side, depth, true, inCheck, null, TT_UNKNOWN);
    return Math.max(alpha, scores[index]);
  }
  const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, true, inCheck, null, TT_UNKNOWN);
  if (probe > alpha) {
    const score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, true, inCheck, null, TT_UNKNOWN);
    scores[index] = score;
    return Math.max(alpha, score);
  }
  // A fail-low gives an upper bound. Keep the previous iteration's ordering score.
  if (scores[index] > alpha) scores[index] = alpha - 1;
  return alpha;
};

const createAnalysisRootMoveSearcher = (sequences, exactRootLimit) => {
  let pv;
  return (scores, index, depth, alpha, side, inCheck, move) => {
    pv ??= new AnalysisPv(depth);
    const remaining = depth - 1;
    let score;
    if (index === 0 || alpha === -SEARCH_INF) {
      score = alphaBeta(remaining, -SEARCH_INF, SEARCH_INF, side, depth, false, inCheck, pv, TT_UNKNOWN);
      scores[index] = score;
    } else if (exactRootLimit > 0 && index >= exactRootLimit) {
      score = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, false, inCheck, pv, TT_UNKNOWN);
      if (score > alpha) {
        score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, false, inCheck, pv, TT_UNKNOWN);
        scores[index] = score;
      } else if (scores[index] > alpha) {
        scores[index] = alpha - 1;
      }
    } else {
      const probe = alphaBeta(remaining, alpha, alpha + NULL_WINDOW, side, depth, true, inCheck, null, TT_UNKNOWN);
      score = probe;
      if (probe <= alpha) {
        score = alphaBeta(remaining, -SEARCH_INF, alpha + NULL_WINDOW, side, depth, false, inCheck, pv, TT_UNKNOWN);
      }
      if (score > alpha) {
        score = alphaBeta(remaining, alpha, SEARCH_INF, side, depth, false, inCheck, pv, TT_UNKNOWN);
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
  evalKeyBySide[SIDE_RED] = zobristHasher.evalInitiatorKeys[side];
  evalKeyBySide[SIDE_BLACK] = evalKeyBySide[SIDE_RED] ^ EVAL_BLACK_KEY;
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
  const parentVerifyHash = searchVars[VAR_VERIFY];
  const parentPosition = searchVars[VAR_POSITION];
  const boardHash = zobristHasher.hashFromSquareCodes(rootPieceState.squareCodes) | 0;
  searchVars[VAR_HASH] = boardHash;
  const rootTTKey = boardHash * 2 + side;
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
      const childInCheck = moveGivesCheck(
        nextSide, rootFromSq, rootToSq, moverCode
      );
      // 摆出来的根局面不保证合法，第一层仍查全部将军子。
      checkTouchedAtPly[leafPly] = -1;

      rootAlpha = searchRootMove(
        rootScores, i, currentDepth, rootAlpha, nextSide, childInCheck, encodedRootMove
      );

      leafPly--;
      unmakeSearchMove(
          rootFromSq, rootToSq, undoCapturedSlot, moverCode, capturedCode
      );
      searchVars[VAR_HASH] = boardHash;
      searchVars[VAR_VERIFY] = parentVerifyHash;
      searchVars[VAR_POSITION] = parentPosition;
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
  VAR_GENERALS,
  VAR_NULL_MATERIAL,
  VAR_RED_SLOTS,
  VAR_SLIDERS,
  THREAT_OWN_WORST_WEIGHT,
  THREAT_WEIGHT,
  activePieceStateFor,
  activeSearchPieceState,
  calculateStaticExchangeScore,
  collectCheckersFromState,
  collectPinnedGuardSlots,
  colorToSide,
  generateCheckEvasions,
  generateEvasionCaptures,
  generateEvasionQuiets,
  getAnalysisMove,
  getBestMove,
  getGameStage,
  getPlayMove,
  getValidMovesFromSq,
  historyTable,
  isKingInCheckFromState,
  logPerfStats,
  movedHorseOrSoldierChecksKing,
  openingBook,
  perfStats,
  pinnedCanGuardSquare,
  runWithPieceState,
  scratchLegalCheckInfo,
  searchMaterialTable,
  sideToColor,
  snapshotPerfStats,
  sortQuiets
};
