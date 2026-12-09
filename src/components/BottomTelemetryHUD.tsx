import React from 'react';
import {
  Play,
  Pause,
  SkipBack,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { useAppStore, usePlayback } from '../store/useAppStore';

export const BottomTelemetryHUD: React.FC = () => {
  const { t, specs, simulation, collisions } = useAppStore();
  const {
    isPlaying,
    togglePlay,
    currentFrameIndex,
    setCurrentFrameIndex,
    setIsPlaying,
    playbackSpeed,
    setPlaybackSpeed,
  } = usePlayback();

  const activeFrame =
    simulation.frames[
      Math.max(0, Math.min(simulation.frames.length - 1, currentFrameIndex))
    ] || null;
  const hasKinematicWarnings = simulation.violations.length > 0;
  const distinctCollidedObstacles = new Set(collisions.map((c) => c.obstacleId)).size;
  const hasCollisions = distinctCollidedObstacles > 0;
  const maxFrame = Math.max(0, simulation.frames.length - 1);

  return (
    <footer className="h-10 shrink-0 bg-[#F4F5F7] dark:bg-[#18181B] border-t border-[#E4E4E7] dark:border-[#27272A] px-3 flex items-center justify-between gap-4 z-20 select-none">
      {/* Left: Playback Transport + Scrubber + Speed */}
      <div className="flex items-center gap-2 flex-1 min-w-[260px] max-w-[540px]">
        <button
          type="button"
          aria-label={t.hud.resetStart}
          title={t.hud.resetStart}
          onClick={() => {
            setIsPlaying(false);
            setCurrentFrameIndex(0);
          }}
          className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
        >
          <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label={isPlaying ? t.hud.pause : t.hud.play}
          onClick={togglePlay}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          {isPlaying ? (
            <Pause className="w-3 h-3" aria-hidden="true" />
          ) : (
            <Play className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{isPlaying ? t.hud.pause : t.hud.play}</span>
        </button>

        <input
          type="range"
          aria-label={t.hud.scrubberLabel}
          min={0}
          max={maxFrame}
          value={Math.min(currentFrameIndex, maxFrame)}
          onChange={(e) => {
            setIsPlaying(false);
            setCurrentFrameIndex(Number(e.target.value));
          }}
          className="flex-1 h-1.5 accent-[#2563EB] cursor-pointer"
        />

        <div
          role="group"
          aria-label={t.hud.speedLabel}
          className="inline-flex items-center p-0.5 rounded bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A] shrink-0"
        >
          {[0.5, 1, 2].map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() => setPlaybackSpeed(spd)}
              className={`px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors cursor-pointer ${
                playbackSpeed === spd
                  ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 font-semibold'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {spd}x
            </button>
          ))}
        </div>
      </div>

      {/* Right: Crisp Monospace Telemetry & Compliance Status */}
      <div className="flex items-center gap-4 text-xs text-zinc-700 dark:text-zinc-300 overflow-x-auto">
        {activeFrame && (
          <span
            data-testid="gear-status"
            className={`font-mono text-[11px] font-semibold whitespace-nowrap ${
              activeFrame.reverse
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {activeFrame.reverse ? t.hud.gearReverse : t.hud.gearForward}
          </span>
        )}

        <div className="font-mono tabular-nums whitespace-nowrap flex items-center gap-1.5">
          <span className="text-zinc-500 dark:text-zinc-500 font-sans text-[11px]">
            {t.hud.distance}
          </span>
          <span className="text-zinc-900 dark:text-zinc-100">
            {activeFrame ? (activeFrame.distanceMm / 1000).toFixed(1) : '0.0'}
            <span className="text-zinc-400 dark:text-zinc-600 mx-0.5">/</span>
            {(simulation.totalDistanceMm / 1000).toFixed(1)}m
          </span>
        </div>

        <div className="font-mono tabular-nums whitespace-nowrap flex items-center gap-1.5">
          <span className="text-zinc-500 dark:text-zinc-500 font-sans text-[11px]">
            {specs.vehicleType === 'tractor-trailer' ? t.hud.articulation : t.hud.steeringAngle}
          </span>
          <span
            className={
              activeFrame && activeFrame.jackknifeViolation
                ? 'text-red-600 dark:text-red-400 font-semibold'
                : 'text-zinc-900 dark:text-zinc-100'
            }
          >
            {activeFrame
              ? specs.vehicleType === 'tractor-trailer'
                ? `${Math.abs(activeFrame.articulationAngleDeg).toFixed(1)}°`
                : `${Math.abs(activeFrame.steeringAngleDeg).toFixed(1)}°`
              : '0.0°'}
          </span>
        </div>

        <div className="font-mono tabular-nums whitespace-nowrap flex items-center gap-1.5">
          <span className="text-zinc-500 dark:text-zinc-500 font-sans text-[11px]">
            {t.hud.minRadius}
          </span>
          <span
            className={
              Number.isFinite(simulation.minEncounteredTurnRadiusMm) &&
              simulation.minEncounteredTurnRadiusMm < specs.minTurnRadius
                ? 'text-red-600 dark:text-red-400 font-semibold'
                : 'text-zinc-900 dark:text-zinc-100'
            }
          >
            {Number.isFinite(simulation.minEncounteredTurnRadiusMm)
              ? `${Math.round(simulation.minEncounteredTurnRadiusMm).toLocaleString()}mm`
              : '∞'}
          </span>
        </div>

        <div className="h-3.5 w-px bg-[#E4E4E7] dark:bg-[#27272A]" aria-hidden="true" />

        {hasCollisions && (
          <div
            data-testid="collision-status"
            className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400 whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.hud.collisionAlert(distinctCollidedObstacles)}</span>
          </div>
        )}

        <div
          data-testid="kinematic-status"
          className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${
            hasKinematicWarnings || hasCollisions
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {hasKinematicWarnings ? (
            <>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.hud.violationAlert(simulation.violations.length)}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.hud.compliant}</span>
            </>
          )}
        </div>
      </div>
    </footer>
  );
};
