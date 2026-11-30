import { COLS, REL_SQUARES, ROWS, SQ_COL, SQ_ROW } from './board.js';

export const createLeafCheckpoint = () => ({
    watches: new Uint32Array(REL_SQUARES),
    attacks: new Uint32Array(32),
    guards: new Uint32Array(32),
    palace: new Uint32Array(32),
    mobility: new Uint8Array(32),
    attackedTargets: 0,
    palaceSources: 0,
    mobilityTable: new Uint32Array(128)
});

function watchRay(watches, squareCodes, bit, square, step, distance, blockers) {
    for (let i = 0; i < distance; i++) {
        square += step;
        watches[square] |= bit;
        if (squareCodes[square] && --blockers === 0) break;
    }
}

// watches[sq] lists every checkpoint piece whose contribution could change
// if sq changes occupant, including a capture that leaves the square occupied.
export function indexLeafCheckpoint(frame, state, destinations, metrics) {
    frame.watches.fill(0);
    frame.palaceSources = 0;
    const alive = state.redAliveMask | state.blackAliveMask;
    for (let slot = 0; slot < state.slotCount; slot++) {
        const bit = 1 << slot;
        if (!(alive & bit)) continue;
        if (frame.palace[slot]) frame.palaceSources |= bit;
        const sq = state.slotToSquare[slot];
        const code = state.slotCodes[slot];
        const type = code & 7;
        frame.watches[sq] |= bit;
        if (type === 2 || type === 6) {
            const row = SQ_ROW[sq], col = SQ_COL[sq];
            // Only lines through the enemy palace need a cannon's third blocker.
            const palaceRank = code < 8 ? row >= 7 : row <= 2;
            const palaceFile = col >= 3 && col <= 5;
            const rankBlockers = type === 2 ? 1 : (palaceRank ? 3 : 2);
            const fileBlockers = type === 2 ? 1 : (palaceFile ? 3 : 2);
            watchRay(frame.watches, state.squareCodes, bit, sq, -COLS, row, fileBlockers);
            watchRay(frame.watches, state.squareCodes, bit, sq, COLS, ROWS - 1 - row, fileBlockers);
            watchRay(frame.watches, state.squareCodes, bit, sq, -1, col, rankBlockers);
            watchRay(frame.watches, state.squareCodes, bit, sq, 1, COLS - 1 - col, rankBlockers);
        } else {
            const moves = type === 3 ? destinations[type][sq] : destinations[type][code < 8 ? 0 : 1][sq];
            for (let i = 0; i < moves.length; i++) {
                const dest = moves[i];
                frame.watches[dest.r * COLS + dest.c] |= bit;
                if (type === 3 || type === 4) frame.watches[dest.br * COLS + dest.bc] |= bit;
            }
        }
    }

    // Four slots per group, sixteen subsets. Each ten-bit sum fits even
    // with 32 sliders contributing their maximum of 17 empty destinations.
    for (let group = 0; group < 8; group++) {
        const base = group * 16;
        for (let mask = 1; mask < 16; mask++) {
            const bit = mask & -mask;
            const slot = group * 4 + 31 - Math.clz32(bit);
            const prev = base + (mask ^ bit), index = base + mask;
            const code = state.slotCodes[slot], type = code & 7;
            const mobility = frame.mobility[slot];
            const credit = metrics && (type === 1 || type === 4 || type === 5) ? mobility : 0;
            frame.mobilityTable[index] = frame.mobilityTable[prev] +
                (code < 8 ? mobility : mobility << 10) + (credit << 20);
        }
    }
}
