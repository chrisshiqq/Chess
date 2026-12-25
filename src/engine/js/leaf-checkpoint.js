import { COLS, ROWS, REL_SQUARES, SQ_COL, SQ_ROW } from './board.js';
import { HORSE_NO_DEST, LEAF_DEST, LEAF_OFF, SEARCH_HORSE_DEST_DATA, SEARCH_HORSE_DEST_OFF } from './search-lookup.js';

export const createLeafCheckpoint = () => {
    const slots = 32;
    // 与搜索临时区同布局：前 32 项为攻击，后 32 项为保护。
    const relations = new Int32Array(2 * slots);
    // 父子检查点整块复制，按槽读写仍使用各自的元素宽度。
    const contributionBytes = new Uint8Array(slots * (Int32Array.BYTES_PER_ELEMENT + 1));
    const palace = new Int32Array(contributionBytes.buffer, 0, slots);
    return {
        watches: new Int32Array(ROWS * COLS),
        relations,
        attacks: relations.subarray(0, slots),
        guards: relations.subarray(slots),
        contributionBytes,
        palace,
        mobility: contributionBytes.subarray(palace.byteLength),
        alive: 0,
        attackedTargets: 0,
        captureSources: 0,
        palaceSources: 0,
        redMobility: 0,
        blackMobility: 0
    };
};

function watchRay(watches, squareCodes, bit, square, step, distance, blockers, palaceDistance) {
    for (let i = 0; i < distance; i++) {
        square += step;
        watches[square] |= bit;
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
    const watches = frame.watches;
    const squareCodes = state.squareCodes;
    while (sources) {
        const bit = sources & -sources;
        sources ^= bit;
        const slot = 31 - Math.clz32(bit);
        const sq = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const type = code & 7;
        watches[sq] |= bit;
        if (type === 2 || type === 6) {
            const row = SQ_ROW[sq], col = SQ_COL[sq];
            const blockers = type === 2 ? 1 : 2;
            const palaceRank = type === 6 && (code < 8 ? row >= 7 : row <= 2);
            const palaceFile = type === 6 && col >= 3 && col <= 5;
            watchRay(watches, squareCodes, bit, sq, -COLS, row, blockers,
                palaceFile ? row - (code < 8 ? 7 : 0) : 0);
            watchRay(watches, squareCodes, bit, sq, COLS, ROWS - 1 - row, blockers,
                palaceFile ? (code < 8 ? 9 : 2) - row : 0);
            watchRay(watches, squareCodes, bit, sq, -1, col, blockers, palaceRank ? col - 3 : 0);
            watchRay(watches, squareCodes, bit, sq, 1, COLS - 1 - col, blockers, palaceRank ? 5 - col : 0);
        } else if (type === 3) {
            // 一条腿只登记一次，腿被挡时两个落点都不需要监听。
            for (let i = SEARCH_HORSE_DEST_OFF[sq], end = SEARCH_HORSE_DEST_OFF[sq + 1]; i < end; i++) {
                const pair = SEARCH_HORSE_DEST_DATA[i];
                const leg = pair & 127;
                watches[leg] |= bit;
                if (squareCodes[leg]) continue;
                watches[(pair >>> 7) & 127] |= bit;
                const second = pair >>> 14;
                if (second !== HORSE_NO_DEST) watches[second] |= bit;
            }
        } else {
            const key = code * REL_SQUARES + sq;
            for (let i = LEAF_OFF[key], end = LEAF_OFF[key + 1]; i < end; i++) {
                const packed = LEAF_DEST[i];
                const leg = (packed >>> 7) & 127;
                if (leg !== REL_SQUARES) {
                    watches[leg] |= bit;
                    // 象眼腾空时会触发重算。
                    if (squareCodes[leg]) continue;
                }
                watches[packed & 127] |= bit;
            }
        }
    }
}
