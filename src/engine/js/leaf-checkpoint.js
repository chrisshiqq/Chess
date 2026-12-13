import { COLS, ROWS, SQ_COL, SQ_ROW } from './board.js';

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
export function addLeafWatches(frame, state, destinations, sources) {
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
            const moves = type === 3 ? destinations[type][sq] : destinations[type][code < 8 ? 0 : 1][sq];
            for (let i = 0; i < moves.length; i++) {
                const dest = moves[i];
                watches[dest.r * COLS + dest.c] |= bit;
                if (type === 3 || type === 4) watches[dest.br * COLS + dest.bc] |= bit;
            }
        }
    }
}
