import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  MousePointer,
  PenTool,
  Spline,
  Hand,
  Ruler,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Trash2,
  ArrowLeftRight,
  Plus,
  BrickWall,
  Building2,
  Trees,
  CircleDot,
  Check,
} from 'lucide-react';
import type {
  BackgroundImageState,
  CadDrawingState,
  LayerVisibility,
  ObstacleCollision,
  Point2D,
  SimulationFrame,
  SimulationResult,
  SiteObstacle,
  VehicleSpecs,
  Waypoint,
} from '../types/kiseki';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from '../utils/demoScene';
import { simplifyFreehandPath } from '../utils/kinematics';
import type { CalibrationMeasurement } from '../utils/calibration';
import { PlaybackHud } from './PlaybackHud';

export type ToolMode =
  | 'select'
  | 'draw'
  | 'freehand'
  | 'wall'
  | 'building'
  | 'tree'
  | 'pole'
  | 'pan'
  | 'calibrate';

export interface KisekiCanvasHandle {
  exportPng: () => void;
  fitToView: () => void;
}

interface KisekiCanvasProps {
  specs: VehicleSpecs;
  waypoints: Waypoint[];
  onChangeWaypoints: (next: Waypoint[]) => void;
  simulation: SimulationResult;
  layers: LayerVisibility;
  bgImage: BackgroundImageState | null;
  cadDrawing?: CadDrawingState | null;
  obstacles?: SiteObstacle[];
  onChangeObstacles?: (next: SiteObstacle[]) => void;
  selectedObstacleId?: string | null;
  onSelectObstacleId?: (id: string | null) => void;
  collisions?: ObstacleCollision[];
  onApplyTwoPointCalibration: (measurement: CalibrationMeasurement) => void;
  toolMode: ToolMode;
  onChangeToolMode: (mode: ToolMode) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  currentFrameIndex: number;
  onChangeFrameIndex: (idx: number) => void;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
  hideBottomHud?: boolean;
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

  // Draw Trailer first (underneath fifth wheel)
  if (frame.trailerPoly && specs.vehicleType === 'tractor-trailer') {
    const L2 = specs.trailerLength;
    const W2 = specs.trailerWidth || specs.tractorWidth;
    const Lt = specs.kingpinToRear;
    const FOH2 = specs.trailerFrontOverhang;
    const ROH2 = Math.max(200, L2 - FOH2 - Lt);

    const trailerFill =
      mode === 'active'
        ? frame.jackknifeViolation
          ? 'rgba(220, 38, 38, 0.18)'
          : 'rgba(14, 165, 233, 0.14)'
        : 'none';
    const trailerStroke =
      mode === 'active'
        ? frame.jackknifeViolation
          ? '#dc2626'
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
          drawLocalRect(tireOrigin, frame.trailerAngle, -460, 460, 140, '#1e293b', '#0f172a', 1);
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

    if (mode === 'active' && pxPerMm > 0.015) {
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
  }

  // Draw Tractor / Rigid Truck
  const L1 = specs.tractorWheelbase;
  const W1 = specs.tractorWidth;
  const FOH1 = specs.tractorFrontOverhang;
  const ROH1 = specs.tractorRearOverhang;

  const tractorFill =
    mode === 'active'
      ? frame.turnRadiusViolation
        ? 'rgba(220, 38, 38, 0.22)'
        : 'rgba(2, 132, 199, 0.20)'
      : 'none';
  const tractorStroke =
    mode === 'active'
      ? frame.turnRadiusViolation
        ? '#dc2626'
        : '#0f172a'
      : mode === 'start'
      ? '#059669'
      : mode === 'end'
      ? '#7c3aed'
      : '#64748b';

  if (!isGhost) {
    const steerRad = (frame.steeringAngleDeg * Math.PI) / 180;
    for (const w of frame.tractorFrontWheels) {
      drawLocalRect(w, frame.tractorAngle + steerRad, -480, 480, 145, '#0f172a', '#0f172a', 1);
    }
    for (const w of frame.tractorRearWheels) {
      drawLocalRect(w, frame.tractorAngle, -480, 480, 165, '#0f172a', '#0f172a', 1);
    }
  }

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
    drawLocalRect(
      frame.tractorRearAxle,
      frame.tractorAngle,
      L1 + FOH1 - 650,
      L1 + FOH1 - 160,
      W1 / 2 - 220,
      mode === 'active' ? 'rgba(56, 189, 248, 0.35)' : 'none',
      tractorStroke,
      1
    );

    if (specs.vehicleType === 'tractor-trailer') {
      const kp = toScreen(frame.kingpin);
      ctx.beginPath();
      ctx.arc(kp.x, kp.y, Math.max(3, 180 * pxPerMm), 0, Math.PI * 2);
      ctx.fillStyle = frame.jackknifeViolation ? '#dc2626' : '#0284c7';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  if ((mode === 'start' || mode === 'end') && pxPerMm > 0.008) {
    const labelOffsetX =
      mode === 'start'
        ? -Math.sin(frame.tractorAngle) * (W1 / 2 + 1200)
        : Math.cos(frame.tractorAngle) * (L1 + FOH1 + 1100);
    const labelOffsetY =
      mode === 'start'
        ? Math.cos(frame.tractorAngle) * (W1 / 2 + 1200)
        : Math.sin(frame.tractorAngle) * (L1 + FOH1 + 1100);
    const labelPos = toScreen({
      x: frame.tractorRearAxle.x + labelOffsetX,
      y: frame.tractorRearAxle.y + labelOffsetY,
    });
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
  toolMode,
  onChangeToolMode,
  isPlaying,
  onTogglePlay,
  currentFrameIndex,
  onChangeFrameIndex,
  playbackSpeed,
  onChangePlaybackSpeed,
  hideBottomHud = false,
  ref,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenOutlineRef = useRef<HTMLCanvasElement | null>(null);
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
  const [hoverWorld, setHoverWorld] = useState<Point2D | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  // Freehand, wall, building, circle obstacle draft states
  const [freehandStroke, setFreehandStroke] = useState<Point2D[]>([]);
  const freehandStrokeRef = useRef<Point2D[]>([]);
  const [draftWallPoints, setDraftWallPoints] = useState<Point2D[]>([]);
  const [draftFreehandWall, setDraftFreehandWall] = useState<Point2D[]>([]);
  const draftFreehandWallRef = useRef<Point2D[]>([]);
  const [draftBuildingRect, setDraftBuildingRect] = useState<{ start: Point2D; end: Point2D } | null>(null);
  const [draftCircleObs, setDraftCircleObs] = useState<{ kind: 'tree' | 'pole'; center: Point2D; radiusMm: number } | null>(null);

  // Calibration state (Length + Angle)
  const [calibPoints, setCalibPoints] = useState<Point2D[]>([]);
  const [calibInputMm, setCalibInputMm] = useState('10000');
  const [calibAngleDeg, setCalibAngleDeg] = useState('0');
  const [calibAlignAngle, setCalibAlignAngle] = useState(true);

  // Dragging refs
  const dragStateRef = useRef<{
    type:
      | 'none'
      | 'pan'
      | 'waypoint'
      | 'obstacle'
      | 'obstacle-resize-building'
      | 'obstacle-rotate-building'
      | 'obstacle-resize-circle'
      | 'obstacle-move-vertex'
      | 'freehand'
      | 'wall-freehand'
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
  }>({
    type: 'none',
    startScreen: { x: 0, y: 0 },
    startWorld: { x: 0, y: 0 },
    startView: view,
  });

  // Load background HTMLImageElement when bgImage.dataUrl changes
  useEffect(() => {
    if (!bgImage) {
      loadedBgImgRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      loadedBgImgRef.current = img;
    };
    img.src = bgImage.dataUrl;
  }, [bgImage?.dataUrl]);

  // Fit view helper
  const fitToView = useCallback(() => {
    const w = canvasSize.width;
    const h = canvasSize.height;
    let minX = -24500;
    let maxX = 29000;
    let minY = -6000;
    let maxY = 23500;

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
      const wMm = bgImage.naturalWidth * bgImage.mmPerPixel;
      const hMm = bgImage.naturalHeight * bgImage.mmPerPixel;
      minX = bgImage.offsetX - 3000;
      maxX = bgImage.offsetX + wMm + 3000;
      minY = bgImage.offsetY - 3000;
      maxY = bgImage.offsetY + hMm + 3000;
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

    const spanX = Math.max(5000, maxX - minX);
    const spanY = Math.max(5000, maxY - minY);
    const pad = 0.88;
    const pxPerMm = Math.min((w * pad) / spanX, (h * pad) / spanY);
    setView({
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      pxPerMm: Math.max(0.002, Math.min(0.18, pxPerMm)),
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

  const commitDraftWall = useCallback(() => {
    if (draftWallPoints.length >= 2 && onChangeObstacles) {
      const newWall: SiteObstacle = {
        id: `obs-wall-${Date.now()}`,
        kind: 'wall',
        label: `Bức tường ${obstacles.filter((o) => o.kind === 'wall').length + 1}`,
        points: draftWallPoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
        thicknessMm: 280,
        heightMm: 2200,
      };
      onChangeObstacles([...obstacles, newWall]);
      setSelectedObstacleId(newWall.id);
    }
    setDraftWallPoints([]);
  }, [draftWallPoints, obstacles, onChangeObstacles]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        setCalibPoints([]);
        setDraftWallPoints([]);
        setDraftBuildingRect(null);
        freehandStrokeRef.current = [];
        setFreehandStroke([]);
        onChangeToolMode('select');
      } else if (e.key === 'Enter' && toolMode === 'wall') {
        commitDraftWall();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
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
  }, [toolMode, onChangeToolMode, commitDraftWall]);

  useEffect(() => {
    if (toolMode !== 'calibrate') setCalibPoints([]);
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

    // 1. CAD drafting backdrop
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    // 2. Adaptive CAD Grid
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
        ctx.strokeStyle = isMajor ? '#e2e8f0' : '#f1f5f9';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      for (let gy = startY; gy <= botRight.y; gy += stepMm) {
        const sy = (gy - view.centerY) * view.pxPerMm + h / 2;
        const isMajor = Math.abs(gy % 5000) < 1;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.strokeStyle = isMajor ? '#e2e8f0' : '#f1f5f9';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 3. Uploaded Background PDF / Drone Image (with rotation support)
    if (bgImage && loadedBgImgRef.current) {
      const img = loadedBgImgRef.current;
      const topLeft = worldToScreen({ x: bgImage.offsetX, y: bgImage.offsetY });
      const drawW = img.naturalWidth * bgImage.mmPerPixel * view.pxPerMm;
      const drawH = img.naturalHeight * bgImage.mmPerPixel * view.pxPerMm;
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
      ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.fill();

      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = '#94a3b8';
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

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      for (const poly of DEMO_ROAD_POLYLINES) {
        drawPolylineWorld(ctx, poly, worldToScreen);
        ctx.stroke();
      }

      for (const pillar of DEMO_GATE_PILLARS) {
        const tl = worldToScreen({ x: pillar.x, y: pillar.y });
        const pw = pillar.w * view.pxPerMm;
        const ph = pillar.h * view.pxPerMm;
        ctx.fillStyle = '#475569';
        ctx.fillRect(tl.x, tl.y, pw, ph);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.strokeRect(tl.x, tl.y, pw, ph);
      }

      const drawDimLine = (a: Point2D, b: Point2D, label: string, vertical = false) => {
        const sa = worldToScreen(a);
        const sb = worldToScreen(b);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();

        ctx.font = '600 11px "JetBrains Mono", monospace';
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
          const thickPx = Math.max(4, (obs.thicknessMm ?? 280) * view.pxPerMm);
          ctx.lineCap = 'square';
          ctx.lineJoin = 'miter';
          drawPolylineWorld(ctx, obs.points, worldToScreen);
          if (isSel) {
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = thickPx + 4;
            ctx.stroke();
          }
          ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
          ctx.lineWidth = thickPx;
          ctx.stroke();
          ctx.strokeStyle = isHit ? '#fecaca' : '#cbd5e1';
          ctx.lineWidth = Math.max(1.5, thickPx * 0.35);
          ctx.stroke();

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

    // 5. Swept Area Polygon (20% uniform fill)
    if (layers.sweptArea && simulation.frames.length > 0) {
      if (!offscreenRef.current) offscreenRef.current = document.createElement('canvas');
      const off = offscreenRef.current;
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
        ctx.save();
        ctx.globalAlpha = 0.2;
        ctx.drawImage(off, 0, 0);
        ctx.restore();
      }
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

    // 8. Exact Outer Body Envelope
    if (layers.outerBody && simulation.frames.length > 0) {
      if (!offscreenOutlineRef.current) offscreenOutlineRef.current = document.createElement('canvas');
      const outOff = offscreenOutlineRef.current;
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
        ctx.drawImage(outOff, 0, 0);
      }
    }

    // 9. Ghost Frames & Start/End/Active Vehicles
    if (simulation.frames.length > 0) {
      if (layers.ghostFrames && simulation.frames.length > 10) {
        const fractions = [0.22, 0.45, 0.68, 0.85];
        for (const frac of fractions) {
          const idx = Math.floor((simulation.frames.length - 1) * frac);
          drawDetailedVehicle(ctx, simulation.frames[idx], specs, worldToScreen, view.pxPerMm, 'ghost');
        }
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
      drawDetailedVehicle(ctx, simulation.frames[clampedIdx], specs, worldToScreen, view.pxPerMm, 'active');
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
      }

      if (toolMode === 'draw' && hoverWorld && waypoints.length > 0) {
        const lastWp = worldToScreen(waypoints[waypoints.length - 1]);
        const cur = worldToScreen(hoverWorld);
        ctx.beginPath();
        ctx.setLineDash([5, 5]);
        ctx.moveTo(lastWp.x, lastWp.y);
        ctx.lineTo(cur.x, cur.y);
        ctx.strokeStyle = drawReverseMode ? '#ea580c' : '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      waypoints.forEach((wp, idx) => {
        const sp = worldToScreen(wp);
        const isSel = wp.id === selectedWaypointId;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, isSel ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = wp.reverse ? '#ea580c' : '#059669';
        ctx.fill();
        ctx.strokeStyle = isSel ? '#0f172a' : '#ffffff';
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.stroke();

        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'left';
        ctx.fillText(`P${idx + 1}${wp.reverse ? '(R)' : ''}`, sp.x + 9, sp.y - 6);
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
      const previewPts = hoverWorld ? [...draftWallPoints, hoverWorld] : draftWallPoints;
      if (previewPts.length >= 2) {
        drawPolylineWorld(ctx, previewPts, worldToScreen);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = Math.max(4, 280 * view.pxPerMm);
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const dp of draftWallPoints) {
        const s = worldToScreen(dp);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0284c7';
        ctx.fill();
      }
      ctx.restore();
    }

    if (draftFreehandWall.length > 1) {
      ctx.save();
      drawPolylineWorld(ctx, draftFreehandWall, worldToScreen);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = Math.max(4, 280 * view.pxPerMm);
      ctx.lineCap = 'round';
      ctx.stroke();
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

    // 12. Calibration Measurement Line (with live Length & Angle readout)
    if (toolMode === 'calibrate' && calibPoints.length > 0) {
      ctx.save();
      const ptB = calibPoints.length > 1 ? calibPoints[1] : hoverWorld || calibPoints[0];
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
      if (distMm > 50) {
        const mx = (sA.x + sB.x) / 2;
        const my = (sA.y + sB.y) / 2;
        const txt = `${Math.round(distMm).toLocaleString()}mm | ${angDeg.toFixed(1)}°`;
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

    // 13. Scale Bar
    const targetBarMm = view.pxPerMm < 0.012 ? 10000 : 5000;
    const barPx = targetBarMm * view.pxPerMm;
    const bx = 18;
    const by = h - (hideBottomHud ? 18 : 76);
    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx, by - 5);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 5);
    ctx.stroke();
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'left';
    ctx.fillText(`${targetBarMm / 1000}m (${targetBarMm.toLocaleString()}mm)`, bx, by - 8);
    ctx.restore();

    ctx.restore();
  }, [
    canvasSize,
    view,
    layers,
    bgImage,
    cadDrawing,
    obstacles,
    collisions,
    selectedObstacleId,
    freehandStroke,
    draftWallPoints,
    draftFreehandWall,
    draftBuildingRect,
    draftCircleObs,
    simulation,
    specs,
    waypoints,
    selectedWaypointId,
    toolMode,
    hoverWorld,
    drawReverseMode,
    calibPoints,
    currentFrameIndex,
    hideBottomHud,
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

    if (toolMode === 'calibrate') {
      if (calibPoints.length < 2) {
        setCalibPoints((prev) => [...prev, world]);
      } else {
        setCalibPoints([world]);
      }
      return;
    }

    if (toolMode === 'draw') {
      const nextWp: Waypoint = {
        id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: Math.round(world.x),
        y: Math.round(world.y),
        reverse: drawReverseMode,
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
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = { x: Math.round(world.x), y: Math.round(world.y) };
      draftFreehandWallRef.current = [pt];
      dragStateRef.current = {
        type: 'wall-freehand',
        startScreen: local,
        startWorld: world,
        startView: view,
      };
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
        const vIdx = curSelObs.points.findIndex(
          (p) => Math.hypot(p.x - world.x, p.y - world.y) <= hitRadiusMm
        );
        if (vIdx >= 0) {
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
    if (drag.type === 'pan') {
      const dx = (local.x - drag.startScreen.x) / drag.startView.pxPerMm;
      const dy = (local.y - drag.startScreen.y) / drag.startView.pxPerMm;
      setView({
        ...drag.startView,
        centerX: drag.startView.centerX - dx,
        centerY: drag.startView.centerY - dy,
      });
    } else if (drag.type === 'waypoint' && drag.waypointId) {
      onChangeWaypoints(
        waypoints.map((wp) =>
          wp.id === drag.waypointId
            ? { ...wp, x: Math.round(world.x), y: Math.round(world.y) }
            : wp
        )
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
        })
      );
    } else if (drag.type === 'obstacle-move-vertex' && drag.obstacleId && drag.vertexIndex !== undefined && onChangeObstacles) {
      onChangeObstacles(
        obstacles.map((o) => {
          if (o.id !== drag.obstacleId || !o.points) return o;
          const nextPts = [...o.points];
          nextPts[drag.vertexIndex!] = { x: Math.round(world.x), y: Math.round(world.y) };
          return { ...o, points: nextPts };
        })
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
        )
      );
    } else if (drag.type === 'obstacle-rotate-building' && drag.obstacleId && drag.initialObstacle?.center && onChangeObstacles) {
      const c = drag.initialObstacle.center;
      const nextAngle = Math.atan2(world.y - c.y, world.x - c.x) + Math.PI / 2;
      onChangeObstacles(
        obstacles.map((o) => (o.id === drag.obstacleId ? { ...o, angleRad: nextAngle } : o))
      );
    } else if (drag.type === 'obstacle-resize-circle' && drag.obstacleId && drag.initialObstacle?.center && onChangeObstacles) {
      const c = drag.initialObstacle.center;
      const rMm = Math.max(150, Math.round(Math.hypot(world.x - c.x, world.y - c.y)));
      onChangeObstacles(
        obstacles.map((o) => (o.id === drag.obstacleId ? { ...o, radiusMm: rMm } : o))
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
    } else if (drag.type === 'wall-freehand') {
      const stroke = draftFreehandWallRef.current;
      const last = stroke[stroke.length - 1];
      if (!last || Math.hypot(world.x - last.x, world.y - last.y) >= 180) {
        const nextPt = { x: Math.round(world.x), y: Math.round(world.y) };
        const updated = [...stroke, nextPt];
        draftFreehandWallRef.current = updated;
        if (Math.hypot(local.x - drag.startScreen.x, local.y - drag.startScreen.y) > 10) {
          setDraftFreehandWall(updated);
        }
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
    if (drag.type === 'freehand') {
      const raw = freehandStrokeRef.current;
      if (raw.length >= 2) {
        const simplified = simplifyFreehandPath(raw, drawReverseMode, 450, 2200);
        if (simplified.length >= 2) {
          onChangeWaypoints(simplified);
        }
      }
      freehandStrokeRef.current = [];
      setFreehandStroke([]);
    } else if (drag.type === 'wall-freehand') {
      const screenDist = Math.hypot(
        e.clientX - e.currentTarget.getBoundingClientRect().left - drag.startScreen.x,
        e.clientY - e.currentTarget.getBoundingClientRect().top - drag.startScreen.y
      );
      const raw = draftFreehandWallRef.current;
      if (screenDist > 12 && raw.length >= 3 && onChangeObstacles) {
        const simplified = simplifyFreehandPath(raw, false, 250, 600).map((p) => ({
          x: p.x,
          y: p.y,
        }));
        if (simplified.length >= 2) {
          const newWall: SiteObstacle = {
            id: `obs-wall-${Date.now()}`,
            kind: 'wall',
            label: `Tường tự do ${obstacles.filter((o) => o.kind === 'wall').length + 1}`,
            points: simplified,
            thicknessMm: 280,
            heightMm: 2200,
          };
          onChangeObstacles([...obstacles, newWall]);
          setSelectedObstacleId(newWall.id);
        }
      } else {
        // Short click adds a crisp polyline corner to draftWallPoints
        setDraftWallPoints((prev) => [
          ...prev,
          { x: Math.round(drag.startWorld.x), y: Math.round(drag.startWorld.y) },
        ]);
      }
      draftFreehandWallRef.current = [];
      setDraftFreehandWall([]);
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

    if (drag.type !== 'none') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
      dragStateRef.current.type = 'none';
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const zoomFactor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextPxPerMm = Math.max(0.002, Math.min(0.25, view.pxPerMm * zoomFactor));

    const nextCenterX = before.x - (sx - canvasSize.width / 2) / nextPxPerMm;
    const nextCenterY = before.y - (sy - canvasSize.height / 2) / nextPxPerMm;

    setView({
      centerX: nextCenterX,
      centerY: nextCenterY,
      pxPerMm: nextPxPerMm,
    });
  };

  const selectedWp = waypoints.find((w) => w.id === selectedWaypointId) || null;
  const selectedObs = obstacles.find((o) => o.id === selectedObstacleId) || null;

  return (
    <div ref={containerRef} className="relative flex-1 h-full overflow-hidden bg-slate-50 select-none flex flex-col">
      <div className="relative flex-1 min-h-0">
        <canvas
          ref={canvasRef}
          data-testid="kiseki-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={() => {
            if (toolMode === 'draw') onChangeToolMode('select');
            if (toolMode === 'wall') commitDraftWall();
          }}
          onWheel={handleWheel}
          className={`block w-full h-full touch-none ${
            spacePressed || toolMode === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : toolMode === 'select'
              ? 'cursor-default'
              : 'cursor-crosshair'
          }`}
        />

        {/* Top-Left Floating CAD & Obstacle Toolbar */}
        <div className="absolute top-3 left-3 max-w-[calc(100%-24px)] flex flex-wrap items-center gap-1 bg-white/95 border border-slate-200 rounded-md p-1 shadow-xs">
          <button
            type="button"
            onClick={() => onChangeToolMode('select')}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'select' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <MousePointer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chọn</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('draw')}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'draw' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Vẽ điểm</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('freehand')}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'freehand' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Spline className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Vẽ tự do</span>
          </button>

          <div className="w-px h-5 bg-slate-200 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onChangeToolMode('wall')}
            title="Vẽ tường bao / hàng rào"
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'wall' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <BrickWall className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tường</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('building')}
            title="Kéo hoặc click đặt nhà / vật cản khối"
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'building' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Vật cản</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('tree')}
            title="Click để đặt cây xanh"
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'tree' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Trees className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cây</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('pole')}
            title="Click để đặt cột / trụ"
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'pole' ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cột</span>
          </button>

          <div className="w-px h-5 bg-slate-200 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onChangeToolMode('pan')}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'pan' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Hand className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Kéo</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeToolMode('calibrate')}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              toolMode === 'calibrate' ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Đo tỷ lệ</span>
          </button>

          <div className="w-px h-5 bg-slate-200 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            aria-label="Phóng to"
            onClick={() => setView((v) => ({ ...v, pxPerMm: Math.min(0.25, v.pxPerMm * 1.25) }))}
            className="p-1.5 text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Thu nhỏ"
            onClick={() => setView((v) => ({ ...v, pxPerMm: Math.max(0.002, v.pxPerMm / 1.25) }))}
            className="p-1.5 text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Vừa khung hình"
            onClick={fitToView}
            className="p-1.5 text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Contextual Bar for Draw / Freehand */}
        {(toolMode === 'draw' || toolMode === 'freehand') && (
          <div className="absolute top-15 left-3 bg-white/95 border border-sky-200 rounded-md px-3 py-2 shadow-xs flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-700 font-medium">
              {toolMode === 'freehand'
                ? 'Kéo giữ chuột để vẽ đường đi tự do (thả chuột để làm mượt)'
                : `Click bản vẽ để thêm điểm (${waypoints.length} điểm)`}
            </span>
            <button
              type="button"
              onClick={() => setDrawReverseMode((r) => !r)}
              className={`px-2 py-1 rounded border text-xs font-medium cursor-pointer ${
                drawReverseMode
                  ? 'bg-orange-50 border-orange-400 text-orange-800'
                  : 'bg-emerald-50 border-emerald-400 text-emerald-800'
              }`}
            >
              {drawReverseMode ? '後退 / Đang vẽ LÙI' : '前進 / Đang vẽ TIẾN'}
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeWaypoints([]);
                setSelectedWaypointId(null);
              }}
              className="text-red-600 hover:text-red-700 font-medium cursor-pointer"
            >
              Xóa lộ trình
            </button>
            <button
              type="button"
              onClick={() => onChangeToolMode('select')}
              className="px-2.5 py-1 bg-slate-900 text-white rounded font-medium cursor-pointer"
            >
              Xong / 完了
            </button>
          </div>
        )}

        {/* Contextual Bar for Wall / Building / Tree / Pole */}
        {(toolMode === 'wall' || toolMode === 'building' || toolMode === 'tree' || toolMode === 'pole') && (
          <div className="absolute top-15 left-3 bg-white/95 border border-slate-300 rounded-md px-3 py-2 shadow-xs flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-700 font-medium">
              {toolMode === 'wall' && `Click từng điểm hoặc kéo giữ chuột để vẽ tường tự do (${draftWallPoints.length} đỉnh)`}
              {toolMode === 'building' && 'Kéo chuột để vẽ khối công trình (Rộng × Dài) hoặc click nhanh'}
              {toolMode === 'tree' && 'Click hoặc kéo từ tâm để chỉnh độ to tán cây'}
              {toolMode === 'pole' && 'Click hoặc kéo từ tâm để đặt kích thước cột'}
            </span>
            {toolMode === 'wall' && draftWallPoints.length >= 2 && (
              <button
                type="button"
                onClick={commitDraftWall}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded font-medium cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Hoàn tất tường</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDraftWallPoints([]);
                onChangeToolMode('select');
              }}
              className="px-2.5 py-1 bg-slate-900 text-white rounded font-medium cursor-pointer"
            >
              Thoát / 完了
            </button>
          </div>
        )}

        {/* Calibration Mode Contextual Bar (2-Point Length + Angle) */}
        {toolMode === 'calibrate' && (
          <div className="absolute top-15 left-3 bg-white/95 border border-amber-300 rounded-md px-3 py-2 shadow-xs flex flex-wrap items-center gap-2.5 text-xs">
            {calibPoints.length < 2 ? (
              <span className="text-amber-900 font-medium">
                Click 2 điểm trên PDF / Ảnh / CAD để đo tỷ lệ & góc ({calibPoints.length}/2 điểm)
              </span>
            ) : (
              <>
                <label htmlFor="calib-mm-input" className="text-slate-700 font-medium">
                  Độ dài chuẩn:
                </label>
                <input
                  id="calib-mm-input"
                  type="number"
                  value={calibInputMm}
                  onChange={(e) => setCalibInputMm(e.target.value)}
                  className="w-24 px-2 py-1 border border-slate-300 rounded font-mono tabular-nums text-right"
                />
                <span className="font-mono text-slate-500">mm</span>

                <label className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={calibAlignAngle}
                    onChange={(e) => setCalibAlignAngle(e.target.checked)}
                    className="accent-amber-600 cursor-pointer"
                  />
                  <span>Xoay góc:</span>
                </label>

                <input
                  type="number"
                  step="1"
                  disabled={!calibAlignAngle}
                  value={calibAngleDeg}
                  onChange={(e) => setCalibAngleDeg(e.target.value)}
                  className="w-16 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums text-right disabled:opacity-40"
                />
                <span className="font-mono text-slate-500">°</span>

                <button
                  type="button"
                  onClick={() => {
                    setCalibAlignAngle(true);
                    setCalibAngleDeg('0');
                  }}
                  className="px-1.5 py-0.5 border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-[11px] font-mono cursor-pointer"
                >
                  0°
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCalibAlignAngle(true);
                    setCalibAngleDeg('90');
                  }}
                  className="px-1.5 py-0.5 border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-[11px] font-mono cursor-pointer"
                >
                  90°
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const realMm = Number(calibInputMm);
                    const worldDist = Math.hypot(
                      calibPoints[1].x - calibPoints[0].x,
                      calibPoints[1].y - calibPoints[0].y
                    );
                    if (realMm > 0 && worldDist > 0) {
                      onApplyTwoPointCalibration({
                        pointA: calibPoints[0],
                        pointB: calibPoints[1],
                        realMm,
                        targetAngleDeg: Number(calibAngleDeg) || 0,
                        alignAngle: calibAlignAngle,
                      });
                      setCalibPoints([]);
                      onChangeToolMode('select');
                    }
                  }}
                  className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-medium cursor-pointer"
                >
                  Áp dụng / 適用
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setCalibPoints([]);
                onChangeToolMode('select');
              }}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Hủy
            </button>
          </div>
        )}

        {/* Selected Waypoint Quick Inspector */}
        {selectedWp && toolMode === 'select' && (
          <div className="absolute top-3 right-3 bg-white/95 border border-slate-200 rounded-md px-3 py-2 shadow-xs flex items-center gap-2.5 text-xs">
            <span className="font-mono font-semibold text-slate-800">
              P{waypoints.findIndex((w) => w.id === selectedWp.id) + 1}
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeWaypoints(
                  waypoints.map((w) =>
                    w.id === selectedWp.id ? { ...w, reverse: !w.reverse } : w
                  )
                )
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-medium cursor-pointer ${
                selectedWp.reverse
                  ? 'bg-orange-50 border-orange-300 text-orange-800'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-800'
              }`}
            >
              <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
              <span>{selectedWp.reverse ? '後退 / Lùi' : '前進 / Tiến'}</span>
            </button>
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
                setSelectedWaypointId(nextWp.id);
              }}
              aria-label="Chèn điểm sau điểm này"
              className="p-1 text-slate-600 hover:text-sky-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={waypoints.length <= 2}
              onClick={() => {
                onChangeWaypoints(waypoints.filter((w) => w.id !== selectedWp.id));
                setSelectedWaypointId(null);
              }}
              aria-label="Xóa điểm điều khiển"
              className="p-1 text-red-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Selected Obstacle Quick Inspector (Height, Width, Length/Diameter, Delete) */}
        {selectedObs && !selectedWp && toolMode === 'select' && onChangeObstacles && (
          <div className="absolute top-3 right-3 bg-white/95 border border-slate-200 rounded-md px-3 py-2 shadow-xs flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-semibold text-slate-800">{selectedObs.label}</span>
            <label className="inline-flex items-center gap-1 text-slate-600">
              <span>Cao(m):</span>
              <input
                type="number"
                step="0.2"
                min="0.3"
                max="40"
                value={Number((selectedObs.heightMm / 1000).toFixed(1))}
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
                className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-right"
              />
            </label>
            {selectedObs.kind === 'building' && (
              <>
                <label className="inline-flex items-center gap-1 text-slate-600">
                  <span>R(m):</span>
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
                    className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                  />
                </label>
                <label className="inline-flex items-center gap-1 text-slate-600">
                  <span>D(m):</span>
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
                    className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                  />
                </label>
              </>
            )}
            {(selectedObs.kind === 'tree' || selectedObs.kind === 'pole') && (
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span>Ø(m):</span>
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
                  className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                />
              </label>
            )}
            {selectedObs.kind === 'wall' && (
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span>Dày(mm):</span>
                <input
                  type="number"
                  step="50"
                  min="80"
                  value={selectedObs.thicknessMm ?? 280}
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
                  className="w-16 px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => {
                onChangeObstacles(obstacles.filter((o) => o.id !== selectedObs.id));
                setSelectedObstacleId(null);
              }}
              aria-label="Xóa vật cản"
              className="p-1 text-red-600 hover:text-red-700 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {!hideBottomHud && (
        <PlaybackHud
          specs={specs}
          simulation={simulation}
          collisions={collisions}
          isPlaying={isPlaying}
          onTogglePlay={onTogglePlay}
          currentFrameIndex={currentFrameIndex}
          onChangeFrameIndex={onChangeFrameIndex}
          playbackSpeed={playbackSpeed}
          onChangePlaybackSpeed={onChangePlaybackSpeed}
        />
      )}
    </div>
  );
};
