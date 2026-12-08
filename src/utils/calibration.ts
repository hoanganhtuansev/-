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
