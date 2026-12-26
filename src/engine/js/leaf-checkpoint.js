import { COLS, ROWS, REL_SQUARES, SQ_COL, SQ_ROW } from './board.js';
import { HORSE_NO_DEST, LEAF_DEST, LEAF_OFF, SEARCH_HORSE_DEST_DATA, SEARCH_HORSE_DEST_OFF } from './search-lookup.js';

// 每层一帧检查点，按帧号存在几张固定的大表里。表从不替换，JSC 可以直接用常量地址访问，
// 不必每次从检查点对象取出数组再检查类型和长度。
export const LEAF_PLY_LIMIT = 64;
// 恒为零的帧：递归超出检查点栈时从这里开始，所有活子都重算。
export const LEAF_EMPTY_FRAME = LEAF_PLY_LIMIT;
// 叶评估写出的逐子贡献无需保留，统一写进这一帧，省去是否保存的判断。
export const LEAF_SCRATCH_FRAME = LEAF_PLY_LIMIT + 1;
const FRAME_COUNT = LEAF_PLY_LIMIT + 2;
// 按 帧号 * REL_SQUARES + 格 索引。
export const frameWatches = new Int32Array(FRAME_COUNT * REL_SQUARES);
// 以下三张按 帧号 * 32 + 槽 索引。同一目标的攻守来源按颜色互斥，合并后再区分。
export const frameSources = new Int32Array(FRAME_COUNT * 32);
export const framePalace = new Int32Array(FRAME_COUNT * 32);
export const frameMobility = new Uint8Array(FRAME_COUNT * 32);
export const frameAlive = new Int32Array(FRAME_COUNT);
export const frameAttackedTargets = new Int32Array(FRAME_COUNT);
export const frameCaptureSources = new Int32Array(FRAME_COUNT);
export const framePalaceSources = new Int32Array(FRAME_COUNT);
export const frameRedMobility = new Int32Array(FRAME_COUNT);
export const frameBlackMobility = new Int32Array(FRAME_COUNT);

function watchRay(base, squareCodes, bit, square, step, distance, blockers, palaceDistance) {
    for (let i = 0; i < distance; i++) {
        square += step;
        frameWatches[base + square] |= bit;
        if (squareCodes[square] && --blockers === 0) {
            // 炮在第二个阻挡之后只关心对方九宫的空格，最多看至第三个阻挡。
            if (i + 1 >= palaceDistance) break;
            distance = palaceDistance;
            blockers = 1;
            palaceDistance = 0;
        }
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
        frameWatches[base + sq] |= bit;
        if (type === 2 || type === 6) {
            const row = SQ_ROW[sq], col = SQ_COL[sq];
            const blockers = type === 2 ? 1 : 2;
            const palaceRank = type === 6 && (code < 8 ? row >= 7 : row <= 2);
            const palaceFile = type === 6 && col >= 3 && col <= 5;
            watchRay(base, squareCodes, bit, sq, -COLS, row, blockers,
                palaceFile ? row - (code < 8 ? 7 : 0) : 0);
            watchRay(base, squareCodes, bit, sq, COLS, ROWS - 1 - row, blockers,
                palaceFile ? (code < 8 ? 9 : 2) - row : 0);
            watchRay(base, squareCodes, bit, sq, -1, col, blockers, palaceRank ? col - 3 : 0);
            watchRay(base, squareCodes, bit, sq, 1, COLS - 1 - col, blockers, palaceRank ? 5 - col : 0);
        } else if (type === 3) {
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
