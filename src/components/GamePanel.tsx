import React, { memo } from 'react';
import type { AiSearchDebugState, AnalysisMoveItem, SearchBench } from '../ui/types';
import { getPanelButtonStyle } from '../ui/types';
import { AnalysisMoveList } from './AnalysisMoveList';
import {
    ArrowPathIcon,
    ArrowsLeftRightIcon,
    BarChartIcon,
    LightBulbIcon,
    UndoIcon,
} from './Icons';

const formatBenchTime = (value?: number) => ((value ?? 0) / 1000).toFixed(2);

export interface BlackGameControlsProps {
    isThinking: boolean;
    isOnline: boolean;
    isAnalysisMode: boolean;
    isCurrentTurnAuto: boolean;
    hasGameOver: boolean;
    canUndo: boolean;
    onRestart: () => void;
    onAnalysis: () => void;
    onUndo: () => void;
}

export const BlackGameControls = memo<BlackGameControlsProps>(({
    isThinking,
    isOnline,
    isAnalysisMode,
    isCurrentTurnAuto,
    hasGameOver,
    canUndo,
    onRestart,
    onAnalysis,
    onUndo,
}) => (
    <>
        <button
            onClick={onRestart}
            disabled={isThinking || isOnline}
            style={getPanelButtonStyle()}
            className="game-action disabled:opacity-50"
        >
            <ArrowPathIcon className="w-4 h-4" />
            <span className="text-xs">Restart</span>
        </button>
        <button
            onClick={onAnalysis}
            disabled={isCurrentTurnAuto || isThinking || hasGameOver}
            style={getPanelButtonStyle()}
            className={`game-action disabled:opacity-50 ${isAnalysisMode ? 'bg-blue-600/30 border-stone-600' : ''}`}
        >
            {isAnalysisMode && isThinking ? (
                <div className="w-4 h-4 border-2 border-stone-300 border-t-transparent rounded-full animate-spin"></div>
            ) : (
                <BarChartIcon className="w-4 h-4" />
            )}
            <span className="text-xs">Analysis</span>
        </button>
        <button
            onClick={onUndo}
            disabled={!canUndo || isThinking}
            style={getPanelButtonStyle()}
            className="game-action disabled:opacity-50"
        >
            <UndoIcon className="w-6 h-6" />
            <span className="text-xs">Undo</span>
        </button>
    </>
));

export interface RedGameControlsProps {
    portrait: boolean;
    isOnline: boolean;
    hasGameOver: boolean;
    isThinking: boolean;
    redIsAuto: boolean;
    blackIsAuto: boolean;
    onSwitchSide: () => void;
    onToggleRedAuto: () => void;
    onToggleBlackAuto: () => void;
}

export const RedGameControls = memo<RedGameControlsProps>(({
    portrait,
    isOnline,
    hasGameOver,
    isThinking,
    redIsAuto,
    blackIsAuto,
    onSwitchSide,
    onToggleRedAuto,
    onToggleBlackAuto,
}) => {
    const disabled = isOnline || hasGameOver || isThinking;
    const switchButton = (
        <button
            onClick={onSwitchSide}
            disabled={disabled}
            style={getPanelButtonStyle()}
            className="game-action disabled:opacity-50"
        >
            <ArrowsLeftRightIcon className="w-6 h-6" />
            <span className="text-xs">Switch</span>
        </button>
    );

    return (
        <>
            {!portrait && switchButton}
            <button
                onClick={onToggleRedAuto}
                disabled={disabled}
                style={getPanelButtonStyle(disabled)}
                className={`game-action ${
                    redIsAuto ? 'bg-amber-600/30 border-amber-500 ring-2 ring-amber-500/30' : ''
                }`}
            >
                <LightBulbIcon className="w-6 h-6" />
                <span className="text-xs text-stone-300">R: {redIsAuto ? 'Auto' : 'Manual'}</span>
            </button>
            {portrait && switchButton}
            <button
                onClick={onToggleBlackAuto}
                disabled={disabled}
                style={getPanelButtonStyle(disabled)}
                className={`game-action ${
                    blackIsAuto ? 'bg-amber-600/30 border-amber-500 ring-2 ring-amber-500/30' : ''
                }`}
            >
                <LightBulbIcon className="w-6 h-6" />
                <span className="text-xs text-stone-300">B: {blackIsAuto ? 'Auto' : 'Manual'}</span>
            </button>
        </>
    );
});

export interface GamePanelProps {
    portrait: boolean;
    blackControls: React.ReactNode;
    redControls: React.ReactNode;
    isAnalysisMode: boolean;
    analysisMoves: AnalysisMoveItem[];
    selectedAnalysisMove: number | null;
    onSelectAnalysisMove: (index: number | null) => void;
    onPreviewAnalysisMove: (sequenceIndex: number) => void;
    isThinking: boolean;
    aiSearchDebug: AiSearchDebugState;
    lastSearchBench: SearchBench | null;
    playDepth: number;
    analysisDepth: number;
}

export const GamePanel = memo<GamePanelProps>(({
    portrait,
    blackControls,
    redControls,
    isAnalysisMode,
    analysisMoves,
    selectedAnalysisMove,
    onSelectAnalysisMove,
    onPreviewAnalysisMove,
    isThinking,
    aiSearchDebug,
    lastSearchBench,
    playDepth,
    analysisDepth,
}) => {
    const activeDepthTimes = isThinking ? aiSearchDebug.depthTimes : lastSearchBench?.depthTimes;
    const activeRootMoves = (isThinking ? aiSearchDebug.rootMoves : lastSearchBench?.rootMoves) || 0;
    const activeBestPreview = isThinking ? aiSearchDebug.bestPreview : lastSearchBench?.bestPreview;
    const fallbackDepth = isAnalysisMode ? analysisDepth : playDepth;

    return (
        <div className="grid grid-cols-2 gap-3 mb-auto">
            {!portrait && (
                <>
                    {blackControls}
                    {redControls}
                </>
            )}

            {isAnalysisMode && analysisMoves.length > 0 && (
                <div className="col-span-2 mt-2">
                    <div className="w-full bg-stone-900/90 rounded-md border border-stone-700 p-2 overflow-y-auto text-xs">
                        <AnalysisMoveList
                            analysisMoves={analysisMoves}
                            selectedAnalysisMove={selectedAnalysisMove}
                            onSelectMove={onSelectAnalysisMove}
                            onPreviewMove={onPreviewAnalysisMove}
                        />
                    </div>
                </div>
            )}

            {(isThinking || lastSearchBench) && (
                <div
                    className={`col-span-2 mt-2 mb-1 rounded-lg border border-stone-700 bg-stone-900/50 p-3 pb-4 font-mono text-xs ${
                        isThinking ? 'text-amber-200/90' : 'text-stone-300'
                    }`}
                >
                    <div className="space-y-1">
                        {activeRootMoves > 0 ? <div>Root: {activeRootMoves}</div> : null}
                        {activeBestPreview ? (
                            <div className="truncate">PV: {activeBestPreview}</div>
                        ) : null}
                        <div>
                            Depth:{' '}
                            {isThinking
                                ? `${Math.max(0, aiSearchDebug.completedDepth)}/${aiSearchDebug.targetDepth || fallbackDepth}`
                                : `${lastSearchBench?.completedDepth ?? 0}/${lastSearchBench?.targetDepth ?? fallbackDepth}`}
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 lg:grid-cols-1">
                            {activeDepthTimes?.map((t) => (
                                <div key={t.depth}>
                                    d{t.depth} {formatBenchTime(t.ms)}
                                </div>
                            ))}
                        </div>
                        {!isThinking && lastSearchBench && !lastSearchBench.depthTimes?.length ? (
                            <div>Time: {formatBenchTime(lastSearchBench.thinkingTime)}</div>
                        ) : null}
                    </div>
                </div>
            )}
        </div>
    );
});
