import React, { createContext, memo, useContext, useEffect, useId, useMemo, useState } from 'react';
import { Color } from '../domain/types';
import { ChessPiece, PieceMaterialDefs } from './ChessPiece';

const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

export const ClockDisplay = ({ color, time, isActive, redStepCount, blackStepCount, onGeneralClick }: {
    color: Color;
    time: number;
    isActive: boolean;
    redStepCount: number;
    blackStepCount: number;
    onGeneralClick?: () => void;
}) => {
    const materialIdPrefix = `clock-${useId().replace(/:/g, '')}`;
    return (
        <div
            className={`
                flex items-center justify-between px-4 py-2 rounded-lg border-2 shadow-lg transition-[color,background-color,border-color,box-shadow,transform,opacity,filter] duration-300 w-full
                ${isActive ? 'bg-stone-800 border-amber-500 ring-2 ring-amber-500/30 transform scale-105 z-10' : 'bg-stone-900/60 border-stone-700 opacity-70 grayscale'}
            `}
        >
            <div className="flex items-center gap-3">
                {onGeneralClick ? (
                    <button
                        type="button"
                        onClick={onGeneralClick}
                        aria-label="Score"
                        className="flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform duration-150 touch-manipulation"
                    >
                        <svg width="32" height="32" viewBox="-16 -16 32 32" className="overflow-visible">
                            <PieceMaterialDefs idPrefix={materialIdPrefix} />
                            <ChessPiece
                                type="general"
                                color={color}
                                size={32}
                                variant="normal"
                                playerColor={color}
                                materialIdPrefix={materialIdPrefix}
                            />
                        </svg>
                    </button>
                ) : (
                    <div className="flex items-center justify-center">
                        <svg width="32" height="32" viewBox="-16 -16 32 32" className="overflow-visible">
                            <PieceMaterialDefs idPrefix={materialIdPrefix} />
                            <ChessPiece
                                type="general"
                                color={color}
                                size={32}
                                variant="normal"
                                playerColor={color}
                                materialIdPrefix={materialIdPrefix}
                            />
                        </svg>
                    </div>
                )}
                <span className={`text-base font-semibold ${isActive ? 'text-amber-400' : 'text-stone-500'} ml-3`}>
                    # {color === 'red' ? redStepCount : blackStepCount}
                </span>
            </div>
            <span className={`font-mono text-lg font-bold tracking-widest ${isActive ? 'text-white' : 'text-stone-400'}`}>
                {formatTime(time)}
            </span>
        </div>
    );
};

type GameClockContextValue = {
    redTime: number;
    blackTime: number;
    activeColor: Color;
    running: boolean;
};

const GameClockContext = createContext<GameClockContextValue | null>(null);

export const GameClockProvider: React.FC<{
    activeColor: Color;
    running: boolean;
    resetKey: number;
    children: React.ReactNode;
}> = ({ activeColor, running, resetKey, children }) => {
    const [times, setTimes] = useState({ red: 0, black: 0 });

    useEffect(() => {
        setTimes({ red: 0, black: 0 });
    }, [resetKey]);

    useEffect(() => {
        if (!running) return;
        const interval = window.setInterval(() => {
            setTimes(previous => ({
                ...previous,
                [activeColor]: previous[activeColor] + 1,
            }));
        }, 1000);
        return () => window.clearInterval(interval);
    }, [activeColor, running]);

    const value = useMemo(() => ({
        redTime: times.red,
        blackTime: times.black,
        activeColor,
        running,
    }), [times, activeColor, running]);

    return <GameClockContext.Provider value={value}>{children}</GameClockContext.Provider>;
};

export const GameClockDisplay = memo(({ color, redStepCount, blackStepCount, onGeneralClick }: {
    color: Color;
    redStepCount: number;
    blackStepCount: number;
    onGeneralClick?: () => void;
}) => {
    const clock = useContext(GameClockContext);
    if (!clock) throw new Error('GameClockDisplay must be rendered inside GameClockProvider');
    return (
        <ClockDisplay
            color={color}
            time={color === 'red' ? clock.redTime : clock.blackTime}
            isActive={clock.running && clock.activeColor === color}
            redStepCount={redStepCount}
            blackStepCount={blackStepCount}
            onGeneralClick={onGeneralClick}
        />
    );
});
