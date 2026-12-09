import React from 'react';
import {
  MousePointer,
  Hand,
  PenTool,
  Spline,
  Sparkles,
  Loader2,
  BrickWall,
  Building2,
  Trees,
  CircleDot,
  Ruler,
  RotateCw,
  Undo2,
  Redo2,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { ToolMode } from './KisekiCanvas';

interface FloatingToolbarProps {
  toolMode: ToolMode;
  onSelectTool: (mode: ToolMode) => void;
  onToggleAiRoute: () => void;
  isGeneratingAiRoute: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  hasRoute: boolean;
  onClearRoute: () => void;
}

interface ToolButtonProps {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick?: () => void;
}

const ToolIconButton: React.FC<ToolButtonProps> = ({
  icon,
  label,
  shortcut,
  active = false,
  disabled = false,
  danger = false,
  onClick,
}) => (
  <div className="relative group">
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={active}
      className={`w-8 h-8 inline-flex items-center justify-center rounded transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
        active
          ? 'bg-[#2563EB] text-white'
          : danger
            ? 'text-zinc-600 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10'
            : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200/75 dark:hover:bg-zinc-800'
      }`}
    >
      {icon}
    </button>
    {/* Crisp hover tooltip with keyboard shortcut */}
    <div
      role="tooltip"
      className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-full top-1/2 -translate-y-1/2 ml-2 px-2 py-1 rounded bg-zinc-900 dark:bg-zinc-950 border border-zinc-700/80 text-zinc-100 text-[11px] font-medium whitespace-nowrap shadow-md z-50 flex items-center gap-2"
    >
      <span>{label}</span>
      {shortcut && (
        <kbd className="font-mono text-[10px] px-1 py-0.2 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
          {shortcut}
        </kbd>
      )}
    </div>
  </div>
);

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
  toolMode,
  onSelectTool,
  onToggleAiRoute,
  isGeneratingAiRoute,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  hasRoute,
  onClearRoute,
}) => {
  const { t } = useAppStore();

  return (
    <aside
      aria-label="CAD Tools"
      className="pointer-events-auto absolute left-3 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-0.5 p-1 rounded-lg bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 backdrop-blur-xs border border-[#E4E4E7] dark:border-[#27272A] shadow-md"
    >
      {/* Navigation & Selection */}
      <ToolIconButton
        icon={<MousePointer className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.select}
        shortcut="V"
        active={toolMode === 'select'}
        onClick={() => onSelectTool('select')}
      />
      <ToolIconButton
        icon={<Hand className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.pan}
        shortcut="H"
        active={toolMode === 'pan'}
        onClick={() => onSelectTool('pan')}
      />

      <div className="w-5 h-px bg-[#E4E4E7] dark:bg-[#27272A] my-1" aria-hidden="true" />

      {/* Route Drafting & AI Optimization */}
      <ToolIconButton
        icon={<PenTool className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.plotPoints}
        shortcut="P"
        active={toolMode === 'draw'}
        onClick={() => onSelectTool('draw')}
      />
      <ToolIconButton
        icon={<Spline className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.freehand}
        shortcut="F"
        active={toolMode === 'freehand'}
        onClick={() => onSelectTool('freehand')}
      />
      <ToolIconButton
        icon={
          isGeneratingAiRoute ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          )
        }
        label={t.toolbar.aiRoute}
        shortcut="A"
        active={toolMode === 'ai_route'}
        onClick={onToggleAiRoute}
      />

      <div className="w-5 h-px bg-[#E4E4E7] dark:bg-[#27272A] my-1" aria-hidden="true" />

      {/* Site Obstacles & Curbs */}
      <ToolIconButton
        icon={<BrickWall className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.curb}
        shortcut="C"
        active={toolMode === 'wall'}
        onClick={() => onSelectTool('wall')}
      />
      <ToolIconButton
        icon={<Building2 className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.obstacle}
        shortcut="B"
        active={toolMode === 'building'}
        onClick={() => onSelectTool('building')}
      />
      <ToolIconButton
        icon={<Trees className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.tree}
        shortcut="T"
        active={toolMode === 'tree'}
        onClick={() => onSelectTool('tree')}
      />
      <ToolIconButton
        icon={<CircleDot className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.pole}
        shortcut="O"
        active={toolMode === 'pole'}
        onClick={() => onSelectTool('pole')}
      />

      <div className="w-5 h-px bg-[#E4E4E7] dark:bg-[#27272A] my-1" aria-hidden="true" />

      {/* Precision Measurement & Alignment */}
      <ToolIconButton
        icon={<Ruler className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.measure}
        shortcut="M"
        active={toolMode === 'calibrate'}
        onClick={() => onSelectTool('calibrate')}
      />
      <ToolIconButton
        icon={<RotateCw className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.angle}
        shortcut="R"
        active={toolMode === 'rotate_align'}
        onClick={() => onSelectTool('rotate_align')}
      />

      <div className="w-5 h-px bg-[#E4E4E7] dark:bg-[#27272A] my-1" aria-hidden="true" />

      {/* History & Clear */}
      <ToolIconButton
        icon={<Undo2 className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.undo}
        shortcut="Ctrl+Z"
        disabled={!canUndo}
        onClick={onUndo}
      />
      <ToolIconButton
        icon={<Redo2 className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.redo}
        shortcut="Ctrl+Y"
        disabled={!canRedo}
        onClick={onRedo}
      />
      <ToolIconButton
        icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
        label={t.toolbar.clearRoute}
        disabled={!hasRoute}
        danger
        onClick={onClearRoute}
      />
    </aside>
  );
};

interface FloatingZoomControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
}

export const FloatingZoomControls: React.FC<FloatingZoomControlsProps> = ({
  onZoomIn,
  onZoomOut,
  onFitView,
}) => {
  const { t } = useAppStore();
  return (
    <div className="pointer-events-auto absolute right-3 bottom-3 z-20 inline-flex items-center gap-0.5 p-1 rounded-md bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 backdrop-blur-xs border border-[#E4E4E7] dark:border-[#27272A] shadow-sm">
      <button
        type="button"
        onClick={onZoomOut}
        title={t.toolbar.zoomOut}
        aria-label={t.toolbar.zoomOut}
        className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/75 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onFitView}
        title={t.toolbar.fitView}
        aria-label={t.toolbar.fitView}
        className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/75 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onZoomIn}
        title={t.toolbar.zoomIn}
        aria-label={t.toolbar.zoomIn}
        className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/75 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
