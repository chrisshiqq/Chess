import type { CSSProperties } from 'react';
import type { Color, Move, Position } from '../domain/types';

export type Skin = 'stone-board' | 'wood-board' | 'paper-board' | 'glass-board';

export type PieceMaterial = 'wood' | 'stone' | 'metal' | 'glass';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';

export type CoordinateStyle = 'chinese' | 'western';

export interface PlayerEvaluation {
    total: number;
    material: number;
    position: number;
    safety: number;
    mobility: number;
    threat: number;
}

export interface MoveEvaluation {
    pre: {
        red: PlayerEvaluation;
        black: PlayerEvaluation;
    };
    post: {
        red: PlayerEvaluation;
        black: PlayerEvaluation;
    };
    diff: {
        red: PlayerEvaluation;
        black: PlayerEvaluation;
    };
}

export interface AnalysisMoveItem {
    move: Move;
    score: number;
    moveSequence: Move[];
}

export type DepthTime = {
    depth: number;
    ms: number;
};

export type SearchBench = {
    thinkingTime: number;
    completedDepth?: number;
    targetDepth?: number;
    rootMoves?: number;
    bestPreview?: string;
    depthTimes?: DepthTime[];
};

export interface AiSearchDebugState {
    active: boolean;
    gameId: number | null;
    turn: Color | null;
    targetDepth: number;
    completedDepth: number;
    currentDepth: number;
    rootMoves: number;
    phase: string;
    bestPreview: string;
    score: number | null;
    startedAt: number | null;
    lastProgressAt: number | null;
    lastEvent: string;
    postedAt: number | null;
    depthTimes: DepthTime[];
}

export interface PieceRelations {
    attack: Position[];
    attackedBy: Position[];
    guard: Position[];
    guardedBy: Position[];
    control?: Position[];
    controllers?: Position[];
}

export interface SelectedPieceEval {
    material: number;
    position: number;
    mobility: number;
    threat: number;
    safety: number;
}

export interface ValueWeights {
    material: number;
    position: number;
    threat: number;
    safety: number;
    mobility: number;
}

export const getPanelButtonStyle = (disabled?: boolean): CSSProperties => ({
    backgroundColor: disabled ? 'rgba(28, 25, 23, 0.3)' : 'rgba(28, 25, 23, 0.5)',
    borderColor: disabled ? '#3f3d3a' : '#57534e',
    color: disabled ? '#927659' : '#d6d3d1',
});
