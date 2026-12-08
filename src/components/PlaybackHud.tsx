import React from 'react';
import { Play, Pause, SkipBack, AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { ObstacleCollision, SimulationResult, VehicleSpecs } from '../types/kiseki';

interface PlaybackHudProps {
  specs: VehicleSpecs;
  simulation: SimulationResult;
  collisions: ObstacleCollision[];
  isPlaying: boolean;
  onTogglePlay: () => void;
  currentFrameIndex: number;
  onChangeFrameIndex: (idx: number) => void;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
}

export const PlaybackHud: React.FC<PlaybackHudProps> = ({
  specs,
  simulation,
  collisions,
  isPlaying,
  onTogglePlay,
  currentFrameIndex,
  onChangeFrameIndex,
  playbackSpeed,
  onChangePlaybackSpeed,
}) => {
  const activeFrame =
    simulation.frames[
      Math.max(0, Math.min(simulation.frames.length - 1, currentFrameIndex))
    ] || null;
  const hasKinematicWarnings = simulation.violations.length > 0;
  const distinctCollidedObstacles = new Set(collisions.map((c) => c.obstacleId)).size;
  const hasCollisions = distinctCollidedObstacles > 0;

  return (
    <div className="shrink-0 bg-white border-t border-slate-200 px-4 py-2 flex flex-wrap items-center justify-between gap-4 z-10">
      {/* Playback Controls */}
      <div className="flex items-center gap-2 flex-1 min-w-[260px]">
        <button
          type="button"
          aria-label="Quay về đầu lộ trình"
          onClick={() => onChangeFrameIndex(0)}
          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
        >
          <SkipBack className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label={isPlaying ? 'Tạm dừng mô phỏng' : 'Chạy mô phỏng'}
          onClick={onTogglePlay}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{isPlaying ? 'Tạm dừng' : 'Chạy'}</span>
        </button>

        <input
          type="range"
          aria-label="Thanh tiến trình mô phỏng quỹ đạo"
          min={0}
          max={Math.max(0, simulation.frames.length - 1)}
          value={Math.min(currentFrameIndex, Math.max(0, simulation.frames.length - 1))}
          onChange={(e) => onChangeFrameIndex(Number(e.target.value))}
          className="flex-1 accent-sky-600 cursor-pointer"
        />

        <select
          aria-label="Tốc độ mô phỏng"
          value={playbackSpeed}
          onChange={(e) => onChangePlaybackSpeed(Number(e.target.value))}
          className="text-xs font-mono border border-slate-200 rounded px-1.5 py-1 bg-slate-50 text-slate-700 cursor-pointer"
        >
          <option value={0.5}>0.5x</option>
          <option value={1}>1x</option>
          <option value={2}>2x</option>
        </select>
      </div>

      {/* Live Telemetry & Warning Readout */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
        <div className="font-mono tabular-nums whitespace-nowrap">
          <span className="text-slate-500 mr-1">距離:</span>
          <span>
            {activeFrame ? (activeFrame.distanceMm / 1000).toFixed(1) : '0.0'}m /{' '}
            {(simulation.totalDistanceMm / 1000).toFixed(1)}m
          </span>
        </div>

        {specs.vehicleType === 'tractor-trailer' && (
          <div className="font-mono tabular-nums whitespace-nowrap">
            <span className="text-slate-500 mr-1">連結角:</span>
            <span
              className={
                activeFrame && activeFrame.jackknifeViolation
                  ? 'text-red-600 font-semibold'
                  : ''
              }
            >
              {activeFrame ? Math.abs(activeFrame.articulationAngleDeg).toFixed(1) : '0.0'}°
            </span>
          </div>
        )}

        <div className="font-mono tabular-nums whitespace-nowrap">
          <span className="text-slate-500 mr-1">最小R:</span>
          <span
            className={
              Number.isFinite(simulation.minEncounteredTurnRadiusMm) &&
              simulation.minEncounteredTurnRadiusMm < specs.minTurnRadius
                ? 'text-red-600 font-semibold'
                : ''
            }
          >
            {Number.isFinite(simulation.minEncounteredTurnRadiusMm)
              ? `${Math.round(simulation.minEncounteredTurnRadiusMm).toLocaleString()}mm`
              : '∞'}
          </span>
        </div>

        {hasCollisions && (
          <div
            data-testid="collision-status"
            className="inline-flex items-center gap-1.5 font-semibold text-red-600 whitespace-nowrap"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Va chạm {distinctCollidedObstacles} vật cản</span>
          </div>
        )}

        <div
          data-testid="kinematic-status"
          className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${
            hasKinematicWarnings ? 'text-red-600' : 'text-emerald-700'
          }`}
        >
          {hasKinematicWarnings ? (
            <>
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Cảnh báo góc cua ({simulation.violations.length})</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Đạt chuẩn / 異常なし</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
