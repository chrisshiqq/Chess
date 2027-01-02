import { COLS, ROWS, REL_SQUARES, SQ_COL, SQ_ROW } from './board.js';
import { HORSE_NO_DEST, LEAF_DEST, LEAF_OFF, SEARCH_HORSE_DEST_DATA, SEARCH_HORSE_DEST_OFF } from './search-lookup.js';

// 每层一帧检查点，按帧号存在几张固定的大表里。表从不替换，JSC 可以直接用常量地址访问，
// 不必每次从检查点对象取出数组再检查类型和长度。
export const LEAF_PLY_LIMIT = 64;
// 恒为零的帧：递归超出检查点栈时从这里开始，所有活子都重算。
export const LEAF_EMPTY_FRAME = LEAF_PLY_LIMIT;
const FRAME_COUNT = LEAF_PLY_LIMIT + 1;
// 按 帧号 * REL_SQUARES + 格 索引。
export const frameWatches = new Int32Array(FRAME_COUNT * REL_SQUARES);
// 以下三张按 帧号 * 32 + 槽 索引。同一目标的攻守来源按颜色互斥，合并后再区分。
export const frameSources = new Int32Array(FRAME_COUNT * 32);
export const framePalace = new Int32Array(FRAME_COUNT * 32);
export const frameMobility = new Int8Array(FRAME_COUNT * 32);
export const frameAttackedTargets = new Int32Array(FRAME_COUNT);
export const frameCaptureSources = new Int32Array(FRAME_COUNT);
export const framePinCandidates = new Int32Array(FRAME_COUNT);
export const framePalaceSources = new Int32Array(FRAME_COUNT);

// 车炮在一条线上依赖的格：车看到第一个阻挡为止，炮看到第二个。炮在第二个阻挡之后
// 只关心对方九宫的空格，最多看至第三个阻挡。下标为 (类别 * 线长 + 位置) * 占位数 + 占位。
// 类别：0 车，1 炮，2 起为穿过对方九宫的炮，goals 依次给出九宫在这条线上的首尾。
const packWatchLines = (length, stride, goals) => {
    const count = 1 << length;
    const spans = new Uint16Array((2 + goals.length) * length * count);
    for (let kind = 0; kind < 2 + goals.length; kind++) {
        for (let from = 0; from < length; from++) {
            for (let occ = 0; occ < count; occ++) {
                let first = from, stop = from + 1;
                for (const step of [-1, 1]) {
                    const goalEnd = kind < 2 ? -1 : goals[kind - 2][step < 0 ? 0 : 1];
                    let blockers = 0;
                    for (let pos = from + step; pos >= 0 && pos < length; pos += step) {
                        if (blockers === 2 && (kind < 2 || (goalEnd - pos) * step < 0)) break;
                        if (step < 0) first = pos;
                        else stop = pos + 1;
                        if (occ & (1 << pos) && (++blockers === 3 || kind === 0)) break;
                    }
                }
                // 包含起点后，整段依赖格必连续。低字节是首格偏移，高字节是末格后一格的偏移。
                spans[(kind * length + from) * count + occ] = first * stride | ((stop * stride) << 8);
            }
        }
    }
    return spans;
};
const RANK_WATCH = packWatchLines(COLS, 1, [[3, 5]]);
const FILE_WATCH = packWatchLines(ROWS, COLS, [[7, 9], [0, 2]]);

// 行、列查表起点只依赖兵种、颜色和起点。棋子码右移两位后依次为红车、红炮、黑车、黑炮。
const WATCH_BASE = new Uint16Array(4 * REL_SQUARES);
for (let kind = 0; kind < 4; kind++) {
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const row = SQ_ROW[sq], col = SQ_COL[sq];
        const cannon = kind & 1, red = kind < 2;
        const rank = cannon && (red ? row >= 7 : row <= 2) ? 2 : cannon;
        const file = cannon && col >= 3 && col <= 5 ? (red ? 2 : 3) : cannon;
        WATCH_BASE[kind * REL_SQUARES + sq] = (rank * COLS + col) | ((file * ROWS + row) << 8);
    }
}

// watches[sq] 记录该格从空到占用或从占用到空时可能受影响的子。
// 调用方先清除 sources 的旧依赖，吃子落点另按检查点的原始攻守关系处理。
export function addLeafWatches(frame, state, sources) {
    const base = frame * REL_SQUARES;
    const squareCodes = state.squareCodes;
    while (sources) {
        const bit = sources & -sources;
        sources ^= bit;
        const slot = 31 - Math.clz32(bit);
        const sq = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const type = code & 7;
        if (type === 2 || type === 6) {
            const row = SQ_ROW[sq], col = SQ_COL[sq];
            const line = WATCH_BASE[(code >>> 2) * REL_SQUARES + sq];
            const rank = RANK_WATCH[((line & 255) << COLS) + state.rowOccupancy[row]];
            const file = FILE_WATCH[((line >>> 8) << ROWS) + state.colOccupancy[col]];
            // 起点在两段中均会登记，无需单独写入。
            const rowBase = base + row * COLS, colBase = base + col;
            for (let i = rowBase + (rank & 255), stop = rowBase + (rank >>> 8); i < stop; i++) frameWatches[i] |= bit;
            for (let i = colBase + (file & 255), stop = colBase + (file >>> 8); i < stop; i += COLS) frameWatches[i] |= bit;
            continue;
        }
        frameWatches[base + sq] |= bit;
        if (type === 3) {
            // 一条腿只登记一次，腿被挡时两个落点都不需要监听。
            for (let i = SEARCH_HORSE_DEST_OFF[sq], end = SEARCH_HORSE_DEST_OFF[sq + 1]; i < end; i++) {
                const pair = SEARCH_HORSE_DEST_DATA[i];
                const leg = pair & 127;
                frameWatches[base + leg] |= bit;
                if (squareCodes[leg]) continue;
                frameWatches[base + ((pair >>> 7) & 127)] |= bit;
                const second = pair >>> 14;
                if (second !== HORSE_NO_DEST) frameWatches[base + second] |= bit;
            }
        } else {
            const key = code * REL_SQUARES + sq;
            for (let i = LEAF_OFF[key], end = LEAF_OFF[key + 1]; i < end; i++) {
                const packed = LEAF_DEST[i];
                const leg = (packed >>> 7) & 127;
                if (leg !== REL_SQUARES) {
                    frameWatches[base + leg] |= bit;
                    // 象眼腾空时会触发重算。
                    if (squareCodes[leg]) continue;
                }
                frameWatches[base + (packed & 127)] |= bit;
            }
        }
    }
}
