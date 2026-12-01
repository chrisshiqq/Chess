import type { Board, Color, CompactBoard } from '../../domain/types';

export type SearchBoard = Board | CompactBoard;
export type SearchMode = 'play' | 'analysis';

/** Encoded as (fromSquare << 7) | toSquare, with row-major square indices. */
export type EncodedMove = number;

export interface SearchOptions {
  board: SearchBoard;
  turn: Color;
  mode: SearchMode;
  depth?: number;
  openingBookEnabled?: boolean;
  ply?: number;
  exactRootLimit?: number;
  excludedRootMoves?: readonly EncodedMove[];
  profile?: boolean;
  metrics?: boolean;
  lmrMinDepth?: number;
  lmrMinMove?: number;
  lmrMaxReduction?: number;
  nmpMinDepth?: number;
  nmpReduction?: number;
  ttMaxAge?: number;
  ttReuseScope?: string | null;
}

export interface SearchProgress {
  phase: 'root-eval' | 'start' | 'depth' | 'book';
  turn?: Color;
  maxDepth?: number;
  completedDepth?: number;
  rootMoves?: number;
  bestMove?: EncodedMove | null;
  score?: number;
  elapsedMs?: number;
}

export interface SearchMoveScore {
  move: EncodedMove;
  score: number;
  moveSequence: EncodedMove[];
}

export interface SearchPerformance {
  elapsedMs: number;
  alphaBetaCalls: number;
  legalMovesSearched: number;
  fastLeafEvalCount: number;
  quiescenceCalls: number;
  tt: {
    hits: number;
    misses: number;
    hitRate: string | number;
    stores: number;
    currentSize: number;
  };
}

export interface SearchResult {
  bestMove: EncodedMove | null;
  bestMoveSequence: EncodedMove[];
  bestMoveScore: number;
  allMovesWithScores: SearchMoveScore[];
  completedDepth: number;
  fromBook: boolean;
  thinkingTime: number;
  perf: SearchPerformance | null;
}

export type SearchEngine = (
  options: SearchOptions,
  onProgress?: (info: SearchProgress) => void
) => SearchResult;
