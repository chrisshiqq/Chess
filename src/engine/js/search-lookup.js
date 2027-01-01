// 搜索热路径共用的查表数据：方向、短距离目的地、rank/file occupancy lookup、general relation。
// 全部在模块加载时一次性构建，运行时只读。

import { COLS, ROWS, REL_SQUARES, SQ_ROW, SQ_COL } from './board.js';

// 棋子几何方向表（预计算腿/眼偏移，热路径避免 Math.sign / dr/2）
export const ORTH_DIRS = [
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
export const HORSE_NO_DEST = 127;

// 短步子预表：与原 switch 方向顺序/宫河过滤一致；马象带 br,bc（腿/眼）
export const GENERAL_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
export const ADVISOR_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
export const ELEPHANT_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];
export const HORSE_DEST = new Array(REL_SQUARES);
export const SOLDIER_DEST = [new Array(REL_SQUARES), new Array(REL_SQUARES)];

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
export const DEST_OFF_STRIDE = REL_SQUARES + 1;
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
            // 单落点总放在 d0，只有 d1 需要用哨兵。双落点沿用原顺序。
            if (d0 === HORSE_NO_DEST) {
                if (d1 === HORSE_NO_DEST) continue;
                d0 = d1;
                d1 = HORSE_NO_DEST;
            }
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
export const SEARCH_GENERAL_DEST_OFF = packedGeneralDest.offsets;
export const SEARCH_GENERAL_DEST_DATA = packedGeneralDest.data;
export const SEARCH_ADVISOR_DEST_OFF = packedAdvisorDest.offsets;
export const SEARCH_ADVISOR_DEST_DATA = packedAdvisorDest.data;
export const SEARCH_SOLDIER_DEST_OFF = packedSoldierDest.offsets;
export const SEARCH_SOLDIER_DEST_DATA = packedSoldierDest.data;
export const SEARCH_ELEPHANT_DEST_OFF = packedElephantDest.offsets;
export const SEARCH_ELEPHANT_DEST_DATA = packedElephantDest.data;
export const SEARCH_HORSE_DEST_OFF = packedHorseDest.offsets;
export const SEARCH_HORSE_DEST_DATA = packedHorseDest.data;
export const SEARCH_HORSE_CHECKER_OFF = new Uint16Array(DEST_OFF_STRIDE);
export let SEARCH_HORSE_CHECKER_DATA = null;
// 低四位是将到该格的射线。起、落点取并集后，每条受影响的射线只查一次。
export const GENERAL_RANK_HIGH = 1, GENERAL_RANK_LOW = 2;
export const GENERAL_FILE_HIGH = 4, GENERAL_FILE_LOW = 8;
export const GENERAL_REL_LINE = GENERAL_RANK_HIGH | GENERAL_RANK_LOW | GENERAL_FILE_HIGH | GENERAL_FILE_LOW;
export const GENERAL_REL_DIRECT = 16;
// 标有马腿的格用高两位索引将周围的四个斜角。
export const GENERAL_REL_HORSE_LEG = 32;
export const GENERAL_REL_NEAR = GENERAL_REL_DIRECT | GENERAL_REL_HORSE_LEG;
export const HORSE_LEG_INDEX_SHIFT = 6;
export const SEARCH_GENERAL_REL = new Uint8Array(REL_SQUARES * REL_SQUARES);
export const SEARCH_HORSE_LEG_BY_SOURCE = new Int8Array(REL_SQUARES * REL_SQUARES).fill(-1);
export const SEARCH_HORSES_BY_LEG = new Uint16Array(REL_SQUARES * 4);
// 数值安全只查询对方将所在九宫的空格。
// bit 0: red attack is relevant (black palace); bit 1: black attack is relevant (red palace).
export const SEARCH_ATTACK_TARGET = new Uint8Array(REL_SQUARES);

(() => {
    const horseCheckerWords = [];

    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const r = SQ_ROW[sq];
        const c = SQ_COL[sq];
        if (c >= 3 && c <= 5) {
            if (r <= 2) SEARCH_ATTACK_TARGET[sq] = 2;
            else if (r >= 7) SEARCH_ATTACK_TARGET[sq] = 1;
        }

        SEARCH_HORSE_CHECKER_OFF[sq] = horseCheckerWords.length;
        const base = sq * REL_SQUARES;
        for (let g = 0; g < HORSE_LEG_GROUPS.length; g++) {
            const group = HORSE_LEG_GROUPS[g];
            for (let i = 0; i < group.dests.length; i++) {
                const dest = group.dests[i];
                const horseR = r + dest[0];
                const horseC = c + dest[1];
                if (horseR < 0 || horseR >= ROWS || horseC < 0 || horseC >= COLS) continue;
                const legR = horseR - group.legDr;
                const legC = horseC - group.legDc;
                const horseSq = horseR * 9 + horseC;
                const legSq = legR * 9 + legC;
                horseCheckerWords.push((legSq << 7) | horseSq);
                SEARCH_GENERAL_REL[base + horseSq] |= GENERAL_REL_DIRECT;
                SEARCH_HORSE_LEG_BY_SOURCE[base + horseSq] = legSq;
                const quadrant = (legR > r ? 2 : 0) + (legC > c ? 1 : 0);
                const index = sq * 4 + quadrant;
                // 边线可能只有一个马位，此时两个字段都指向它。格 0 也是有效马位。
                const firstHorse = SEARCH_GENERAL_REL[base + legSq] & GENERAL_REL_HORSE_LEG
                    ? SEARCH_HORSES_BY_LEG[index] & 127 : horseSq;
                SEARCH_HORSES_BY_LEG[index] = firstHorse | (horseSq << 7);
                SEARCH_GENERAL_REL[base + legSq] = GENERAL_REL_HORSE_LEG |
                    (quadrant << HORSE_LEG_INDEX_SHIFT);
            }
        }
        // 兵的四个相邻格均标记，前进方向和是否过河在落子后按颜色判断。
        for (let col = 0; col < COLS; col++) {
            if (col === c) continue;
            const key = base + r * COLS + col;
            SEARCH_GENERAL_REL[key] |= col > c ? GENERAL_RANK_HIGH : GENERAL_RANK_LOW;
            if (Math.abs(col - c) === 1) SEARCH_GENERAL_REL[key] |= GENERAL_REL_DIRECT;
        }
        for (let row = 0; row < ROWS; row++) {
            if (row === r) continue;
            const key = base + row * COLS + c;
            SEARCH_GENERAL_REL[key] |= row > r ? GENERAL_FILE_HIGH : GENERAL_FILE_LOW;
            if (Math.abs(row - r) === 1) SEARCH_GENERAL_REL[key] |= GENERAL_REL_DIRECT;
        }
    }
    SEARCH_HORSE_CHECKER_OFF[REL_SQUARES] = horseCheckerWords.length;
    SEARCH_HORSE_CHECKER_DATA = new Uint16Array(horseCheckerWords);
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
export const RANK_OCC_COUNT = SEARCH_RANK_LOOKUP.occupancyCount;
export const FILE_OCC_COUNT = SEARCH_FILE_LOOKUP.occupancyCount;
export const RANK_MOBILITY = SEARCH_RANK_LOOKUP.mobility;
export const RANK_FIRST_HIGH = SEARCH_RANK_LOOKUP.firstHigh;
export const RANK_FIRST_LOW = SEARCH_RANK_LOOKUP.firstLow;
export const RANK_SECOND_HIGH = SEARCH_RANK_LOOKUP.secondHigh;
export const RANK_SECOND_LOW = SEARCH_RANK_LOOKUP.secondLow;
export const RANK_THIRD_HIGH = SEARCH_RANK_LOOKUP.thirdHigh;
export const RANK_THIRD_LOW = SEARCH_RANK_LOOKUP.thirdLow;
export const RANK_ROOK_CONTROL = SEARCH_RANK_LOOKUP.rookControl;
export const RANK_CANNON_CONTROL = SEARCH_RANK_LOOKUP.cannonControl;
export const FILE_MOBILITY = SEARCH_FILE_LOOKUP.mobility;
export const FILE_FIRST_HIGH = SEARCH_FILE_LOOKUP.firstHigh;
export const FILE_FIRST_LOW = SEARCH_FILE_LOOKUP.firstLow;
export const FILE_SECOND_HIGH = SEARCH_FILE_LOOKUP.secondHigh;
export const FILE_SECOND_LOW = SEARCH_FILE_LOOKUP.secondLow;
export const FILE_THIRD_HIGH = SEARCH_FILE_LOOKUP.thirdHigh;
export const FILE_THIRD_LOW = SEARCH_FILE_LOOKUP.thirdLow;
export const FILE_ROOK_CONTROL = SEARCH_FILE_LOOKUP.rookControl;
export const FILE_CANNON_CONTROL = SEARCH_FILE_LOOKUP.cannonControl;

// 增量叶评估同表查车（前半）和炮（后半）。两个 7 位目标是相对行首/列首的格偏移，
// 没有目标时指向 squareToSlot 的哨兵区。第 14 位起存 4 位机动数，18 位起存控制位图。
function packLeafLines(lookup, step) {
    const size = lookup.mobility.length;
    const words = new Int32Array(size * 2);
    for (let cannon = 0; cannon <= 1; cannon++) {
        const high = cannon ? lookup.secondHigh : lookup.firstHigh;
        const low = cannon ? lookup.secondLow : lookup.firstLow;
        const control = cannon ? lookup.cannonControl : lookup.rookControl;
        for (let key = 0; key < size; key++) {
            const hi = high[key] === 255 ? REL_SQUARES : high[key] * step;
            const lo = low[key] === 255 ? REL_SQUARES : low[key] * step;
            words[cannon * size + key] = hi | (lo << 7) |
                (lookup.mobility[key] << 14) | (control[key] << 18);
        }
    }
    return words;
}

export const RANK_LINES = packLeafLines(SEARCH_RANK_LOOKUP, 1);
export const FILE_LINES = packLeafLines(SEARCH_FILE_LOOKUP, COLS);

// 将连续的三位控制位映射到对方九宫的 sq & 31 位图。
// 横线只需平移，竖线需隔 9 位展开。宫外的行/列对应零。
export const LEAF_RANK_PALACE = new Int32Array(2 * ROWS);
export const LEAF_FILE_PALACE = new Int32Array(2 * COLS * 8);
for (let side = 0; side < 2; side++) {
    for (let offset = 0; offset < 3; offset++) {
        const row = (side === 0 ? 7 : 0) + offset;
        LEAF_RANK_PALACE[side * ROWS + row] = 1 << ((row * COLS + 3) & 31);
        for (let col = 3; col <= 5; col++) {
            const base = (side * COLS + col) * 8;
            for (let bits = 1; bits < 8; bits++) {
                if (bits & (1 << offset)) LEAF_FILE_PALACE[base + bits] |= 1 << ((row * COLS + col) & 31);
            }
        }
    }
}

// 短步子的每个落点共用一种格式：低 7 位为落点，接着 7 位为马腿/象眼
// （无需检查则读 squareCodes 末尾的固定空格），第 14 位表示落点在对方九宫。
export const LEAF_OFF = new Uint16Array(16 * REL_SQUARES + 1);
export const LEAF_DEST = (() => {
    const tables = [null, GENERAL_DEST, null, HORSE_DEST, ELEPHANT_DEST, ADVISOR_DEST, null, SOLDIER_DEST];
    const data = [];
    for (let code = 0; code < 16; code++) {
        const table = tables[code & 7];
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            LEAF_OFF[code * REL_SQUARES + sq] = data.length;
            if (!table) continue;
            const moves = table === HORSE_DEST ? table[sq] : table[code >>> 3][sq];
            for (const m of moves) {
                const leg = m.br === undefined ? REL_SQUARES : m.br * COLS + m.bc;
                const to = m.r * COLS + m.c;
                const palace = (SEARCH_ATTACK_TARGET[to] >>> (code >>> 3)) & 1;
                data.push((palace << 14) | (leg << 7) | to);
            }
        }
    }
    LEAF_OFF[16 * REL_SQUARES] = data.length;
    return Uint16Array.from(data);
})();

// 低 21 位保留马腿及两个落点。第 21、23 位起各放一组红黑九宫标志。
export const LEAF_HORSE_PAIRS = SEARCH_HORSE_DEST_DATA.map(pair => {
    const d0 = (pair >>> 7) & 127;
    const d1 = pair >>> 14;
    const flags1 = d1 === HORSE_NO_DEST ? 0 : SEARCH_ATTACK_TARGET[d1];
    return pair | (SEARCH_ATTACK_TARGET[d0] << 21) | (flags1 << 23);
});

// 用棋子码和起点索引叶评估数据。车炮各用 16 位存行、列查表基址，低 8 位另存行列号，第 8 位为颜色。
// 马和象分别存 LEAF_HORSE_PAIRS 和 LEAF_DEST 的首尾下标，第 15 位为颜色。象不能过河，不会控制对方九宫。
// 将、士、兵最多四个落点，每字节存格号加一（零表示结束）和九宫标志。
export const LEAF_PIECE_SQUARE = (() => {
    const words = new Int32Array(16 * REL_SQUARES);
    for (const code of [3, 11]) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            words[code * REL_SQUARES + sq] = SEARCH_HORSE_DEST_OFF[sq] | ((code >>> 3) << 15) | (SEARCH_HORSE_DEST_OFF[sq + 1] << 16);
        }
    }
    for (const code of [2, 6, 10, 14]) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const r = SQ_ROW[sq], c = SQ_COL[sq];
            const cannon = (code >>> 2) & 1;
            const rank = (c + cannon * COLS) * RANK_OCC_COUNT;
            const file = (r + cannon * ROWS) * FILE_OCC_COUNT;
            words[code * REL_SQUARES + sq] = rank | (file << 16) | r | (c << 4) | ((code >>> 3) << 8);
        }
    }
    for (const code of [1, 4, 5, 7, 9, 12, 13, 15]) {
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            const key = code * REL_SQUARES + sq;
            const start = LEAF_OFF[key], end = LEAF_OFF[key + 1];
            if ((code & 7) === 4) {
                words[key] = start | ((code >>> 3) << 15) | (end << 16);
                continue;
            }
            let word = 0;
            for (let i = end - 1; i >= start; i--) {
                const dest = LEAF_DEST[i];
                word = (word << 8) | ((dest & 127) + 1) | ((dest >>> 14) << 7);
            }
            words[key] = word;
        }
    }
    return words;
})();

// 将军检测只看单侧射线上的两个阻挡。先屏蔽反方向和将本身，
// 四个方向各用 1024 项即可覆盖全部占位组合。每个偏移占一字节。
const RAY_STRIDE = 1 << ROWS;
const RAY_DIRECTION_MASK = 3 * RAY_STRIDE;
const blockerPairs = new Uint16Array(4 * RAY_STRIDE);
// 安静着阶段需要三个阻挡，额外保存第三个偏移，避免从第二个阻挡重新查线。
const thirdBlockers = new Uint8Array(4 * RAY_STRIDE);
const rayDescriptors = new Int32Array(REL_SQUARES * 16);
for (let dir = 0; dir < 4; dir++) {
    const file = dir >= 2, high = !(dir & 1);
    const length = file ? ROWS : COLS, step = file ? COLS : 1;
    const start = dir * RAY_STRIDE;
    thirdBlockers[start] = REL_SQUARES;
    blockerPairs[start] = REL_SQUARES | (REL_SQUARES << 8);
    for (let mask = 1; mask < 1 << length; mask++) {
        const pos = 31 - Math.clz32(high ? mask & -mask : mask);
        const rest = mask ^ (1 << pos);
        thirdBlockers[start + mask] = blockerPairs[start + rest] >>> 8;
        blockerPairs[start + mask] = pos * step | ((blockerPairs[start + rest] & 255) << 8);
    }
    for (let sq = 0; sq < REL_SQUARES; sq++) {
        const r = SQ_ROW[sq], c = SQ_COL[sq];
        const index = file ? ROWS + c : r, base = file ? c : r * COLS;
        const origin = file ? r : c;
        const mask = (high ? -2 << origin : (1 << origin) - 1) & ((1 << length) - 1);
        // lines 的最低置位决定本次方向。低 5 位是行列下标，接着 7 位是行首/列首，
        // 高位是该方向的占位掩码和查表起点。
        for (let lines = 1 << dir; lines <= GENERAL_REL_LINE; lines += 2 << dir) {
            rayDescriptors[sq * 16 + lines] = index | (base << 5) | ((start | mask) << 12);
        }
    }
}

// lines 非零。两个偏移同时加上行首或列首，缺失的阻挡落在棋盘后的空白区。
export const rayBlockers = (occupancy, fromSq, lines) => {
    const ray = rayDescriptors[(fromSq << 4) | lines];
    const occ = occupancy[ray & 31];
    const pair = blockerPairs[(ray >>> 12) & (occ | RAY_DIRECTION_MASK)];
    return pair + ((ray >>> 5) & 127) * 0x101;
};

// 已知射线和所在行列的占位时直接取两个阻挡，牵制检查可以省去重复的查表。
export const rayDescriptor = (fromSq, line) => rayDescriptors[(fromSq << 4) | line];
export const blockersOnRay = (ray, occ) =>
    blockerPairs[(ray >>> 12) & (occ | RAY_DIRECTION_MASK)] + ((ray >>> 5) & 127) * 0x101;

export const rayThreeBlockers = (occupancy, fromSq, lines) => {
    const ray = rayDescriptors[(fromSq << 4) | lines];
    const index = (ray >>> 12) & (occupancy[ray & 31] | RAY_DIRECTION_MASK);
    return (blockerPairs[index] | (thirdBlockers[index] << 16)) + ((ray >>> 5) & 127) * 0x10101;
};
