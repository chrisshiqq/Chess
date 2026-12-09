import React, { memo, useEffect, useId, useState } from 'react';
import type { Board, Color, GameStatusResult, Move, Piece, Position } from '../domain/types';
import type { CoordinateStyle, PieceMaterial, PieceRelations, SelectedPieceEval, Skin } from '../ui/types';
import { ChessBoard } from './ChessBoard';
import { ChessPiece, PieceMaterialDefs } from './ChessPiece';
import {
    ArrowPathIcon,
    BoltIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    FirstPageIcon,
    GearIcon,
    LastPageIcon,
} from './Icons';

const EMPTY_VALID_MOVES: Position[] = [];

const FlyingPiece: React.FC<{
    piece: Piece;
    startPos: Position;
    targetPos: { x: number; y: number };
    isFlipped: boolean;
    material?: PieceMaterial;
    scale?: number;
}> = ({ piece, startPos, targetPos, isFlipped, material = 'wood', scale = 1 }) => {
    const materialIdPrefix = `flying-${useId().replace(/:/g, '')}`;
    // 使用与ChessBoard组件相同的坐标计算逻辑
    const CELL_SIZE = 50;
    const BOARD_OFFSET = 50;
    const startTop = ((isFlipped ? startPos.r : (9 - startPos.r)) * CELL_SIZE + BOARD_OFFSET) * scale;
    const startLeft = ((isFlipped ? (8 - startPos.c) : startPos.c) * CELL_SIZE + BOARD_OFFSET) * scale;

    const [style, setStyle] = useState<React.CSSProperties>({
        top: startTop,
        left: startLeft,
        transform: 'scale(1)',
        opacity: 1,
    });

    useEffect(() => {
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
                setStyle({
                    top: targetPos.y,
                    left: targetPos.x,
                    transform: 'scale(0.6)',
                    opacity: 0,
                    transition: 'all 1.2s cubic-bezier(0.25, 0.46, 0.45, 0.94)',
                });
            });
        });
        return () => {
            cancelAnimationFrame(raf1);
            cancelAnimationFrame(raf2);
        };
    }, [targetPos]);

    return (
        <div
            className="absolute pointer-events-none z-30"
            style={{
                ...style,
                marginTop: -25,
                marginLeft: -25,
            }}
        >
            <svg width="50" height="50" viewBox="-25 -25 50 50" className="overflow-visible">
                <PieceMaterialDefs idPrefix={materialIdPrefix} />
                <ChessPiece
                    type={piece.type}
                    color={piece.color}
                    size={50}
                    variant="normal"
                    material={material}
                    materialIdPrefix={materialIdPrefix}
                />
            </svg>
        </div>
    );
};

export interface BoardStageProps {
    boardFlyLayerRef: React.RefObject<HTMLDivElement | null>;
    board: Board;
    onSelect: (pos: Position) => void;
    onMove: (to: Position) => void;
    onRightClick: (pos: Position) => void;
    selectedPos: Position | null;
    validMoves: Position[];
    turn: Color;
    lastMove: Move | null;
    hintMove: Move | null;
    flip: boolean;
    isSetupMode: boolean;
    skin: Skin;
    material: PieceMaterial;
    playerColor: Color;
    boardBgColor?: string;
    boardLineColor?: string;
    coordinateStyle: CoordinateStyle;
    onDragStart: (e: React.DragEvent, pos: Position) => void;
    onDrop: (e: React.DragEvent, pos: Position) => void;
    pieceRelations: PieceRelations;
    moveAnimation: { from: Position; to: Position; id: number; piece: Piece } | null;
    pieceEval: SelectedPieceEval | null;
    isCheck: boolean;
    hiddenBestMove: Move | null;
    analysisBestMove: Move | null;

    canCollectSelectedPiece: boolean;
    onCollectSelectedPiece: () => void;
    onSetupCollectDrop: (e: React.DragEvent) => void;

    isReplaying: boolean;
    replayIndex: number;
    replayLastIndex: number;
    onJumpReplay: (index: number) => void;
    onPrevReplay: () => void;
    onNextReplay: () => void;

    showAnalysisRiverNav: boolean;
    analysisPreviewIndex: number;
    analysisSequenceLength: number;
    isPreviewing: boolean;
    onUpdateAnalysisPreview: (sequenceIndex: number) => void;
    onRestoreAnalysisPreview: () => void;

    isThinking: boolean;
    flyingPiece: { piece: Piece; from: Position; target: { x: number; y: number }; id: number } | null;
    repetitionWarning: string | null;
    pendingGameOver: GameStatusResult | null;
    gameOver: GameStatusResult | null;
    isOnline: boolean;
    canRetry: boolean;
    onStartReplay: () => void;
    onGameOverAction: () => void;
}

export const BoardStage = memo<BoardStageProps>(({
    boardFlyLayerRef,
    board,
    onSelect,
    onMove,
    onRightClick,
    selectedPos,
    validMoves,
    turn,
    lastMove,
    hintMove,
    flip,
    isSetupMode,
    skin,
    material,
    playerColor,
    boardBgColor,
    boardLineColor,
    coordinateStyle,
    onDragStart,
    onDrop,
    pieceRelations,
    moveAnimation,
    pieceEval,
    isCheck,
    hiddenBestMove,
    analysisBestMove,
    canCollectSelectedPiece,
    onCollectSelectedPiece,
    onSetupCollectDrop,
    isReplaying,
    replayIndex,
    replayLastIndex,
    onJumpReplay,
    onPrevReplay,
    onNextReplay,
    showAnalysisRiverNav,
    analysisPreviewIndex,
    analysisSequenceLength,
    isPreviewing,
    onUpdateAnalysisPreview,
    onRestoreAnalysisPreview,
    isThinking,
    flyingPiece,
    repetitionWarning,
    pendingGameOver,
    gameOver,
    isOnline,
    canRetry,
    onStartReplay,
    onGameOverAction,
}) => (
    <div ref={boardFlyLayerRef} className="relative order-2 lg:order-2 w-full max-w-[500px] flex justify-center overflow-visible">
        <ChessBoard
            board={board}
            onSelect={onSelect}
            onMove={onMove}
            onRightClick={onRightClick}
            selectedPos={selectedPos}
            validMoves={isSetupMode ? EMPTY_VALID_MOVES : validMoves}
            turn={turn}
            lastMove={isSetupMode || isReplaying || isPreviewing ? null : lastMove}
            hintMove={hintMove}
            flip={flip}
            isSetupMode={isSetupMode}
            skin={skin}
            material={material}
            playerColor={playerColor}
            boardBgColor={boardBgColor}
            boardLineColor={boardLineColor}
            coordinateStyle={coordinateStyle}
            onDragStart={onDragStart}
            onDrop={onDrop}
            pieceRelations={pieceRelations}
            moveAnimation={moveAnimation}
            pieceEval={pieceEval}
            isCheck={isCheck}
            hiddenBestMove={isSetupMode ? null : hiddenBestMove}
            analysisBestMove={isSetupMode ? null : analysisBestMove}
        />

        {isSetupMode && (
            <div className="river-nav" role="group" aria-label="Setup piece collection">
                <button
                    type="button"
                    onClick={onCollectSelectedPiece}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={onSetupCollectDrop}
                    disabled={!canCollectSelectedPiece}
                    className="river-nav-button"
                    aria-label="Collect selected piece"
                    title="Collect selected piece"
                >
                    <ArrowPathIcon className="h-5 w-5" />
                </button>
            </div>
        )}

        {isReplaying && !showAnalysisRiverNav && (
            <div className="river-nav" role="group" aria-label="Replay navigation">
                <button
                    type="button"
                    onClick={() => onJumpReplay(0)}
                    disabled={replayIndex === 0}
                    className="river-nav-button"
                    aria-label="First move"
                    title="First move"
                >
                    <FirstPageIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={onPrevReplay}
                    disabled={replayIndex === 0}
                    className="river-nav-button"
                    aria-label="Previous move"
                    title="Previous move"
                >
                    <ChevronLeftIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={onNextReplay}
                    disabled={replayIndex === replayLastIndex}
                    className="river-nav-button"
                    aria-label="Next move"
                    title="Next move"
                >
                    <ChevronRightIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={() => onJumpReplay(replayLastIndex)}
                    disabled={replayIndex === replayLastIndex}
                    className="river-nav-button"
                    aria-label="Last move"
                    title="Last move"
                >
                    <LastPageIcon className="h-5 w-5" />
                </button>
            </div>
        )}

        {isThinking && !isReplaying && (
            <div
                className="absolute z-40 pointer-events-none"
                style={{
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                }}
            >
                <GearIcon
                    className="text-amber-400 animate-spin"
                    style={{
                        width: '48px',
                        height: '48px',
                        filter: 'drop-shadow(0 0 8px rgba(251, 191, 36, 0.5))',
                    }}
                />
            </div>
        )}

        {flyingPiece && (
            <FlyingPiece
                piece={flyingPiece.piece}
                startPos={flyingPiece.from}
                targetPos={flyingPiece.target}
                isFlipped={flip}
                material={material}
                scale={Math.min(1, (boardFlyLayerRef.current?.clientWidth ?? 500) / 500)}
            />
        )}

        {isCheck && !gameOver && !isReplaying && !isSetupMode && !isPreviewing && (
            <div
                className="absolute pointer-events-none z-20 animate-pulse"
                style={{
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                }}
            >
                <BoltIcon
                    className="text-red-500"
                    style={{
                        width: '48px',
                        height: '48px',
                        opacity: 0.85,
                        filter: 'drop-shadow(0 0 8px rgba(239, 68, 68, 0.5))',
                    }}
                />
            </div>
        )}

        {showAnalysisRiverNav && (
            <div className="river-nav" role="group" aria-label="Analysis variation navigation">
                <button
                    type="button"
                    onClick={() => onUpdateAnalysisPreview(0)}
                    className="river-nav-button"
                    aria-label="First analysis move"
                    title="First move"
                >
                    <FirstPageIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={() => onUpdateAnalysisPreview(Math.max(0, analysisPreviewIndex - 1))}
                    disabled={analysisPreviewIndex <= 0}
                    className="river-nav-button"
                    aria-label="Previous analysis move"
                    title="Previous move"
                >
                    <ChevronLeftIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={onRestoreAnalysisPreview}
                    disabled={!isPreviewing}
                    className="river-nav-button text-red-400"
                    aria-label="Restore position"
                    title="Restore"
                >
                    <ArrowPathIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={() => onUpdateAnalysisPreview(analysisPreviewIndex + 1)}
                    disabled={analysisPreviewIndex >= analysisSequenceLength - 1}
                    className="river-nav-button"
                    aria-label="Next analysis move"
                    title="Next move"
                >
                    <ChevronRightIcon className="h-5 w-5" />
                </button>
                <button
                    type="button"
                    onClick={() => onUpdateAnalysisPreview(analysisSequenceLength - 1)}
                    className="river-nav-button"
                    aria-label="Last analysis move"
                    title="Last move"
                >
                    <LastPageIcon className="h-5 w-5" />
                </button>
            </div>
        )}

        {repetitionWarning && !isReplaying && !isSetupMode && (
            <div className="absolute top-1/4 left-1/2 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none z-30">
                <div className="bg-transparent text-orange-500 text-2xl font-extrabold tracking-wide whitespace-nowrap drop-shadow-md animate-pulse">
                    {repetitionWarning}
                </div>
            </div>
        )}

        {pendingGameOver && !gameOver && !isReplaying && !isSetupMode && (
            <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none z-20">
                <div className="bg-amber-600/10 px-6 py-4 rounded-2xl text-xl font-bold">
                    <div className="text-center mb-2 text-yellow-600">
                        {pendingGameOver.status === 'checkmate' ? '🏁 Checkmate!' : '🏁 Stalemate!'}
                    </div>
                </div>
            </div>
        )}

        {gameOver && gameOver.status !== 'setup' && !isReplaying && (
            <div
                className="absolute inset-x-0 z-50 flex items-center pointer-events-none"
                style={{
                    top: '50%',
                    transform: 'translateY(-50%)',
                }}
            >
                <div className="flex flex-1 justify-end pr-2">
                    <button
                        type="button"
                        onClick={onStartReplay}
                        className="pointer-events-auto px-5 py-2 rounded-full font-bold text-base bg-transparent text-red-600 border border-red-600/40 hover:bg-red-600/10 transition-colors"
                    >
                        Replay
                    </button>
                </div>
                <div className="animate-scaleUp px-1 text-4xl font-extrabold tracking-wide drop-shadow-md text-red-500/90 whitespace-nowrap">
                    {gameOver.status === 'draw' ? 'DRAW' : (gameOver.winner === playerColor ? 'WIN' : 'LOST')}
                </div>
                <div className="flex flex-1 justify-start pl-2">
                    <button
                        type="button"
                        onClick={onGameOverAction}
                        disabled={!isOnline && !canRetry}
                        className="pointer-events-auto px-5 py-2 rounded-full font-bold text-base bg-transparent text-red-600 border border-red-600/40 hover:bg-red-600/10 transition-colors disabled:opacity-40"
                    >
                        {isOnline ? 'Leave' : 'Retry'}
                    </button>
                </div>
            </div>
        )}
    </div>
));
