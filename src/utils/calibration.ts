import type { BackgroundImageState, CadDrawingState, Point2D } from '../types/kiseki';

export interface CalibrationMeasurement {
  pointA: Point2D;
  pointB: Point2D;
  realMm: number;
  targetAngleDeg?: number; // If provided and alignAngle is true, rotates drawing so A->B matches this angle
  alignAngle?: boolean;
}

function computeCalibrationTransform(m: CalibrationMeasurement) {
  const dx = m.pointB.x - m.pointA.x;
  const dy = m.pointB.y - m.pointA.y;
  const currentDistMm = Math.hypot(dx, dy);
  if (currentDistMm < 1e-3 || m.realMm <= 0) {
    return null;
  }
  const scaleFactor = m.realMm / currentDistMm;
  const currentAngleRad = Math.atan2(dy, dx);
  const deltaAngleRad =
    m.alignAngle && m.targetAngleDeg !== undefined
      ? (m.targetAngleDeg * Math.PI) / 180 - currentAngleRad
      : 0;

  return { scaleFactor, deltaAngleRad };
}

/**
 * Returns the 4 world-space corners of a BackgroundImageState, accounting for
 * exact naturalWidth/naturalHeight, mmPerPixel, offsetX/offsetY, and rotationRad.
 */
export function getBgImageWorldCorners(bg: BackgroundImageState): Point2D[] {
  const wMm = bg.naturalWidth * bg.mmPerPixel;
  const hMm = bg.naturalHeight * bg.mmPerPixel;
  const rot = bg.rotationRad ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const localCorners: Point2D[] = [
    { x: 0, y: 0 },
    { x: wMm, y: 0 },
    { x: wMm, y: hMm },
    { x: 0, y: hMm },
  ];
  return localCorners.map((c) => ({
    x: bg.offsetX + c.x * cos - c.y * sin,
    y: bg.offsetY + c.x * sin + c.y * cos,
  }));
}

/**
 * Scales a BackgroundImageState uniformly to nextMmPerPixel while keeping its
 * visual center fixed in world coordinates (preserves aspect ratio & rotation).
 */
export function scaleBgImageAroundCenter(
  bg: BackgroundImageState,
  nextMmPerPixel: number
): BackgroundImageState {
  if (!Number.isFinite(nextMmPerPixel) || nextMmPerPixel <= 0) return bg;
  const rot = bg.rotationRad ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);

  const oldHalfW = (bg.naturalWidth * bg.mmPerPixel) / 2;
  const oldHalfH = (bg.naturalHeight * bg.mmPerPixel) / 2;
  const centerX = bg.offsetX + oldHalfW * cos - oldHalfH * sin;
  const centerY = bg.offsetY + oldHalfW * sin + oldHalfH * cos;

  const newHalfW = (bg.naturalWidth * nextMmPerPixel) / 2;
  const newHalfH = (bg.naturalHeight * nextMmPerPixel) / 2;

  return {
    ...bg,
    mmPerPixel: nextMmPerPixel,
    offsetX: centerX - (newHalfW * cos - newHalfH * sin),
    offsetY: centerY - (newHalfW * sin + newHalfH * cos),
  };
}

/**
 * Scales a BackgroundImageState uniformly around its center so its real-world
 * width equals targetWidthMm while strictly preserving natural aspect ratio.
 */
export function scaleBgImageToRealWidthMm(
  bg: BackgroundImageState,
  targetWidthMm: number
): BackgroundImageState {
  if (!Number.isFinite(targetWidthMm) || targetWidthMm <= 0 || bg.naturalWidth <= 0) {
    return bg;
  }
  return scaleBgImageAroundCenter(bg, targetWidthMm / bg.naturalWidth);
}

/**
 * Scales and optionally rotates a BackgroundImageState around pointA so that
 * segment pointA -> pointB equals realMm and aligns to targetAngleDeg.
 */
export function applyTwoPointCalibrationToBgImage(
  bg: BackgroundImageState,
  m: CalibrationMeasurement
): BackgroundImageState {
  const t = computeCalibrationTransform(m);
  if (!t) return bg;

  const { scaleFactor, deltaAngleRad } = t;
  const cos = Math.cos(deltaAngleRad);
  const sin = Math.sin(deltaAngleRad);
  const vx = bg.offsetX - m.pointA.x;
  const vy = bg.offsetY - m.pointA.y;

  return {
    ...bg,
    mmPerPixel: bg.mmPerPixel * scaleFactor,
    rotationRad: (bg.rotationRad ?? 0) + deltaAngleRad,
    offsetX: m.pointA.x + scaleFactor * (vx * cos - vy * sin),
    offsetY: m.pointA.y + scaleFactor * (vx * sin + vy * cos),
  };
}

/**
 * Scales and optionally rotates a CadDrawingState around pointA so that
 * segment pointA -> pointB equals realMm and aligns to targetAngleDeg.
 */
export function applyTwoPointCalibrationToCadDrawing(
  cad: CadDrawingState,
  m: CalibrationMeasurement
): CadDrawingState {
  const t = computeCalibrationTransform(m);
  if (!t) return cad;

  const { scaleFactor, deltaAngleRad } = t;
  const cos = Math.cos(deltaAngleRad);
  const sin = Math.sin(deltaAngleRad);
  const vx = cad.offsetX - m.pointA.x;
  const vy = cad.offsetY - m.pointA.y;

  return {
    ...cad,
    scaleMultiplier: cad.scaleMultiplier * scaleFactor,
    rotationRad: (cad.rotationRad ?? 0) + deltaAngleRad,
    offsetX: m.pointA.x + scaleFactor * (vx * cos - vy * sin),
    offsetY: m.pointA.y + scaleFactor * (vx * sin + vy * cos),
  };
}
