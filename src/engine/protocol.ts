import type { Color, Move, PieceType, Position } from '../domain/types';
import type { SearchBoard, SearchMode, SearchOptions, SearchProgress, SearchResult } from './core/search-types';

/** Worker 线上盘面：App 发搜索码 Compact。引擎入口仍可用 cellToSearchCode 读对象盘。 */
export type WireBoard = SearchBoard;

export interface SearchRequestPayload extends Omit<SearchOptions, 'mode' | 'excludedRootMoves'> {
  depth: number;
  gameId: number;
  mode?: SearchMode;
  /** @deprecated Use mode: 'analysis'. Kept for older clients. */
  exactRootScores?: boolean;
  excludedRootMoves?: Move[];
}

export type WorkerRequest =
  | { type: 'SEARCH'; payload: SearchRequestPayload }
  | { type: 'getValidMoves'; payload: { board: WireBoard; pos: Position; requestId: string } }
  | { type: 'getPieceRelations'; payload: { board: WireBoard; pos: Position; requestId: string } }
  | {
      type: 'inspectSquare';
      payload: {
        board: WireBoard;
        pos: Position;
        turn: Color | null;
        needMoves?: boolean;
        requestId: string;
      };
    }
  | { type: 'checkGameState'; payload: { board: WireBoard; turn: Color; requestId: string } }
  | { type: 'evaluateBoard'; payload: { board: WireBoard; turn: Color | null; requestId: string; isReplay?: boolean; depth?: number } }
  | { type: 'evaluatePiece'; payload: { board: WireBoard; pos: Position; turn: Color | null; requestId: string } }
  | { type: 'isCheck'; payload: { board: WireBoard; color: Color; requestId: string } }
  | { type: 'isValidPlacement'; payload: { type: PieceType; color: Color; r: number; c: number; requestId: string } }
  | { type: 'addOpeningLineFromString'; payload: { moves: string; weights?: number[] } }
  | { type: 'movesToNotation'; payload: { boardHistory: WireBoard[]; moveHistory: Move[]; requestId: string } }
  | { type: 'notationToMoves'; payload: { notation: string | string[]; initialBoard?: WireBoard; requestId: string } }
  | { type: 'setValueWeights'; payload: Partial<Record<'material' | 'position' | 'threat' | 'safety' | 'mobility', number>> };

export interface SearchCompletePayload extends SearchResult {
  gameId: number;
}

export interface SearchProgressPayload extends SearchProgress {
  gameId: number;
}

export type WorkerResponse =
  | { type: 'SEARCH_STARTED'; payload: { gameId: number; turn: Color; depth: number; ply: number } }
  | { type: 'SEARCH_PROGRESS'; payload: SearchProgressPayload }
  | { type: 'SEARCH_COMPLETE'; payload: SearchCompletePayload }
  | { type: 'validMoves'; moves: Position[]; requestId: string }
  | { type: 'pieceRelations'; relations: unknown; requestId: string }
  | {
      type: 'squareInspected';
      requestId: string;
      moves: Position[];
      evaluation: unknown;
      relations: unknown;
    }
  | { type: 'gameState'; state: unknown; requestId: string }
  | { type: 'detailedEvaluation'; evaluation: unknown; requestId: string }
  | { type: 'pieceEvaluation'; evaluation: unknown; requestId: string }
  | { type: 'check'; isCheck: boolean; requestId: string }
  | { type: 'validPlacement'; isValid: boolean; requestId: string }
  | { type: 'openingLineAdded'; success: boolean }
  | { type: 'notation'; notation: string | string[]; requestId: string }
  | { type: 'moves'; moves: Move[]; requestId: string }
  | { type: 'log'; data: string }
  | { type: 'WORKER_ERROR'; error: string; requestType?: string; requestId?: string };
