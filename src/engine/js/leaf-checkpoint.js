import { COLS, ROWS, REL_SQUARES, SQ_COL, SQ_ROW } from './board.js';
import { ADVISOR_DEST, ELEPHANT_DEST, GENERAL_DEST, HORSE_DEST, SOLDIER_DEST } from './search-lookup.js';

// 短步子的依赖只取决于棋子码和起点。共用一条马腿的两个落点只登记一次马腿。
function buildShortWatchTable() {
    const destinations = [null, GENERAL_DEST, null, HORSE_DEST, ELEPHANT_DEST, ADVISOR_DEST, null, SOLDIER_DEST];
    const offsets = new Uint16Array(16 * REL_SQUARES + 1);
    const squares = [];
    for (let code = 0; code < 16; code++) {
        const type = code & 7;
        const table = destinations[type];
        for (let sq = 0; sq < REL_SQUARES; sq++) {
            offsets[code * REL_SQUARES + sq] = squares.length;
            if (!table) continue;
            const moves = type === 3 ? table[sq] : table[code < 8 ? 0 : 1][sq];
            const watched = new Set();
            for (const dest of moves) {
                watched.add(dest.r * COLS + dest.c);
                if (type === 3 || type === 4) watched.add(dest.br * COLS + dest.bc);
            }
            for (const target of watched) squares.push(target);
        }
    }
    offsets[16 * REL_SQUARES] = squares.length;
    return { offsets, squares: Uint8Array.from(squares) };
}

const shortWatches = buildShortWatchTable();

export const createLeafCheckpoint = () => {
    const slots = 32;
    // 与搜索临时区同布局：前 32 项为攻击，后 32 项为保护。
    const relations = new Uint32Array(2 * slots);
    // 父子检查点整块复制，按槽读写仍使用各自的元素宽度。
    const contributionBytes = new Uint8Array(slots * (Uint32Array.BYTES_PER_ELEMENT + 1));
    const palace = new Uint32Array(contributionBytes.buffer, 0, slots);
    return {
        watches: new Uint32Array(ROWS * COLS),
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

function watchRay(watches, squareCodes, bit, square, step, distance, blockers) {
    for (let i = 0; i < distance; i++) {
        square += step;
        watches[square] |= bit;
        if (squareCodes[square] && --blockers === 0) break;
    }
}

// watches[sq] lists every checkpoint piece whose contribution could change
// if sq changes occupant, including a capture that leaves the square occupied.
// Adds the entries of every slot in sources for the current board; the caller
// provides a table that holds no entries for those slots yet.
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
            // Only lines through the enemy palace need a cannon's third blocker.
            const palaceRank = code < 8 ? row >= 7 : row <= 2;
            const palaceFile = col >= 3 && col <= 5;
            const rankBlockers = type === 2 ? 1 : (palaceRank ? 3 : 2);
            const fileBlockers = type === 2 ? 1 : (palaceFile ? 3 : 2);
            watchRay(watches, squareCodes, bit, sq, -COLS, row, fileBlockers);
            watchRay(watches, squareCodes, bit, sq, COLS, ROWS - 1 - row, fileBlockers);
            watchRay(watches, squareCodes, bit, sq, -1, col, rankBlockers);
            watchRay(watches, squareCodes, bit, sq, 1, COLS - 1 - col, rankBlockers);
        } else {
            const key = code * REL_SQUARES + sq;
            for (let i = shortWatches.offsets[key], end = shortWatches.offsets[key + 1]; i < end; i++) {
                watches[shortWatches.squares[i]] |= bit;
            }
        }
    }
}
