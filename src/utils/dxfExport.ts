import type {
  BackgroundImageState,
  CadDrawingState,
  LayerVisibility,
  Point2D,
  SimulationResult,
  SiteObstacle,
  VehicleSpecs,
} from '../types/kiseki';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from './demoScene';
import type { VectorPolyline2D } from './pdfImport';

interface LayerDef {
  name: string;
  color: number;
}

const STANDARD_LAYERS: LayerDef[] = [
  { name: '0', color: 7 },
  { name: 'KISEKI_PATH', color: 3 },
  { name: 'KISEKI_PATH_REV', color: 30 },
  { name: 'KISEKI_OUTER_BODY', color: 1 },
  { name: 'KISEKI_VEHICLE_STEPS', color: 1 },
  { name: 'KISEKI_TIRE_TRACK', color: 5 },
  { name: 'KISEKI_GOOSENECK', color: 2 },
  { name: 'KISEKI_VEHICLE_START', color: 7 },
  { name: 'KISEKI_VEHICLE_END', color: 6 },
  { name: 'KISEKI_DIMENSIONS', color: 7 },
  { name: 'KISEKI_SPEC_TABLE', color: 7 },
  { name: 'KISEKI_SITE_DEMO', color: 8 },
  { name: 'KISEKI_OBSTACLES', color: 30 },
  { name: 'KISEKI_PDF_UNDERLAY', color: 8 },
  { name: 'KISEKI_IMG_UNDERLAY', color: 8 },
  { name: 'KISEKI_BG_FRAME', color: 9 },
  { name: 'KISEKI_CAD_UNDERLAY', color: 9 },
];

export interface DxfExportExtras {
  specs?: VehicleSpecs;
  layers?: LayerVisibility;
  bgImage?: BackgroundImageState | null;
  rasterContours?: VectorPolyline2D[];
  projectTitle?: string;
}

function sanitizeLayerName(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/^_+/, '')
    .toUpperCase()
    .slice(0, 31);
  return cleaned || '0';
}

function sanitizeAsciiText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isFinitePoint(p: Point2D | null | undefined): p is Point2D {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

function cleanPolylinePoints(points: Point2D[]): Point2D[] {
  const clean: Point2D[] = [];
  for (const p of points) {
    if (!isFinitePoint(p)) continue;
    const prev = clean[clean.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.05) {
      continue;
    }
    clean.push(p);
  }
  return clean;
}

/**
 * Emits a strict AutoCAD R12 (AC1009) POLYLINE -> VERTEX -> SEQEND entity.
 * Color 256 (BYLAYER) / <=0 omits group code 62 per R12 strict rules.
 */
function buildR12Polyline(
  points: Point2D[],
  layer: string,
  closed = false,
  colorIndex = 256,
  boundsTracker?: { minX: number; minY: number; maxX: number; maxY: number }
): string {
  const clean = cleanPolylinePoints(points);
  if (clean.length < 2) return '';
  const safeLayer = sanitizeLayerName(layer);
  const lines: string[] = ['0', 'POLYLINE', '8', safeLayer, '6', 'CONTINUOUS'];

  if (colorIndex >= 1 && colorIndex <= 255) {
    lines.push('62', String(Math.round(colorIndex)));
  }

  lines.push('66', '1', '10', '0.0', '20', '0.0', '30', '0.0', '70', closed ? '1' : '0');

  for (const p of clean) {
    const cx = p.x;
    // CAD Y-axis points up, Canvas Y-axis points down
    const cy = -p.y;
    if (boundsTracker) {
      if (cx < boundsTracker.minX) boundsTracker.minX = cx;
      if (cy < boundsTracker.minY) boundsTracker.minY = cy;
      if (cx > boundsTracker.maxX) boundsTracker.maxX = cx;
      if (cy > boundsTracker.maxY) boundsTracker.maxY = cy;
    }
    lines.push(
      '0',
      'VERTEX',
      '8',
      safeLayer,
      '10',
      cx.toFixed(3),
      '20',
      cy.toFixed(3),
      '30',
      '0.0',
      '70',
      '0'
    );
  }

  lines.push('0', 'SEQEND', '8', safeLayer);
  return lines.join('\r\n');
}

function buildR12Circle(
  center: Point2D,
  radiusMm: number,
  layer: string,
  colorIndex: number,
  boundsTracker?: { minX: number; minY: number; maxX: number; maxY: number }
): string {
  if (!isFinitePoint(center) || !Number.isFinite(radiusMm)) return '';
  const r = Math.max(10, radiusMm);
  const safeLayer = sanitizeLayerName(layer);
  const cx = center.x;
  const cy = -center.y;
  if (boundsTracker) {
    boundsTracker.minX = Math.min(boundsTracker.minX, cx - r);
    boundsTracker.minY = Math.min(boundsTracker.minY, cy - r);
    boundsTracker.maxX = Math.max(boundsTracker.maxX, cx + r);
    boundsTracker.maxY = Math.max(boundsTracker.maxY, cy + r);
  }
  const lines = ['0', 'CIRCLE', '8', safeLayer, '6', 'CONTINUOUS'];
  if (colorIndex >= 1 && colorIndex <= 255) {
    lines.push('62', String(Math.round(colorIndex)));
  }
  lines.push('10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0.0', '40', r.toFixed(3));
  return lines.join('\r\n');
}

function buildR12Text(
  pos: Point2D,
  text: string,
  heightMm: number,
  layer: string,
  colorIndex = 7,
  rotationDeg = 0,
  boundsTracker?: { minX: number; minY: number; maxX: number; maxY: number }
): string {
  const ascii = sanitizeAsciiText(text);
  if (!ascii || !isFinitePoint(pos)) return '';
  const safeLayer = sanitizeLayerName(layer);
  const h = Math.max(80, Number.isFinite(heightMm) ? heightMm : 350);
  const cx = pos.x;
  const cy = -pos.y;
  if (boundsTracker) {
    boundsTracker.minX = Math.min(boundsTracker.minX, cx);
    boundsTracker.minY = Math.min(boundsTracker.minY, cy);
    boundsTracker.maxX = Math.max(boundsTracker.maxX, cx + ascii.length * h * 0.6);
    boundsTracker.maxY = Math.max(boundsTracker.maxY, cy + h);
  }
  const lines = ['0', 'TEXT', '8', safeLayer, '7', 'STANDARD'];
  if (colorIndex >= 1 && colorIndex <= 255) {
    lines.push('62', String(Math.round(colorIndex)));
  }
  lines.push(
    '10',
    cx.toFixed(3),
    '20',
    cy.toFixed(3),
    '30',
    '0.0',
    '40',
    h.toFixed(2),
    '1',
    ascii
  );
  if (Math.abs(rotationDeg) > 0.01) {
    lines.push('50', rotationDeg.toFixed(2));
  }
  return lines.join('\r\n');
}

function transformCadPt(pt: Point2D, cad: CadDrawingState): Point2D {
  const s = cad.scaleMultiplier;
  const rot = cad.rotationRad ?? 0;
  const sx = pt.x * s;
  const sy = pt.y * s;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return {
    x: sx * cos - sy * sin + cad.offsetX,
    y: sx * sin + sy * cos + cad.offsetY,
  };
}

function transformBgPxToWorld(ptPx: Point2D, bg: BackgroundImageState): Point2D {
  const s = bg.mmPerPixel;
  const rot = bg.rotationRad ?? 0;
  const lx = ptPx.x * s;
  const ly = ptPx.y * s;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return {
    x: bg.offsetX + lx * cos - ly * sin,
    y: bg.offsetY + lx * sin + ly * cos,
  };
}

function computeMaxSweptWidthMm(sim: SimulationResult): number {
  let maxW = 0;
  const n = Math.min(sim.outerEnvelopeLeft.length, sim.outerEnvelopeRight.length);
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(
      sim.outerEnvelopeLeft[i].x - sim.outerEnvelopeRight[i].x,
      sim.outerEnvelopeLeft[i].y - sim.outerEnvelopeRight[i].y
    );
    if (d > maxW) maxW = d;
  }
  return maxW;
}

/**
 * Generates a strict AutoCAD R12 (AC1009) ASCII DXF file (units: mm, CRLF line endings)
 * containing EVERYTHING visible on screen:
 * - APS-JK stepped red vehicle footprints & outer swept envelope
 * - Tire tracks, gooseneck swing, forward/reverse centerlines, start/end frames
 * - Engineering dimension callouts & formal specification table
 * - Imported PDF vectors (or vectorized raster contours + calibrated frame for scanned PDF/images)
 * - Imported CAD underlay (polylines + ASCII text on preserved CAD_* layers)
 * - Demo site road curbs/pillars & all user-drawn walls, buildings, trees, poles
 */
export function generateKisekiDxf(
  sim: SimulationResult,
  includeDemoSite = false,
  obstacles: SiteObstacle[] = [],
  cadDrawing: CadDrawingState | null = null,
  extras?: DxfExportExtras
): string {
  const entities: string[] = [];
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const extraLayers = new Map<string, number>();

  const layers = extras?.layers;
  const showPath = layers ? layers.waypoints : true;
  const showOuter = layers ? layers.outerBody : true;
  const showTires = layers ? layers.tireTracks : true;
  const showGooseneck = layers ? layers.gooseneckSwing : true;
  const showSteps = layers ? layers.ghostFrames : true;
  const showObstacles = layers ? layers.obstacles : true;
  const showDemo = layers ? layers.demoSitePlan : includeDemoSite;
  const showCad = layers ? layers.cadOverlay : true;

  // 1. Centerline path (split forward vs reverse runs)
  if (showPath && sim.smoothPath.length >= 2) {
    let runStart = 0;
    for (let i = 1; i <= sim.smoothPath.length; i++) {
      const endOfPath = i === sim.smoothPath.length;
      const changed =
        !endOfPath && Boolean(sim.smoothPath[i].reverse) !== Boolean(sim.smoothPath[runStart].reverse);
      if (endOfPath || changed) {
        const sliceEnd = endOfPath ? i : i + 1;
        const segment = sim.smoothPath.slice(runStart, sliceEnd);
        if (segment.length >= 2) {
          const isRev = Boolean(sim.smoothPath[Math.min(runStart + 1, i - 1)].reverse);
          entities.push(
            buildR12Polyline(
              segment,
              isRev ? 'KISEKI_PATH_REV' : 'KISEKI_PATH',
              false,
              isRev ? 30 : 3,
              bounds
            )
          );
        }
        runStart = i;
      }
    }
  }

  // 2. Outer body envelope
  if (showOuter) {
    if (sim.outerEnvelopeLeft.length >= 2) {
      entities.push(buildR12Polyline(sim.outerEnvelopeLeft, 'KISEKI_OUTER_BODY', false, 1, bounds));
    }
    if (sim.outerEnvelopeRight.length >= 2) {
      entities.push(buildR12Polyline(sim.outerEnvelopeRight, 'KISEKI_OUTER_BODY', false, 1, bounds));
    }
  }

  // 3. APS-JK style stepped vehicle footprints along the entire trajectory
  if (showSteps && sim.frames.length > 4) {
    const stepCount = Math.max(8, Math.min(22, Math.round(sim.totalDistanceMm / 3500)));
    const stride = Math.max(1, Math.floor((sim.frames.length - 1) / stepCount));
    for (let idx = stride; idx < sim.frames.length - 1; idx += stride) {
      const fr = sim.frames[idx];
      entities.push(
        buildR12Polyline(fr.tractorPoly.corners, 'KISEKI_VEHICLE_STEPS', true, 1, bounds)
      );
      if (fr.trailerPoly) {
        entities.push(
          buildR12Polyline(fr.trailerPoly.corners, 'KISEKI_VEHICLE_STEPS', true, 1, bounds)
        );
      }
    }
  }

  // 4. Tire tracks
  if (showTires) {
    if (sim.tractorFrontLeftTireTrack.length >= 2) {
      entities.push(buildR12Polyline(sim.tractorFrontLeftTireTrack, 'KISEKI_TIRE_TRACK', false, 5, bounds));
      entities.push(buildR12Polyline(sim.tractorFrontRightTireTrack, 'KISEKI_TIRE_TRACK', false, 5, bounds));
    }
    if (sim.trailerRearLeftTireTrack.length >= 2) {
      entities.push(buildR12Polyline(sim.trailerRearLeftTireTrack, 'KISEKI_TIRE_TRACK', false, 4, bounds));
      entities.push(buildR12Polyline(sim.trailerRearRightTireTrack, 'KISEKI_TIRE_TRACK', false, 4, bounds));
    } else if (sim.tractorRearLeftTireTrack.length >= 2) {
      entities.push(buildR12Polyline(sim.tractorRearLeftTireTrack, 'KISEKI_TIRE_TRACK', false, 4, bounds));
      entities.push(buildR12Polyline(sim.tractorRearRightTireTrack, 'KISEKI_TIRE_TRACK', false, 4, bounds));
    }
  }

  // 5. Gooseneck swing
  if (showGooseneck && sim.gooseneckLeftTrack.length >= 2) {
    entities.push(buildR12Polyline(sim.gooseneckLeftTrack, 'KISEKI_GOOSENECK', false, 2, bounds));
    entities.push(buildR12Polyline(sim.gooseneckRightTrack, 'KISEKI_GOOSENECK', false, 2, bounds));
  }

  // 6. Start & End vehicle polygons
  if (sim.frames.length > 0) {
    const first = sim.frames[0];
    const last = sim.frames[sim.frames.length - 1];
    entities.push(buildR12Polyline(first.tractorPoly.corners, 'KISEKI_VEHICLE_START', true, 7, bounds));
    if (first.trailerPoly) {
      entities.push(buildR12Polyline(first.trailerPoly.corners, 'KISEKI_VEHICLE_START', true, 7, bounds));
    }
    entities.push(buildR12Polyline(last.tractorPoly.corners, 'KISEKI_VEHICLE_END', true, 6, bounds));
    if (last.trailerPoly) {
      entities.push(buildR12Polyline(last.trailerPoly.corners, 'KISEKI_VEHICLE_END', true, 6, bounds));
    }
  }

  // 7. Demo road curblines & gate pillars if active
  if (showDemo) {
    for (const poly of DEMO_ROAD_POLYLINES) {
      entities.push(buildR12Polyline(poly, 'KISEKI_SITE_DEMO', false, 8, bounds));
    }
    for (const p of DEMO_GATE_PILLARS) {
      entities.push(
        buildR12Polyline(
          [
            { x: p.x, y: p.y },
            { x: p.x + p.w, y: p.y },
            { x: p.x + p.w, y: p.y + p.h },
            { x: p.x, y: p.y + p.h },
          ],
          'KISEKI_SITE_DEMO',
          true,
          8,
          bounds
        )
      );
    }
  }

  // 8. Imported PDF / Drone / Map Background Underlay (1:1 calibrated world coordinates)
  const bg = extras?.bgImage;
  if (bg) {
    const frameCorners: Point2D[] = [
      { x: 0, y: 0 },
      { x: bg.naturalWidth, y: 0 },
      { x: bg.naturalWidth, y: bg.naturalHeight },
      { x: 0, y: bg.naturalHeight },
    ].map((pt) => transformBgPxToWorld(pt, bg));
    entities.push(buildR12Polyline(frameCorners, 'KISEKI_BG_FRAME', true, 9, bounds));

    const labelPt = transformBgPxToWorld({ x: 16, y: -12 }, bg);
    entities.push(
      buildR12Text(
        labelPt,
        `UNDERLAY: ${bg.fileName}`,
        Math.max(250, bg.mmPerPixel * 14),
        'KISEKI_BG_FRAME',
        9,
        0,
        bounds
      )
    );

    const pdfVecs = bg.vectorPolylines && bg.vectorPolylines.length > 0 ? bg.vectorPolylines : null;
    const contourVecs = !pdfVecs && extras?.rasterContours && extras.rasterContours.length > 0
      ? extras.rasterContours
      : null;

    if (pdfVecs) {
      for (const poly of pdfVecs) {
        if (poly.points.length < 2) continue;
        entities.push(
          buildR12Polyline(
            poly.points.map((p) => transformBgPxToWorld(p, bg)),
            'KISEKI_PDF_UNDERLAY',
            poly.closed,
            8,
            bounds
          )
        );
      }
    } else if (contourVecs) {
      for (const poly of contourVecs) {
        if (poly.points.length < 2) continue;
        entities.push(
          buildR12Polyline(
            poly.points.map((p) => transformBgPxToWorld(p, bg)),
            'KISEKI_IMG_UNDERLAY',
            poly.closed,
            8,
            bounds
          )
        );
      }
    }
  }

  // 9. Imported CAD underlay (polylines + ASCII-safe text on preserved CAD_* layers)
  if (showCad && cadDrawing && cadDrawing.visible) {
    for (const ent of cadDrawing.entities) {
      const layerName = sanitizeLayerName(`CAD_${ent.layer}`);
      extraLayers.set(layerName, 9);
      if (ent.type === 'polyline' && ent.points.length >= 2) {
        entities.push(
          buildR12Polyline(
            ent.points.map((p) => transformCadPt(p, cadDrawing)),
            layerName,
            ent.closed,
            256,
            bounds
          )
        );
      } else if (ent.type === 'text' && ent.text) {
        entities.push(
          buildR12Text(
            transformCadPt(ent.position, cadDrawing),
            ent.text,
            Math.max(120, ent.heightMm * cadDrawing.scaleMultiplier),
            layerName,
            256,
            0,
            bounds
          )
        );
      }
    }
  }

  // 10. User-drawn obstacles & walls (full thickness outlines)
  if (showObstacles) {
    for (const obs of obstacles) {
      if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
        entities.push(buildR12Polyline(obs.points, 'KISEKI_OBSTACLES', false, 30, bounds));
        // Also emit outer wall thickness rectangle for each segment
        const halfT = Math.max(80, (obs.thicknessMm ?? 280) / 2);
        for (let s = 0; s < obs.points.length - 1; s++) {
          const a = obs.points[s];
          const b = obs.points[s + 1];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          if (len < 1) continue;
          const nx = (-(b.y - a.y) / len) * halfT;
          const ny = ((b.x - a.x) / len) * halfT;
          entities.push(
            buildR12Polyline(
              [
                { x: a.x + nx, y: a.y + ny },
                { x: b.x + nx, y: b.y + ny },
                { x: b.x - nx, y: b.y - ny },
                { x: a.x - nx, y: a.y - ny },
              ],
              'KISEKI_OBSTACLES',
              true,
              30,
              bounds
            )
          );
        }
      } else if (obs.kind === 'building' && obs.center) {
        const hw = (obs.widthMm || 3000) / 2;
        const hd = (obs.depthMm || 3000) / 2;
        const a = obs.angleRad || 0;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const rect: Point2D[] = [
          { x: obs.center.x + (-hw * cos - -hd * sin), y: obs.center.y + (-hw * sin + -hd * cos) },
          { x: obs.center.x + (hw * cos - -hd * sin), y: obs.center.y + (hw * sin + -hd * cos) },
          { x: obs.center.x + (hw * cos - hd * sin), y: obs.center.y + (hw * sin + hd * cos) },
          { x: obs.center.x + (-hw * cos - hd * sin), y: obs.center.y + (-hw * sin + hd * cos) },
        ];
        entities.push(buildR12Polyline(rect, 'KISEKI_OBSTACLES', true, 30, bounds));
      } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
        entities.push(
          buildR12Circle(
            obs.center,
            obs.radiusMm || 800,
            'KISEKI_OBSTACLES',
            obs.kind === 'tree' ? 3 : 2,
            bounds
          )
        );
      }
    }
  }

  // 11. APS-JK Engineering Specification Table & Dimension Callouts (pure ASCII)
  if (extras?.specs && sim.frames.length > 0 && Number.isFinite(bounds.maxX)) {
    const sp = extras.specs;
    const isSemi = sp.vehicleType === 'tractor-trailer';
    const totalLenMm = isSemi
      ? Math.max(
          sp.tractorFrontOverhang + sp.tractorWheelbase + sp.tractorRearOverhang,
          sp.tractorFrontOverhang +
            sp.tractorWheelbase -
            sp.couplerOffset +
            sp.kingpinToRear +
            Math.max(200, sp.trailerLength - sp.trailerFrontOverhang - sp.kingpinToRear)
        )
      : sp.tractorFrontOverhang + sp.tractorWheelbase + sp.tractorRearOverhang;
    const maxSweptW = Math.round(computeMaxSweptWidthMm(sim));
    const minRText = Number.isFinite(sim.minEncounteredTurnRadiusMm)
      ? `${Math.round(sim.minEncounteredTurnRadiusMm)}mm`
      : 'STRAIGHT';

    // Place spec table neatly to the right of the drawing extents (world Y-down coords)
    const tableX = bounds.maxX + 2500;
    const tableTopY = -bounds.maxY + 1200; // remember bounds.maxY is CAD Y-up
    const rowH = 900;
    const tableW = 14500;
    const specRows = [
      `TITLE: ${sanitizeAsciiText(extras.projectTitle || 'SWEPT PATH ANALYSIS (KISEKI-ZU)')}`,
      `VEHICLE: ${sanitizeAsciiText(sp.nameVi || sp.name)}`,
      `TYPE: ${isSemi ? 'SEMI-TRAILER (ARTICULATED)' : 'RIGID TRUCK'}`,
      `TOTAL LENGTH: ${Math.round(totalLenMm)} mm`,
      `WIDTH (W1/W2): ${sp.tractorWidth} / ${isSemi ? sp.trailerWidth : sp.tractorWidth} mm`,
      `WHEELBASE (L1): ${sp.tractorWheelbase} mm`,
      ...(isSemi ? [`TRAILER (L2 / Lt): ${sp.trailerLength} / ${sp.kingpinToRear} mm`] : []),
      `MIN TURN RADIUS (R_MIN): ${sp.minTurnRadius} mm`,
      `ACTUAL MIN R: ${minRText}`,
      `REQUIRED SWEPT WIDTH: ${maxSweptW} mm`,
      `MAX ARTICULATION: ${sim.maxArticulationDeg.toFixed(1)} deg`,
      `TOTAL DISTANCE: ${(sim.totalDistanceMm / 1000).toFixed(1)} m`,
      `STATUS: ${sim.violations.length === 0 ? 'PASS (SAFE)' : `WARNING (${sim.violations.length})`}`,
    ];
    const tableH = specRows.length * rowH + 800;

    entities.push(
      buildR12Polyline(
        [
          { x: tableX, y: tableTopY },
          { x: tableX + tableW, y: tableTopY },
          { x: tableX + tableW, y: tableTopY + tableH },
          { x: tableX, y: tableTopY + tableH },
        ],
        'KISEKI_SPEC_TABLE',
        true,
        7,
        bounds
      )
    );

    specRows.forEach((line, idx) => {
      entities.push(
        buildR12Text(
          { x: tableX + 450, y: tableTopY + 750 + idx * rowH },
          line,
          420,
          'KISEKI_SPEC_TABLE',
          7,
          0,
          bounds
        )
      );
    });

    // Minimum turning radius & total width callout near start vehicle
    const first = sim.frames[0];
    const dimPt: Point2D = {
      x: first.tractorRearAxle.x,
      y: first.tractorRearAxle.y - sp.tractorWidth - 1500,
    };
    entities.push(
      buildR12Text(
        dimPt,
        `L=${Math.round(totalLenMm)}mm W=${sp.tractorWidth}mm R_min=${sp.minTurnRadius}mm`,
        420,
        'KISEKI_DIMENSIONS',
        7,
        0,
        bounds
      )
    );
  }

  if (!Number.isFinite(bounds.minX) || !Number.isFinite(bounds.maxX)) {
    bounds.minX = -10000;
    bounds.minY = -10000;
    bounds.maxX = 10000;
    bounds.maxY = 10000;
  }

  const allLayers: LayerDef[] = [...STANDARD_LAYERS];
  const seenLayers = new Set(STANDARD_LAYERS.map((l) => l.name.toUpperCase()));
  for (const [name, color] of extraLayers.entries()) {
    const key = name.toUpperCase();
    if (!seenLayers.has(key)) {
      allLayers.push({ name: key, color });
      seenLayers.add(key);
    }
  }

  const layerEntries = allLayers.map((l) =>
    [
      '0',
      'LAYER',
      '2',
      l.name,
      '70',
      '0',
      '62',
      String(l.color),
      '6',
      'CONTINUOUS',
    ].join('\r\n')
  );

  const sections = [
    // HEADER (Strict AutoCAD R12 AC1009 variables only — AutoCAD auto-zooms to EXTMIN/EXTMAX)
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1009',
    '9',
    '$LUNITS',
    '70',
    '2',
    '9',
    '$LUPREC',
    '70',
    '2',
    '9',
    '$LIMCHECK',
    '70',
    '0',
    '9',
    '$LIMMIN',
    '10',
    bounds.minX.toFixed(2),
    '20',
    bounds.minY.toFixed(2),
    '9',
    '$LIMMAX',
    '10',
    bounds.maxX.toFixed(2),
    '20',
    bounds.maxY.toFixed(2),
    '9',
    '$EXTMIN',
    '10',
    bounds.minX.toFixed(2),
    '20',
    bounds.minY.toFixed(2),
    '30',
    '0.0',
    '9',
    '$EXTMAX',
    '10',
    bounds.maxX.toFixed(2),
    '20',
    bounds.maxY.toFixed(2),
    '30',
    '0.0',
    '0',
    'ENDSEC',

    // TABLES (Minimal strict R12: LTYPE, LAYER, STYLE — VPORT omitted to avoid AutoCAD 2018-2026 rejection)
    '0',
    'SECTION',
    '2',
    'TABLES',
    '0',
    'TABLE',
    '2',
    'LTYPE',
    '70',
    '1',
    '0',
    'LTYPE',
    '2',
    'CONTINUOUS',
    '70',
    '0',
    '3',
    'Solid line',
    '72',
    '65',
    '73',
    '0',
    '40',
    '0.0',
    '0',
    'ENDTAB',
    '0',
    'TABLE',
    '2',
    'LAYER',
    '70',
    String(allLayers.length),
    ...layerEntries,
    '0',
    'ENDTAB',
    '0',
    'TABLE',
    '2',
    'STYLE',
    '70',
    '1',
    '0',
    'STYLE',
    '2',
    'STANDARD',
    '70',
    '0',
    '40',
    '0.0',
    '41',
    '1.0',
    '50',
    '0.0',
    '71',
    '0',
    '42',
    '2.5',
    '3',
    'txt',
    '4',
    '',
    '0',
    'ENDTAB',
    '0',
    'ENDSEC',

    // BLOCKS
    '0',
    'SECTION',
    '2',
    'BLOCKS',
    '0',
    'ENDSEC',

    // ENTITIES
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    ...entities.filter(Boolean),
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ];

  return sections.join('\r\n') + '\r\n';
}
