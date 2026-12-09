import type {
  BackgroundImageState,
  CadDrawingState,
  LayerVisibility,
  Point2D,
  SiteObstacle,
  VehicleSpecs,
  Waypoint,
} from '../types/kiseki';
import { getBgImageWorldCorners } from './calibration';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from './demoScene';
import {
  assignAutoReverseCusps,
  detectObstacleCollisions,
  simulateSweptPath,
} from './kinematics';
import { inferBarrierStyle } from './barrierGeometry';

export type AiRouteMode = 'auto' | 'optimize-freehand' | 'reverse-in' | 'forward-only';

export interface AiRouteBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface AiNormalizedWaypoint {
  nx: number; // 0..1000 left -> right
  ny: number; // 0..1000 top -> bottom
  reverse: boolean;
}

export interface AiRouteApiResponse {
  summary: string;
  maneuverType: 'forward' | 'forward-reverse' | 'reverse';
  waypoints: AiNormalizedWaypoint[];
}

export const AI_SNAPSHOT_WIDTH = 1024;
export const AI_SNAPSHOT_HEIGHT = 768;

/**
 * Transforms a raw CAD entity point into world millimeters using the exact
 * same transform as KisekiCanvas.
 */
function cadPointToWorld(pt: Point2D, cad: CadDrawingState): Point2D {
  const sMul = cad.scaleMultiplier;
  const rot = cad.rotationRad ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const sx = pt.x * sMul;
  const sy = pt.y * sMul;
  return {
    x: sx * cos - sy * sin + cad.offsetX,
    y: sx * sin + sy * cos + cad.offsetY,
  };
}

/**
 * Computes an aspect-ratio-matched world bounding box covering the imported
 * PDF/Image, imported CAD DXF/DWG, drawn obstacles, demo site plan, and optional
 * guide route. Because the resulting box strictly matches targetWidth / targetHeight,
 * normalized [0..1000] coordinates map linearly to world mm with zero distortion.
 */
export function computeSceneBoundsForAi(
  params: {
    bgImage: BackgroundImageState | null;
    cadDrawing: CadDrawingState | null;
    obstacles: SiteObstacle[];
    demoSitePlan: boolean;
    cadOverlay: boolean;
    guideWaypoints?: Waypoint[];
  },
  targetWidth = AI_SNAPSHOT_WIDTH,
  targetHeight = AI_SNAPSHOT_HEIGHT
): AiRouteBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  // 1. Background PDF / Image corners (respecting exact scale & rotation)
  if (params.bgImage) {
    for (const c of getBgImageWorldCorners(params.bgImage)) {
      include(c.x, c.y);
    }
  }

  // 2. Imported CAD DXF/DWG bounds (respecting scaleMultiplier, offset, rotation)
  if (params.cadOverlay && params.cadDrawing && params.cadDrawing.visible) {
    const b = params.cadDrawing.bounds;
    const corners: Point2D[] = [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.minY },
      { x: b.maxX, y: b.maxY },
      { x: b.minX, y: b.maxY },
    ];
    for (const c of corners) {
      const w = cadPointToWorld(c, params.cadDrawing);
      include(w.x, w.y);
    }
  }

  // 3. Demo site plan if enabled
  if (params.demoSitePlan) {
    for (const poly of DEMO_ROAD_POLYLINES) {
      for (const p of poly) include(p.x, p.y);
    }
    for (const pil of DEMO_GATE_PILLARS) {
      include(pil.x, pil.y);
      include(pil.x + pil.w, pil.y + pil.h);
    }
  }

  // 4. Site obstacles
  for (const obs of params.obstacles) {
    if (obs.kind === 'wall' && obs.points) {
      for (const p of obs.points) include(p.x, p.y);
    } else if (obs.center) {
      const pad = Math.max(obs.widthMm ?? 0, obs.depthMm ?? 0, (obs.radiusMm ?? 0) * 2) / 2;
      include(obs.center.x - pad, obs.center.y - pad);
      include(obs.center.x + pad, obs.center.y + pad);
    }
  }

  // 5. Optional rough user guide waypoints
  if (params.guideWaypoints && params.guideWaypoints.length > 0) {
    for (const wp of params.guideWaypoints) {
      include(wp.x, wp.y);
    }
  }

  // Fallback for completely blank canvas
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    minX = -20000;
    maxX = 20000;
    minY = -15000;
    maxY = 15000;
  }

  // Add comfortable 8% margin around scene bounds (minimum 3000mm)
  const rawW = Math.max(8000, maxX - minX);
  const rawH = Math.max(6000, maxY - minY);
  const padX = Math.max(2500, rawW * 0.08);
  const padY = Math.max(2500, rawH * 0.08);
  minX -= padX;
  maxX += padX;
  minY -= padY;
  maxY += padY;

  // Match exact aspect ratio of the snapshot canvas by symmetrically expanding the shorter axis
  const targetAspect = targetWidth / Math.max(1, targetHeight);
  const curW = maxX - minX;
  const curH = maxY - minY;
  const curAspect = curW / curH;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  if (curAspect < targetAspect) {
    const nextW = curH * targetAspect;
    minX = cx - nextW / 2;
    maxX = cx + nextW / 2;
  } else if (curAspect > targetAspect) {
    const nextH = curW / targetAspect;
    minY = cy - nextH / 2;
    maxY = cy + nextH / 2;
  }

  return { minX, maxX, minY, maxY };
}

/**
 * Converts a world point (mm) into normalized [0..1000] image coordinates.
 */
export function worldPointToNormalized(
  pt: Point2D,
  bounds: AiRouteBounds
): { nx: number; ny: number } {
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const nx = Math.max(0, Math.min(1000, ((pt.x - bounds.minX) / spanX) * 1000));
  const ny = Math.max(0, Math.min(1000, ((pt.y - bounds.minY) / spanY) * 1000));
  return {
    nx: Math.round(nx * 10) / 10,
    ny: Math.round(ny * 10) / 10,
  };
}

/**
 * Converts AI normalized [0..1000] waypoints into world mm Waypoints, removing
 * near-duplicate points and verifying physical forward/reverse cusp transitions.
 */
export function normalizedAiWaypointsToWorld(
  rawPoints: AiNormalizedWaypoint[],
  bounds: AiRouteBounds,
  mode: AiRouteMode
): Waypoint[] {
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const ts = Date.now();

  const mapped: Waypoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const rp = rawPoints[i];
    if (!Number.isFinite(rp.nx) || !Number.isFinite(rp.ny)) continue;
    const clampedNx = Math.max(5, Math.min(995, rp.nx));
    const clampedNy = Math.max(5, Math.min(995, rp.ny));
    const wx = Math.round(bounds.minX + (clampedNx / 1000) * spanX);
    const wy = Math.round(bounds.minY + (clampedNy / 1000) * spanY);

    const prev = mapped[mapped.length - 1];
    if (prev && Math.hypot(wx - prev.x, wy - prev.y) < 350) {
      continue;
    }

    mapped.push({
      id: `ai-wp-${ts}-${i}`,
      x: wx,
      y: wy,
      reverse: mode === 'forward-only' ? false : Boolean(rp.reverse),
    });
  }

  if (mapped.length < 2) return mapped;

  // Ensure waypoint[0].reverse matches waypoint[1].reverse only if starting directly in reverse,
  // otherwise keep P1 clean. For non-forward-only routes, run physical cusp protection so a
  // sharp hairpin (>105°) never creates an impossible 180° trailer spin!
  if (mode !== 'forward-only') {
    const checked = assignAutoReverseCusps(mapped);
    return checked.waypoints;
  }

  return mapped;
}

export interface RefinedAiRouteMetrics {
  waypoints: Waypoint[];
  totalDistanceM: number;
  minTurnRadiusMm: number;
  violationCount: number;
  collisionCount: number;
  wasSmoothed: boolean;
}

/**
 * Verifies AI-generated waypoints against true vehicle kinematics and site obstacles,
 * gently relaxing overly tight interior corners (preserving start, end, and reverse cusps)
 * whenever the raw waypoints violate minTurnRadius or jackknife limits.
 */
export function refineWaypointsForKinematics(
  rawWaypoints: Waypoint[],
  specs: VehicleSpecs,
  obstacles: SiteObstacle[]
): RefinedAiRouteMetrics {
  let best = rawWaypoints.map((w) => ({ ...w }));
  let bestSim = simulateSweptPath(best, specs);
  let bestCols = detectObstacleCollisions(bestSim.frames, obstacles);
  let bestScore = bestSim.violations.length * 10 + bestCols.length * 25;
  let wasSmoothed = false;

  if (best.length >= 3 && bestScore > 0) {
    let candidate = best.map((w) => ({ ...w }));
    for (let iter = 0; iter < 6 && bestScore > 0; iter++) {
      const next = candidate.map((w) => ({ ...w }));
      let changed = false;
      for (let i = 1; i < candidate.length - 1; i++) {
        const prev = candidate[i - 1];
        const curr = candidate[i];
        const after = candidate[i + 1];
        // Never smooth across a Forward <-> Reverse cusp point
        const isCusp = Boolean(curr.reverse) !== Boolean(after.reverse);
        if (isCusp) continue;

        const avgX = (prev.x + 2 * curr.x + after.x) / 4;
        const avgY = (prev.y + 2 * curr.y + after.y) / 4;
        if (Math.hypot(avgX - curr.x, avgY - curr.y) > 40) {
          next[i] = { ...curr, x: Math.round(avgX), y: Math.round(avgY) };
          changed = true;
        }
      }
      if (!changed) break;

      const sim = simulateSweptPath(next, specs);
      const cols = detectObstacleCollisions(sim.frames, obstacles);
      const score = sim.violations.length * 10 + cols.length * 25;
      if (score <= bestScore) {
        best = next;
        bestSim = sim;
        bestCols = cols;
        bestScore = score;
        wasSmoothed = true;
      }
      candidate = next;
    }
  }

  return {
    waypoints: best,
    totalDistanceM: Number((bestSim.totalDistanceMm / 1000).toFixed(1)),
    minTurnRadiusMm: bestSim.minEncounteredTurnRadiusMm,
    violationCount: bestSim.violations.length,
    collisionCount: bestCols.length,
    wasSmoothed,
  };
}

/**
 * Builds a concise engineering text summary of the active drawing, world scale,
 * CAD layers, and obstacles to pair with the site snapshot image for Gemini.
 */
export function summarizeSceneForAi(params: {
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
  obstacles: SiteObstacle[];
  demoSitePlan: boolean;
  bounds: AiRouteBounds;
  specs: VehicleSpecs;
  guideWaypoints?: Waypoint[];
}): string {
  const widthM = ((params.bounds.maxX - params.bounds.minX) / 1000).toFixed(1);
  const heightM = ((params.bounds.maxY - params.bounds.minY) / 1000).toFixed(1);
  const sources: string[] = [];

  if (params.bgImage) {
    const realWM = ((params.bgImage.naturalWidth * params.bgImage.mmPerPixel) / 1000).toFixed(1);
    const realHM = ((params.bgImage.naturalHeight * params.bgImage.mmPerPixel) / 1000).toFixed(1);
    const isPdf = params.bgImage.fileName.toLowerCase().endsWith('.pdf');
    sources.push(
      `${isPdf ? 'Imported PDF site plan' : 'Imported site photo/plan'} "${params.bgImage.fileName}" (${realWM}m × ${realHM}m)`
    );
  }

  if (params.cadDrawing && params.cadDrawing.visible) {
    const layerCounts = new Map<string, number>();
    for (const ent of params.cadDrawing.entities) {
      const name = ent.layer || '0';
      layerCounts.set(name, (layerCounts.get(name) ?? 0) + 1);
    }
    const topLayers = [...layerCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => `${name}(${count})`)
      .join(', ');
    sources.push(
      `Imported CAD DXF/DWG "${params.cadDrawing.fileName}" (${params.cadDrawing.entities.length} entities, unit=${params.cadDrawing.unitLabel}, top layers: ${topLayers})`
    );
  }

  if (params.demoSitePlan) {
    sources.push(
      'Built-in 9m × 9m T-intersection road plan (horizontal 9m main road + 9m vertical construction gate entrance)'
    );
  }

  if (sources.length === 0) {
    sources.push('Blank drafting canvas');
  }

  const lines: string[] = [
    `Active site drawing sources: ${sources.join('; ')}.`,
    `Snapshot world coverage: ${widthM}m wide (nx 0..1000) × ${heightM}m tall (ny 0..1000).`,
    `Scale reference: 100 normalized units = ${((params.bounds.maxX - params.bounds.minX) / 10000).toFixed(2)}m horizontally, ${((params.bounds.maxY - params.bounds.minY) / 10000).toFixed(2)}m vertically.`,
  ];

  if (params.obstacles.length > 0) {
    const obsDesc = params.obstacles.slice(0, 20).map((obs) => {
      if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
        const style = inferBarrierStyle(obs);
        const startN = worldPointToNormalized(obs.points[0], params.bounds);
        const endN = worldPointToNormalized(obs.points[obs.points.length - 1], params.bounds);
        return `${style}("${obs.label}", from [${startN.nx},${startN.ny}] to [${endN.nx},${endN.ny}])`;
      }
      if (obs.center) {
        const cN = worldPointToNormalized(obs.center, params.bounds);
        return `${obs.kind}("${obs.label}" at [${cN.nx},${cN.ny}])`;
      }
      return obs.label;
    });
    lines.push(`Explicit site obstacles to avoid (${params.obstacles.length}): ${obsDesc.join('; ')}.`);
  }

  if (params.guideWaypoints && params.guideWaypoints.length >= 2) {
    const startN = worldPointToNormalized(params.guideWaypoints[0], params.bounds);
    const endN = worldPointToNormalized(
      params.guideWaypoints[params.guideWaypoints.length - 1],
      params.bounds
    );
    lines.push(
      `User sketched a rough guide line (drawn in bright magenta dashed line on the image) from START [${startN.nx}, ${startN.ny}] to GOAL [${endN.nx}, ${endN.ny}] (${params.guideWaypoints.length} control points). Respect this overall start-to-goal direction while optimizing turns, clearances, and reversing if needed.`
    );
  }

  return lines.join('\n').slice(0, 3800);
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh nền để phân tích AI.'));
    img.src = dataUrl;
  });
}

/**
 * Renders a clean, uncluttered, coordinate-annotated 1024×768 JPEG snapshot of
 * the current PDF / Image / CAD DXF / Obstacles (+ optional user rough freehand
 * guide stroke) so Gemini can visually identify roads, curbs, gates, and buildings
 * and output pinpoint normalized [0..1000] waypoints.
 */
export async function renderSiteSnapshotForAi(params: {
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
  obstacles: SiteObstacle[];
  layers: LayerVisibility;
  guideWaypoints?: Waypoint[];
  includeGuideOverlay: boolean;
}): Promise<{
  base64: string;
  mimeType: 'image/jpeg';
  bounds: AiRouteBounds;
  normalizedGuidePoints: Array<{ nx: number; ny: number }>;
}> {
  const width = AI_SNAPSHOT_WIDTH;
  const height = AI_SNAPSHOT_HEIGHT;

  const bounds = computeSceneBoundsForAi(
    {
      bgImage: params.bgImage,
      cadDrawing: params.cadDrawing,
      obstacles: params.layers.obstacles ? params.obstacles : [],
      demoSitePlan: params.layers.demoSitePlan,
      cadOverlay: params.layers.cadOverlay,
      guideWaypoints: params.includeGuideOverlay ? params.guideWaypoints : undefined,
    },
    width,
    height
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ tạo ảnh phân tích 2D Canvas.');
  }

  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const pxPerMm = width / spanX;

  const toPx = (p: Point2D): Point2D => ({
    x: ((p.x - bounds.minX) / spanX) * width,
    y: ((p.y - bounds.minY) / spanY) * height,
  });

  // 1. Clean crisp white background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // 2. Imported PDF / Site Photo underlay
  if (params.bgImage) {
    try {
      const img = await loadImageElement(params.bgImage.dataUrl);
      const tl = toPx({ x: params.bgImage.offsetX, y: params.bgImage.offsetY });
      const drawW = params.bgImage.naturalWidth * params.bgImage.mmPerPixel * pxPerMm;
      const drawH = params.bgImage.naturalHeight * params.bgImage.mmPerPixel * pxPerMm;
      ctx.save();
      ctx.globalAlpha = Math.max(0.75, params.bgImage.opacity);
      ctx.translate(tl.x, tl.y);
      if (params.bgImage.rotationRad) ctx.rotate(params.bgImage.rotationRad);
      ctx.drawImage(img, 0, 0, drawW, drawH);
      ctx.restore();
    } catch {
      // Proceed even if background dataUrl failed to decode
    }
  }

  // 3. Built-in demo site plan (if enabled)
  if (params.layers.demoSitePlan) {
    ctx.save();
    const topCurb = DEMO_ROAD_POLYLINES[0];
    const leftCurb = DEMO_ROAD_POLYLINES[1];
    const rightCurb = DEMO_ROAD_POLYLINES[2];
    ctx.beginPath();
    const p0 = toPx(topCurb[0]);
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(toPx(topCurb[1]).x, toPx(topCurb[1]).y);
    for (let i = rightCurb.length - 1; i >= 0; i--) {
      const pt = toPx(rightCurb[i]);
      ctx.lineTo(pt.x, pt.y);
    }
    for (let i = leftCurb.length - 1; i >= 0; i--) {
      const pt = toPx(leftCurb[i]);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
    ctx.fill();

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2.5;
    for (const poly of DEMO_ROAD_POLYLINES) {
      if (poly.length < 2) continue;
      ctx.beginPath();
      const s0 = toPx(poly[0]);
      ctx.moveTo(s0.x, s0.y);
      for (let i = 1; i < poly.length; i++) {
        const s = toPx(poly[i]);
        ctx.lineTo(s.x, s.y);
      }
      ctx.stroke();
    }

    for (const pillar of DEMO_GATE_PILLARS) {
      const tl = toPx({ x: pillar.x, y: pillar.y });
      ctx.fillStyle = '#334155';
      ctx.fillRect(tl.x, tl.y, pillar.w * pxPerMm, pillar.h * pxPerMm);
    }
    ctx.restore();
  }

  // 4. Imported CAD DXF / DWG vector lines
  if (params.layers.cadOverlay && params.cadDrawing && params.cadDrawing.visible) {
    ctx.save();
    const cad = params.cadDrawing;
    for (const ent of cad.entities) {
      if (ent.type === 'polyline' && ent.points.length >= 2) {
        ctx.beginPath();
        const s0 = toPx(cadPointToWorld(ent.points[0], cad));
        ctx.moveTo(s0.x, s0.y);
        for (let i = 1; i < ent.points.length; i++) {
          const sp = toPx(cadPointToWorld(ent.points[i], cad));
          ctx.lineTo(sp.x, sp.y);
        }
        if (ent.closed) ctx.closePath();
        ctx.strokeStyle = ent.color || '#0f172a';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else if (ent.type === 'text') {
        const sp = toPx(cadPointToWorld(ent.position, cad));
        const fontPx = Math.max(9, Math.min(16, ent.heightMm * cad.scaleMultiplier * pxPerMm));
        ctx.font = `500 ${fontPx.toFixed(1)}px sans-serif`;
        ctx.fillStyle = ent.color || '#334155';
        ctx.fillText(ent.text, sp.x, sp.y);
      }
    }
    ctx.restore();
  }

  // 5. Explicit Drawn Site Obstacles (Curbs, Guardrails, Walls, Buildings, Trees, Poles)
  if (params.layers.obstacles && params.obstacles.length > 0) {
    ctx.save();
    for (const obs of params.obstacles) {
      if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
        ctx.beginPath();
        const s0 = toPx(obs.points[0]);
        ctx.moveTo(s0.x, s0.y);
        for (let i = 1; i < obs.points.length; i++) {
          const sp = toPx(obs.points[i]);
          ctx.lineTo(sp.x, sp.y);
        }
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = Math.max(4, (obs.thicknessMm ?? 240) * pxPerMm);
        ctx.lineCap = 'round';
        ctx.stroke();
      } else if (obs.kind === 'building' && obs.center) {
        const sc = toPx(obs.center);
        const bw = (obs.widthMm ?? 3000) * pxPerMm;
        const bd = (obs.depthMm ?? 2500) * pxPerMm;
        ctx.save();
        ctx.translate(sc.x, sc.y);
        if (obs.angleRad) ctx.rotate(obs.angleRad);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.35)';
        ctx.fillRect(-bw / 2, -bd / 2, bw, bd);
        ctx.strokeStyle = '#991b1b';
        ctx.lineWidth = 2;
        ctx.strokeRect(-bw / 2, -bd / 2, bw, bd);
        ctx.restore();
      } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
        const sc = toPx(obs.center);
        const r = Math.max(5, (obs.radiusMm ?? 900) * pxPerMm);
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
        ctx.fillStyle = obs.kind === 'tree' ? 'rgba(21, 128, 61, 0.5)' : 'rgba(217, 119, 6, 0.7)';
        ctx.fill();
        ctx.strokeStyle = '#991b1b';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 6. Subtle Normalized 0..1000 Coordinate Grid Overlay (helps Gemini ground coordinates accurately)
  ctx.save();
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.22)';
  ctx.lineWidth = 1;
  ctx.font = '600 11px monospace';
  for (let tick = 100; tick <= 900; tick += 100) {
    const gx = (tick / 1000) * width;
    const gy = (tick / 1000) * height;

    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();

    if (tick % 200 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(gx - 14, 3, 28, 14);
      ctx.fillRect(3, gy - 7, 28, 14);
      ctx.fillStyle = '#0369a1';
      ctx.textAlign = 'center';
      ctx.fillText(String(tick), gx, 14);
      ctx.textAlign = 'left';
      ctx.fillText(String(tick), 5, gy + 4);
    }
  }
  ctx.restore();

  // 7. Optional Rough User Freehand Guide Route (bright magenta dashed line with START & GOAL markers)
  const normalizedGuidePoints: Array<{ nx: number; ny: number }> = [];
  if (params.includeGuideOverlay && params.guideWaypoints && params.guideWaypoints.length >= 2) {
    const rawWps = params.guideWaypoints;
    // Downsample to <= 40 evenly distributed points for API payload clarity
    const stride = Math.max(1, Math.ceil(rawWps.length / 40));
    for (let i = 0; i < rawWps.length; i += stride) {
      normalizedGuidePoints.push(worldPointToNormalized(rawWps[i], bounds));
    }
    const lastWp = rawWps[rawWps.length - 1];
    const lastNorm = worldPointToNormalized(lastWp, bounds);
    const tail = normalizedGuidePoints[normalizedGuidePoints.length - 1];
    if (!tail || tail.nx !== lastNorm.nx || tail.ny !== lastNorm.ny) {
      normalizedGuidePoints.push(lastNorm);
    }

    ctx.save();
    ctx.beginPath();
    const g0 = toPx(rawWps[0]);
    ctx.moveTo(g0.x, g0.y);
    for (let i = 1; i < rawWps.length; i++) {
      const gp = toPx(rawWps[i]);
      ctx.lineTo(gp.x, gp.y);
    }
    ctx.strokeStyle = '#d946ef';
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // START badge
    const sPx = toPx(rawWps[0]);
    ctx.beginPath();
    ctx.arc(sPx.x, sPx.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#16a34a';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('S', sPx.x, sPx.y + 4);

    // GOAL badge
    const ePx = toPx(lastWp);
    ctx.beginPath();
    ctx.arc(ePx.x, ePx.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#7c3aed';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillText('G', ePx.x, ePx.y + 4);
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
  const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');

  return {
    base64,
    mimeType: 'image/jpeg',
    bounds,
    normalizedGuidePoints,
  };
}
