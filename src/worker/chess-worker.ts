/// <reference lib="webworker" />

import { decodeSquares, encodeMove, formatMove } from '../engine/codec.ts';
import type { WireBoard, WorkerRequest, WorkerResponse } from '../engine/protocol.ts';
import { search } from '../engine/core/index.js';
import { VALUE_WEIGHTS, setValueWeights } from '../engine/core/evaluation-config.js';
import { getGameStage, openingBook } from '../engine/js/search.js';

import {
  evaluateBoard,
  evaluatePiece,
  hydrateRelationsFromMasks
} from '../engine/js/search-ui.js';

const evaluatePieceInfo = (pieceInfo: {
  materialValue: number;
  positionValue: number;
  mobilityValue: number;
  threatValue: number;
  safetyValue: number;
}) => ({
  material: pieceInfo.materialValue * VALUE_WEIGHTS.material,
  position: pieceInfo.positionValue * VALUE_WEIGHTS.position,
  mobility: pieceInfo.mobilityValue * VALUE_WEIGHTS.mobility,
  threat: pieceInfo.threatValue * VALUE_WEIGHTS.threat,
  safety: pieceInfo.safetyValue * VALUE_WEIGHTS.safety
});

import { 
  getValidMoves,
  checkGameState,
  isCheck, 
  isValidPlacement
} from '../engine/js/search-ui.js';

type Emit = (message: WorkerResponse) => void;

const gameStage = (): 'early' | 'mid' | 'late' => getGameStage();

const emptyPieceEvaluation = () => ({
  material: 0,
  position: 0,
  mobility: 0,
  threat: 0,
  safety: 0
});

const emptyRelations = () => ({
  attack: [] as Array<{ r: number; c: number }>,
  attackedBy: [] as Array<{ r: number; c: number }>,
  guard: [] as Array<{ r: number; c: number }>,
  guardedBy: [] as Array<{ r: number; c: number }>,
  control: [] as Array<{ r: number; c: number }>,
  controllers: [] as Array<{ r: number; c: number }>
});

const buildSquareInspection = (
  board: WireBoard,
  pos: { r: number; c: number },
  turn: Parameters<typeof evaluatePiece>[1],
  needMoves: boolean
) => {
  const moves = needMoves ? decodeSquares(getValidMoves(board, pos)) : [];
  const piece = board[pos.r][pos.c];
  // 点棋专用函数，不走通用 evaluateBoard
  const boardEvaluation = evaluatePiece(board, turn, gameStage());
  const piecesInfo = boardEvaluation.piecesInfo;
  const boardInfo = boardEvaluation.boardInfo as any;
  hydrateRelationsFromMasks(piecesInfo, boardInfo);

  const rawControllers = boardInfo.controllerGrid?.[pos.r]?.[pos.c] || [];
  const controllers = rawControllers.map((controller: { r: number; c: number }) => ({
    r: controller.r,
    c: controller.c
  }));

  let relations: Record<string, unknown> = { ...emptyRelations(), controllers };
  let evaluation = emptyPieceEvaluation();

  if (piece) {
    const info = piecesInfo.find((candidate: { r: number; c: number }) =>
      candidate.r === pos.r && candidate.c === pos.c
    );
    if (info) {
      const positions = (items: Array<{ r: number; c: number }> = []) =>
        items.map(({ r, c }) => ({ r, c }));
      relations = {
        attack: positions(info.attack),
        attackedBy: positions(info.attackedBy),
        guard: positions(info.guard),
        guardedBy: positions(info.guardedBy),
        control: positions(info.control),
        controllers
      };
      evaluation = evaluatePieceInfo(info);
    }
  }

  return { moves, evaluation, relations };
};

export const handleWorkerRequest = (request: WorkerRequest, emit: Emit): void => {
  try {
    const { type, payload } = request;

    switch (type) {
      case 'SEARCH': {
        const { gameId, mode, exactRootScores, excludedRootMoves, ...options } = payload;
        emit({
          type: 'SEARCH_STARTED',
          payload: {
            gameId,
            turn: options.turn,
            depth: options.depth,
            ply: options.ply ?? 0
          }
        });

        const excludedMoves = [];
        for (const move of excludedRootMoves ?? []) {
          if (move?.from != null && move.to != null) excludedMoves.push(encodeMove(move));
        }
        const result = search({
          ...options,
          mode: mode === 'analysis' || exactRootScores ? 'analysis' : 'play',
          excludedRootMoves: excludedMoves
        }, (info) => {
          emit({
            type: 'SEARCH_PROGRESS',
            payload: { gameId, ...info }
          });
        });
        const { fromBook, thinkingTime, perf } = result;
        if (perf && !fromBook) {
          console.log(`Search stats (${options.turn}): ${perf.elapsedMs}ms, nodes=${perf.alphaBetaCalls}, legal=${perf.legalMovesSearched}, leaves=${perf.fastLeafEvalCount}`);
          console.log(`TT: ${perf.tt.hits}/${perf.tt.misses} (${perf.tt.hitRate}%), stores=${perf.tt.stores}, size=${perf.tt.currentSize}`);
        }
        console.log(
          `Search complete: game=${gameId}, time=${thinkingTime}ms, ` +
          `best=${formatMove(result.bestMove)} score=${result.bestMoveScore}, ` +
          `book=${fromBook}`
        );

        emit({
          type: 'SEARCH_COMPLETE',
          payload: { gameId, ...result }
        });
        return;
      }

      case 'getValidMoves': {
        const board = payload.board;
        emit({
          type: 'validMoves',
          moves: decodeSquares(getValidMoves(board, payload.pos)),
          requestId: payload.requestId
        });
        return;
      }

      case 'inspectSquare': {
        const board = payload.board;
        const inspected = buildSquareInspection(
          board,
          payload.pos,
          payload.turn,
          !!payload.needMoves
        );
        emit({
          type: 'squareInspected',
          requestId: payload.requestId,
          moves: inspected.moves,
          evaluation: inspected.evaluation,
          relations: inspected.relations
        });
        return;
      }

      case 'getPieceRelations': {
        const board = payload.board;
        const inspected = buildSquareInspection(board, payload.pos, null, false);
        emit({ type: 'pieceRelations', relations: inspected.relations, requestId: payload.requestId });
        return;
      }

      case 'checkGameState': {
        const board = payload.board;
        emit({
          type: 'gameState',
          state: checkGameState(board, payload.turn),
          requestId: payload.requestId
        });
        return;
      }

      case 'evaluateBoard': {
        const board = payload.board;
        emit({
          type: 'detailedEvaluation',
          evaluation: evaluateBoard(board, payload.turn, gameStage()),
          requestId: payload.requestId
        });
        return;
      }

      case 'evaluatePiece': {
        const board = payload.board;
        const piece = board[payload.pos.r][payload.pos.c];
        if (!piece) {
          emit({
            type: 'pieceEvaluation',
            evaluation: emptyPieceEvaluation(),
            requestId: payload.requestId
          });
          return;
        }
        const boardEvaluation = evaluateBoard(board, payload.turn, gameStage());
        const info = boardEvaluation.piecesInfo.find((candidate: { r: number; c: number }) =>
          candidate.r === payload.pos.r && candidate.c === payload.pos.c
        );
        emit({
          type: 'pieceEvaluation',
          evaluation: info ? evaluatePieceInfo(info) : emptyPieceEvaluation(),
          requestId: payload.requestId
        });
        return;
      }

      case 'isCheck': {
        const board = payload.board;
        emit({ type: 'check', isCheck: isCheck(board, payload.color), requestId: payload.requestId });
        return;
      }

      case 'isValidPlacement':
        emit({
          type: 'validPlacement',
          isValid: isValidPlacement(payload.type, payload.color, payload.r, payload.c),
          requestId: payload.requestId
        });
        return;

      case 'addOpeningLineFromString':
        openingBook.addOpeningLineFromString([payload.moves], payload.weights);
        emit({ type: 'openingLineAdded', success: true });
        return;

      case 'movesToNotation':
        emit({
          type: 'notation',
          notation: openingBook.movesToNotation(payload.boardHistory, payload.moveHistory),
          requestId: payload.requestId
        });
        return;

      case 'notationToMoves':
        emit({
          type: 'moves',
          moves: openingBook.notationToMoves(payload.notation, payload.initialBoard),
          requestId: payload.requestId
        });
        return;

      case 'setValueWeights':
        setValueWeights(payload);
        return;
    }
  } catch (error) {
    const requestId = request && 'payload' in request &&
      typeof (request.payload as { requestId?: unknown }).requestId === 'string'
      ? (request.payload as { requestId: string }).requestId
      : undefined;
    emit({
      type: 'WORKER_ERROR',
      error: error instanceof Error ? error.message : String(error),
      requestType: request?.type,
      requestId
    });
  }
};

const workerScope = typeof self === 'undefined'
  ? null
  : self as unknown as DedicatedWorkerGlobalScope;

if (workerScope && typeof document === 'undefined') {
  const originalConsoleLog = console.log.bind(console);
  console.log = (...args: unknown[]) => {
    workerScope.postMessage({ type: 'log', data: args.join(' ') } satisfies WorkerResponse);
    originalConsoleLog(...args);
  };
  workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
    handleWorkerRequest(event.data, (message) => workerScope.postMessage(message));
  };
}
