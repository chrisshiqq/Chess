import { memo } from 'react';
import type { AnalysisMoveItem } from '../ui/types';

export interface AnalysisMoveListProps {
    analysisMoves: AnalysisMoveItem[];
    selectedAnalysisMove: number | null;
    onSelectMove: (index: number | null) => void;
    onPreviewMove: (sequenceIndex: number) => void;
    listClassName?: string;
}

export const AnalysisMoveList = memo<AnalysisMoveListProps>(({
    analysisMoves,
    selectedAnalysisMove,
    onSelectMove,
    onPreviewMove,
    listClassName = 'w-full space-y-1 overflow-y-auto max-h-48',
}) => (
    <div className={listClassName}>
        {analysisMoves.map((item, index) => {
            const isSelected = selectedAnalysisMove === index;
            return (
                <div
                    key={index}
                    onClick={() => onSelectMove(isSelected ? null : index)}
                    className={`p-1 border rounded cursor-pointer ${
                        isSelected ? 'bg-stone-700 border-stone-500' : 'bg-stone-800/50 border-stone-700'
                    }`}
                >
                    <div className="flex items-center whitespace-nowrap">
                        <span className="text-stone-300 font-mono whitespace-nowrap">
                            ({index + 1})({Math.round(item.score)})
                        </span>
                    </div>
                    {isSelected && item.moveSequence.length > 0 && (
                        <div className="mt-1 text-xs text-stone-400 font-mono">
                            {item.moveSequence.map((seqMove, seqIndex) => (
                                <div
                                    key={seqIndex}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onPreviewMove(seqIndex);
                                    }}
                                    className="hover:bg-amber-600/30 p-1 rounded transition-colors cursor-pointer"
                                >
                                    ({seqMove.from.r},{seqMove.from.c})→({seqMove.to.r},{seqMove.to.c})
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            );
        })}
    </div>
));
