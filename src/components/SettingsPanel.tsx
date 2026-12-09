import React, { memo, useRef, useState } from 'react';
import type { CoordinateStyle, PieceMaterial, Skin, ValueWeights } from '../ui/types';
import { getPanelButtonStyle } from '../ui/types';
import { SKINS } from './ChessBoard';
import {
    AdjustmentsIcon,
    LoadIcon,
    PaletteIcon,
    SparklesIcon,
    SpeakerWaveIcon,
    SquareIcon,
} from './Icons';

const SKIN_OPTIONS: Skin[] = ['stone-board', 'wood-board', 'paper-board', 'glass-board'];
const MATERIAL_OPTIONS: PieceMaterial[] = ['wood', 'stone', 'metal', 'glass'];
const SEARCH_DEPTH_OPTIONS = [8, 9, 10, 11, 12, 13, 14];
const ANALYSIS_SCALE_OPTIONS = [10, 20, 30, 40, 50];
const WEIGHT_FIELDS: Array<{ key: keyof ValueWeights; label: string }> = [
    { key: 'material', label: 'Material' },
    { key: 'position', label: 'Position' },
    { key: 'threat', label: 'Threat' },
    { key: 'safety', label: 'Safety' },
    { key: 'mobility', label: 'Mobility' },
];

const getSkinDisplayName = (skin: Skin): string => {
    switch (skin) {
        case 'stone-board': return 'Stone';
        case 'wood-board': return 'Wood';
        case 'paper-board': return 'Paper';
        case 'glass-board': return 'Glass';
        default: return 'Board';
    }
};

const getMaterialDisplayName = (material: PieceMaterial): string => {
    switch (material) {
        case 'wood': return 'Wood';
        case 'stone': return 'Stone';
        case 'metal': return 'Metal';
        case 'glass': return 'Glass';
        default: return 'Pieces';
    }
};

export interface SettingsPanelProps {
    skin: Skin;
    onSkinChange: (skin: Skin) => void;
    material: PieceMaterial;
    onMaterialChange: (material: PieceMaterial) => void;
    coordinateStyle: CoordinateStyle;
    onCoordinateStyleChange: (style: CoordinateStyle) => void;
    isMusicEnabled: boolean;
    onToggleMusic: (enabled: boolean) => void;
    onLoadOpeningBook: (e: React.ChangeEvent<HTMLInputElement>) => void;
    playDepth: number;
    onPlayDepthChange: (depth: number) => void;
    analysisDepth: number;
    onAnalysisDepthChange: (depth: number) => void;
    analysisScale: number;
    onAnalysisScaleChange: (scale: number) => void;
    lmrEnabled: boolean;
    onLmrEnabledChange: (enabled: boolean) => void;
    valueWeights: ValueWeights;
    onValueWeightChange: (key: keyof ValueWeights, value: number) => void;
    enableCustomColors: boolean;
    onEnableCustomColorsChange: (enabled: boolean) => void;
    boardBgColor: string;
    onBoardBgColorChange: (color: string) => void;
    boardLineColor: string;
    onBoardLineColorChange: (color: string) => void;
}

export const SettingsPanel = memo<SettingsPanelProps>(({
    skin,
    onSkinChange,
    material,
    onMaterialChange,
    coordinateStyle,
    onCoordinateStyleChange,
    isMusicEnabled,
    onToggleMusic,
    onLoadOpeningBook,
    playDepth,
    onPlayDepthChange,
    analysisDepth,
    onAnalysisDepthChange,
    analysisScale,
    onAnalysisScaleChange,
    lmrEnabled,
    onLmrEnabledChange,
    valueWeights,
    onValueWeightChange,
    enableCustomColors,
    onEnableCustomColorsChange,
    boardBgColor,
    onBoardBgColorChange,
    boardLineColor,
    onBoardLineColorChange,
}) => {
    const [showSkinSelector, setShowSkinSelector] = useState(false);
    const [showMaterialSelector, setShowMaterialSelector] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    return (
        <div className="flex flex-col gap-3">
            {/* Board Skin and Piece Skin */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center gap-2 mb-3">
                    <PaletteIcon className="w-5 h-5 text-amber-400" />
                    <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Board & Pieces</span>
                </div>

                {/* 皮肤选择器 */}
                <div className="relative mb-3">
                    <button
                        onClick={() => setShowSkinSelector((prev) => !prev)}
                        style={getPanelButtonStyle()}
                        className="w-full px-3 py-3 rounded-lg font-bold transition-[color,background-color,border-color,opacity,transform] flex items-center justify-between gap-1 border border-stone-600 shadow-sm hover:opacity-80 active:scale-95 text-left"
                    >
                        <div className="flex items-center gap-2">
                            <SquareIcon className="w-4 h-4" />
                            <span className="text-xs">Board Skin</span>
                        </div>
                        <span className="text-xs font-bold">{getSkinDisplayName(skin)}</span>
                    </button>
                    {showSkinSelector && (
                        <div className="absolute right-0 mt-2 bg-stone-800 border-2 border-stone-700 rounded-lg shadow-xl p-2 grid grid-cols-2 gap-2 z-50">
                            {SKIN_OPTIONS.map((s) => (
                                <button
                                    key={s}
                                    onClick={() => {
                                        onSkinChange(s);
                                        setShowSkinSelector(false);
                                    }}
                                    className={`p-3 rounded-lg transition-[border-color,box-shadow] border-2 ${
                                        skin === s ? 'border-amber-500 ring-2 ring-amber-500/30' : 'border-stone-600 hover:border-stone-500'
                                    }`}
                                    style={{
                                        backgroundColor: SKINS[s].boardBg,
                                        borderColor: SKINS[s].border,
                                    }}
                                >
                                    <div className="w-full h-full flex items-center justify-center">
                                        <span className={`text-xs font-bold ${SKINS[s].boardBg === '#5B4B00' ? 'text-white' : 'text-stone-800'}`}>
                                            {getSkinDisplayName(s)}
                                        </span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* 棋子材质选择器 */}
                <div className="relative">
                    <button
                        onClick={() => setShowMaterialSelector((prev) => !prev)}
                        style={getPanelButtonStyle()}
                        className="w-full px-3 py-3 rounded-lg font-bold transition-[color,background-color,border-color,opacity,transform] flex items-center justify-between gap-1 border border-stone-600 shadow-sm hover:opacity-80 active:scale-95 text-left"
                    >
                        <div className="flex items-center gap-2">
                            <AdjustmentsIcon className="w-4 h-4" />
                            <span className="text-xs">Piece Skin</span>
                        </div>
                        <span className="text-xs font-bold">{getMaterialDisplayName(material)}</span>
                    </button>
                    {showMaterialSelector && (
                        <div className="absolute right-0 mt-2 bg-stone-800 border-2 border-stone-700 rounded-lg shadow-xl p-2 grid grid-cols-2 gap-2 z-50">
                            {MATERIAL_OPTIONS.map((m) => (
                                <button
                                    key={m}
                                    onClick={() => {
                                        onMaterialChange(m);
                                        setShowMaterialSelector(false);
                                    }}
                                    className={`p-3 rounded-lg transition-[border-color,box-shadow] border-2 ${
                                        material === m ? 'border-amber-500 ring-2 ring-amber-500/30' : 'border-stone-600 hover:border-stone-500'
                                    }`}
                                    style={{
                                        backgroundColor: m === 'wood' ? '#D2B48C'
                                            : m === 'stone' ? '#808080'
                                            : m === 'metal' ? '#4A2C17'
                                            : 'rgba(255, 255, 255, 0.1)',
                                        borderColor: m === 'wood' ? '#8B4513'
                                            : m === 'stone' ? '#808080'
                                            : m === 'metal' ? '#2D1810'
                                            : 'rgba(139, 0, 0, 0.8)',
                                    }}
                                >
                                    <div className="w-full h-full flex items-center justify-center">
                                        <span className={`text-xs font-bold ${
                                            m === 'glass' ? 'text-white'
                                                : m === 'metal' ? 'text-amber-300'
                                                : m === 'stone' ? 'text-red-500'
                                                : 'text-stone-800'
                                        }`}>
                                            {getMaterialDisplayName(m)}
                                        </span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Coordinate System Settings */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <SquareIcon className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Coordinates</span>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <select
                        value={coordinateStyle}
                        onChange={(e) => onCoordinateStyleChange(e.target.value as CoordinateStyle)}
                        className="flex-1 py-2 px-3 bg-stone-700 hover:bg-stone-600 rounded-lg font-bold text-stone-300 text-xs border border-stone-600 transition-colors appearance-none cursor-pointer"
                    >
                        <option value="chinese" className="bg-stone-800 text-stone-300">
                            Chinese
                        </option>
                        <option value="western" className="bg-stone-800 text-stone-300">
                            Western
                        </option>
                    </select>
                </div>
            </div>

            <div className="flex items-center justify-between bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center gap-2">
                    <SpeakerWaveIcon className="w-5 h-5 text-stone-400" />
                    <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Music</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                    <input
                        type="checkbox"
                        checked={isMusicEnabled}
                        onChange={(e) => onToggleMusic(e.target.checked)}
                        className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-stone-700 peer-focus:outline-none rounded-full peer transition-colors peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[transform,border-color] peer-checked:bg-amber-600"></div>
                </label>
            </div>

            {/* Opening Book Settings */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <SparklesIcon className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Opening Book</span>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        className="flex-1 flex items-center justify-center gap-2 py-2 px-3 bg-stone-700 hover:bg-stone-600 rounded-lg font-bold text-stone-300 text-xs border border-stone-600 transition-colors"
                    >
                        <LoadIcon className="w-4 h-4" />
                        <span>Load BOOK</span>
                    </button>
                    <input
                        type="file"
                        ref={fileInputRef}
                        accept=".txt"
                        className="hidden"
                        onChange={onLoadOpeningBook}
                    />
                </div>
            </div>

            {/* AI Search Depth Settings */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <AdjustmentsIcon className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Search Depth</span>
                    </div>
                </div>
                <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-2">
                        <span className="w-28 shrink-0 text-xs text-stone-400">Play</span>
                        <select
                            value={playDepth}
                            onChange={(e) => onPlayDepthChange(parseInt(e.target.value))}
                            className="flex-1 py-2 px-3 bg-stone-700 hover:bg-stone-600 rounded-lg font-bold text-stone-300 text-xs border border-stone-600 transition-colors appearance-none cursor-pointer"
                        >
                            {SEARCH_DEPTH_OPTIONS.map((depth) => (
                                <option key={depth} value={depth} className="bg-stone-800 text-stone-300">
                                    Depth {depth}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="flex items-center gap-2">
                        <span className="w-28 shrink-0 text-xs text-stone-400">Analysis</span>
                        <select
                            value={analysisDepth}
                            onChange={(e) => onAnalysisDepthChange(parseInt(e.target.value))}
                            className="flex-1 py-2 px-3 bg-stone-700 hover:bg-stone-600 rounded-lg font-bold text-stone-300 text-xs border border-stone-600 transition-colors appearance-none cursor-pointer"
                        >
                            {SEARCH_DEPTH_OPTIONS.map((depth) => (
                                <option key={depth} value={depth} className="bg-stone-800 text-stone-300">
                                    Depth {depth}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="flex items-center gap-2">
                        <span className="w-28 shrink-0 text-xs text-stone-400">Analysis Scale</span>
                        <select
                            value={analysisScale}
                            onChange={(e) => onAnalysisScaleChange(parseInt(e.target.value))}
                            className="flex-1 py-2 px-3 bg-stone-700 hover:bg-stone-600 rounded-lg font-bold text-stone-300 text-xs border border-stone-600 transition-colors appearance-none cursor-pointer"
                        >
                            {ANALYSIS_SCALE_OPTIONS.map((scale) => (
                                <option key={scale} value={scale} className="bg-stone-800 text-stone-300">
                                    {scale}
                                </option>
                            ))}
                        </select>
                    </label>
                    <div className="flex items-center gap-2">
                        <span className="w-28 shrink-0 text-xs text-stone-400">LMR</span>
                        <label className="relative inline-flex items-center cursor-pointer">
                            <input
                                type="checkbox"
                                aria-label="LMR"
                                checked={lmrEnabled}
                                onChange={(e) => onLmrEnabledChange(e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-stone-700 peer-focus:outline-none rounded-full peer transition-colors peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[transform,border-color] peer-checked:bg-amber-600"></div>
                        </label>
                    </div>
                </div>
            </div>

            {/* VALUE_WEIGHTS Settings */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <AdjustmentsIcon className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Evaluation Weights</span>
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                    {WEIGHT_FIELDS.map(({ key, label }) => (
                        <div key={key} className="mb-1">
                            <div className="flex justify-between items-center mb-1">
                                <span className="text-xs text-stone-400">{label}</span>
                                <span className="text-xs text-stone-300 font-mono">{valueWeights[key].toFixed(2)}</span>
                            </div>
                            <input
                                type="range"
                                min="0"
                                max="2"
                                step="0.01"
                                value={valueWeights[key]}
                                onChange={(e) => onValueWeightChange(key, parseFloat(e.target.value))}
                                className="w-full h-2 bg-stone-700 rounded-lg appearance-none cursor-pointer"
                            />
                        </div>
                    ))}
                </div>
            </div>

            {/* Board Color Settings */}
            <div className="bg-stone-900/50 p-3 rounded-lg border border-stone-700">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <SquareIcon className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-semibold text-stone-300 uppercase tracking-wide">Board</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                        <input
                            type="checkbox"
                            checked={enableCustomColors}
                            onChange={(e) => onEnableCustomColorsChange(e.target.checked)}
                            className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-stone-700 peer-focus:outline-none rounded-full peer transition-colors peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-600 after:border after:rounded-full after:h-5 after:w-5 after:transition-[transform,border-color] peer-checked:bg-amber-500"></div>
                    </label>
                </div>

                {/* Background Color */}
                <div className="space-y-2 mb-3">
                    <div className="flex justify-between items-center">
                        <span className="text-xs text-stone-400">Background</span>
                        <input
                            type="color"
                            value={boardBgColor}
                            onChange={(e) => onBoardBgColorChange(e.target.value)}
                            disabled={!enableCustomColors}
                            className="w-8 h-8 rounded cursor-pointer border border-stone-600 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                    </div>
                </div>

                {/* Line Color */}
                <div className="space-y-2">
                    <div className="flex justify-between items-center">
                        <span className="text-xs text-stone-400">Lines</span>
                        <input
                            type="color"
                            value={boardLineColor}
                            onChange={(e) => onBoardLineColorChange(e.target.value)}
                            disabled={!enableCustomColors}
                            className="w-8 h-8 rounded cursor-pointer border border-stone-600 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                    </div>
                </div>
            </div>
        </div>
    );
});
