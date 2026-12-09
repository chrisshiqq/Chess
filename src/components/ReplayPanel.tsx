import React, { memo } from 'react';
import type { AnalysisMoveItem } from '../ui/types';
import { AnalysisMoveList } from './AnalysisMoveList';
import { ModeActionGrid } from './GameChrome';

export interface ReplayPanelProps {
    replayIndex: number;
    replayLastIndex: number;
    replayNotation: string[];
    analysisMoves: AnalysisMoveItem[];
    selectedAnalysisMove: number | null;
    isAnalyzing: boolean;
    onJumpReplay: (index: number) => void;
    onSelectAnalysisMove: (index: number | null) => void;
    onPreviewAnalysisMove: (sequenceIndex: number) => void;
    onLoad: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onSave: () => void;
    onSwitchSide: () => void;
    onAnalysis: () => void;
    onPlay: () => void;
    onExit: () => void;
}

export const ReplayPanel = memo<ReplayPanelProps>(({
    replayIndex,
    replayLastIndex,
    replayNotation,
    analysisMoves,
    selectedAnalysisMove,
    isAnalyzing,
    onJumpReplay,
    onSelectAnalysisMove,
    onPreviewAnalysisMove,
    onLoad,
    onSave,
    onSwitchSide,
    onAnalysis,
    onPlay,
    onExit,
}) => (
    <div className="flex flex-col h-full animate-fadeIn">
        <div className="text-center mb-2">
            <div className="text-lg font-mono text-white">
                {replayIndex} <span className="text-stone-500 text-xs">/ {replayLastIndex}</span>
            </div>
        </div>

        {/* 棋谱着法和分析结果并排显示 */}
        <div className="flex gap-4 mb-3" style={{ height: '300px', width: '100%' }}>
            {/* 棋谱着法面板 - 左侧 */}
            <div className="flex-1 bg-stone-900/90 rounded-md border border-stone-700 p-2 overflow-x-auto text-xs whitespace-nowrap">
                {replayNotation.length > 0 ? (
                    <div className="inline-flex flex-wrap">
                        {replayNotation.map((move, index) => {
                            const maxMoveNumber = Math.max(replayLastIndex, replayNotation.length);
                            const indexWidthClass = maxMoveNumber >= 100
                                ? 'min-w-[4ch]'
                                : maxMoveNumber >= 10
                                    ? 'min-w-[3ch]'
                                    : 'min-w-[2ch]';
                            return (
                                <div
                                    key={index}
                                    className={`inline-flex items-center px-2 py-0.5 border border-stone-700/50 hover:bg-stone-700/30 transition-colors cursor-pointer mx-1 mb-1 ${
                                        replayIndex === index + 1 ? 'bg-amber-600/30 text-amber-300 font-bold' : ''
                                    }`}
                                    onClick={() => onJumpReplay(index + 1)}
                                    style={{ fontFamily: 'monospace', fontSize: '0.7rem', whiteSpace: 'nowrap' }}
                                >
                                    <span className={`inline-block text-right tabular-nums ${indexWidthClass}`}>
                                        {index + 1}.
                                    </span>
                                    <span className="inline-flex min-w-[4em]">
                                        {Array.from(move).map((char, charIndex) => (
                                            <span key={charIndex} className="inline-block w-[1em] text-center">
                                                {char}
                                            </span>
                                        ))}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="text-stone-400 text-center py-5" style={{ fontSize: '0.7rem' }} />
                )}
            </div>

            {/* 分析结果面板 - 右侧 */}
            <div className="flex-1 bg-stone-900/90 rounded-md border border-stone-700 p-2 overflow-y-auto text-xs">
                {analysisMoves.length > 0 ? (
                    <AnalysisMoveList
                        analysisMoves={analysisMoves}
                        selectedAnalysisMove={selectedAnalysisMove}
                        onSelectMove={onSelectAnalysisMove}
                        onPreviewMove={onPreviewAnalysisMove}
                        listClassName="w-full h-full space-y-1 overflow-y-auto"
                    />
                ) : (
                    <div className="text-stone-400 text-center py-5" style={{ fontSize: '0.7rem' }} />
                )}
            </div>
        </div>

        <ModeActionGrid
            onLoad={onLoad}
            onSave={onSave}
            onSwitchSide={onSwitchSide}
            onAnalysis={onAnalysis}
            isAnalyzing={isAnalyzing}
            onPlay={onPlay}
            onExit={onExit}
        />
    </div>
));
