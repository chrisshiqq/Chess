import React, { memo } from 'react';
import type { Color, PieceType } from '../domain/types';
import type { PieceMaterial } from '../ui/types';
import { DesktopSetupSupply, ModeActionGrid } from './GameChrome';

export interface SetupPanelProps {
    playerColor: Color;
    topPanelColor: Color;
    topPanelPieces: PieceType[];
    bottomPanelPieces: PieceType[];
    material: PieceMaterial;
    recentlyCaptured: { color: Color; type: PieceType } | null;
    isAnalyzing: boolean;
    onDragStart: (e: React.DragEvent, pieceType: PieceType, color: Color) => void;
    onDropRed: (e: React.DragEvent) => void;
    onDropBlack: (e: React.DragEvent) => void;
    onLoad: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onSave: () => void;
    onSwitchSide: () => void;
    onAnalysis: () => void;
    onPlay: () => void;
    onExit: () => void;
}

export const SetupPanel = memo<SetupPanelProps>(({
    playerColor,
    topPanelColor,
    topPanelPieces,
    bottomPanelPieces,
    material,
    recentlyCaptured,
    isAnalyzing,
    onDragStart,
    onDropRed,
    onDropBlack,
    onLoad,
    onSave,
    onSwitchSide,
    onAnalysis,
    onPlay,
    onExit,
}) => (
    <div className="flex flex-col h-full animate-fadeIn">
        <DesktopSetupSupply
            playerColor={playerColor}
            topPanelColor={topPanelColor}
            topPanelPieces={topPanelPieces}
            bottomPanelPieces={bottomPanelPieces}
            material={material}
            recentlyCaptured={recentlyCaptured}
            onDragStart={onDragStart}
            onDropRed={onDropRed}
            onDropBlack={onDropBlack}
        />

        {/* 棋盒和按钮之间的间隔 */}
        <div className="h-4"></div>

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
