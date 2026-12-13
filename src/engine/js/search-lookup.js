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
const SEARCH_GIVES_CHECK_NEAR = new Uint32Array(REL_SQUARES * 3);
// [将格 * 90 + 格]：该格与将同行/同列（LINE），或处在马/兵能打将的格及其马腿上（NEAR）。
// 走子涉及的两格都为 0 时不可能改变这枚将的受攻状态，热路径只查这一张表，不必拆 r/c。
export const GENERAL_REL_LINE = 1;
export const GENERAL_REL_NEAR = 2;
export const SEARCH_GENERAL_REL = new Uint8Array(REL_SQUARES * REL_SQUARES);
// 数值安全只查询对方将所在九宫的空格。
// bit 0: red attack is relevant (black palace); bit 1: black attack is relevant (red palace).
export const SEARCH_ATTACK_TARGET = new Uint8Array(REL_SQUARES);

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
                const horseSq = horseR * 9 + horseC;
                const legSq = legR * 9 + legC;
                horseCheckerWords.push((legSq << 7) | horseSq);
                markGiveCheckNear(sq, horseSq);
                markGiveCheckNear(sq, legSq);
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

// 车/炮在一条线上要查的全部结果压成一个字，叶关系每条线只读一次表：
// bit 0-3 高位方向的目标位置，4-7 低位方向的目标位置（LINE_NO_TARGET 表示没有），
// 8-11 空格机动力，12 起为可控制的空格位图。车的目标是第一个阻挡，炮是第二个。
export const LINE_NO_TARGET = 15;
const packLineWords = (lookup, high, low, control) => {
    const words = new Uint32Array(high.length);
    for (let key = 0; key < words.length; key++) {
        words[key] = (high[key] === 255 ? LINE_NO_TARGET : high[key]) |
            ((low[key] === 255 ? LINE_NO_TARGET : low[key]) << 4) |
            (lookup.mobility[key] << 8) | (control[key] << 12);
    }
    return words;
};
export const RANK_ROOK_LINE = packLineWords(SEARCH_RANK_LOOKUP, RANK_FIRST_HIGH, RANK_FIRST_LOW, RANK_ROOK_CONTROL);
export const FILE_ROOK_LINE = packLineWords(SEARCH_FILE_LOOKUP, FILE_FIRST_HIGH, FILE_FIRST_LOW, FILE_ROOK_CONTROL);
export const RANK_CANNON_LINE = packLineWords(SEARCH_RANK_LOOKUP, RANK_SECOND_HIGH, RANK_SECOND_LOW, RANK_CANNON_CONTROL);
export const FILE_CANNON_LINE = packLineWords(SEARCH_FILE_LOOKUP, FILE_SECOND_HIGH, FILE_SECOND_LOW, FILE_CANNON_CONTROL);
