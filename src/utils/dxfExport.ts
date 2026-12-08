import type { CadDrawingState, Point2D, SimulationResult, SiteObstacle } from '../types/kiseki';
import { DEMO_ROAD_POLYLINES } from './demoScene';

interface LayerDef {
  name: string;
  color: number;
}

const STANDARD_LAYERS: LayerDef[] = [
  { name: '0', color: 7 },
  { name: 'KISEKI_PATH', color: 3 },
  { name: 'KISEKI_OUTER_BODY', color: 1 },
  { name: 'KISEKI_TIRE_TRACK', color: 5 },
  { name: 'KISEKI_GOOSENECK', color: 2 },
  { name: 'KISEKI_VEHICLE_START', color: 7 },
  { name: 'KISEKI_VEHICLE_END', color: 6 },
  { name: 'KISEKI_SITE_DEMO', color: 8 },
  { name: 'KISEKI_OBSTACLES', color: 30 },
  { name: 'KISEKI_CAD_UNDERLAY', color: 9 },
];

function sanitizeLayerName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 31);
  return cleaned || '0';
}

/**
 * Emits an AutoCAD R12 (AC1009) compatible POLYLINE -> VERTEX -> SEQEND entity.
 * AutoCAD R12 format avoids R2000+ handle/AcDbDictionary pointer traps while opening
 * reliably in AutoCAD 2000..2026, BricsCAD, ZWCAD, DraftSight, QCAD, and LibreCAD.
 */
function buildR12Polyline(
  points: Point2D[],
  layer: string,
  closed = false,
  colorIndex = 256,
  boundsTracker?: { minX: number; minY: number; maxX: number; maxY: number }
): string {
  if (points.length < 2) return '';
  const safeLayer = sanitizeLayerName(layer);
  const lines: string[] = [
    '0',
    'POLYLINE',
    '8',
    safeLayer,
    '6',
    'CONTINUOUS',
    '62',
    String(colorIndex),
    '66',
    '1',
    '10',
    '0.0',
    '20',
    '0.0',
    '30',
    '0.0',
    '70',
    closed ? '1' : '0',
  ];

  for (const p of points) {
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
      '0.0'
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
  const safeLayer = sanitizeLayerName(layer);
  const cx = center.x;
  const cy = -center.y;
  if (boundsTracker) {
    boundsTracker.minX = Math.min(boundsTracker.minX, cx - radiusMm);
    boundsTracker.minY = Math.min(boundsTracker.minY, cy - radiusMm);
    boundsTracker.maxX = Math.max(boundsTracker.maxX, cx + radiusMm);
    boundsTracker.maxY = Math.max(boundsTracker.maxY, cy + radiusMm);
  }
  return [
    '0',
    'CIRCLE',
    '8',
    safeLayer,
    '6',
    'CONTINUOUS',
    '62',
    String(colorIndex),
    '10',
    cx.toFixed(3),
    '20',
    cy.toFixed(3),
    '30',
    '0.0',
    '40',
    Math.max(10, radiusMm).toFixed(3),
  ].join('\r\n');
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

/**
 * Generates an AutoCAD R12 (AC1009) ASCII DXF file (units: mm, CRLF line endings)
 * with complete HEADER, TABLES (VPORT, LTYPE, LAYER), BLOCKS, and ENTITIES sections.
 */
export function generateKisekiDxf(
  sim: SimulationResult,
  includeDemoSite = false,
  obstacles: SiteObstacle[] = [],
  cadDrawing: CadDrawingState | null = null
): string {
  const entities: string[] = [];
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const extraLayers = new Map<string, number>();

  // 1. Centerline path
  if (sim.smoothPath.length >= 2) {
    entities.push(buildR12Polyline(sim.smoothPath, 'KISEKI_PATH', false, 3, bounds));
  }

  // 2. Outer body envelope
  if (sim.outerEnvelopeLeft.length >= 2) {
    entities.push(buildR12Polyline(sim.outerEnvelopeLeft, 'KISEKI_OUTER_BODY', false, 1, bounds));
  }
  if (sim.outerEnvelopeRight.length >= 2) {
    entities.push(buildR12Polyline(sim.outerEnvelopeRight, 'KISEKI_OUTER_BODY', false, 1, bounds));
  }

  // 3. Tire tracks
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

  // 4. Gooseneck swing
  if (sim.gooseneckLeftTrack.length >= 2) {
    entities.push(buildR12Polyline(sim.gooseneckLeftTrack, 'KISEKI_GOOSENECK', false, 2, bounds));
    entities.push(buildR12Polyline(sim.gooseneckRightTrack, 'KISEKI_GOOSENECK', false, 2, bounds));
  }

  // 5. Start & End vehicle polygons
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

  // 6. Demo road curblines if active
  if (includeDemoSite) {
    for (const poly of DEMO_ROAD_POLYLINES) {
      entities.push(buildR12Polyline(poly, 'KISEKI_SITE_DEMO', false, 8, bounds));
    }
  }

  // 7. Imported CAD underlay if present
  if (cadDrawing && cadDrawing.visible) {
    for (const ent of cadDrawing.entities) {
      if (ent.type === 'polyline' && ent.points.length >= 2) {
        const layerName = sanitizeLayerName(`CAD_${ent.layer}`);
        extraLayers.set(layerName, 9);
        entities.push(
          buildR12Polyline(
            ent.points.map((p) => transformCadPt(p, cadDrawing)),
            layerName,
            ent.closed,
            256,
            bounds
          )
        );
      }
    }
  }

  // 8. User-drawn obstacles & walls
  for (const obs of obstacles) {
    if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
      entities.push(buildR12Polyline(obs.points, 'KISEKI_OBSTACLES', false, 30, bounds));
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

  if (!Number.isFinite(bounds.minX)) {
    bounds.minX = -10000;
    bounds.minY = -10000;
    bounds.maxX = 10000;
    bounds.maxY = 10000;
  }

  const allLayers: LayerDef[] = [...STANDARD_LAYERS];
  const seenLayers = new Set(STANDARD_LAYERS.map((l) => l.name));
  for (const [name, color] of extraLayers.entries()) {
    if (!seenLayers.has(name)) {
      allLayers.push({ name, color });
      seenLayers.add(name);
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

  const vportCx = ((bounds.minX + bounds.maxX) / 2).toFixed(2);
  const vportCy = ((bounds.minY + bounds.maxY) / 2).toFixed(2);
  const vportH = Math.max(5000, (bounds.maxY - bounds.minY) * 1.25).toFixed(2);

  const sections = [
    // HEADER
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1009',
    '9',
    '$MEASUREMENT',
    '70',
    '1',
    '9',
    '$INSUNITS',
    '70',
    '4',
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

    // TABLES (VPORT, LTYPE, LAYER)
    '0',
    'SECTION',
    '2',
    'TABLES',
    '0',
    'TABLE',
    '2',
    'VPORT',
    '70',
    '1',
    '0',
    'VPORT',
    '2',
    '*ACTIVE',
    '70',
    '0',
    '10',
    '0.0',
    '20',
    '0.0',
    '11',
    '1.0',
    '21',
    '1.0',
    '12',
    vportCx,
    '22',
    vportCy,
    '40',
    vportH,
    '41',
    '1.6',
    '0',
    'ENDTAB',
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
