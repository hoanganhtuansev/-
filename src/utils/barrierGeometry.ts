import type { BarrierStyle, Point2D, SiteObstacle } from '../types/kiseki';

export interface BarrierStylePreset {
  style: BarrierStyle;
  labelJp: string;
  labelVi: string;
  defaultLabel: string;
  defaultThicknessMm: number;
  defaultHeightMm: number;
}

export const BARRIER_STYLE_PRESETS: Record<BarrierStyle, BarrierStylePreset> = {
  curb: {
    style: 'curb',
    labelJp: '縁石',
    labelVi: 'Bó vỉa',
    defaultLabel: '縁石 / Bó vỉa',
    defaultThicknessMm: 200,
    defaultHeightMm: 180,
  },
  guardrail: {
    style: 'guardrail',
    labelJp: 'ガードレール',
    labelVi: 'Lan can',
    defaultLabel: 'ガードレール / Lan can',
    defaultThicknessMm: 180,
    defaultHeightMm: 850,
  },
  wall: {
    style: 'wall',
    labelJp: '壁',
    labelVi: 'Tường',
    defaultLabel: '壁 / Tường',
    defaultThicknessMm: 280,
    defaultHeightMm: 2200,
  },
};

export function inferBarrierStyle(obs: SiteObstacle): BarrierStyle {
  if (obs.barrierStyle) return obs.barrierStyle;
  if (obs.heightMm <= 350) return 'curb';
  if (obs.label.includes('ガードレール') || obs.label.toLowerCase().includes('lan can')) {
    return 'guardrail';
  }
  return 'wall';
}

export function getPolylineCentroid(pts: Point2D[]): Point2D {
  if (pts.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

export function getPolylineLengthMm(pts: Point2D[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

export function getPolylineAngleDeg(pts: Point2D[]): number {
  if (pts.length < 2) return 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < 1) {
    const seg = pts[1];
    return (Math.atan2(seg.y - a.y, seg.x - a.x) * 180) / Math.PI;
  }
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

export function rotatePolylineAroundCentroid(pts: Point2D[], deltaRad: number): Point2D[] {
  const c = getPolylineCentroid(pts);
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  return pts.map((p) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    return {
      x: Math.round(c.x + dx * cos - dy * sin),
      y: Math.round(c.y + dx * sin + dy * cos),
    };
  });
}

export function scalePolylineToLength(pts: Point2D[], targetLengthMm: number): Point2D[] {
  const currentLen = getPolylineLengthMm(pts);
  if (currentLen < 10 || targetLengthMm < 100 || pts.length < 2) return pts;
  const factor = targetLengthMm / currentLen;
  const anchor = pts[0];
  return pts.map((p) => ({
    x: Math.round(anchor.x + (p.x - anchor.x) * factor),
    y: Math.round(anchor.y + (p.y - anchor.y) * factor),
  }));
}

/** Snap point relative to anchor to nearest 45-degree increment when Shift is held */
export function snapPointOrtho45(anchor: Point2D, target: Point2D): Point2D {
  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return target;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: Math.round(anchor.x + Math.cos(snapped) * dist),
    y: Math.round(anchor.y + Math.sin(snapped) * dist),
  };
}

export function duplicateObstacleWithOffset(obs: SiteObstacle, offsetMm = 1500): SiteObstacle {
  const nextId = `obs-${obs.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  return {
    ...obs,
    id: nextId,
    label: obs.label.includes('(copy)') ? obs.label : `${obs.label} (copy)`,
    points: obs.points
      ? obs.points.map((p) => ({ x: Math.round(p.x + offsetMm), y: Math.round(p.y + offsetMm) }))
      : undefined,
    center: obs.center
      ? { x: Math.round(obs.center.x + offsetMm), y: Math.round(obs.center.y + offsetMm) }
      : undefined,
  };
}
