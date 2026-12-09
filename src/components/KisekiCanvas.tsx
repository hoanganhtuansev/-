import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  DEFAULT_CARGO_SPEC,
  DEFAULT_CRANE_LIFT_CONFIG,
  DEFAULT_TERRAIN_SLOPE,
  inferVehicleBodyStyle,
  type BackgroundImageState,
  type BarrierStyle,
  type CadDrawingState,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type LayerVisibility,
  type ObstacleCollision,
  type Point2D,
  type SimulationFrame,
  type SimulationResult,
  type SiteObstacle,
  type TerrainSlopeConfig,
  type VehicleSpecs,
  type Waypoint,
} from '../types/kiseki';
import { computeCraneLiftMetrics } from '../core/cranePhysics';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from '../utils/demoScene';
import {
  assignAutoReverseCusps,
  resolveAutoGearForNextPoint,
  simplifyFreehandPath,
} from '../utils/kinematics';
import {
  BARRIER_STYLE_PRESETS,
  duplicateObstacleWithOffset,
  getPolylineAngleDeg,
  getPolylineCentroid,
  getPolylineLengthMm,
  inferBarrierStyle,
  rotatePolylineAroundCentroid,
  scalePolylineToLength,
  snapPointOrtho45,
} from '../utils/barrierGeometry';
import { getBgImageWorldCorners, type CalibrationMeasurement } from '../utils/calibration';
import {
  normalizedAiWaypointsToWorld,
  refineWaypointsForKinematics,
  renderSiteSnapshotForAi,
  summarizeSceneForAi,
  type AiRouteApiResponse,
  type AiRouteMode,
} from '../utils/aiRoute';
import { useAppStore } from '../store/useAppStore';
import { FloatingToolbar, FloatingZoomControls } from './FloatingToolbar';
import { ContextualSubBar } from './ContextualSubBar';

export type ToolMode =
  | 'select'
  | 'draw'
  | 'freehand'
  | 'ai_route'
  | 'wall'
  | 'building'
  | 'tree'
  | 'pole'
  | 'pan'
  | 'calibrate'
  | 'rotate_align';

export interface KisekiCanvasHandle {
  exportPng: () => void;
  fitToView: () => void;
}

interface KisekiCanvasProps {
  specs: VehicleSpecs;
  waypoints: Waypoint[];
  onChangeWaypoints: (next: Waypoint[], recordHistory?: boolean) => void;
  onClearRoute?: () => void;
  simulation: SimulationResult;
  layers: LayerVisibility;
  bgImage: BackgroundImageState | null;
  cadDrawing?: CadDrawingState | null;
  obstacles?: SiteObstacle[];
  onChangeObstacles?: (next: SiteObstacle[], recordHistory?: boolean) => void;
  selectedObstacleId?: string | null;
  onSelectObstacleId?: (id: string | null) => void;
  collisions?: ObstacleCollision[];
  onApplyTwoPointCalibration: (measurement: CalibrationMeasurement) => void;
  onRotateActiveDrawingDeg?: (deg: number, mode?: 'delta' | 'absolute') => void;
  activeDrawingAngleDeg?: number;
  hasScalableDrawing?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onBeginDragHistory?: () => void;
  onEndDragHistory?: () => void;
  toolMode: ToolMode;
  onChangeToolMode: (mode: ToolMode) => void;
  currentFrameIndex: number;
  cargo?: CargoPayloadSpec;
  craneLift?: CraneLiftConfig;
  terrainSlope?: TerrainSlopeConfig;
  ref?: React.Ref<KisekiCanvasHandle>;
}

interface ViewTransform {
  centerX: number; // world mm at canvas center
  centerY: number; // world mm at canvas center
  pxPerMm: number; // zoom factor
}

function drawPolylineWorld(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  toScreen: (p: Point2D) => Point2D,
  closed = false
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  const s0 = toScreen(pts[0]);
  ctx.moveTo(s0.x, s0.y);
  for (let i = 1; i < pts.length; i++) {
    const s = toScreen(pts[i]);
    ctx.lineTo(s.x, s.y);
  }
  if (closed) ctx.closePath();
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

function hitTestObstacle(world: Point2D, obs: SiteObstacle, hitPadMm: number): boolean {
  if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
    const halfT = (obs.thicknessMm ?? 280) / 2 + hitPadMm;
    for (let i = 1; i < obs.points.length; i++) {
      if (pointToSegmentDist(world, obs.points[i - 1], obs.points[i]) <= halfT) {
        return true;
      }
    }
    return false;
  }
  if (obs.kind === 'building' && obs.center) {
    const hw = (obs.widthMm ?? 3000) / 2 + hitPadMm;
    const hd = (obs.depthMm ?? 2500) / 2 + hitPadMm;
    const ang = -(obs.angleRad ?? 0);
    const dx = world.x - obs.center.x;
    const dy = world.y - obs.center.y;
    const lx = dx * Math.cos(ang) - dy * Math.sin(ang);
    const ly = dx * Math.sin(ang) + dy * Math.cos(ang);
    return Math.abs(lx) <= hw && Math.abs(ly) <= hd;
  }
  if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
    const r = (obs.radiusMm ?? (obs.kind === 'tree' ? 1400 : 250)) + hitPadMm;
    return Math.hypot(world.x - obs.center.x, world.y - obs.center.y) <= r;
  }
  return false;
}

function drawDetailedVehicle(
  ctx: CanvasRenderingContext2D,
  frame: SimulationFrame,
  specs: VehicleSpecs,
  toScreen: (p: Point2D) => Point2D,
  pxPerMm: number,
  mode: 'active' | 'start' | 'end' | 'ghost'
) {
  const isGhost = mode === 'ghost';
  const alpha = isGhost ? 0.35 : mode === 'start' || mode === 'end' ? 0.65 : 1.0;

  ctx.save();
  ctx.globalAlpha = alpha;

  const drawLocalRect = (
    origin: Point2D,
    angle: number,
    lxStart: number,
    lxEnd: number,
    lyHalf: number,
    fill: string,
    stroke: string,
    lineWidth = 1.5
  ) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const pt = (lx: number, ly: number): Point2D =>
      toScreen({
        x: origin.x + lx * cos - ly * sin,
        y: origin.y + lx * sin + ly * cos,
      });
    const c1 = pt(lxStart, -lyHalf);
    const c2 = pt(lxEnd, -lyHalf);
    const c3 = pt(lxEnd, lyHalf);
    const c4 = pt(lxStart, lyHalf);
    ctx.beginPath();
    ctx.moveTo(c1.x, c1.y);
    ctx.lineTo(c2.x, c2.y);
    ctx.lineTo(c3.x, c3.y);
    ctx.lineTo(c4.x, c4.y);
    ctx.closePath();
    if (fill !== 'none') {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  const bodyStyle = inferVehicleBodyStyle(specs);

  // Draw Trailer first (underneath fifth wheel)
  if (frame.trailerPoly && specs.vehicleType === 'tractor-trailer') {
    const L2 = specs.trailerLength;
    const W2 = specs.trailerWidth || specs.tractorWidth;
    const Lt = specs.kingpinToRear;
    const FOH2 = specs.trailerFrontOverhang;
    const ROH2 = Math.max(200, L2 - FOH2 - Lt);
    const isLowbed = bodyStyle === 'lowbed';

    const trailerFill =
      mode === 'active'
        ? frame.jackknifeViolation
          ? 'rgba(220, 38, 38, 0.22)'
          : isLowbed
          ? 'rgba(220, 38, 38, 0.14)'
          : 'rgba(14, 165, 233, 0.14)'
        : 'none';
    const trailerStroke =
      mode === 'active'
        ? frame.jackknifeViolation
          ? '#dc2626'
          : isLowbed
          ? '#b91c1c'
          : '#0369a1'
        : mode === 'start'
        ? '#059669'
        : mode === 'end'
        ? '#7c3aed'
        : '#64748b';

    if (!isGhost) {
      const axleCount = Math.max(1, Math.min(6, specs.trailerAxleCount || 2));
      const axleSpacing = 1250;
      const halfTrack = Math.max(400, (W2 - 300) / 2);
      const cos = Math.cos(frame.trailerAngle);
      const sin = Math.sin(frame.trailerAngle);
      for (let a = 0; a < axleCount; a++) {
        const offset = -Lt + (a - (axleCount - 1) / 2) * axleSpacing;
        for (const side of [-1, 1]) {
          const tireOrigin = {
            x: frame.kingpin.x + offset * cos - side * halfTrack * sin,
            y: frame.kingpin.y + offset * sin + side * halfTrack * cos,
          };
          drawLocalRect(tireOrigin, frame.trailerAngle, -460, 460, 155, '#1e293b', '#0f172a', 1);
        }
      }
    }

    drawLocalRect(
      frame.kingpin,
      frame.trailerAngle,
      -(Lt + ROH2),
      FOH2,
      W2 / 2,
      trailerFill,
      trailerStroke,
      mode === 'active' ? 2 : 1.25
    );

    if (mode === 'active' && pxPerMm > 0.014) {
      // Detailed top-down deck / container ribs
      if (isLowbed) {
        drawLocalRect(
          frame.kingpin,
          frame.trailerAngle,
          -1800,
          FOH2 - 120,
          W2 * 0.34,
          'rgba(220, 38, 38, 0.18)',
          '#b91c1c',
          1
        );
        drawLocalRect(
          frame.kingpin,
          frame.trailerAngle,
          -(Lt + ROH2) + 250,
          -2000,
          W2 * 0.43,
          'rgba(71, 85, 105, 0.14)',
          'rgba(71, 85, 105, 0.45)',
          0.9
        );
      } else {
        const ribs = 5;
        for (let r = 1; r < ribs; r++) {
          const rx = FOH2 - (r / ribs) * L2;
          const cos = Math.cos(frame.trailerAngle);
          const sin = Math.sin(frame.trailerAngle);
          const pA = toScreen({
            x: frame.kingpin.x + rx * cos - (W2 * 0.46) * sin,
            y: frame.kingpin.y + rx * sin + (W2 * 0.46) * cos,
          });
          const pB = toScreen({
            x: frame.kingpin.x + rx * cos + (W2 * 0.46) * sin,
            y: frame.kingpin.y + rx * sin - (W2 * 0.46) * cos,
          });
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.strokeStyle = 'rgba(3, 105, 161, 0.25)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      const cos = Math.cos(frame.trailerAngle);
      const sin = Math.sin(frame.trailerAngle);
      const pFront = toScreen({
        x: frame.kingpin.x + FOH2 * cos,
        y: frame.kingpin.y + FOH2 * sin,
      });
      const pRear = toScreen({
        x: frame.kingpin.x - (Lt + ROH2) * cos,
        y: frame.kingpin.y - (Lt + ROH2) * sin,
      });
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.moveTo(pFront.x, pFront.y);
      ctx.lineTo(pRear.x, pRear.y);
      ctx.strokeStyle = 'rgba(3, 105, 161, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Glowing rear reverse backup lights on trailer when reversing
    if (mode === 'active' && frame.reverse) {
      for (const side of [-1, 1]) {
        const lamp = {
          x: frame.kingpin.x - (Lt + ROH2) * Math.cos(frame.trailerAngle) - side * (W2 * 0.34) * Math.sin(frame.trailerAngle),
          y: frame.kingpin.y - (Lt + ROH2) * Math.sin(frame.trailerAngle) + side * (W2 * 0.34) * Math.cos(frame.trailerAngle),
        };
        const sp = toScreen(lamp);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, Math.max(3, 180 * pxPerMm), 0, Math.PI * 2);
        ctx.fillStyle = '#fff7ed';
        ctx.fill();
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  // Draw Tractor / Rigid Truck / Mobile Crane
  const L1 = specs.tractorWheelbase;
  const W1 = specs.tractorWidth;
  const FOH1 = specs.tractorFrontOverhang;
  const ROH1 = specs.tractorRearOverhang;
  const isCrane = bodyStyle === 'crane';

  const tractorFill =
    mode === 'active'
      ? frame.turnRadiusViolation
        ? 'rgba(220, 38, 38, 0.22)'
        : isCrane
        ? 'rgba(234, 179, 8, 0.22)'
        : 'rgba(2, 132, 199, 0.20)'
      : 'none';
  const tractorStroke =
    mode === 'active'
      ? frame.turnRadiusViolation
        ? '#dc2626'
        : isCrane
        ? '#854d0e'
        : '#0f172a'
      : mode === 'start'
      ? '#059669'
      : mode === 'end'
      ? '#7c3aed'
      : '#64748b';

  if (!isGhost) {
    const steerRad = (frame.steeringAngleDeg * Math.PI) / 180;
    const tireHalfW = isCrane ? 210 : 145;
    const tireHalfL = isCrane ? 620 : 480;
    for (const w of frame.tractorFrontWheels) {
      drawLocalRect(w, frame.tractorAngle + steerRad, -tireHalfL, tireHalfL, tireHalfW, '#0f172a', '#0f172a', 1);
    }
    for (const w of frame.tractorRearWheels) {
      drawLocalRect(w, frame.tractorAngle, -tireHalfL, tireHalfL, isCrane ? 210 : 175, '#0f172a', '#0f172a', 1);
    }
  }

  if (isCrane) {
    // Overall swept bounding envelope outline (dashed subtle when active, solid for start/end/ghost)
    drawLocalRect(
      frame.tractorRearAxle,
      frame.tractorAngle,
      -ROH1,
      L1 + FOH1,
      W1 / 2,
      mode === 'active' ? 'rgba(254, 249, 195, 0.22)' : 'none',
      tractorStroke,
      mode === 'active' ? 1.5 : 1.15
    );

    if (!isGhost) {
      // Carrier chassis body
      const carrierFront = Math.min(L1 + FOH1 * 0.45, L1 + 1450);
      const carrierRear = -Math.min(ROH1 * 0.78, 2200);
      drawLocalRect(
        frame.tractorRearAxle,
        frame.tractorAngle,
        carrierRear,
        carrierFront,
        W1 * 0.46,
        mode === 'active' ? 'rgba(51, 65, 85, 0.22)' : 'none',
        '#334155',
        1.2
      );
      // Rear counterweight block
      drawLocalRect(
        frame.tractorRearAxle,
        frame.tractorAngle,
        -ROH1,
        -ROH1 * 0.45,
        W1 * 0.45,
        mode === 'active' ? 'rgba(30, 41, 59, 0.55)' : 'none',
        '#0f172a',
        1.2
      );
      // Right-side operator cab
      const cos = Math.cos(frame.tractorAngle);
      const sin = Math.sin(frame.tractorAngle);
      const cabOrigin = {
        x: frame.tractorRearAxle.x + L1 * 0.5 * cos - (W1 * 0.24) * sin,
        y: frame.tractorRearAxle.y + L1 * 0.5 * sin + (W1 * 0.24) * cos,
      };
      drawLocalRect(
        cabOrigin,
        frame.tractorAngle,
        -900,
        1100,
        W1 * 0.19,
        mode === 'active' ? 'rgba(56, 189, 248, 0.45)' : 'none',
        '#854d0e',
        1.1
      );
      // Yellow Telescopic Boom reaching exact front tip L1 + FOH1
      drawLocalRect(
        frame.tractorRearAxle,
        frame.tractorAngle,
        -ROH1 * 0.52,
        L1 + FOH1,
        Math.max(240, W1 * 0.14),
        mode === 'active' ? 'rgba(250, 204, 21, 0.82)' : 'rgba(250, 204, 21, 0.3)',
        '#854d0e',
        mode === 'active' ? 1.8 : 1.2
      );
      // Slewing turret center circle
      const turretCenter = toScreen({
        x: frame.tractorRearAxle.x + L1 * 0.34 * cos,
        y: frame.tractorRearAxle.y + L1 * 0.34 * sin,
      });
      ctx.beginPath();
      ctx.arc(turretCenter.x, turretCenter.y, Math.max(4, 720 * pxPerMm), 0, Math.PI * 2);
      ctx.strokeStyle = '#854d0e';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  } else {
    drawLocalRect(
      frame.tractorRearAxle,
      frame.tractorAngle,
      -ROH1,
      L1 + FOH1,
      W1 / 2,
      tractorFill,
      tractorStroke,
      mode === 'active' ? 2 : 1.25
    );

    if (!isGhost) {
      // Windshield + Cab separator line + Side mirrors
      drawLocalRect(
        frame.tractorRearAxle,
        frame.tractorAngle,
        L1 + FOH1 - 650,
        L1 + FOH1 - 160,
        W1 / 2 - 220,
        mode === 'active' ? 'rgba(56, 189, 248, 0.42)' : 'none',
        tractorStroke,
        1
      );
      if (mode === 'active' && pxPerMm > 0.012) {
        const cabBack = L1 + FOH1 - Math.min(2350, L1 * 0.48 + FOH1);
        const cos = Math.cos(frame.tractorAngle);
        const sin = Math.sin(frame.tractorAngle);
        const pL = toScreen({
          x: frame.tractorRearAxle.x + cabBack * cos - (W1 / 2) * sin,
          y: frame.tractorRearAxle.y + cabBack * sin + (W1 / 2) * cos,
        });
        const pR = toScreen({
          x: frame.tractorRearAxle.x + cabBack * cos + (W1 / 2) * sin,
          y: frame.tractorRearAxle.y + cabBack * sin - (W1 / 2) * cos,
        });
        ctx.beginPath();
        ctx.moveTo(pL.x, pL.y);
        ctx.lineTo(pR.x, pR.y);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      if (specs.vehicleType === 'tractor-trailer') {
        const kp = toScreen(frame.kingpin);
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, Math.max(3, 180 * pxPerMm), 0, Math.PI * 2);
        ctx.fillStyle = frame.jackknifeViolation ? '#dc2626' : '#0284c7';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (mode === 'active' && frame.reverse) {
        // Glowing rear reverse backup lights on rigid truck when reversing
        for (const side of [-1, 1]) {
          const lamp = {
            x: frame.tractorRearAxle.x - ROH1 * Math.cos(frame.tractorAngle) - side * (W1 * 0.34) * Math.sin(frame.tractorAngle),
            y: frame.tractorRearAxle.y - ROH1 * Math.sin(frame.tractorAngle) + side * (W1 * 0.34) * Math.cos(frame.tractorAngle),
          };
          const sp = toScreen(lamp);
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, Math.max(3, 180 * pxPerMm), 0, Math.PI * 2);
          ctx.fillStyle = '#fff7ed';
          ctx.fill();
          ctx.strokeStyle = '#ea580c';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
  }

  if ((mode === 'start' || mode === 'end') && pxPerMm > 0.008) {
    let labelWorld: Point2D;
    if (mode === 'start') {
      labelWorld = {
        x: frame.tractorRearAxle.x - Math.sin(frame.tractorAngle) * (W1 / 2 + 1200),
        y: frame.tractorRearAxle.y + Math.cos(frame.tractorAngle) * (W1 / 2 + 1200),
      };
    } else if (frame.reverse && specs.vehicleType === 'tractor-trailer' && frame.kingpin) {
      const tailDist = specs.kingpinToRear + Math.max(400, specs.trailerLength - specs.trailerFrontOverhang - specs.kingpinToRear) + 1200;
      labelWorld = {
        x: frame.kingpin.x - Math.cos(frame.trailerAngle) * tailDist,
        y: frame.kingpin.y - Math.sin(frame.trailerAngle) * tailDist,
      };
    } else if (frame.reverse) {
      labelWorld = {
        x: frame.tractorRearAxle.x - Math.cos(frame.tractorAngle) * (ROH1 + 1200),
        y: frame.tractorRearAxle.y - Math.sin(frame.tractorAngle) * (ROH1 + 1200),
      };
    } else {
      labelWorld = {
        x: frame.tractorRearAxle.x + Math.cos(frame.tractorAngle) * (L1 + FOH1 + 1100),
        y: frame.tractorRearAxle.y + Math.sin(frame.tractorAngle) * (L1 + FOH1 + 1100),
      };
    }
    const labelPos = toScreen(labelWorld);
    const text = mode === 'start' ? '開始 / Bắt đầu' : '終了 / Kết thúc';
    ctx.font = '600 11px "Plus Jakarta Sans", "Noto Sans JP", sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.lineWidth = 3;
    ctx.strokeText(text, labelPos.x, labelPos.y);
    ctx.fillStyle = mode === 'start' ? '#047857' : '#6d28d9';
    ctx.fillText(text, labelPos.x, labelPos.y);
  }

  ctx.restore();
}

export const KisekiCanvas: React.FC<KisekiCanvasProps> = ({
  specs,
  waypoints,
  onChangeWaypoints,
  onClearRoute,
  simulation,
  layers,
  bgImage,
  cadDrawing = null,
  obstacles = [],
  onChangeObstacles,
  selectedObstacleId: controlledObstacleId,
  onSelectObstacleId,
  collisions = [],
  onApplyTwoPointCalibration,
  onRotateActiveDrawingDeg,
  activeDrawingAngleDeg = 0,
  hasScalableDrawing = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onBeginDragHistory,
  onEndDragHistory,
  toolMode,
  onChangeToolMode,
  currentFrameIndex,
  cargo = DEFAULT_CARGO_SPEC,
  craneLift = DEFAULT_CRANE_LIFT_CONFIG,
  terrainSlope = DEFAULT_TERRAIN_SLOPE,
  ref,
}) => {
  const { theme, t, setCurrentFrameIndex, setIsPlaying } = useAppStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenOutlineRef = useRef<HTMLCanvasElement | null>(null);
  const sweptCacheMetaRef = useRef<{ key: string; sim: SimulationResult | null }>({
    key: '',
    sim: null,
  });
  const outlineCacheMetaRef = useRef<{ key: string; sim: SimulationResult | null }>({
    key: '',
    sim: null,
  });
  const loadedBgImgRef = useRef<HTMLImageElement | null>(null);

  const [canvasSize, setCanvasSize] = useState({ width: 960, height: 680 });
  const [view, setView] = useState<ViewTransform>({
    centerX: 6000,
    centerY: 7500,
    pxPerMm: 0.022,
  });

  const [selectedWaypointId, setSelectedWaypointId] = useState<string | null>(null);
  const [internalSelectedObstacleId, setInternalSelectedObstacleId] = useState<string | null>(null);
  const selectedObstacleId =
    controlledObstacleId !== undefined ? controlledObstacleId : internalSelectedObstacleId;
  const setSelectedObstacleId = useCallback(
    (id: string | null) => {
      setInternalSelectedObstacleId(id);
      onSelectObstacleId?.(id);
    },
    [onSelectObstacleId]
  );

  const [drawReverseMode, setDrawReverseMode] = useState(false);
  const [autoSwitchGear, setAutoSwitchGear] = useState(true);
  const [hoverWorld, setHoverWorld] = useState<Point2D | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [shiftPressed, setShiftPressed] = useState(false);

  // CAD Barrier (Curb / Guardrail / Wall) drawing & right-click quick menu state
  const [activeBarrierStyle, setActiveBarrierStyle] = useState<BarrierStyle>('curb');
  const [quickSegLenM, setQuickSegLenM] = useState<string>('5.0');
  const [quickSegAngleDeg, setQuickSegAngleDeg] = useState<string>('0');
  const [contextMenu, setContextMenu] = useState<{
    screenX: number;
    screenY: number;
    world: Point2D;
    obstacleId: string | null;
  } | null>(null);

  // Detect any unflipped >105 deg sharp reversal where tractor would spin 180 deg in forward/same gear
  const hasUnflippedSharpCusp = React.useMemo(() => {
    if (waypoints.length < 3) return false;
    for (let i = 2; i < waypoints.length; i++) {
      const p0 = waypoints[i - 2];
      const p1 = waypoints[i - 1];
      const p2 = waypoints[i];
      if (Boolean(p1.reverse) !== Boolean(p2.reverse)) continue;
      const v1x = p1.x - p0.x;
      const v1y = p1.y - p0.y;
      const len1 = Math.hypot(v1x, v1y);
      const v2x = p2.x - p1.x;
      const v2y = p2.y - p1.y;
      const len2 = Math.hypot(v2x, v2y);
      if (len1 >= 800 && len2 >= 500) {
        const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
        if (dot < -0.26) return true;
      }
    }
    return false;
  }, [waypoints]);

  // Freehand, wall, building, circle obstacle draft states
  const [freehandStroke, setFreehandStroke] = useState<Point2D[]>([]);
  const freehandStrokeRef = useRef<Point2D[]>([]);
  const [draftWallPoints, setDraftWallPoints] = useState<Point2D[]>([]);
  const [draftBuildingRect, setDraftBuildingRect] = useState<{ start: Point2D; end: Point2D } | null>(null);
  const [draftCircleObs, setDraftCircleObs] = useState<{ kind: 'tree' | 'pole'; center: Point2D; radiusMm: number } | null>(null);

  // Calibration state (Distance-only by default, with explicit m / mm unit toggle) and Angle Alignment
  const [calibPoints, setCalibPoints] = useState<Point2D[]>([]);
  const [calibUnit, setCalibUnit] = useState<'m' | 'mm'>('m');
  const [calibInputVal, setCalibInputVal] = useState('10');
  const [calibAngleDeg, setCalibAngleDeg] = useState('0');
  const [calibNotice, setCalibNotice] = useState<string | null>(null);
  const [bgImgVersion, setBgImgVersion] = useState(0);

  // AI Optimal Route Generation state (reads imported PDF / Image / DXF + optional freehand guide)
  const [aiRouteMode, setAiRouteMode] = useState<AiRouteMode>('auto');
  const [aiRouteInstruction, setAiRouteInstruction] = useState('');
  const [isGeneratingAiRoute, setIsGeneratingAiRoute] = useState(false);
  const [aiRouteResult, setAiRouteResult] = useState<{
    summary: string;
    maneuverType: 'forward' | 'forward-reverse' | 'reverse';
    waypointCount: number;
  } | null>(null);
  const [aiRouteError, setAiRouteError] = useState<string | null>(null);

  const activeSiteSourceLabel = React.useMemo(() => {
    const parts: string[] = [];
    if (bgImage) {
      const isPdf = bgImage.fileName.toLowerCase().endsWith('.pdf');
      parts.push(`${isPdf ? 'PDF' : 'Ảnh'}: ${bgImage.fileName}`);
    }
    if (layers.cadOverlay && cadDrawing && cadDrawing.visible) {
      parts.push(`CAD: ${cadDrawing.fileName}`);
    }
    if (parts.length === 0 && layers.demoSitePlan) {
      parts.push('Mặt bằng mẫu 9m×9m');
    }
    return parts.length > 0 ? parts.join(' + ') : 'Khung vẽ trống';
  }, [bgImage, cadDrawing, layers.cadOverlay, layers.demoSitePlan]);

  const handleGenerateAiRoute = useCallback(
    async (overrideMode?: AiRouteMode) => {
      if (isGeneratingAiRoute) return;
      const requestedMode = overrideMode ?? aiRouteMode;
      const effectiveMode: AiRouteMode =
        requestedMode === 'optimize-freehand' && waypoints.length < 2 ? 'auto' : requestedMode;

      setIsGeneratingAiRoute(true);
      setAiRouteError(null);
      setAiRouteResult(null);

      try {
        const includeGuideOverlay =
          effectiveMode === 'optimize-freehand' && waypoints.length >= 2;

        const snapshot = await renderSiteSnapshotForAi({
          bgImage,
          cadDrawing: cadDrawing ?? null,
          obstacles,
          layers,
          guideWaypoints: includeGuideOverlay ? waypoints : undefined,
          includeGuideOverlay,
        });

        const sceneSummary = summarizeSceneForAi({
          bgImage,
          cadDrawing: cadDrawing ?? null,
          obstacles: layers.obstacles ? obstacles : [],
          demoSitePlan: layers.demoSitePlan,
          bounds: snapshot.bounds,
          specs,
          guideWaypoints: includeGuideOverlay ? waypoints : undefined,
        });

        const resp = await fetch('/api/ai/generate-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            snapshotBase64: snapshot.base64,
            mimeType: snapshot.mimeType,
            bounds: snapshot.bounds,
            specs,
            mode: effectiveMode,
            instruction: aiRouteInstruction.trim(),
            sceneSummary,
            guidePoints: snapshot.normalizedGuidePoints,
          }),
        });

        const data = (await resp.json().catch(() => ({}))) as Partial<AiRouteApiResponse> & {
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || `Lỗi máy chủ AI (HTTP ${resp.status})`);
        }

        if (!Array.isArray(data.waypoints) || data.waypoints.length < 2) {
          throw new Error(
            'AI chưa xác định đủ điểm lộ trình hợp lệ. Hãy thử vẽ nét gợi ý bằng "Vẽ tự do" hoặc nhập thêm hướng dẫn.'
          );
        }

        const mappedWaypoints = normalizedAiWaypointsToWorld(
          data.waypoints,
          snapshot.bounds,
          effectiveMode
        );
        if (mappedWaypoints.length < 2) {
          throw new Error('Các điểm lộ trình AI trả về quá gần nhau. Vui lòng thử lại.');
        }

        const refined = refineWaypointsForKinematics(
          mappedWaypoints,
          specs,
          layers.obstacles ? obstacles : []
        );

        onChangeWaypoints(refined.waypoints);
        setIsPlaying(false);
        setCurrentFrameIndex(0);
        setSelectedWaypointId(null);
        const statusNote =
          refined.collisionCount === 0 && refined.violationCount === 0
            ? `Đạt chuẩn (${refined.totalDistanceM}m)`
            : `${refined.totalDistanceM}m • ${refined.violationCount} cảnh báo cua, ${refined.collisionCount} va chạm`;
        setAiRouteResult({
          summary: `${
            data.summary ||
            'Đã sinh lộ trình tối ưu theo bản vẽ mặt bằng. / 図面に基づき最適ルートを生成しました。'
          } [${statusNote}]`,
          maneuverType:
            data.maneuverType === 'forward-reverse' || data.maneuverType === 'reverse'
              ? data.maneuverType
              : refined.waypoints.some((w) => w.reverse)
              ? 'forward-reverse'
              : 'forward',
          waypointCount: refined.waypoints.length,
        });
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể kết nối AI sinh lộ trình. Vui lòng thử lại.';
        setAiRouteError(msg);
      } finally {
        setIsGeneratingAiRoute(false);
      }
    },
    [
      isGeneratingAiRoute,
      aiRouteMode,
      waypoints,
      bgImage,
      cadDrawing,
      obstacles,
      layers,
      specs,
      aiRouteInstruction,
      onChangeWaypoints,
      setCurrentFrameIndex,
      setIsPlaying,
    ]
  );

  // Dragging refs
  const dragStateRef = useRef<{
    type:
      | 'none'
      | 'pan'
      | 'right-pan-or-menu'
      | 'waypoint'
      | 'obstacle'
      | 'obstacle-resize-building'
      | 'obstacle-rotate-building'
      | 'obstacle-rotate-wall'
      | 'obstacle-resize-circle'
      | 'obstacle-move-vertex'
      | 'freehand'
      | 'building'
      | 'circle-obs';
    startScreen: Point2D;
    startWorld: Point2D;
    startView: ViewTransform;
    waypointId?: string;
    obstacleId?: string;
    initialObstacle?: SiteObstacle;
    vertexIndex?: number;
    circleKind?: 'tree' | 'pole';
    wallCentroid?: Point2D;
    wallStartAngle?: number;
  }>({
    type: 'none',
    startScreen: { x: 0, y: 0 },
    startWorld: { x: 0, y: 0 },
    startView: view,
  });

  // Load background HTMLImageElement when bgImage.dataUrl changes and trigger immediate redraw
  useEffect(() => {
    loadedBgImgRef.current = null;
    if (!bgImage) {
      setBgImgVersion((v) => v + 1);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedBgImgRef.current = img;
      setBgImgVersion((v) => v + 1);
    };
    img.src = bgImage.dataUrl;
    return () => {
      cancelled = true;
    };
  }, [bgImage?.dataUrl]);

  // Fit view helper
  const fitToView = useCallback(() => {
    const w = canvasSize.width;
    const h = canvasSize.height;
    let minX = -25500;
    let maxX = 41000;
    let minY = -7500;
    let maxY = 27500;

    if (cadDrawing && cadDrawing.visible && layers.cadOverlay && !layers.demoSitePlan) {
      const b = cadDrawing.bounds;
      const s = cadDrawing.scaleMultiplier;
      const rot = cadDrawing.rotationRad ?? 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const corners = [
        { x: b.minX * s, y: b.minY * s },
        { x: b.maxX * s, y: b.minY * s },
        { x: b.maxX * s, y: b.maxY * s },
        { x: b.minX * s, y: b.maxY * s },
      ].map((c) => ({
        x: c.x * cos - c.y * sin + cadDrawing.offsetX,
        y: c.x * sin + c.y * cos + cadDrawing.offsetY,
      }));
      minX = Math.min(...corners.map((c) => c.x)) - 4000;
      maxX = Math.max(...corners.map((c) => c.x)) + 4000;
      minY = Math.min(...corners.map((c) => c.y)) - 4000;
      maxY = Math.max(...corners.map((c) => c.y)) + 4000;
    } else if (bgImage && !layers.demoSitePlan) {
      const corners = getBgImageWorldCorners(bgImage);
      const padMm = Math.max(2000, Math.min(8000, (bgImage.naturalWidth * bgImage.mmPerPixel) * 0.08));
      minX = Math.min(...corners.map((c) => c.x)) - padMm;
      maxX = Math.max(...corners.map((c) => c.x)) + padMm;
      minY = Math.min(...corners.map((c) => c.y)) - padMm;
      maxY = Math.max(...corners.map((c) => c.y)) + padMm;
    } else if (!layers.demoSitePlan && waypoints.length >= 2) {
      minX = Math.min(...waypoints.map((p) => p.x)) - 12000;
      maxX = Math.max(...waypoints.map((p) => p.x)) + 8000;
      minY = Math.min(...waypoints.map((p) => p.y)) - 8000;
      maxY = Math.max(...waypoints.map((p) => p.y)) + 8000;
    } else if (!layers.demoSitePlan) {
      minX = -16000;
      maxX = 16000;
      minY = -12000;
      maxY = 12000;
    }

    const spanX = Math.max(2000, maxX - minX);
    const spanY = Math.max(2000, maxY - minY);
    const pad = 0.88;
    const pxPerMm = Math.min((w * pad) / spanX, (h * pad) / spanY);
    setView({
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      pxPerMm: Math.max(0.0005, Math.min(0.5, pxPerMm)),
    });
  }, [canvasSize.width, canvasSize.height, layers.demoSitePlan, layers.cadOverlay, cadDrawing, bgImage, waypoints]);

  useImperativeHandle(ref, () => ({
    exportPng: () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiseki-zu-${Date.now()}.png`;
      a.click();
    },
    fitToView,
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 50 && height > 50) {
          setCanvasSize({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const didInitialFitRef = useRef(false);
  const prevFitWidthRef = useRef(0);
  useEffect(() => {
    if (canvasSize.width > 200) {
      if (!didInitialFitRef.current || Math.abs(canvasSize.width - prevFitWidthRef.current) > 180) {
        didInitialFitRef.current = true;
        prevFitWidthRef.current = canvasSize.width;
        fitToView();
      }
    }
  }, [canvasSize.width, fitToView]);

  const commitDraftWall = useCallback(
    (pointsOverride?: Point2D[], styleOverride?: BarrierStyle) => {
      const pts = pointsOverride ?? draftWallPoints;
      const bStyle = styleOverride ?? activeBarrierStyle;
      if (pts.length >= 2 && onChangeObstacles) {
        const preset = BARRIER_STYLE_PRESETS[bStyle];
        const count = obstacles.filter((o) => o.kind === 'wall').length + 1;
        const newWall: SiteObstacle = {
          id: `obs-wall-${Date.now()}`,
          kind: 'wall',
          barrierStyle: bStyle,
          label: `${preset.defaultLabel} ${count}`,
          points: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
          thicknessMm: preset.defaultThicknessMm,
          heightMm: preset.defaultHeightMm,
        };
        onChangeObstacles([...obstacles, newWall]);
        setSelectedObstacleId(newWall.id);
      }
      setDraftWallPoints([]);
    },
    [draftWallPoints, activeBarrierStyle, obstacles, onChangeObstacles, setSelectedObstacleId]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftPressed(true);
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        setContextMenu(null);
        setCalibPoints([]);
        setDraftWallPoints([]);
        setDraftBuildingRect(null);
        freehandStrokeRef.current = [];
        setFreehandStroke([]);
        onChangeToolMode('select');
      } else if (e.key === 'Enter' && toolMode === 'wall') {
        commitDraftWall();
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        toolMode === 'select' &&
        selectedObstacleId &&
        onChangeObstacles &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        onChangeObstacles(obstacles.filter((o) => o.id !== selectedObstacleId));
        setSelectedObstacleId(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftPressed(false);
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [toolMode, onChangeToolMode, commitDraftWall, selectedObstacleId, obstacles, onChangeObstacles, setSelectedObstacleId]);

  useEffect(() => {
    setContextMenu(null);
    if (toolMode !== 'calibrate' && toolMode !== 'rotate_align') setCalibPoints([]);
    if (toolMode !== 'wall') setDraftWallPoints([]);
    if (toolMode !== 'building') setDraftBuildingRect(null);
    if (toolMode !== 'freehand') {
      freehandStrokeRef.current = [];
      setFreehandStroke([]);
    }
  }, [toolMode]);

  const worldToScreen = useCallback(
    (p: Point2D): Point2D => ({
      x: (p.x - view.centerX) * view.pxPerMm + canvasSize.width / 2,
      y: (p.y - view.centerY) * view.pxPerMm + canvasSize.height / 2,
    }),
    [view, canvasSize.width, canvasSize.height]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: (sx - canvasSize.width / 2) / view.pxPerMm + view.centerX,
      y: (sy - canvasSize.height / 2) / view.pxPerMm + view.centerY,
    }),
    [view, canvasSize.width, canvasSize.height]
  );

  // Main Canvas Render Effect
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvasSize.width;
    const h = canvasSize.height;

    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const isDark = theme === 'dark';

    // 1. CAD drafting backdrop (#111113 dark / #FFFFFF light)
    ctx.fillStyle = isDark ? '#111113' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 2. Adaptive CAD Engineering Grid
    if (layers.grid) {
      const topLeft = screenToWorld(0, 0);
      const botRight = screenToWorld(w, h);
      const stepMm = view.pxPerMm < 0.01 ? 5000 : 1000;
      const startX = Math.floor(topLeft.x / stepMm) * stepMm;
      const startY = Math.floor(topLeft.y / stepMm) * stepMm;

      for (let gx = startX; gx <= botRight.x; gx += stepMm) {
        const sx = (gx - view.centerX) * view.pxPerMm + w / 2;
        const isMajor = Math.abs(gx % 5000) < 1;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.strokeStyle = isDark
          ? isMajor
            ? '#242429'
            : '#1a1a1e'
          : isMajor
            ? '#e4e4e7'
            : '#f4f4f5';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      for (let gy = startY; gy <= botRight.y; gy += stepMm) {
        const sy = (gy - view.centerY) * view.pxPerMm + h / 2;
        const isMajor = Math.abs(gy % 5000) < 1;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.strokeStyle = isDark
          ? isMajor
            ? '#242429'
            : '#1a1a1e'
          : isMajor
            ? '#e4e4e7'
            : '#f4f4f5';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 3. Uploaded Background PDF / Drone Image (strict 1:1 naturalWidth/Height * mmPerPixel)
    if (bgImage && loadedBgImgRef.current) {
      const img = loadedBgImgRef.current;
      const topLeft = worldToScreen({ x: bgImage.offsetX, y: bgImage.offsetY });
      const drawW = bgImage.naturalWidth * bgImage.mmPerPixel * view.pxPerMm;
      const drawH = bgImage.naturalHeight * bgImage.mmPerPixel * view.pxPerMm;
      ctx.save();
      ctx.globalAlpha = bgImage.opacity;
      ctx.translate(topLeft.x, topLeft.y);
      if (bgImage.rotationRad) ctx.rotate(bgImage.rotationRad);
      ctx.drawImage(img, 0, 0, drawW, drawH);
      ctx.restore();
    }

    // 4. Built-in 9m x 9m Intersection Demo Site Plan
    if (layers.demoSitePlan) {
      ctx.save();
      ctx.beginPath();
      const topCurb = DEMO_ROAD_POLYLINES[0];
      const leftCurb = DEMO_ROAD_POLYLINES[1];
      const rightCurb = DEMO_ROAD_POLYLINES[2];
      const p0 = worldToScreen(topCurb[0]);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(worldToScreen(topCurb[1]).x, worldToScreen(topCurb[1]).y);
      for (let i = rightCurb.length - 1; i >= 0; i--) {
        const pt = worldToScreen(rightCurb[i]);
        ctx.lineTo(pt.x, pt.y);
      }
      for (let i = leftCurb.length - 1; i >= 0; i--) {
        const pt = worldToScreen(leftCurb[i]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fillStyle = isDark ? 'rgba(39, 39, 42, 0.72)' : 'rgba(226, 232, 240, 0.55)';
      ctx.fill();

      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = isDark ? '#52525b' : '#94a3b8';
      ctx.lineWidth = 1.25;
      drawPolylineWorld(
        ctx,
        [
          { x: -26000, y: 0 },
          { x: 32000, y: 0 },
        ],
        worldToScreen
      );
      ctx.stroke();
      drawPolylineWorld(
        ctx,
        [
          { x: 15000, y: 0 },
          { x: 15000, y: 23000 },
        ],
        worldToScreen
      );
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = isDark ? '#71717a' : '#334155';
      ctx.lineWidth = 2;
      for (const poly of DEMO_ROAD_POLYLINES) {
        drawPolylineWorld(ctx, poly, worldToScreen);
        ctx.stroke();
      }

      for (const pillar of DEMO_GATE_PILLARS) {
        const tl = worldToScreen({ x: pillar.x, y: pillar.y });
        const pw = pillar.w * view.pxPerMm;
        const ph = pillar.h * view.pxPerMm;
        ctx.fillStyle = isDark ? '#52525b' : '#475569';
        ctx.fillRect(tl.x, tl.y, pw, ph);
        ctx.strokeStyle = isDark ? '#a1a1aa' : '#0f172a';
        ctx.lineWidth = 1;
        ctx.strokeRect(tl.x, tl.y, pw, ph);
      }

      const drawDimLine = (a: Point2D, b: Point2D, label: string, vertical = false) => {
        const sa = worldToScreen(a);
        const sb = worldToScreen(b);
        ctx.strokeStyle = isDark ? '#71717a' : '#64748b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();

        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillStyle = isDark ? '#a1a1aa' : '#475569';
        ctx.textAlign = 'center';
        const mx = (sa.x + sb.x) / 2;
        const my = (sa.y + sb.y) / 2;
        ctx.save();
        if (vertical) {
          ctx.translate(mx - 10, my);
          ctx.rotate(-Math.PI / 2);
        } else {
          ctx.translate(mx, my - 8);
        }
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
        ctx.lineWidth = 3.5;
        ctx.strokeText(label, 0, 0);
        ctx.fillStyle = '#1e293b';
        ctx.fillText(label, 0, 0);
        ctx.restore();
      };

      drawDimLine({ x: 26500, y: -4500 }, { x: 26500, y: 4500 }, '道路幅員 W=9,000mm', true);
      drawDimLine({ x: 10500, y: 8800 }, { x: 19500, y: 8800 }, '搬入口 / Cổng 9,000mm', false);
      ctx.restore();
    }

    // 4b. Imported CAD Vector Overlay (DXF with rotation support)
    if (layers.cadOverlay && cadDrawing && cadDrawing.visible) {
      ctx.save();
      const sMul = cadDrawing.scaleMultiplier;
      const rot = cadDrawing.rotationRad ?? 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const ox = cadDrawing.offsetX;
      const oy = cadDrawing.offsetY;
      const cadToScreen = (pt: Point2D) => {
        const sx = pt.x * sMul;
        const sy = pt.y * sMul;
        return worldToScreen({
          x: sx * cos - sy * sin + ox,
          y: sx * sin + sy * cos + oy,
        });
      };

      for (const ent of cadDrawing.entities) {
        if (ent.type === 'polyline') {
          if (ent.points.length < 2) continue;
          drawPolylineWorld(ctx, ent.points, cadToScreen, ent.closed);
          ctx.strokeStyle = ent.color || '#334155';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else if (ent.type === 'text' && view.pxPerMm > 0.006) {
          const sp = cadToScreen(ent.position);
          const fontPx = Math.max(9, Math.min(18, ent.heightMm * sMul * view.pxPerMm));
          ctx.font = `500 ${fontPx.toFixed(1)}px "JetBrains Mono", "Noto Sans JP", sans-serif`;
          ctx.fillStyle = ent.color || '#334155';
          ctx.textAlign = 'left';
          ctx.fillText(ent.text, sp.x, sp.y);
        }
      }
      ctx.restore();
    }

    // 4c. Site Obstacles & Surroundings
    const collidedIds = new Set(collisions.map((c) => c.obstacleId));
    if (layers.obstacles && obstacles.length > 0) {
      ctx.save();
      for (const obs of obstacles) {
        const isHit = collidedIds.has(obs.id);
        const isSel = obs.id === selectedObstacleId;

        if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
          const bStyle = inferBarrierStyle(obs);
          const thickPx = Math.max(4, (obs.thicknessMm ?? 220) * view.pxPerMm);
          ctx.lineCap = bStyle === 'guardrail' ? 'round' : 'square';
          ctx.lineJoin = 'miter';
          drawPolylineWorld(ctx, obs.points, worldToScreen);
          if (isSel) {
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = thickPx + 5;
            ctx.stroke();
          }

          if (bStyle === 'curb') {
            // Concrete Curb (縁石): double bevel concrete line
            ctx.strokeStyle = isHit ? '#dc2626' : '#64748b';
            ctx.lineWidth = thickPx;
            ctx.stroke();
            ctx.strokeStyle = isHit ? '#fecaca' : '#e2e8f0';
            ctx.lineWidth = Math.max(1.8, thickPx * 0.55);
            ctx.stroke();
          } else if (bStyle === 'guardrail') {
            // Roadside Guardrail (ガードレール): crisp white steel rail + posts & amber reflectors
            ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
            ctx.lineWidth = thickPx + 1;
            ctx.stroke();
            ctx.strokeStyle = isHit ? '#fecaca' : '#ffffff';
            ctx.lineWidth = Math.max(2, thickPx * 0.62);
            ctx.stroke();
            // Draw steel posts every ~2.0m along guardrail segments
            for (let i = 0; i < obs.points.length - 1; i++) {
              const a = obs.points[i];
              const b = obs.points[i + 1];
              const segLen = Math.hypot(b.x - a.x, b.y - a.y);
              const posts = Math.max(2, Math.floor(segLen / 2000) + 1);
              for (let p = 0; p < posts; p++) {
                const t = p / Math.max(1, posts - 1);
                const sp = worldToScreen({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
                ctx.beginPath();
                ctx.arc(sp.x, sp.y, Math.max(2.2, thickPx * 0.45), 0, Math.PI * 2);
                ctx.fillStyle = p % 2 === 0 ? '#f59e0b' : '#475569';
                ctx.fill();
                ctx.strokeStyle = '#1e293b';
                ctx.lineWidth = 0.8;
                ctx.stroke();
              }
            }
          } else {
            // Architectural Wall (壁)
            ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
            ctx.lineWidth = thickPx;
            ctx.stroke();
            ctx.strokeStyle = isHit ? '#fecaca' : '#cbd5e1';
            ctx.lineWidth = Math.max(1.5, thickPx * 0.35);
            ctx.stroke();
          }

          // Segment length readout when selected
          if (isSel && view.pxPerMm > 0.008) {
            const totalM = (getPolylineLengthMm(obs.points) / 1000).toFixed(2);
            const c = worldToScreen(getPolylineCentroid(obs.points));
            ctx.font = '600 10px "JetBrains Mono", monospace';
            const lbl = `${BARRIER_STYLE_PRESETS[bStyle].labelJp} ${totalM}m`;
            const tw = ctx.measureText(lbl).width;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
            ctx.fillRect(c.x - tw / 2 - 4, c.y + 8, tw + 8, 16);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText(lbl, c.x, c.y + 19);
            ctx.textAlign = 'left';
          }

          if (isHit) {
            const mp = worldToScreen(obs.points[0]);
            ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
            ctx.fillStyle = '#dc2626';
            ctx.fillText(`接触 / Va chạm: ${obs.label}`, mp.x + 8, mp.y - 8);
          }
        } else if (obs.kind === 'building' && obs.center) {
          const hw = (obs.widthMm ?? 3000) / 2;
          const hd = (obs.depthMm ?? 2500) / 2;
          const ang = obs.angleRad ?? 0;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          const corners: Point2D[] = [
            { x: -hw, y: -hd },
            { x: hw, y: -hd },
            { x: hw, y: hd },
            { x: -hw, y: hd },
          ].map((c) => ({
            x: obs.center!.x + c.x * cos - c.y * sin,
            y: obs.center!.y + c.x * sin + c.y * cos,
          }));

          drawPolylineWorld(ctx, corners, worldToScreen, true);
          ctx.fillStyle = isHit ? 'rgba(220, 38, 38, 0.25)' : 'rgba(100, 116, 139, 0.28)';
          ctx.fill();
          ctx.strokeStyle = isHit ? '#dc2626' : isSel ? '#0284c7' : '#334155';
          ctx.lineWidth = isSel || isHit ? 2.2 : 1.5;
          ctx.stroke();

          // Architectural diagonal cross inside footprint
          const sc = corners.map(worldToScreen);
          ctx.beginPath();
          ctx.moveTo(sc[0].x, sc[0].y);
          ctx.lineTo(sc[2].x, sc[2].y);
          ctx.moveTo(sc[1].x, sc[1].y);
          ctx.lineTo(sc[3].x, sc[3].y);
          ctx.strokeStyle = isHit ? 'rgba(220,38,38,0.4)' : 'rgba(71,85,105,0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();

          if (view.pxPerMm > 0.008) {
            const centerScreen = worldToScreen(obs.center);
            ctx.font = '600 10px "Plus Jakarta Sans", "Noto Sans JP", sans-serif';
            ctx.textAlign = 'center';
            ctx.strokeStyle = 'rgba(248,250,252,0.9)';
            ctx.lineWidth = 3;
            const txt = isHit ? `Va chạm: ${obs.label}` : `${obs.label} (${(obs.heightMm / 1000).toFixed(1)}m)`;
            ctx.strokeText(txt, centerScreen.x, centerScreen.y + 3);
            ctx.fillStyle = isHit ? '#dc2626' : '#0f172a';
            ctx.fillText(txt, centerScreen.x, centerScreen.y + 3);
          }
        } else if (obs.kind === 'tree' && obs.center) {
          const sc = worldToScreen(obs.center);
          const rPx = Math.max(8, (obs.radiusMm ?? 1400) * view.pxPerMm);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, rPx, 0, Math.PI * 2);
          ctx.fillStyle = isHit ? 'rgba(220, 38, 38, 0.28)' : 'rgba(22, 163, 74, 0.25)';
          ctx.fill();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = isHit ? '#dc2626' : isSel ? '#0284c7' : '#15803d';
          ctx.lineWidth = isSel || isHit ? 2 : 1.5;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.arc(sc.x, sc.y, Math.max(2.5, rPx * 0.22), 0, Math.PI * 2);
          ctx.fillStyle = isHit ? '#991b1b' : '#78350f';
          ctx.fill();
        } else if (obs.kind === 'pole' && obs.center) {
          const sc = worldToScreen(obs.center);
          const rPx = Math.max(5, (obs.radiusMm ?? 250) * view.pxPerMm);
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, rPx, 0, Math.PI * 2);
          ctx.fillStyle = isHit ? '#dc2626' : '#f59e0b';
          ctx.fill();
          ctx.strokeStyle = isSel ? '#0284c7' : '#0f172a';
          ctx.lineWidth = isSel ? 2.5 : 1.5;
          ctx.stroke();
        }

        // Draw Interactive Drag Handles for Selected Obstacle
        if (isSel && toolMode === 'select') {
          if (obs.kind === 'wall' && obs.points) {
            // Vertex handles
            for (const pt of obs.points) {
              const s = worldToScreen(pt);
              ctx.fillStyle = '#0284c7';
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(s.x, s.y, 5.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            // Midpoint "+" insert-vertex handles on each segment
            for (let i = 0; i < obs.points.length - 1; i++) {
              const midW = {
                x: (obs.points[i].x + obs.points[i + 1].x) / 2,
                y: (obs.points[i].y + obs.points[i + 1].y) / 2,
              };
              const sm = worldToScreen(midW);
              ctx.fillStyle = '#ffffff';
              ctx.strokeStyle = '#0284c7';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.arc(sm.x, sm.y, 4.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            // Rotation handle extending above wall centroid
            const centW = getPolylineCentroid(obs.points);
            const rotWorld = { x: centW.x, y: centW.y - Math.max(1600, 32 / view.pxPerMm) };
            const sc = worldToScreen(centW);
            const sr = worldToScreen(rotWorld);
            ctx.beginPath();
            ctx.setLineDash([3, 3]);
            ctx.moveTo(sc.x, sc.y);
            ctx.lineTo(sr.x, sr.y);
            ctx.strokeStyle = '#0ea5e9';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(sr.x, sr.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#0ea5e9';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          } else if (obs.kind === 'building' && obs.center) {
            const hw = (obs.widthMm ?? 3000) / 2;
            const hd = (obs.depthMm ?? 2500) / 2;
            const ang = obs.angleRad ?? 0;
            const cos = Math.cos(ang);
            const sin = Math.sin(ang);
            const toWorldB = (lx: number, ly: number) => ({
              x: obs.center!.x + lx * cos - ly * sin,
              y: obs.center!.y + lx * sin + ly * cos,
            });
            const corners = [
              toWorldB(-hw, -hd),
              toWorldB(hw, -hd),
              toWorldB(hw, hd),
              toWorldB(-hw, hd),
            ];
            for (const c of corners) {
              const sc = worldToScreen(c);
              ctx.fillStyle = '#0284c7';
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              ctx.fillRect(sc.x - 4.5, sc.y - 4.5, 9, 9);
              ctx.strokeRect(sc.x - 4.5, sc.y - 4.5, 9, 9);
            }
            // Rotation handle above top edge
            const topMid = worldToScreen(toWorldB(0, -hd));
            const rotHandle = worldToScreen(toWorldB(0, -hd - 1400));
            ctx.beginPath();
            ctx.setLineDash([3, 3]);
            ctx.moveTo(topMid.x, topMid.y);
            ctx.lineTo(rotHandle.x, rotHandle.y);
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(rotHandle.x, rotHandle.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#0ea5e9';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
            const r = obs.radiusMm ?? (obs.kind === 'tree' ? 1400 : 250);
            const handlePos = worldToScreen({ x: obs.center.x + r, y: obs.center.y });
            ctx.fillStyle = '#0284c7';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(handlePos.x, handlePos.y, 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // 5. Swept Area Polygon (20% uniform fill — cached across playback frames & hover)
    const staticViewKey = `${w}x${h}|${view.centerX.toFixed(2)}|${view.centerY.toFixed(2)}|${view.pxPerMm.toFixed(6)}`;
    if (layers.sweptArea && simulation.frames.length > 0) {
      if (!offscreenRef.current) offscreenRef.current = document.createElement('canvas');
      const off = offscreenRef.current;
      const needsSweptRedraw =
        sweptCacheMetaRef.current.sim !== simulation ||
        sweptCacheMetaRef.current.key !== staticViewKey ||
        off.width !== w ||
        off.height !== h;
      if (needsSweptRedraw) {
        if (off.width !== w || off.height !== h) {
          off.width = w;
          off.height = h;
        }
        const octx = off.getContext('2d');
        if (octx) {
          octx.clearRect(0, 0, w, h);
          octx.fillStyle = '#0284c7';
          for (const frame of simulation.frames) {
            drawPolylineWorld(octx, frame.tractorPoly.corners, worldToScreen, true);
            octx.fill();
            if (frame.trailerPoly) {
              drawPolylineWorld(octx, frame.trailerPoly.corners, worldToScreen, true);
              octx.fill();
            }
          }
          sweptCacheMetaRef.current = { key: staticViewKey, sim: simulation };
        }
      }
      ctx.save();
      ctx.globalAlpha = 0.2;
      ctx.drawImage(off, 0, 0);
      ctx.restore();
    }

    // 6. Tire Tracks
    if (layers.tireTracks && simulation.frames.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#0284c7';
      drawPolylineWorld(ctx, simulation.tractorFrontLeftTireTrack, worldToScreen);
      ctx.stroke();
      drawPolylineWorld(ctx, simulation.tractorFrontRightTireTrack, worldToScreen);
      ctx.stroke();

      ctx.strokeStyle = '#0369a1';
      if (simulation.trailerRearLeftTireTrack.length > 1) {
        drawPolylineWorld(ctx, simulation.trailerRearLeftTireTrack, worldToScreen);
        ctx.stroke();
        drawPolylineWorld(ctx, simulation.trailerRearRightTireTrack, worldToScreen);
        ctx.stroke();
      } else {
        drawPolylineWorld(ctx, simulation.tractorRearLeftTireTrack, worldToScreen);
        ctx.stroke();
        drawPolylineWorld(ctx, simulation.tractorRearRightTireTrack, worldToScreen);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Gooseneck Swing
    if (layers.gooseneckSwing && simulation.gooseneckLeftTrack.length > 1) {
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d97706';
      drawPolylineWorld(ctx, simulation.gooseneckLeftTrack, worldToScreen);
      ctx.stroke();
      drawPolylineWorld(ctx, simulation.gooseneckRightTrack, worldToScreen);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Exact Outer Body Envelope (cached across playback frames & hover)
    if (layers.outerBody && simulation.frames.length > 0) {
      if (!offscreenOutlineRef.current) offscreenOutlineRef.current = document.createElement('canvas');
      const outOff = offscreenOutlineRef.current;
      const needsOutlineRedraw =
        outlineCacheMetaRef.current.sim !== simulation ||
        outlineCacheMetaRef.current.key !== staticViewKey ||
        outOff.width !== w ||
        outOff.height !== h;
      if (needsOutlineRedraw) {
        if (outOff.width !== w || outOff.height !== h) {
          outOff.width = w;
          outOff.height = h;
        }
        const bctx = outOff.getContext('2d');
        if (bctx) {
          bctx.clearRect(0, 0, w, h);
          bctx.globalCompositeOperation = 'source-over';
          bctx.fillStyle = '#dc2626';
          bctx.strokeStyle = '#dc2626';
          bctx.lineWidth = 4;
          bctx.lineJoin = 'round';
          for (const frame of simulation.frames) {
            drawPolylineWorld(bctx, frame.tractorPoly.corners, worldToScreen, true);
            bctx.fill();
            bctx.stroke();
            if (frame.trailerPoly) {
              drawPolylineWorld(bctx, frame.trailerPoly.corners, worldToScreen, true);
              bctx.fill();
              bctx.stroke();
            }
          }
          bctx.globalCompositeOperation = 'destination-out';
          bctx.fillStyle = '#000000';
          for (const frame of simulation.frames) {
            drawPolylineWorld(bctx, frame.tractorPoly.corners, worldToScreen, true);
            bctx.fill();
            if (frame.trailerPoly) {
              drawPolylineWorld(bctx, frame.trailerPoly.corners, worldToScreen, true);
              bctx.fill();
            }
          }
          bctx.globalCompositeOperation = 'source-over';
          outlineCacheMetaRef.current = { key: staticViewKey, sim: simulation };
        }
      }
      ctx.drawImage(outOff, 0, 0);
    }

    // 9. APS-JK Style Stepped Red Vehicle Outlines & Start/End/Active Vehicles
    if (simulation.frames.length > 0) {
      if (layers.ghostFrames && simulation.frames.length > 6) {
        const stepCount = Math.min(14, Math.max(8, Math.round(simulation.totalDistanceMm / 3400)));
        ctx.save();
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.72)';
        ctx.lineWidth = 1.15;
        ctx.lineJoin = 'miter';
        for (let s = 1; s < stepCount; s++) {
          const idx = Math.floor((simulation.frames.length - 1) * (s / stepCount));
          const fr = simulation.frames[idx];
          if (!fr) continue;
          drawPolylineWorld(ctx, fr.tractorPoly.corners, worldToScreen, true);
          ctx.stroke();
          if (fr.trailerPoly) {
            drawPolylineWorld(ctx, fr.trailerPoly.corners, worldToScreen, true);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      drawDetailedVehicle(ctx, simulation.frames[0], specs, worldToScreen, view.pxPerMm, 'start');
      if (simulation.frames.length > 1) {
        drawDetailedVehicle(
          ctx,
          simulation.frames[simulation.frames.length - 1],
          specs,
          worldToScreen,
          view.pxPerMm,
          'end'
        );
      }

      const clampedIdx = Math.max(0, Math.min(simulation.frames.length - 1, currentFrameIndex));
      const activeFrame = simulation.frames[clampedIdx];
      drawDetailedVehicle(ctx, activeFrame, specs, worldToScreen, view.pxPerMm, 'active');

      // 9b. 2D CAD BESS / Heavy Cabinet Cargo Overlay on Trailer or Flatbed
      const activeStyle = inferVehicleBodyStyle(specs);
      if (cargo.enabled && activeStyle !== 'crane') {
        const halfL = cargo.lengthMm / 2;
        const halfW = cargo.widthMm / 2;
        const origin = activeFrame.trailerPoly ? activeFrame.kingpin : activeFrame.tractorRearAxle;
        const ang = activeFrame.trailerPoly ? activeFrame.trailerAngle : activeFrame.tractorAngle;
        const centerLocalX = activeFrame.trailerPoly
          ? specs.trailerFrontOverhang - specs.trailerLength / 2
          : specs.tractorWheelbase * 0.25;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const toCargoWorld = (lx: number, ly: number): Point2D => ({
          x: origin.x + lx * cos - ly * sin,
          y: origin.y + lx * sin + ly * cos,
        });
        const corners = [
          toCargoWorld(centerLocalX + halfL, -halfW),
          toCargoWorld(centerLocalX + halfL, halfW),
          toCargoWorld(centerLocalX - halfL, halfW),
          toCargoWorld(centerLocalX - halfL, -halfW),
        ];
        ctx.save();
        drawPolylineWorld(ctx, corners, worldToScreen, true);
        ctx.fillStyle = 'rgba(14, 165, 233, 0.34)';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Diagonal lashing X lines + weight label
        const sc = corners.map(worldToScreen);
        ctx.beginPath();
        ctx.moveTo(sc[0].x, sc[0].y);
        ctx.lineTo(sc[2].x, sc[2].y);
        ctx.moveTo(sc[1].x, sc[1].y);
        ctx.lineTo(sc[3].x, sc[3].y);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();

        const mid = worldToScreen(toCargoWorld(centerLocalX, 0));
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.fillText(`BESS ${cargo.weightTon.toFixed(1)}t`, mid.x, mid.y);
        ctx.restore();
      }

      // 9c. 2D CAD Mobile Crane Outriggers, Working Radius, Slewed Boom & Suspended BESS
      if (activeStyle === 'crane' && craneLift.workMode) {
        const liftMetrics = computeCraneLiftMetrics(craneLift, cargo, specs);
        const cos = Math.cos(activeFrame.tractorAngle);
        const sin = Math.sin(activeFrame.tractorAngle);
        const toCraneWorld = (lx: number, ly: number): Point2D => ({
          x: activeFrame.tractorRearAxle.x + lx * cos - ly * sin,
          y: activeFrame.tractorRearAxle.y + lx * sin + ly * cos,
        });

        const pivotW = toCraneWorld(specs.tractorWheelbase * 0.36, 0);
        const pivotS = worldToScreen(pivotW);
        const radiusPx = liftMetrics.workingRadiusM * 1000 * view.pxPerMm;
        const ringColor = !liftMetrics.isSafe
          ? '#ef4444'
          : liftMetrics.utilizationPct >= 80
          ? '#f59e0b'
          : '#2563eb';

        ctx.save();
        // Working radius circle
        ctx.beginPath();
        ctx.arc(pivotS.x, pivotS.y, Math.max(8, radiusPx), 0, Math.PI * 2);
        ctx.fillStyle = !liftMetrics.isSafe
          ? 'rgba(239, 68, 68, 0.08)'
          : 'rgba(37, 99, 235, 0.08)';
        ctx.fill();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // 4 Extended Outrigger H-Beams & Steel Mats (敷鉄板)
        const halfSpanMm = craneLift.outriggerSpanMm / 2;
        const oxFront = specs.tractorWheelbase + Math.min(1200, specs.tractorFrontOverhang * 0.3);
        const oxRear = -Math.min(1700, specs.tractorRearOverhang * 0.55);
        for (const ox of [oxFront, oxRear]) {
          const pL = worldToScreen(toCraneWorld(ox, -halfSpanMm));
          const pR = worldToScreen(toCraneWorld(ox, halfSpanMm));
          ctx.beginPath();
          ctx.moveTo(pL.x, pL.y);
          ctx.lineTo(pR.x, pR.y);
          ctx.strokeStyle = '#eab308';
          ctx.lineWidth = Math.max(2.5, 360 * view.pxPerMm);
          ctx.stroke();

          for (const side of [-1, 1]) {
            const matCenter = toCraneWorld(ox, side * halfSpanMm);
            const matPts = [
              { x: matCenter.x - 725, y: matCenter.y - 725 },
              { x: matCenter.x + 725, y: matCenter.y - 725 },
              { x: matCenter.x + 725, y: matCenter.y + 725 },
              { x: matCenter.x - 725, y: matCenter.y + 725 },
            ];
            drawPolylineWorld(ctx, matPts, worldToScreen, true);
            ctx.fillStyle = 'rgba(71, 85, 105, 0.48)';
            ctx.fill();
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
        }

        // Slewed Telescopic Boom Projection Line
        const slewTotal = activeFrame.tractorAngle + (craneLift.slewAngleDeg * Math.PI) / 180;
        const tipW = {
          x: pivotW.x + Math.cos(slewTotal) * liftMetrics.workingRadiusM * 1000,
          y: pivotW.y + Math.sin(slewTotal) * liftMetrics.workingRadiusM * 1000,
        };
        const tipS = worldToScreen(tipW);
        ctx.beginPath();
        ctx.moveTo(pivotS.x, pivotS.y);
        ctx.lineTo(tipS.x, tipS.y);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = Math.max(4, 620 * view.pxPerMm);
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.strokeStyle = '#18181b';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Suspended BESS Cargo Outline at Hook Tip
        if (cargo.enabled) {
          const halfL = cargo.lengthMm / 2;
          const halfW = cargo.widthMm / 2;
          const scos = Math.cos(slewTotal);
          const ssin = Math.sin(slewTotal);
          const bPts = [
            { x: tipW.x + halfL * scos - -halfW * ssin, y: tipW.y + halfL * ssin + -halfW * scos },
            { x: tipW.x + halfL * scos - halfW * ssin, y: tipW.y + halfL * ssin + halfW * scos },
            { x: tipW.x + -halfL * scos - halfW * ssin, y: tipW.y + -halfL * ssin + halfW * scos },
            { x: tipW.x + -halfL * scos - -halfW * ssin, y: tipW.y + -halfL * ssin + -halfW * scos },
          ];
          drawPolylineWorld(ctx, bPts, worldToScreen, true);
          ctx.fillStyle = 'rgba(14, 165, 233, 0.36)';
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        // Compact Radius & Load Utilization Callout
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = ringColor;
        ctx.textAlign = 'left';
        ctx.fillText(
          `R=${liftMetrics.workingRadiusM.toFixed(1)}m • ${liftMetrics.utilizationPct}% (${liftMetrics.totalSuspendedTon.toFixed(1)}t/${liftMetrics.ratedLoadTon.toFixed(1)}t)`,
          tipS.x + 10,
          tipS.y - 8
        );
        ctx.restore();
      }
    }

    // 9d. 2D Terrain Slope Grade Indicator & Ramp Boundary Contours
    if (terrainSlope.enabled) {
      const dirRad = (terrainSlope.directionDeg * Math.PI) / 180;
      const ux = Math.cos(dirRad);
      const uy = Math.sin(dirRad);
      const px = -uy;
      const py = ux;
      const startMm = terrainSlope.rampStartMm;
      const endMm = terrainSlope.rampStartMm + (terrainSlope.rampLengthMm || 20000);
      const halfSpanMm = 28000;

      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(96, 165, 250, 0.45)' : 'rgba(37, 99, 235, 0.4)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([8, 6]);
      for (const sDist of [startMm, endMm]) {
        const a = worldToScreen({
          x: ux * sDist - px * halfSpanMm,
          y: uy * sDist - py * halfSpanMm,
        });
        const b = worldToScreen({
          x: ux * sDist + px * halfSpanMm,
          y: uy * sDist + py * halfSpanMm,
        });
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Uphill grade arrow at ramp midpoint
      const midDist = (startMm + endMm) / 2;
      const arrStart = worldToScreen({ x: ux * (midDist - 2500), y: uy * (midDist - 2500) });
      const arrEnd = worldToScreen({ x: ux * (midDist + 2500), y: uy * (midDist + 2500) });
      ctx.beginPath();
      ctx.moveTo(arrStart.x, arrStart.y);
      ctx.lineTo(arrEnd.x, arrEnd.y);
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#2563EB';
      ctx.textAlign = 'left';
      ctx.fillText(
        `SLOPE ${terrainSlope.gradePercent >= 0 ? '+' : ''}${terrainSlope.gradePercent.toFixed(1)}%`,
        arrEnd.x + 6,
        arrEnd.y
      );
      ctx.restore();
    }

    // 10. Kinematic Violations Overlay
    if (simulation.violations.length > 0) {
      ctx.save();
      const drawn: Point2D[] = [];
      for (const v of simulation.violations) {
        const tooClose = drawn.some((d) => Math.hypot(d.x - v.x, d.y - v.y) < 3500);
        if (tooClose) continue;
        drawn.push({ x: v.x, y: v.y });
        const sp = worldToScreen({ x: v.x, y: v.y });

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 12, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.stroke();

        const label =
          v.type === 'jackknife'
            ? `Jackknife ${v.actualValue}° (>75°)`
            : `R=${v.actualValue}mm < R_min`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(sp.x + 14, sp.y - 10, tw + 10, 18);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.fillText(label, sp.x + 19, sp.y + 3);
      }
      ctx.restore();
    }

    // 11. Waypoints & Spine Path
    if (layers.waypoints && waypoints.length > 0) {
      ctx.save();
      if (simulation.smoothPath.length > 1) {
        for (let i = 1; i < simulation.smoothPath.length; i++) {
          const p1 = worldToScreen(simulation.smoothPath[i - 1]);
          const p2 = worldToScreen(simulation.smoothPath[i]);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.strokeStyle = simulation.smoothPath[i].reverse ? '#ea580c' : '#059669';
          ctx.lineWidth = 1.5;
          ctx.setLineDash(simulation.smoothPath[i].reverse ? [4, 4] : []);
          ctx.stroke();
        }
        ctx.setLineDash([]);

        // Directional arrowheads along the smooth path (green = forward, orange = reverse)
        const arrowStep = Math.max(18, Math.floor(simulation.smoothPath.length / 14));
        for (let i = Math.floor(arrowStep / 2); i < simulation.smoothPath.length - 1; i += arrowStep) {
          const p1 = worldToScreen(simulation.smoothPath[i - 1]);
          const p2 = worldToScreen(simulation.smoothPath[i]);
          const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          if (segLen < 0.5) continue;
          const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          const sz = 6.5;
          ctx.beginPath();
          ctx.moveTo(p2.x, p2.y);
          ctx.lineTo(p2.x - sz * Math.cos(ang - 0.55), p2.y - sz * Math.sin(ang - 0.55));
          ctx.lineTo(p2.x - sz * Math.cos(ang + 0.55), p2.y - sz * Math.sin(ang + 0.55));
          ctx.closePath();
          ctx.fillStyle = simulation.smoothPath[i].reverse ? '#ea580c' : '#059669';
          ctx.fill();
        }
      }

      if (toolMode === 'draw' && hoverWorld && waypoints.length > 0) {
        const previewGear = autoSwitchGear
          ? resolveAutoGearForNextPoint(waypoints, hoverWorld, drawReverseMode)
          : { reverse: drawReverseMode, autoFlipped: false };
        const lastWp = worldToScreen(waypoints[waypoints.length - 1]);
        const cur = worldToScreen(hoverWorld);
        ctx.beginPath();
        ctx.setLineDash([5, 5]);
        ctx.moveTo(lastWp.x, lastWp.y);
        ctx.lineTo(cur.x, cur.y);
        ctx.strokeStyle = previewGear.reverse ? '#ea580c' : '#059669';
        ctx.lineWidth = previewGear.autoFlipped ? 2.2 : 1.5;
        ctx.stroke();
        ctx.setLineDash([]);

        if (previewGear.autoFlipped) {
          const badge = previewGear.reverse ? '↻ Tự chuyển LÙI / 後退' : '↻ Tự chuyển TIẾN / 前進';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const bw = ctx.measureText(badge).width;
          const midX = (lastWp.x + cur.x) / 2;
          const midY = (lastWp.y + cur.y) / 2;
          ctx.fillStyle = previewGear.reverse ? '#ea580c' : '#059669';
          ctx.fillRect(midX - bw / 2 - 5, midY - 11, bw + 10, 17);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(badge, midX, midY + 1);
          ctx.textAlign = 'left';
        }
      }

      waypoints.forEach((wp, idx) => {
        const sp = worldToScreen(wp);
        const isSel = wp.id === selectedWaypointId;
        const nextWp = idx + 1 < waypoints.length ? waypoints[idx + 1] : null;
        const prevEdgeRev = idx > 0 ? Boolean(wp.reverse) : nextWp ? Boolean(nextWp.reverse) : Boolean(wp.reverse);
        const isGearSwitchCusp = Boolean(idx > 0 && nextWp && prevEdgeRev !== Boolean(nextWp.reverse));

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, isSel ? 7 : isGearSwitchCusp ? 6.5 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = isGearSwitchCusp
          ? nextWp!.reverse
            ? '#ea580c'
            : '#059669'
          : wp.reverse
          ? '#ea580c'
          : '#059669';
        ctx.fill();
        ctx.strokeStyle = isSel ? '#0f172a' : '#ffffff';
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.stroke();

        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'left';
        ctx.fillText(`P${idx + 1}${wp.reverse ? '(R)' : ''}`, sp.x + 9, sp.y - 6);

        if (isGearSwitchCusp && nextWp) {
          const tag = nextWp.reverse ? '↻ LÙI / 後退' : '↻ TIẾN / 前進';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const tw = ctx.measureText(tag).width;
          ctx.fillStyle = nextWp.reverse ? '#ea580c' : '#059669';
          ctx.fillRect(sp.x + 9, sp.y + 4, tw + 8, 16);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(tag, sp.x + 13, sp.y + 15);
        }
      });
      ctx.restore();
    }

    // 11b. Live Freehand / Wall / Building Previews
    if (freehandStroke.length > 1) {
      ctx.save();
      drawPolylineWorld(ctx, freehandStroke, worldToScreen);
      ctx.strokeStyle = drawReverseMode ? '#ea580c' : '#0284c7';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    if (toolMode === 'wall' && draftWallPoints.length > 0) {
      ctx.save();
      const lastPt = draftWallPoints[draftWallPoints.length - 1];
      const snappedHover =
        hoverWorld && shiftPressed ? snapPointOrtho45(lastPt, hoverWorld) : hoverWorld;
      const previewPts = snappedHover ? [...draftWallPoints, snappedHover] : draftWallPoints;
      const preset = BARRIER_STYLE_PRESETS[activeBarrierStyle];
      if (previewPts.length >= 2) {
        drawPolylineWorld(ctx, previewPts, worldToScreen);
        ctx.strokeStyle = activeBarrierStyle === 'guardrail' ? '#0284c7' : '#0369a1';
        ctx.lineWidth = Math.max(4, preset.defaultThicknessMm * view.pxPerMm);
        ctx.setLineDash([7, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (let i = 0; i < draftWallPoints.length; i++) {
        const s = worldToScreen(draftWallPoints[i]);
        ctx.beginPath();
        ctx.arc(s.x, s.y, i === 0 ? 5.5 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? '#059669' : '#0284c7';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      // Live CAD Rubber-band Segment Length & Angle Readout
      if (snappedHover) {
        const dx = snappedHover.x - lastPt.x;
        const dy = snappedHover.y - lastPt.y;
        const segMm = Math.hypot(dx, dy);
        if (segMm > 60) {
          const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
          const sA = worldToScreen(lastPt);
          const sB = worldToScreen(snappedHover);
          const mx = (sA.x + sB.x) / 2;
          const my = (sA.y + sB.y) / 2;
          const readout = `${(segMm / 1000).toFixed(2)}m (${Math.round(segMm)}mm) | ${angDeg.toFixed(1)}°${shiftPressed ? ' [ORTHO]' : ''}`;
          ctx.font = '600 11px "JetBrains Mono", monospace';
          const tw = ctx.measureText(readout).width;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(mx - tw / 2 - 6, my - 24, tw + 12, 18);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(readout, mx, my - 11);
          ctx.textAlign = 'left';
        }
      }
      ctx.restore();
    }

    if (toolMode === 'building' && draftBuildingRect) {
      const a = worldToScreen(draftBuildingRect.start);
      const b = worldToScreen(draftBuildingRect.end);
      const rx = Math.min(a.x, b.x);
      const ry = Math.min(a.y, b.y);
      const rw = Math.abs(b.x - a.x);
      const rh = Math.abs(b.y - a.y);
      const wMm = Math.round(Math.abs(draftBuildingRect.end.x - draftBuildingRect.start.x));
      const dMm = Math.round(Math.abs(draftBuildingRect.end.y - draftBuildingRect.start.y));
      ctx.save();
      ctx.fillStyle = 'rgba(2, 132, 199, 0.16)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
      if (wMm > 200 || dMm > 200) {
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#0369a1';
        ctx.fillText(`${(wMm / 1000).toFixed(1)}m × ${(dMm / 1000).toFixed(1)}m`, rx + 6, ry - 6);
      }
      ctx.restore();
    }

    if (draftCircleObs) {
      const sc = worldToScreen(draftCircleObs.center);
      const rPx = Math.max(6, draftCircleObs.radiusMm * view.pxPerMm);
      ctx.save();
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, rPx, 0, Math.PI * 2);
      ctx.fillStyle =
        draftCircleObs.kind === 'tree' ? 'rgba(22, 163, 74, 0.25)' : 'rgba(245, 158, 11, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0369a1';
      ctx.fillText(`Ø ${((draftCircleObs.radiusMm * 2) / 1000).toFixed(2)}m`, sc.x + rPx + 6, sc.y);
      ctx.restore();
    }

    // 12. Calibration / Angle-Alignment Measurement Line
    if ((toolMode === 'calibrate' || toolMode === 'rotate_align') && calibPoints.length > 0) {
      ctx.save();
      const rawPtB = calibPoints.length > 1 ? calibPoints[1] : hoverWorld || calibPoints[0];
      const ptB =
        calibPoints.length === 1 && shiftPressed
          ? snapPointOrtho45(calibPoints[0], rawPtB)
          : rawPtB;
      const sA = worldToScreen(calibPoints[0]);
      const sB = worldToScreen(ptB);
      ctx.beginPath();
      ctx.moveTo(sA.x, sA.y);
      ctx.lineTo(sB.x, sB.y);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      const dx = ptB.x - calibPoints[0].x;
      const dy = ptB.y - calibPoints[0].y;
      const distMm = Math.hypot(dx, dy);
      const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (distMm > 10) {
        const mx = (sA.x + sB.x) / 2;
        const my = (sA.y + sB.y) / 2;
        const txt = `${(distMm / 1000).toFixed(2)}m (${Math.round(distMm).toLocaleString()}mm) | ${angDeg.toFixed(1)}°`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = '#b45309';
        ctx.fillRect(mx - tw / 2 - 5, my - 22, tw + 10, 17);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(txt, mx, my - 10);
      }

      for (const cp of calibPoints) {
        const sc = worldToScreen(cp);
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#d97706';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 13. Adaptive Nice-Number CAD Scale Bar (1m..200m targeting ~85-150px)
    const candidateBarsMm = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
    let targetBarMm = 10000;
    for (const c of candidateBarsMm) {
      const px = c * view.pxPerMm;
      if (px >= 70 && px <= 190) {
        targetBarMm = c;
        break;
      }
      if (px < 70) targetBarMm = c;
    }
    const barPx = targetBarMm * view.pxPerMm;
    const bx = 58;
    const by = h - 16;
    ctx.save();
    ctx.strokeStyle = isDark ? '#a1a1aa' : '#334155';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(bx, by - 5);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 5);
    ctx.stroke();
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = isDark ? '#a1a1aa' : '#334155';
    ctx.textAlign = 'left';
    ctx.fillText(`${targetBarMm / 1000}m (${targetBarMm.toLocaleString()}mm)`, bx, by - 8);
    ctx.restore();

    ctx.restore();
  }, [
    theme,
    canvasSize,
    view,
    layers,
    bgImage,
    bgImgVersion,
    cadDrawing,
    obstacles,
    collisions,
    selectedObstacleId,
    freehandStroke,
    draftWallPoints,
    activeBarrierStyle,
    shiftPressed,
    draftBuildingRect,
    draftCircleObs,
    simulation,
    specs,
    cargo,
    craneLift,
    terrainSlope,
    waypoints,
    selectedWaypointId,
    toolMode,
    hoverWorld,
    drawReverseMode,
    autoSwitchGear,
    calibPoints,
    currentFrameIndex,
    worldToScreen,
    screenToWorld,
  ]);

  const getCanvasLocal = (e: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const local = getCanvasLocal(e);
    const world = screenToWorld(local.x, local.y);
    setContextMenu(null);

    // Smart CAD Right-Click Handling:
    // - While drawing wall/curb/guardrail: Right-click finishes the barrier cleanly (AutoCAD UX!)
    // - While drawing route points: Right-click finishes drawing
    // - In Select mode: Right-click + drag pans; short Right-click opens CAD Context Menu!
    if (e.button === 2) {
      if (toolMode === 'wall') {
        if (draftWallPoints.length >= 2) {
          commitDraftWall();
        } else {
          setDraftWallPoints([]);
          onChangeToolMode('select');
        }
        return;
      }
      if (toolMode === 'draw') {
        onChangeToolMode('select');
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        type: 'right-pan-or-menu',
        startScreen: local,
        startWorld: world,
        startView: view,
      };
      return;
    }

    if (e.button === 1 || spacePressed || toolMode === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        type: 'pan',
        startScreen: local,
        startWorld: world,
        startView: view,
      };
      return;
    }

    if (e.button !== 0) return;

    if (toolMode === 'calibrate' || toolMode === 'rotate_align') {
      if (calibPoints.length === 0) {
        setCalibPoints([world]);
      } else if (calibPoints.length === 1) {
        const ptB = e.shiftKey || shiftPressed ? snapPointOrtho45(calibPoints[0], world) : world;
        setCalibPoints([calibPoints[0], ptB]);
      } else {
        setCalibPoints([world]);
      }
      return;
    }

    if (toolMode === 'draw') {
      const resolved = autoSwitchGear
        ? resolveAutoGearForNextPoint(waypoints, world, drawReverseMode)
        : { reverse: drawReverseMode, autoFlipped: false };
      if (resolved.autoFlipped) {
        setDrawReverseMode(resolved.reverse);
      }
      const nextWp: Waypoint = {
        id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: Math.round(world.x),
        y: Math.round(world.y),
        reverse: resolved.reverse,
      };
      onChangeWaypoints([...waypoints, nextWp]);
      setSelectedWaypointId(nextWp.id);
      return;
    }

    if (toolMode === 'freehand') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const startPt = { x: Math.round(world.x), y: Math.round(world.y) };
      freehandStrokeRef.current = [startPt];
      setFreehandStroke([startPt]);
      dragStateRef.current = {
        type: 'freehand',
        startScreen: local,
        startWorld: world,
        startView: view,
      };
      return;
    }

    if (toolMode === 'wall') {
      // Pure, crisp CAD polyline vertex placement (no accidental freehand cutoffs!)
      // Hold Shift for 45/90-deg orthogonal snap
      const last = draftWallPoints[draftWallPoints.length - 1];
      const nextPt =
        last && (e.shiftKey || shiftPressed)
          ? snapPointOrtho45(last, world)
          : { x: Math.round(world.x), y: Math.round(world.y) };
      setDraftWallPoints((prev) => [...prev, nextPt]);
      return;
    }

    if (toolMode === 'building') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftBuildingRect({ start: world, end: world });
      dragStateRef.current = {
        type: 'building',
        startScreen: local,
        startWorld: world,
        startView: view,
      };
      return;
    }

    if (toolMode === 'tree' || toolMode === 'pole') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const defaultR = toolMode === 'tree' ? 1400 : 260;
      setDraftCircleObs({
        kind: toolMode,
        center: { x: Math.round(world.x), y: Math.round(world.y) },
        radiusMm: defaultR,
      });
      dragStateRef.current = {
        type: 'circle-obs',
        startScreen: local,
        startWorld: { x: Math.round(world.x), y: Math.round(world.y) },
        startView: view,
        circleKind: toolMode,
      };
      return;
    }

    // Select mode: first check handles of currently selected obstacle
    const hitRadiusMm = 14 / view.pxPerMm;
    const curSelObs = obstacles.find((o) => o.id === selectedObstacleId);
    if (curSelObs && onChangeObstacles) {
      if (curSelObs.kind === 'wall' && curSelObs.points) {
        // 1) Check wall rotation handle above centroid
        const centW = getPolylineCentroid(curSelObs.points);
        const rotHandleW = { x: centW.x, y: centW.y - Math.max(1600, 32 / view.pxPerMm) };
        if (Math.hypot(rotHandleW.x - world.x, rotHandleW.y - world.y) <= hitRadiusMm) {
          onBeginDragHistory?.();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            type: 'obstacle-rotate-wall',
            startScreen: local,
            startWorld: world,
            startView: view,
            obstacleId: curSelObs.id,
            initialObstacle: structuredClone(curSelObs),
            wallCentroid: centW,
            wallStartAngle: Math.atan2(world.y - centW.y, world.x - centW.x),
          };
          return;
        }
        // 2) Check existing vertices
        const vIdx = curSelObs.points.findIndex(
          (p) => Math.hypot(p.x - world.x, p.y - world.y) <= hitRadiusMm
        );
        if (vIdx >= 0) {
          onBeginDragHistory?.();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            type: 'obstacle-move-vertex',
            startScreen: local,
            startWorld: world,
            startView: view,
            obstacleId: curSelObs.id,
            vertexIndex: vIdx,
            initialObstacle: structuredClone(curSelObs),
          };
          return;
        }
        // 3) Check segment midpoints to split & insert new corner vertex cleanly
        for (let i = 0; i < curSelObs.points.length - 1; i++) {
          const midW = {
            x: (curSelObs.points[i].x + curSelObs.points[i + 1].x) / 2,
            y: (curSelObs.points[i].y + curSelObs.points[i + 1].y) / 2,
          };
          if (Math.hypot(midW.x - world.x, midW.y - world.y) <= hitRadiusMm * 0.85) {
            onBeginDragHistory?.();
            const insertedPts = [...curSelObs.points];
            insertedPts.splice(i + 1, 0, { x: Math.round(midW.x), y: Math.round(midW.y) });
            const nextObs: SiteObstacle = { ...curSelObs, points: insertedPts };
            onChangeObstacles(
              obstacles.map((o) => (o.id === curSelObs.id ? nextObs : o)),
              false
            );
            e.currentTarget.setPointerCapture(e.pointerId);
            dragStateRef.current = {
              type: 'obstacle-move-vertex',
              startScreen: local,
              startWorld: world,
              startView: view,
              obstacleId: curSelObs.id,
              vertexIndex: i + 1,
              initialObstacle: structuredClone(nextObs),
            };
            return;
          }
        }
      } else if (curSelObs.kind === 'building' && curSelObs.center) {
        const hw = (curSelObs.widthMm ?? 3000) / 2;
        const hd = (curSelObs.depthMm ?? 2500) / 2;
        const ang = curSelObs.angleRad ?? 0;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const toW = (lx: number, ly: number) => ({
          x: curSelObs.center!.x + lx * cos - ly * sin,
          y: curSelObs.center!.y + lx * sin + ly * cos,
        });
        const rotHandle = toW(0, -hd - 1400);
        if (Math.hypot(rotHandle.x - world.x, rotHandle.y - world.y) <= hitRadiusMm) {
          onBeginDragHistory?.();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            type: 'obstacle-rotate-building',
            startScreen: local,
            startWorld: world,
            startView: view,
            obstacleId: curSelObs.id,
            initialObstacle: structuredClone(curSelObs),
          };
          return;
        }
        const corners = [toW(-hw, -hd), toW(hw, -hd), toW(hw, hd), toW(-hw, hd)];
        if (corners.some((c) => Math.hypot(c.x - world.x, c.y - world.y) <= hitRadiusMm)) {
          onBeginDragHistory?.();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            type: 'obstacle-resize-building',
            startScreen: local,
            startWorld: world,
            startView: view,
            obstacleId: curSelObs.id,
            initialObstacle: structuredClone(curSelObs),
          };
          return;
        }
      } else if ((curSelObs.kind === 'tree' || curSelObs.kind === 'pole') && curSelObs.center) {
        const r = curSelObs.radiusMm ?? (curSelObs.kind === 'tree' ? 1400 : 250);
        const rHandle = { x: curSelObs.center.x + r, y: curSelObs.center.y };
        if (Math.hypot(rHandle.x - world.x, rHandle.y - world.y) <= hitRadiusMm) {
          onBeginDragHistory?.();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStateRef.current = {
            type: 'obstacle-resize-circle',
            startScreen: local,
            startWorld: world,
            startView: view,
            obstacleId: curSelObs.id,
            initialObstacle: structuredClone(curSelObs),
          };
          return;
        }
      }
    }

    // Select mode: check hit on existing waypoint, then obstacles
    const hitWp = waypoints.find((wp) => Math.hypot(wp.x - world.x, wp.y - world.y) <= hitRadiusMm);
    if (hitWp) {
      setSelectedWaypointId(hitWp.id);
      setSelectedObstacleId(null);
      onBeginDragHistory?.();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        type: 'waypoint',
        startScreen: local,
        startWorld: world,
        startView: view,
        waypointId: hitWp.id,
      };
      return;
    }

    const hitObs = [...obstacles].reverse().find((o) => hitTestObstacle(world, o, hitRadiusMm * 0.5));
    if (hitObs) {
      setSelectedObstacleId(hitObs.id);
      setSelectedWaypointId(null);
      onBeginDragHistory?.();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        type: 'obstacle',
        startScreen: local,
        startWorld: world,
        startView: view,
        obstacleId: hitObs.id,
        initialObstacle: structuredClone(hitObs),
      };
      return;
    }

    setSelectedWaypointId(null);
    setSelectedObstacleId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      type: 'pan',
      startScreen: local,
      startWorld: world,
      startView: view,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const local = getCanvasLocal(e);
    const world = screenToWorld(local.x, local.y);
    setHoverWorld(world);

    const drag = dragStateRef.current;
    if (drag.type === 'pan' || drag.type === 'right-pan-or-menu') {
      const movePx = Math.hypot(local.x - drag.startScreen.x, local.y - drag.startScreen.y);
      if (drag.type === 'pan' || movePx > 5) {
        const dx = (local.x - drag.startScreen.x) / drag.startView.pxPerMm;
        const dy = (local.y - drag.startScreen.y) / drag.startView.pxPerMm;
        setView({
          ...drag.startView,
          centerX: drag.startView.centerX - dx,
          centerY: drag.startView.centerY - dy,
        });
      }
    } else if (drag.type === 'waypoint' && drag.waypointId) {
      onChangeWaypoints(
        waypoints.map((wp) =>
          wp.id === drag.waypointId
            ? { ...wp, x: Math.round(world.x), y: Math.round(world.y) }
            : wp
        ),
        false
      );
    } else if (drag.type === 'obstacle' && drag.obstacleId && drag.initialObstacle && onChangeObstacles) {
      const dx = Math.round(world.x - drag.startWorld.x);
      const dy = Math.round(world.y - drag.startWorld.y);
      const initObs = drag.initialObstacle;
      onChangeObstacles(
        obstacles.map((o) => {
          if (o.id !== drag.obstacleId) return o;
          if (initObs.center) {
            return {
              ...o,
              center: { x: initObs.center.x + dx, y: initObs.center.y + dy },
            };
          }
          if (initObs.points) {
            return {
              ...o,
              points: initObs.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            };
          }
          return o;
        }),
        false
      );
    } else if (drag.type === 'obstacle-move-vertex' && drag.obstacleId && drag.vertexIndex !== undefined && onChangeObstacles) {
      onChangeObstacles(
        obstacles.map((o) => {
          if (o.id !== drag.obstacleId || !o.points) return o;
          const nextPts = [...o.points];
          const anchorIdx = drag.vertexIndex! > 0 ? drag.vertexIndex! - 1 : 1;
          const anchor = nextPts[anchorIdx];
          const moved =
            anchor && (e.shiftKey || shiftPressed)
              ? snapPointOrtho45(anchor, world)
              : { x: Math.round(world.x), y: Math.round(world.y) };
          nextPts[drag.vertexIndex!] = moved;
          return { ...o, points: nextPts };
        }),
        false
      );
    } else if (
      drag.type === 'obstacle-rotate-wall' &&
      drag.obstacleId &&
      drag.initialObstacle?.points &&
      drag.wallCentroid &&
      drag.wallStartAngle !== undefined &&
      onChangeObstacles
    ) {
      const c = drag.wallCentroid;
      let deltaRad = Math.atan2(world.y - c.y, world.x - c.x) - drag.wallStartAngle;
      if (e.shiftKey || shiftPressed) {
        const snapRad = Math.PI / 12; // 15-degree snap when Shift held
        deltaRad = Math.round(deltaRad / snapRad) * snapRad;
      }
      const rotated = rotatePolylineAroundCentroid(drag.initialObstacle.points, deltaRad);
      onChangeObstacles(
        obstacles.map((o) => (o.id === drag.obstacleId ? { ...o, points: rotated } : o)),
        false
      );
    } else if (drag.type === 'obstacle-resize-building' && drag.obstacleId && drag.initialObstacle?.center && onChangeObstacles) {
      const c = drag.initialObstacle.center;
      const ang = -(drag.initialObstacle.angleRad ?? 0);
      const dx = world.x - c.x;
      const dy = world.y - c.y;
      const lx = Math.abs(dx * Math.cos(ang) - dy * Math.sin(ang));
      const ly = Math.abs(dx * Math.sin(ang) + dy * Math.cos(ang));
      onChangeObstacles(
        obstacles.map((o) =>
          o.id === drag.obstacleId
            ? {
                ...o,
                widthMm: Math.max(600, Math.round(lx * 2)),
                depthMm: Math.max(600, Math.round(ly * 2)),
              }
            : o
        ),
        false
      );
    } else if (drag.type === 'obstacle-rotate-building' && drag.obstacleId && drag.initialObstacle?.center && onChangeObstacles) {
      const c = drag.initialObstacle.center;
      const nextAngle = Math.atan2(world.y - c.y, world.x - c.x) + Math.PI / 2;
      onChangeObstacles(
        obstacles.map((o) => (o.id === drag.obstacleId ? { ...o, angleRad: nextAngle } : o)),
        false
      );
    } else if (drag.type === 'obstacle-resize-circle' && drag.obstacleId && drag.initialObstacle?.center && onChangeObstacles) {
      const c = drag.initialObstacle.center;
      const rMm = Math.max(150, Math.round(Math.hypot(world.x - c.x, world.y - c.y)));
      onChangeObstacles(
        obstacles.map((o) => (o.id === drag.obstacleId ? { ...o, radiusMm: rMm } : o)),
        false
      );
    } else if (drag.type === 'freehand') {
      const stroke = freehandStrokeRef.current;
      const last = stroke[stroke.length - 1];
      if (!last || Math.hypot(world.x - last.x, world.y - last.y) >= 150) {
        const nextPt = { x: Math.round(world.x), y: Math.round(world.y) };
        const updated = [...stroke, nextPt];
        freehandStrokeRef.current = updated;
        setFreehandStroke(updated);
      }
    } else if (drag.type === 'building') {
      setDraftBuildingRect({ start: drag.startWorld, end: world });
    } else if (drag.type === 'circle-obs' && drag.circleKind) {
      const screenDist = Math.hypot(local.x - drag.startScreen.x, local.y - drag.startScreen.y);
      const worldR = Math.hypot(world.x - drag.startWorld.x, world.y - drag.startWorld.y);
      const defaultR = drag.circleKind === 'tree' ? 1400 : 260;
      setDraftCircleObs({
        kind: drag.circleKind,
        center: drag.startWorld,
        radiusMm: screenDist > 8 ? Math.max(180, Math.round(worldR)) : defaultR,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (drag.type === 'right-pan-or-menu') {
      const localUp = getCanvasLocal(e);
      const movePx = Math.hypot(localUp.x - drag.startScreen.x, localUp.y - drag.startScreen.y);
      if (movePx <= 5) {
        const hitRadiusMm = 14 / view.pxPerMm;
        const hitObs = [...obstacles]
          .reverse()
          .find((o) => hitTestObstacle(drag.startWorld, o, hitRadiusMm * 0.6));
        if (hitObs) {
          setSelectedObstacleId(hitObs.id);
          setSelectedWaypointId(null);
        }
        setContextMenu({
          screenX: Math.min(Math.max(12, localUp.x), Math.max(12, canvasSize.width - 230)),
          screenY: Math.min(Math.max(12, localUp.y), Math.max(12, canvasSize.height - 230)),
          world: drag.startWorld,
          obstacleId: hitObs?.id ?? null,
        });
      }
    } else if (drag.type === 'freehand') {
      const raw = freehandStrokeRef.current;
      if (raw.length >= 2) {
        const simplified = simplifyFreehandPath(raw, drawReverseMode, 450, 2200);
        if (simplified.length >= 2) {
          let combined: Waypoint[];
          if (waypoints.length >= 2) {
            const lastWp = waypoints[waypoints.length - 1];
            const distToLast = Math.hypot(simplified[0].x - lastWp.x, simplified[0].y - lastWp.y);
            const toAppend = distToLast < 1800 ? simplified.slice(1) : simplified;
            combined = toAppend.length > 0 ? [...waypoints, ...toAppend] : waypoints;
          } else {
            combined = simplified;
          }
          if (autoSwitchGear) {
            const auto = assignAutoReverseCusps(combined);
            combined = auto.waypoints;
            const lastGear = combined[combined.length - 1]?.reverse ?? drawReverseMode;
            setDrawReverseMode(lastGear);
          }
          onChangeWaypoints(combined);
        }
      }
      freehandStrokeRef.current = [];
      setFreehandStroke([]);
    } else if (drag.type === 'building' && draftBuildingRect && onChangeObstacles) {
      const { start, end } = draftBuildingRect;
      const dx = Math.abs(end.x - start.x);
      const dy = Math.abs(end.y - start.y);
      const isClick = dx < 400 && dy < 400;
      const widthMm = isClick ? 3500 : Math.max(800, Math.round(dx));
      const depthMm = isClick ? 2500 : Math.max(800, Math.round(dy));
      const center = isClick
        ? { x: Math.round(start.x), y: Math.round(start.y) }
        : { x: Math.round((start.x + end.x) / 2), y: Math.round((start.y + end.y) / 2) };
      const newBldg: SiteObstacle = {
        id: `obs-bldg-${Date.now()}`,
        kind: 'building',
        label: `Công trình ${obstacles.filter((o) => o.kind === 'building').length + 1}`,
        center,
        widthMm,
        depthMm,
        angleRad: 0,
        heightMm: 3500,
      };
      onChangeObstacles([...obstacles, newBldg]);
      setSelectedObstacleId(newBldg.id);
      setDraftBuildingRect(null);
    } else if (drag.type === 'circle-obs' && draftCircleObs && onChangeObstacles) {
      const isTree = draftCircleObs.kind === 'tree';
      const newObs: SiteObstacle = {
        id: `obs-${draftCircleObs.kind}-${Date.now()}`,
        kind: draftCircleObs.kind,
        label: isTree
          ? `Cây xanh ${obstacles.filter((o) => o.kind === 'tree').length + 1}`
          : `Cột ${obstacles.filter((o) => o.kind === 'pole').length + 1}`,
        center: draftCircleObs.center,
        radiusMm: draftCircleObs.radiusMm,
        heightMm: isTree ? 4500 : 3000,
      };
      onChangeObstacles([...obstacles, newObs]);
      setSelectedObstacleId(newObs.id);
      setDraftCircleObs(null);
    }

    if (
      drag.type === 'waypoint' ||
      drag.type === 'obstacle' ||
      drag.type === 'obstacle-move-vertex' ||
      drag.type === 'obstacle-rotate-wall' ||
      drag.type === 'obstacle-resize-building' ||
      drag.type === 'obstacle-rotate-building' ||
      drag.type === 'obstacle-resize-circle'
    ) {
      onEndDragHistory?.();
    }

    if (drag.type !== 'none') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
      dragStateRef.current.type = 'none';
    }
  };

  const wheelStateRef = useRef({ view, canvasSize });
  wheelStateRef.current = { view, canvasSize };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { view: curView, canvasSize: curSize } = wheelStateRef.current;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const beforeX = (sx - curSize.width / 2) / curView.pxPerMm + curView.centerX;
      const beforeY = (sy - curSize.height / 2) / curView.pxPerMm + curView.centerY;

      const zoomFactor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const nextPxPerMm = Math.max(0.0005, Math.min(0.5, curView.pxPerMm * zoomFactor));

      const nextCenterX = beforeX - (sx - curSize.width / 2) / nextPxPerMm;
      const nextCenterY = beforeY - (sy - curSize.height / 2) / nextPxPerMm;

      setView({
        centerX: nextCenterX,
        centerY: nextCenterY,
        pxPerMm: nextPxPerMm,
      });
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  const selectedWp = waypoints.find((w) => w.id === selectedWaypointId) || null;
  const selectedObs = obstacles.find((o) => o.id === selectedObstacleId) || null;

  const handleClearRouteAll = () => {
    setSelectedWaypointId(null);
    freehandStrokeRef.current = [];
    setFreehandStroke([]);
    setAiRouteResult(null);
    setAiRouteError(null);
    if (onClearRoute) {
      onClearRoute();
    } else {
      onChangeWaypoints([]);
    }
  };

  const handleApplyTwoPointScale = () => {
    const measuredMm =
      calibPoints.length === 2
        ? Math.hypot(calibPoints[1].x - calibPoints[0].x, calibPoints[1].y - calibPoints[0].y)
        : 0;
    const rawVal = Number(calibInputVal);
    const realMm = calibUnit === 'm' ? rawVal * 1000 : rawVal;
    if (realMm > 0 && measuredMm > 0) {
      const scaleFactor = realMm / measuredMm;
      onApplyTwoPointCalibration({
        pointA: calibPoints[0],
        pointB: calibPoints[1],
        realMm,
        alignAngle: false,
      });
      const segPx = realMm * view.pxPerMm;
      if (segPx < 20 || segPx > canvasSize.width * 0.85) {
        const targetPxPerMm = Math.max(
          0.0005,
          Math.min(0.5, (canvasSize.width * 0.35) / Math.max(500, realMm))
        );
        setView({
          centerX: calibPoints[0].x,
          centerY: calibPoints[0].y,
          pxPerMm: targetPxPerMm,
        });
      }
      setCalibNotice(
        `${(measuredMm / 1000).toFixed(2)}m → ${(realMm / 1000).toFixed(2)}m (×${scaleFactor.toFixed(2)})`
      );
      setTimeout(() => setCalibNotice(null), 5000);
      setCalibPoints([]);
      onChangeToolMode('select');
    }
  };

  const handleApplyAngleAlign = (targetDeg: number) => {
    if (calibPoints.length !== 2) return;
    const worldDist = Math.hypot(
      calibPoints[1].x - calibPoints[0].x,
      calibPoints[1].y - calibPoints[0].y
    );
    if (worldDist > 0) {
      onApplyTwoPointCalibration({
        pointA: calibPoints[0],
        pointB: calibPoints[1],
        realMm: worldDist,
        targetAngleDeg: targetDeg,
        alignAngle: true,
      });
      setCalibPoints([]);
    }
  };

  return (
    <div className="relative flex-1 h-full overflow-hidden bg-white dark:bg-[#111113] select-none flex flex-col">
      <div ref={containerRef} className="relative flex-1 min-h-0">
        <canvas
          ref={canvasRef}
          data-testid="kiseki-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={() => {
            if (toolMode === 'draw') onChangeToolMode('select');
            if (toolMode === 'wall') commitDraftWall();
          }}
          className={`block w-full h-full touch-none ${
            spacePressed || toolMode === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : toolMode === 'select' || toolMode === 'ai_route'
              ? 'cursor-default'
              : 'cursor-crosshair'
          }`}
        />

        {/* Figma-Style Floating Left-Edge Vertical CAD Toolbar */}
        <FloatingToolbar
          toolMode={toolMode}
          onSelectTool={onChangeToolMode}
          onToggleAiRoute={() => {
            setAiRouteError(null);
            setAiRouteMode(waypoints.length >= 2 ? 'optimize-freehand' : 'auto');
            onChangeToolMode(toolMode === 'ai_route' ? 'select' : 'ai_route');
          }}
          isGeneratingAiRoute={isGeneratingAiRoute}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={onUndo}
          onRedo={onRedo}
          hasRoute={waypoints.length > 0}
          onClearRoute={handleClearRouteAll}
        />

        {/* Compact Bottom-Right Floating Zoom Controls */}
        <FloatingZoomControls
          onZoomIn={() => setView((v) => ({ ...v, pxPerMm: Math.min(0.5, v.pxPerMm * 1.25) }))}
          onZoomOut={() => setView((v) => ({ ...v, pxPerMm: Math.max(0.0005, v.pxPerMm / 1.25) }))}
          onFitView={fitToView}
        />

        {/* Floating Top-Center Contextual Sub-Bar (shown only when drawing/editing/selecting) */}
        <ContextualSubBar
          toolMode={toolMode}
          onChangeToolMode={onChangeToolMode}
          waypoints={waypoints}
          onChangeWaypoints={onChangeWaypoints}
          drawReverseMode={drawReverseMode}
          onChangeDrawReverseMode={setDrawReverseMode}
          autoSwitchGear={autoSwitchGear}
          onChangeAutoSwitchGear={setAutoSwitchGear}
          onClearRouteAll={handleClearRouteAll}
          activeSiteSourceLabel={activeSiteSourceLabel}
          aiRouteMode={aiRouteMode}
          onChangeAiRouteMode={setAiRouteMode}
          aiRouteInstruction={aiRouteInstruction}
          onChangeAiRouteInstruction={setAiRouteInstruction}
          isGeneratingAiRoute={isGeneratingAiRoute}
          onGenerateAiRoute={(overrideMode) => void handleGenerateAiRoute(overrideMode)}
          aiRouteError={aiRouteError}
          onClearAiRouteError={() => setAiRouteError(null)}
          aiRouteResult={aiRouteResult}
          onClearAiRouteResult={() => setAiRouteResult(null)}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          hasUnflippedSharpCusp={hasUnflippedSharpCusp}
          onFixSharpCuspToReverse={() => {
            const fixed = assignAutoReverseCusps(waypoints);
            onChangeWaypoints(fixed.waypoints);
          }}
          activeBarrierStyle={activeBarrierStyle}
          onChangeActiveBarrierStyle={setActiveBarrierStyle}
          draftWallPoints={draftWallPoints}
          onAddDraftWallSegment={(lenM, angleDeg) => {
            const lenMm = lenM * 1000;
            const angRad = (angleDeg * Math.PI) / 180;
            const last = draftWallPoints[draftWallPoints.length - 1];
            if (last && lenMm > 50) {
              setDraftWallPoints((prev) => [
                ...prev,
                {
                  x: Math.round(last.x + Math.cos(angRad) * lenMm),
                  y: Math.round(last.y + Math.sin(angRad) * lenMm),
                },
              ]);
            }
          }}
          onCommitDraftWall={() => commitDraftWall()}
          onResetDraftWall={() => setDraftWallPoints([])}
          quickSegLenM={quickSegLenM}
          onChangeQuickSegLenM={setQuickSegLenM}
          quickSegAngleDeg={quickSegAngleDeg}
          onChangeQuickSegAngleDeg={setQuickSegAngleDeg}
          calibPoints={calibPoints}
          onClearCalibPoints={() => setCalibPoints([])}
          calibInputVal={calibInputVal}
          onChangeCalibInputVal={setCalibInputVal}
          calibUnit={calibUnit}
          onChangeCalibUnit={(unit) => {
            if (unit === calibUnit) return;
            const num = Number(calibInputVal);
            if (Number.isFinite(num) && num > 0) {
              setCalibInputVal(
                unit === 'm' ? String(Number((num / 1000).toFixed(3))) : String(Math.round(num * 1000))
              );
            }
            setCalibUnit(unit);
          }}
          onApplyCalibration={handleApplyTwoPointScale}
          calibNotice={calibNotice}
          onFitToView={fitToView}
          hasScalableDrawing={hasScalableDrawing}
          activeDrawingAngleDeg={activeDrawingAngleDeg}
          onRotateActiveDrawingDeg={onRotateActiveDrawingDeg}
          calibAngleDeg={calibAngleDeg}
          onChangeCalibAngleDeg={setCalibAngleDeg}
          onApplyAngleAlign={handleApplyAngleAlign}
          selectedWp={selectedWp}
          onSelectWaypointId={setSelectedWaypointId}
          selectedObs={selectedObs}
          obstacles={obstacles}
          onChangeObstacles={onChangeObstacles}
          onSelectObstacleId={setSelectedObstacleId}
        />

        {/* Right-Click Quick CAD Context Menu */}
        {contextMenu && (
          <div
            role="menu"
            style={{ left: contextMenu.screenX, top: contextMenu.screenY }}
            className="absolute z-40 w-52 bg-white dark:bg-[#1F1F23] border border-[#E4E4E7] dark:border-[#2E2E33] rounded-md shadow-xl py-1 text-xs text-zinc-800 dark:text-zinc-200"
          >
            {contextMenu.obstacleId ? (
              (() => {
                const targetObs = obstacles.find((o) => o.id === contextMenu.obstacleId);
                if (!targetObs) return null;
                return (
                  <>
                    <div className="px-3 py-1 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800 truncate">
                      {targetObs.label}
                    </div>
                    {targetObs.kind === 'wall' && targetObs.points && onChangeObstacles && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const rotated = rotatePolylineAroundCentroid(targetObs.points!, Math.PI / 4);
                            onChangeObstacles(
                              obstacles.map((o) => (o.id === targetObs.id ? { ...o, points: rotated } : o))
                            );
                            setContextMenu(null);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
                        >
                          <span>{t.subbar.rotate45}</span>
                          <span className="font-mono text-[10px] text-zinc-400">45°</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const rotated = rotatePolylineAroundCentroid(targetObs.points!, Math.PI / 2);
                            onChangeObstacles(
                              obstacles.map((o) => (o.id === targetObs.id ? { ...o, points: rotated } : o))
                            );
                            setContextMenu(null);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
                        >
                          <span>{t.subbar.rotate90}</span>
                          <span className="font-mono text-[10px] text-zinc-400">90°</span>
                        </button>
                      </>
                    )}
                    {targetObs.kind === 'building' && onChangeObstacles && (
                      <button
                        type="button"
                        onClick={() => {
                          onChangeObstacles(
                            obstacles.map((o) =>
                              o.id === targetObs.id
                                ? { ...o, angleRad: (o.angleRad ?? 0) + Math.PI / 2 }
                                : o
                            )
                          );
                          setContextMenu(null);
                        }}
                        className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        {t.subbar.rotate90}
                      </button>
                    )}
                    {onChangeObstacles && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const clone = duplicateObstacleWithOffset(targetObs, 1500);
                            onChangeObstacles([...obstacles, clone]);
                            setSelectedObstacleId(clone.id);
                            setContextMenu(null);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          {t.subbar.duplicate15m}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeObstacles(obstacles.filter((o) => o.id !== targetObs.id));
                            setSelectedObstacleId(null);
                            setContextMenu(null);
                          }}
                          className="w-full text-left px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer border-t border-zinc-200 dark:border-zinc-800"
                        >
                          {t.subbar.deleteItem}
                        </button>
                      </>
                    )}
                  </>
                );
              })()
            ) : (
              <>
                <div className="px-3 py-1 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
                  {t.subbar.quickMenuTitle}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveBarrierStyle('curb');
                    onChangeToolMode('wall');
                    setDraftWallPoints([
                      { x: Math.round(contextMenu.world.x), y: Math.round(contextMenu.world.y) },
                    ]);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {t.subbar.quickDrawCurb}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveBarrierStyle('guardrail');
                    onChangeToolMode('wall');
                    setDraftWallPoints([
                      { x: Math.round(contextMenu.world.x), y: Math.round(contextMenu.world.y) },
                    ]);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {t.subbar.quickDrawGuardrail}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveBarrierStyle('wall');
                    onChangeToolMode('wall');
                    setDraftWallPoints([
                      { x: Math.round(contextMenu.world.x), y: Math.round(contextMenu.world.y) },
                    ]);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {t.subbar.quickDrawWall}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onChangeObstacles) {
                      const bldg: SiteObstacle = {
                        id: `obs-bldg-${Date.now()}`,
                        kind: 'building',
                        label: `${t.toolbar.obstacle} ${obstacles.filter((o) => o.kind === 'building').length + 1}`,
                        center: {
                          x: Math.round(contextMenu.world.x),
                          y: Math.round(contextMenu.world.y),
                        },
                        widthMm: 3500,
                        depthMm: 2500,
                        angleRad: 0,
                        heightMm: 3500,
                      };
                      onChangeObstacles([...obstacles, bldg]);
                      setSelectedObstacleId(bldg.id);
                    }
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer border-t border-zinc-200 dark:border-zinc-800"
                >
                  {t.subbar.quickPlaceBuilding}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeToolMode('draw');
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {t.subbar.quickDrawRoute}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeToolMode('freehand');
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {t.subbar.quickDrawFreehand}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeToolMode('ai_route');
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[#2563EB] font-medium hover:bg-[#2563EB]/10 cursor-pointer border-t border-zinc-200 dark:border-zinc-800"
                >
                  {t.subbar.quickAiRoute}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
