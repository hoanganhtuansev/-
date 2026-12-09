import React from 'react';
import {
  Sparkles,
  Loader2,
  Spline,
  Play,
  Check,
  X,
  ArrowLeftRight,
  Plus,
  Copy,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { BarrierStyle, Point2D, SiteObstacle, Waypoint } from '../types/kiseki';
import type { AiRouteMode } from '../utils/aiRoute';
import {
  BARRIER_STYLE_PRESETS,
  duplicateObstacleWithOffset,
  getPolylineAngleDeg,
  getPolylineLengthMm,
  inferBarrierStyle,
  rotatePolylineAroundCentroid,
  scalePolylineToLength,
} from '../core';
import type { ToolMode } from './KisekiCanvas';

export interface AiRouteSummaryBanner {
  summary: string;
  maneuverType: string;
  waypointCount: number;
}

interface ContextualSubBarProps {
  toolMode: ToolMode;
  onChangeToolMode: (mode: ToolMode) => void;
  // Route drawing
  waypoints: Waypoint[];
  onChangeWaypoints: (next: Waypoint[], recordHistory?: boolean) => void;
  drawReverseMode: boolean;
  onChangeDrawReverseMode: (rev: boolean) => void;
  autoSwitchGear: boolean;
  onChangeAutoSwitchGear: (auto: boolean) => void;
  onClearRouteAll: () => void;
  // AI Route
  activeSiteSourceLabel: string;
  aiRouteMode: AiRouteMode;
  onChangeAiRouteMode: (mode: AiRouteMode) => void;
  aiRouteInstruction: string;
  onChangeAiRouteInstruction: (val: string) => void;
  isGeneratingAiRoute: boolean;
  onGenerateAiRoute: (overrideMode?: AiRouteMode) => void;
  aiRouteError: string | null;
  onClearAiRouteError: () => void;
  aiRouteResult: AiRouteSummaryBanner | null;
  onClearAiRouteResult: () => void;
  onTogglePlay: () => void;
  hasUnflippedSharpCusp: boolean;
  onFixSharpCuspToReverse: () => void;
  // Curb / Barrier / Obstacle drafting
  activeBarrierStyle: BarrierStyle;
  onChangeActiveBarrierStyle: (style: BarrierStyle) => void;
  draftWallPoints: Point2D[];
  onAddDraftWallSegment: (lenM: number, angleDeg: number) => void;
  onCommitDraftWall: () => void;
  onResetDraftWall: () => void;
  quickSegLenM: string;
  onChangeQuickSegLenM: (val: string) => void;
  quickSegAngleDeg: string;
  onChangeQuickSegAngleDeg: (val: string) => void;
  // Calibration & Angle alignment
  calibPoints: Point2D[];
  onClearCalibPoints: () => void;
  calibInputVal: string;
  onChangeCalibInputVal: (val: string) => void;
  calibUnit: 'm' | 'mm';
  onChangeCalibUnit: (unit: 'm' | 'mm') => void;
  onApplyCalibration: () => void;
  calibNotice: string | null;
  onFitToView: () => void;
  hasScalableDrawing: boolean;
  activeDrawingAngleDeg: number;
  onRotateActiveDrawingDeg?: (deg: number, mode?: 'delta' | 'absolute') => void;
  calibAngleDeg: string;
  onChangeCalibAngleDeg: (val: string) => void;
  onApplyAngleAlign: (targetDeg: number) => void;
  // Selected entities (select mode)
  selectedWp: Waypoint | null;
  onSelectWaypointId: (id: string | null) => void;
  selectedObs: SiteObstacle | null;
  obstacles: SiteObstacle[];
  onChangeObstacles?: (next: SiteObstacle[], recordHistory?: boolean) => void;
  onSelectObstacleId: (id: string | null) => void;
}

const surfacePill =
  'pointer-events-auto max-w-[calc(100%-64px)] rounded-lg bg-[#F4F5F7]/96 dark:bg-[#18181B]/96 backdrop-blur-xs border border-[#E4E4E7] dark:border-[#27272A] shadow-md px-2 py-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-800 dark:text-zinc-200';

const ghostBtn =
  'px-2 py-0.5 rounded text-[11px] font-medium text-zinc-700 dark:text-zinc-300 border border-[#E4E4E7] dark:border-[#2E2E33] bg-white dark:bg-[#1F1F23] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap';

const primaryBtn =
  'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap';

const monoInput =
  'px-1.5 py-0.5 rounded border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#111113] text-zinc-900 dark:text-zinc-100 font-mono tabular-nums text-right text-[11px] focus:outline-none focus:border-[#2563EB]';

export const ContextualSubBar: React.FC<ContextualSubBarProps> = ({
  toolMode,
  onChangeToolMode,
  waypoints,
  onChangeWaypoints,
  drawReverseMode,
  onChangeDrawReverseMode,
  autoSwitchGear,
  onChangeAutoSwitchGear,
  onClearRouteAll,
  activeSiteSourceLabel,
  aiRouteMode,
  onChangeAiRouteMode,
  aiRouteInstruction,
  onChangeAiRouteInstruction,
  isGeneratingAiRoute,
  onGenerateAiRoute,
  aiRouteError,
  onClearAiRouteError,
  aiRouteResult,
  onClearAiRouteResult,
  onTogglePlay,
  hasUnflippedSharpCusp,
  onFixSharpCuspToReverse,
  activeBarrierStyle,
  onChangeActiveBarrierStyle,
  draftWallPoints,
  onAddDraftWallSegment,
  onCommitDraftWall,
  onResetDraftWall,
  quickSegLenM,
  onChangeQuickSegLenM,
  quickSegAngleDeg,
  onChangeQuickSegAngleDeg,
  calibPoints,
  onClearCalibPoints,
  calibInputVal,
  onChangeCalibInputVal,
  calibUnit,
  onChangeCalibUnit,
  onApplyCalibration,
  calibNotice,
  onFitToView,
  hasScalableDrawing,
  activeDrawingAngleDeg,
  onRotateActiveDrawingDeg,
  calibAngleDeg,
  onChangeCalibAngleDeg,
  onApplyAngleAlign,
  selectedWp,
  onSelectWaypointId,
  selectedObs,
  obstacles,
  onChangeObstacles,
  onSelectObstacleId,
}) => {
  const { t } = useAppStore();

  const measuredMm =
    calibPoints.length === 2
      ? Math.hypot(calibPoints[1].x - calibPoints[0].x, calibPoints[1].y - calibPoints[0].y)
      : 0;

  return (
    <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 w-full px-14">
      {/* 1. Draw / Freehand Contextual Pill */}
      {(toolMode === 'draw' || toolMode === 'freehand') && (
        <div className={surfacePill}>
          <span className="text-zinc-600 dark:text-zinc-400 font-medium">
            {toolMode === 'freehand'
              ? waypoints.length >= 2
                ? t.subbar.freehandPromptAppend
                : t.subbar.freehandPromptEmpty
              : t.subbar.pointsCount(waypoints.length)}
          </span>

          <div className="inline-flex items-center p-0.5 rounded bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A]">
            <button
              type="button"
              onClick={() => onChangeDrawReverseMode(false)}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                !drawReverseMode
                  ? 'bg-[#2563EB] text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              {t.subbar.forward}
            </button>
            <button
              type="button"
              onClick={() => onChangeDrawReverseMode(true)}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                drawReverseMode
                  ? 'bg-[#2563EB] text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              {t.subbar.reverse}
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSwitchGear}
              onChange={(e) => onChangeAutoSwitchGear(e.target.checked)}
              className="accent-[#2563EB] rounded"
            />
            <span>{t.subbar.autoSteer}</span>
          </label>

          <button
            type="button"
            disabled={isGeneratingAiRoute}
            onClick={() => {
              const targetMode: AiRouteMode =
                waypoints.length >= 2 ? 'optimize-freehand' : 'auto';
              onChangeAiRouteMode(targetMode);
              onGenerateAiRoute(targetMode);
            }}
            className={`${ghostBtn} inline-flex items-center gap-1.5`}
          >
            {isGeneratingAiRoute ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
            )}
            <span>
              {isGeneratingAiRoute
                ? t.subbar.aiOptimizing
                : waypoints.length >= 2
                  ? t.subbar.aiOptimizeStroke
                  : t.subbar.aiGenerateFromCad}
            </span>
          </button>

          <button
            type="button"
            onClick={onClearRouteAll}
            className="px-2 py-1 rounded text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
          >
            {t.subbar.clear}
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('select')}
            className={primaryBtn}
          >
            {t.subbar.finish}
          </button>
        </div>
      )}

      {/* 2. AI Optimal Route Contextual Pill */}
      {toolMode === 'ai_route' && (
        <div className={`${surfacePill} flex-col items-stretch gap-2`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>{t.subbar.aiRouteTitle}</span>
            </span>
            <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate max-w-[220px]">
              {t.subbar.aiSourcePrefix}: {activeSiteSourceLabel}
            </span>

            <div className="inline-flex items-center p-0.5 rounded bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A]">
              {(
                [
                  { id: 'auto', label: t.subbar.aiModeAuto },
                  { id: 'optimize-freehand', label: t.subbar.aiModeOptimize },
                  { id: 'reverse-in', label: t.subbar.aiModeReverseIn },
                  { id: 'forward-only', label: t.subbar.aiModeForwardOnly },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeAiRouteMode(item.id)}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    aiRouteMode === item.id
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={aiRouteInstruction}
              onChange={(e) => onChangeAiRouteInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isGeneratingAiRoute) {
                  onGenerateAiRoute();
                }
              }}
              placeholder={t.subbar.aiPromptPlaceholder}
              aria-label={t.subbar.aiPromptPlaceholder}
              className="flex-1 min-w-[220px] px-2.5 py-1 rounded border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#111113] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="button"
              onClick={() => onChangeToolMode('freehand')}
              className={`${ghostBtn} inline-flex items-center gap-1`}
            >
              <Spline className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.subbar.aiDrawHint}</span>
            </button>
            <button
              type="button"
              disabled={isGeneratingAiRoute}
              onClick={() => onGenerateAiRoute()}
              className={primaryBtn}
            >
              {isGeneratingAiRoute ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isGeneratingAiRoute ? t.subbar.aiAnalyzing : t.subbar.aiGenerateBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeToolMode('select')}
              className="px-2 py-1 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              {t.subbar.close}
            </button>
          </div>
        </div>
      )}

      {/* AI Error Banner */}
      {aiRouteError && (
        <div className="pointer-events-auto max-w-[calc(100%-64px)] rounded-lg bg-red-50 dark:bg-red-950/90 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200 px-3 py-1.5 shadow-md flex items-center gap-2 text-xs">
          <span className="font-medium flex-1">{aiRouteError}</span>
          <button
            type="button"
            onClick={onClearAiRouteError}
            aria-label={t.subbar.close}
            className="p-0.5 hover:bg-red-500/15 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* AI Result Banner */}
      {aiRouteResult && !aiRouteError && (
        <div className={surfacePill}>
          <Sparkles className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
          <span className="font-mono text-[11px] font-semibold text-[#2563EB] whitespace-nowrap">
            {t.subbar.pointsCount(aiRouteResult.waypointCount)}
          </span>
          <span className="text-zinc-400 dark:text-zinc-600" aria-hidden="true">·</span>
          <span className="flex-1 min-w-[160px] text-zinc-700 dark:text-zinc-300">
            {aiRouteResult.summary}
          </span>
          <button type="button" onClick={onTogglePlay} className={primaryBtn}>
            <Play className="w-3 h-3" aria-hidden="true" />
            <span>{t.subbar.aiRunSim}</span>
          </button>
          <button
            type="button"
            onClick={onClearAiRouteResult}
            aria-label={t.subbar.close}
            className="p-0.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sharp Turnback Cusp Warning */}
      {hasUnflippedSharpCusp && (
        <div className={surfacePill}>
          <span className="text-amber-700 dark:text-amber-400 font-medium">
            {t.subbar.sharpCuspAlert}
          </span>
          <button type="button" onClick={onFixSharpCuspToReverse} className={primaryBtn}>
            {t.subbar.convertToReverse}
          </button>
        </div>
      )}

      {/* 3. Obstacle / Curb / Guardrail Contextual Pill */}
      {(toolMode === 'wall' || toolMode === 'building' || toolMode === 'tree' || toolMode === 'pole') && (
        <div className={surfacePill}>
          {toolMode === 'wall' && (
            <>
              <div className="inline-flex items-center p-0.5 rounded bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A]">
                {(
                  [
                    { id: 'curb', label: t.subbar.curbStyle },
                    { id: 'guardrail', label: t.subbar.guardrailStyle },
                    { id: 'wall', label: t.subbar.wallStyle },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeActiveBarrierStyle(item.id)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeBarrierStyle === item.id
                        ? 'bg-[#2563EB] text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="text-zinc-600 dark:text-zinc-400">
                {t.subbar.curbHint(draftWallPoints.length)}
              </span>

              {draftWallPoints.length >= 1 && (
                <div className="inline-flex items-center gap-1.5 pl-2 border-l border-[#E4E4E7] dark:border-[#27272A]">
                  <input
                    type="number"
                    step="0.5"
                    min="0.2"
                    value={quickSegLenM}
                    onChange={(e) => onChangeQuickSegLenM(e.target.value)}
                    aria-label={t.subbar.lengthM}
                    className={`${monoInput} w-14`}
                  />
                  <span className="text-zinc-500 font-mono text-[11px]">m</span>
                  <input
                    type="number"
                    step="15"
                    value={quickSegAngleDeg}
                    onChange={(e) => onChangeQuickSegAngleDeg(e.target.value)}
                    aria-label={t.subbar.angleDeg}
                    className={`${monoInput} w-14`}
                  />
                  <span className="text-zinc-500 font-mono text-[11px]">°</span>
                  <button
                    type="button"
                    onClick={() =>
                      onAddDraftWallSegment(Number(quickSegLenM), Number(quickSegAngleDeg) || 0)
                    }
                    className={ghostBtn}
                  >
                    + {t.subbar.addSegment}
                  </button>
                </div>
              )}

              {draftWallPoints.length >= 2 && (
                <button type="button" onClick={onCommitDraftWall} className={primaryBtn}>
                  <Check className="w-3.5 h-3.5" />
                  <span>{t.subbar.commit}</span>
                </button>
              )}
            </>
          )}

          {toolMode === 'building' && (
            <span className="text-zinc-600 dark:text-zinc-400">{t.subbar.buildingHint}</span>
          )}
          {toolMode === 'tree' && (
            <span className="text-zinc-600 dark:text-zinc-400">{t.subbar.treeHint}</span>
          )}
          {toolMode === 'pole' && (
            <span className="text-zinc-600 dark:text-zinc-400">{t.subbar.poleHint}</span>
          )}

          <button
            type="button"
            onClick={() => {
              onResetDraftWall();
              onChangeToolMode('select');
            }}
            className={ghostBtn}
          >
            {t.subbar.finish}
          </button>
        </div>
      )}

      {/* 4. Two-Point Scale Calibration Pill */}
      {toolMode === 'calibrate' && (
        <div className={surfacePill}>
          {calibPoints.length < 2 ? (
            <span className="text-zinc-700 dark:text-zinc-300 font-medium">
              {t.subbar.calibrateHint(calibPoints.length)}
            </span>
          ) : (
            <>
              <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                {t.subbar.measured}: {(measuredMm / 1000).toFixed(2)}m
              </span>
              <label htmlFor="calib-val-input" className="text-zinc-700 dark:text-zinc-300 font-medium">
                {t.subbar.actual}:
              </label>
              <input
                id="calib-val-input"
                type="number"
                step="any"
                min="0.01"
                autoFocus
                value={calibInputVal}
                onChange={(e) => onChangeCalibInputVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onApplyCalibration();
                }}
                className={`${monoInput} w-20`}
              />
              <div className="inline-flex p-0.5 rounded bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A]">
                <button
                  type="button"
                  onClick={() => onChangeCalibUnit('m')}
                  className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded cursor-pointer ${
                    calibUnit === 'm'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  m
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCalibUnit('mm')}
                  className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded cursor-pointer ${
                    calibUnit === 'mm'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  mm
                </button>
              </div>
              <button type="button" onClick={onApplyCalibration} className={primaryBtn}>
                {t.subbar.applyScale}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              onClearCalibPoints();
              onChangeToolMode('select');
            }}
            className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          >
            {t.subbar.cancel}
          </button>
        </div>
      )}

      {/* Calibration Confirmation Notice */}
      {calibNotice && toolMode !== 'calibrate' && (
        <div className={surfacePill}>
          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span className="font-mono text-[11px] tabular-nums">{calibNotice}</span>
          <button type="button" onClick={onFitToView} className={ghostBtn}>
            {t.toolbar.fitView}
          </button>
        </div>
      )}

      {/* 5. Drawing Angle Alignment Pill */}
      {toolMode === 'rotate_align' && (
        <div className={surfacePill}>
          {!hasScalableDrawing ? (
            <span className="text-zinc-500 dark:text-zinc-400">{t.subbar.noDrawingAngle}</span>
          ) : (
            <>
              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                {t.subbar.drawingAngle}:
              </span>
              {[-90, -1, 1, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onRotateActiveDrawingDeg?.(d, 'delta')}
                  className={`${ghostBtn} font-mono`}
                >
                  {d > 0 ? `+${d}°` : `${d}°`}
                </button>
              ))}
              <input
                type="number"
                step="0.5"
                aria-label={t.subbar.drawingAngle}
                value={Number(activeDrawingAngleDeg.toFixed(1))}
                onChange={(e) => onRotateActiveDrawingDeg?.(Number(e.target.value) || 0, 'absolute')}
                className={`${monoInput} w-16`}
              />
              <span className="font-mono text-zinc-500">°</span>
              <button
                type="button"
                onClick={() => onRotateActiveDrawingDeg?.(0, 'absolute')}
                className={ghostBtn}
              >
                {t.subbar.resetAngle}
              </button>

              <span className="text-zinc-400 dark:text-zinc-600">|</span>

              {calibPoints.length < 2 ? (
                <span className="text-zinc-500 dark:text-zinc-400">
                  {t.subbar.alignTwoPoints(calibPoints.length)}
                </span>
              ) : (
                <>
                  <span className="text-zinc-600 dark:text-zinc-400">{t.subbar.alignEdgeTo}:</span>
                  <input
                    type="number"
                    step="1"
                    value={calibAngleDeg}
                    onChange={(e) => onChangeCalibAngleDeg(e.target.value)}
                    className={`${monoInput} w-14`}
                  />
                  <button type="button" onClick={() => onApplyAngleAlign(0)} className={ghostBtn}>
                    {t.subbar.horiz0}
                  </button>
                  <button type="button" onClick={() => onApplyAngleAlign(90)} className={ghostBtn}>
                    {t.subbar.vert90}
                  </button>
                  <button
                    type="button"
                    onClick={() => onApplyAngleAlign(Number(calibAngleDeg) || 0)}
                    className={primaryBtn}
                  >
                    {t.subbar.applyAngle}
                  </button>
                </>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => {
              onClearCalibPoints();
              onChangeToolMode('select');
            }}
            className={ghostBtn}
          >
            {t.subbar.finish}
          </button>
        </div>
      )}

      {/* 6. Selected Waypoint Quick Inspector */}
      {selectedWp && toolMode === 'select' && (
        <div className={surfacePill}>
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            P{waypoints.findIndex((w) => w.id === selectedWp.id) + 1}
          </span>
          <button
            type="button"
            onClick={() =>
              onChangeWaypoints(
                waypoints.map((w) => (w.id === selectedWp.id ? { ...w, reverse: !w.reverse } : w))
              )
            }
            className={`${ghostBtn} inline-flex items-center gap-1`}
          >
            <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
            <span>{selectedWp.reverse ? t.subbar.reverse : t.subbar.forward}</span>
          </button>
          {(() => {
            const idx = waypoints.findIndex((w) => w.id === selectedWp.id);
            if (idx <= 0 || idx >= waypoints.length - 1) return null;
            return (
              <button
                type="button"
                onClick={() =>
                  onChangeWaypoints(
                    waypoints.map((w, i) => (i > idx ? { ...w, reverse: true } : w))
                  )
                }
                className={ghostBtn}
              >
                {t.subbar.reverseAfterPoint(idx + 1)}
              </button>
            );
          })()}
          <button
            type="button"
            onClick={() => {
              const idx = waypoints.findIndex((w) => w.id === selectedWp.id);
              const nextWp: Waypoint = {
                id: `wp-${Date.now()}`,
                x: selectedWp.x + 2500,
                y: selectedWp.y + 1500,
                reverse: selectedWp.reverse,
              };
              const copy = [...waypoints];
              copy.splice(idx + 1, 0, nextWp);
              onChangeWaypoints(copy);
              onSelectWaypointId(nextWp.id);
            }}
            title={t.subbar.insertPoint}
            aria-label={t.subbar.insertPoint}
            className="p-1 text-zinc-600 dark:text-zinc-400 hover:text-[#2563EB] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={waypoints.length <= 2}
            onClick={() => {
              onChangeWaypoints(waypoints.filter((w) => w.id !== selectedWp.id));
              onSelectWaypointId(null);
            }}
            title={t.subbar.deletePoint}
            aria-label={t.subbar.deletePoint}
            className="p-1 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 7. Selected Obstacle Quick Inspector */}
      {selectedObs && !selectedWp && toolMode === 'select' && onChangeObstacles && (
        <div className={surfacePill}>
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{selectedObs.label}</span>

          {selectedObs.kind === 'wall' && selectedObs.points && selectedObs.points.length >= 2 && (
            <>
              <select
                aria-label={t.toolbar.curb}
                value={inferBarrierStyle(selectedObs)}
                onChange={(e) => {
                  const nextStyle = e.target.value as BarrierStyle;
                  const preset = BARRIER_STYLE_PRESETS[nextStyle];
                  onChangeObstacles(
                    obstacles.map((o) =>
                      o.id === selectedObs.id
                        ? {
                            ...o,
                            barrierStyle: nextStyle,
                            thicknessMm: preset.defaultThicknessMm,
                            heightMm: preset.defaultHeightMm,
                          }
                        : o
                    )
                  );
                }}
                className="px-1.5 py-0.5 rounded border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#111113] text-xs"
              >
                <option value="curb">{t.subbar.curbStyle}</option>
                <option value="guardrail">{t.subbar.guardrailStyle}</option>
                <option value="wall">{t.subbar.wallStyle}</option>
              </select>

              <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
                <span>{t.subbar.lengthM}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.3"
                  value={Number((getPolylineLengthMm(selectedObs.points) / 1000).toFixed(2))}
                  onChange={(e) => {
                    const targetM = Number(e.target.value);
                    if (targetM >= 0.2 && selectedObs.points) {
                      const scaled = scalePolylineToLength(selectedObs.points, targetM * 1000);
                      onChangeObstacles(
                        obstacles.map((o) =>
                          o.id === selectedObs.id ? { ...o, points: scaled } : o
                        )
                      );
                    }
                  }}
                  className={`${monoInput} w-14`}
                />
                <span className="font-mono text-[10px]">m</span>
              </label>

              <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
                <span>{t.subbar.thicknessMm}</span>
                <input
                  type="number"
                  step="20"
                  min="60"
                  value={selectedObs.thicknessMm ?? 200}
                  onChange={(e) => {
                    const mm = Number(e.target.value);
                    if (mm >= 50) {
                      onChangeObstacles(
                        obstacles.map((o) =>
                          o.id === selectedObs.id ? { ...o, thicknessMm: Math.round(mm) } : o
                        )
                      );
                    }
                  }}
                  className={`${monoInput} w-14`}
                />
                <span className="font-mono text-[10px]">mm</span>
              </label>

              <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
                <span>{t.subbar.angleDeg}</span>
                <input
                  type="number"
                  step="5"
                  value={Math.round(getPolylineAngleDeg(selectedObs.points))}
                  onChange={(e) => {
                    const targetDeg = Number(e.target.value);
                    if (!Number.isNaN(targetDeg) && selectedObs.points) {
                      const curDeg = getPolylineAngleDeg(selectedObs.points);
                      const deltaRad = ((targetDeg - curDeg) * Math.PI) / 180;
                      const rotated = rotatePolylineAroundCentroid(selectedObs.points, deltaRad);
                      onChangeObstacles(
                        obstacles.map((o) =>
                          o.id === selectedObs.id ? { ...o, points: rotated } : o
                        )
                      );
                    }
                  }}
                  className={`${monoInput} w-14`}
                />
                <span className="font-mono text-[10px]">°</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  if (!selectedObs.points) return;
                  const rotated = rotatePolylineAroundCentroid(selectedObs.points, Math.PI / 2);
                  onChangeObstacles(
                    obstacles.map((o) =>
                      o.id === selectedObs.id ? { ...o, points: rotated } : o
                    )
                  );
                }}
                className={`${ghostBtn} font-mono`}
              >
                +90°
              </button>
            </>
          )}

          <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
            <span>{t.subbar.heightM}</span>
            <input
              type="number"
              step="0.1"
              min="0.1"
              max="40"
              value={Number((selectedObs.heightMm / 1000).toFixed(2))}
              onChange={(e) => {
                const m = Number(e.target.value);
                if (m > 0) {
                  onChangeObstacles(
                    obstacles.map((o) =>
                      o.id === selectedObs.id ? { ...o, heightMm: Math.round(m * 1000) } : o
                    )
                  );
                }
              }}
              className={`${monoInput} w-14`}
            />
            <span className="font-mono text-[10px]">m</span>
          </label>

          {selectedObs.kind === 'building' && (
            <>
              <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
                <span>{t.subbar.widthM}</span>
                <input
                  type="number"
                  step="0.2"
                  min="0.5"
                  value={Number(((selectedObs.widthMm ?? 3000) / 1000).toFixed(1))}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    if (m > 0) {
                      onChangeObstacles(
                        obstacles.map((o) =>
                          o.id === selectedObs.id ? { ...o, widthMm: Math.round(m * 1000) } : o
                        )
                      );
                    }
                  }}
                  className={`${monoInput} w-14`}
                />
              </label>
              <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
                <span>{t.subbar.depthM}</span>
                <input
                  type="number"
                  step="0.2"
                  min="0.5"
                  value={Number(((selectedObs.depthMm ?? 2500) / 1000).toFixed(1))}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    if (m > 0) {
                      onChangeObstacles(
                        obstacles.map((o) =>
                          o.id === selectedObs.id ? { ...o, depthMm: Math.round(m * 1000) } : o
                        )
                      );
                    }
                  }}
                  className={`${monoInput} w-14`}
                />
              </label>
            </>
          )}

          {(selectedObs.kind === 'tree' || selectedObs.kind === 'pole') && (
            <label className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400">
              <span>{t.subbar.diameterM}</span>
              <input
                type="number"
                step="0.2"
                min="0.2"
                value={Number((((selectedObs.radiusMm ?? 1000) * 2) / 1000).toFixed(2))}
                onChange={(e) => {
                  const diam = Number(e.target.value);
                  if (diam > 0) {
                    onChangeObstacles(
                      obstacles.map((o) =>
                        o.id === selectedObs.id
                          ? { ...o, radiusMm: Math.round((diam * 1000) / 2) }
                          : o
                      )
                    );
                  }
                }}
                className={`${monoInput} w-14`}
              />
            </label>
          )}

          <button
            type="button"
            title={t.subbar.duplicateObstacle}
            aria-label={t.subbar.duplicateObstacle}
            onClick={() => {
              const clone = duplicateObstacleWithOffset(selectedObs, 1500);
              onChangeObstacles([...obstacles, clone]);
              onSelectObstacleId(clone.id);
            }}
            className="p-1 text-zinc-600 dark:text-zinc-400 hover:text-[#2563EB] rounded cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={t.subbar.deleteObstacle}
            aria-label={t.subbar.deleteObstacle}
            onClick={() => {
              onChangeObstacles(obstacles.filter((o) => o.id !== selectedObs.id));
              onSelectObstacleId(null);
            }}
            className="p-1 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
