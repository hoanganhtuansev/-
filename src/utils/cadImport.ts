import type {
  DwgArcEntity,
  DwgBlockRecordTableEntry,
  DwgCircleEntity,
  DwgDatabase,
  DwgEllipseEntity,
  DwgEntity,
  DwgInsertEntity,
  DwgLWPolylineEntity,
  DwgLineEntity,
  DwgMTextEntity,
  DwgPoint2D,
  DwgPolyline2dEntity,
  DwgPolyline3dEntity,
  DwgSolidEntity,
  DwgSplineEntity,
  DwgTextEntity,
} from '@mlightcad/libredwg-web';
import type { CadDrawingState, CadEntity, Point2D } from '../types/kiseki';

const ACI_COLORS: Record<number, string> = {
  1: '#dc2626', // Red
  2: '#ca8a04', // Yellow
  3: '#16a34a', // Green
  4: '#0891b2', // Cyan
  5: '#2563eb', // Blue
  6: '#9333ea', // Magenta
  7: '#334155', // White/Dark Ink on light CAD
  8: '#64748b', // Gray
  9: '#94a3b8', // Light Gray
};

function getAciColor(code: number | undefined): string {
  if (code === undefined) return '#475569';
  return ACI_COLORS[Math.abs(code)] || '#475569';
}

function resolveRgbOrAciColor(
  colorIndex: number | undefined,
  rgbColor: number | undefined,
  layerColorIndex: number | undefined,
  layerRgbColor: number | undefined
): string {
  // Use layer defaults when ByLayer (256) or omitted
  let idx = colorIndex;
  let rgb = rgbColor;
  if (idx === undefined || idx === 256 || idx < 0) {
    idx = layerColorIndex;
    if (rgb == null) rgb = layerRgbColor;
  }

  if (rgb != null && rgb > 0) {
    const r = (rgb >> 16) & 0xff;
    const g = (rgb >> 8) & 0xff;
    const b = rgb & 0xff;
    // White / near-white CAD ink would be invisible on light canvas background
    if (r > 230 && g > 230 && b > 230) {
      return '#334155';
    }
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  return getAciColor(idx);
}

function unitScaleToMm(insunits: number, override: 'auto' | 'mm' | 'cm' | 'm'): { scale: number; label: string } {
  if (override === 'mm') return { scale: 1, label: 'mm' };
  if (override === 'cm') return { scale: 10, label: 'cm' };
  if (override === 'm') return { scale: 1000, label: 'm' };

  switch (insunits) {
    case 1:
      return { scale: 25.4, label: 'in' };
    case 2:
      return { scale: 304.8, label: 'ft' };
    case 5:
      return { scale: 10, label: 'cm' };
    case 6:
      return { scale: 1000, label: 'm' };
    default:
      return { scale: 1, label: 'mm' };
  }
}

function finalizeCadDrawingState(
  entities: CadEntity[],
  fileName: string,
  unitLabel: string
): CadDrawingState {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const ent of entities) {
    if (ent.type === 'polyline') {
      for (const pt of ent.points) {
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    } else {
      if (!Number.isFinite(ent.position.x) || !Number.isFinite(ent.position.y)) continue;
      if (ent.position.x < minX) minX = ent.position.x;
      if (ent.position.y < minY) minY = ent.position.y;
      if (ent.position.x > maxX) maxX = ent.position.x;
      if (ent.position.y > maxY) maxY = ent.position.y;
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 10000;
    maxY = 10000;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const farFromOrigin = Math.abs(cx) > 100000 || Math.abs(cy) > 100000;

  return {
    fileName,
    unitLabel,
    entities,
    bounds: { minX, minY, maxX, maxY },
    offsetX: farFromOrigin ? 5000 - cx : 0,
    offsetY: farFromOrigin ? 5000 - cy : 0,
    scaleMultiplier: 1,
    visible: true,
  };
}

/**
 * Inspects binary DWG header version (e.g. AC1027 = AutoCAD 2013/2017, AC1032 = 2018+).
 */
export function inspectDwgHeader(buffer: ArrayBuffer): { isDwg: boolean; versionCode: string; label: string } {
  const bytes = new Uint8Array(buffer.slice(0, 12));
  const sig = String.fromCharCode(...bytes.slice(0, 6));
  const isDwg = sig.startsWith('AC10');
  const map: Record<string, string> = {
    AC1015: 'AutoCAD 2000',
    AC1018: 'AutoCAD 2004',
    AC1021: 'AutoCAD 2007',
    AC1024: 'AutoCAD 2010',
    AC1027: 'AutoCAD 2013',
    AC1032: 'AutoCAD 2018+',
  };
  return {
    isDwg,
    versionCode: sig,
    label: map[sig] || sig,
  };
}

/**
 * Parses an ASCII DXF string into vector entities scaled to millimeters (mm),
 * automatically converting CAD Y-up into Canvas Y-down and centering near origin if far.
 */
export function parseDxfText(
  dxfText: string,
  fileName = 'drawing.dxf',
  unitOverride: 'auto' | 'mm' | 'cm' | 'm' = 'auto'
): CadDrawingState {
  const rawLines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = Number(rawLines[i].trim());
    const value = rawLines[i + 1].trim();
    if (!Number.isNaN(code)) {
      pairs.push({ code, value });
    }
  }

  let insunits = 4;
  let inHeader = false;
  let currentVar = '';
  for (let i = 0; i < pairs.length; i++) {
    const { code, value } = pairs[i];
    if (code === 0 && value === 'SECTION') {
      if (pairs[i + 1]?.code === 2 && pairs[i + 1]?.value === 'HEADER') {
        inHeader = true;
      }
    } else if (code === 0 && value === 'ENDSEC') {
      inHeader = false;
    } else if (inHeader) {
      if (code === 9) currentVar = value;
      else if (currentVar === '$INSUNITS' && code === 70) {
        insunits = Number(value) || 4;
      }
    }
  }

  const { scale, label: unitLabel } = unitScaleToMm(insunits, unitOverride);
  const entities: CadEntity[] = [];

  let inEntities = false;
  let idx = 0;

  // Helper to convert CAD coordinates to Canvas World mm (flip Y)
  const toWorld = (cx: number, cy: number): Point2D => ({
    x: cx * scale,
    y: -cy * scale,
  });

  while (idx < pairs.length) {
    const p = pairs[idx];
    if (p.code === 0 && p.value === 'SECTION') {
      if (pairs[idx + 1]?.code === 2 && pairs[idx + 1]?.value === 'ENTITIES') {
        inEntities = true;
        idx += 2;
        continue;
      }
    }
    if (p.code === 0 && p.value === 'ENDSEC') {
      if (inEntities) break;
    }

    if (!inEntities || p.code !== 0) {
      idx++;
      continue;
    }

    const entityType = p.value;
    idx++;

    // Collect entity group codes until next code 0
    let layer = '0';
    let colorCode: number | undefined;
    const fields: Array<{ code: number; value: string }> = [];

    while (idx < pairs.length && pairs[idx].code !== 0) {
      const item = pairs[idx];
      if (item.code === 8) layer = item.value;
      else if (item.code === 62) colorCode = Number(item.value);
      fields.push(item);
      idx++;
    }

    const color = getAciColor(colorCode);

    if (entityType === 'LINE') {
      let x1 = 0,
        y1 = 0,
        x2 = 0,
        y2 = 0;
      for (const f of fields) {
        if (f.code === 10) x1 = Number(f.value);
        else if (f.code === 20) y1 = Number(f.value);
        else if (f.code === 11) x2 = Number(f.value);
        else if (f.code === 21) y2 = Number(f.value);
      }
      entities.push({
        type: 'polyline',
        layer,
        color,
        points: [toWorld(x1, y1), toWorld(x2, y2)],
        closed: false,
      });
    } else if (entityType === 'LWPOLYLINE') {
      const pts: Point2D[] = [];
      let curX: number | null = null;
      let closed = false;
      for (const f of fields) {
        if (f.code === 70) {
          closed = (Number(f.value) & 1) === 1;
        } else if (f.code === 10) {
          curX = Number(f.value);
        } else if (f.code === 20 && curX !== null) {
          pts.push(toWorld(curX, Number(f.value)));
          curX = null;
        }
      }
      if (pts.length >= 2) {
        entities.push({ type: 'polyline', layer, color, points: pts, closed });
      }
    } else if (entityType === 'POLYLINE') {
      let closed = false;
      for (const f of fields) {
        if (f.code === 70) closed = (Number(f.value) & 1) === 1;
      }
      const pts: Point2D[] = [];
      while (idx < pairs.length) {
        const sub = pairs[idx];
        if (sub.code === 0 && sub.value === 'SEQEND') {
          idx++;
          break;
        }
        if (sub.code === 0 && sub.value === 'VERTEX') {
          idx++;
          let vx = 0,
            vy = 0;
          while (idx < pairs.length && pairs[idx].code !== 0) {
            if (pairs[idx].code === 10) vx = Number(pairs[idx].value);
            else if (pairs[idx].code === 20) vy = Number(pairs[idx].value);
            idx++;
          }
          pts.push(toWorld(vx, vy));
        } else {
          idx++;
        }
      }
      if (pts.length >= 2) {
        entities.push({ type: 'polyline', layer, color, points: pts, closed });
      }
    } else if (entityType === 'CIRCLE' || entityType === 'ARC') {
      let cx = 0,
        cy = 0,
        r = 0,
        startDeg = 0,
        endDeg = 360;
      for (const f of fields) {
        if (f.code === 10) cx = Number(f.value);
        else if (f.code === 20) cy = Number(f.value);
        else if (f.code === 40) r = Number(f.value);
        else if (f.code === 50) startDeg = Number(f.value);
        else if (f.code === 51) endDeg = Number(f.value);
      }
      if (entityType === 'ARC' && endDeg <= startDeg) {
        endDeg += 360;
      }
      const steps = entityType === 'CIRCLE' ? 32 : Math.max(8, Math.ceil(((endDeg - startDeg) / 360) * 32));
      const pts: Point2D[] = [];
      for (let s = 0; s <= steps; s++) {
        const deg = startDeg + ((endDeg - startDeg) * s) / steps;
        const rad = (deg * Math.PI) / 180;
        pts.push(toWorld(cx + r * Math.cos(rad), cy + r * Math.sin(rad)));
      }
      entities.push({
        type: 'polyline',
        layer,
        color,
        points: pts,
        closed: entityType === 'CIRCLE',
      });
    } else if (entityType === 'TEXT' || entityType === 'MTEXT') {
      let tx = 0,
        ty = 0,
        th = 350,
        textStr = '';
      for (const f of fields) {
        if (f.code === 10) tx = Number(f.value);
        else if (f.code === 20) ty = Number(f.value);
        else if (f.code === 40) th = Number(f.value);
        else if (f.code === 1) textStr = f.value;
      }
      const cleaned = cleanCadText(textStr);
      if (cleaned) {
        entities.push({
          type: 'text',
          layer,
          color,
          position: toWorld(tx, ty),
          text: cleaned,
          heightMm: Math.max(200, th * scale),
        });
      }
    }
  }

  return finalizeCadDrawingState(entities, fileName, unitLabel);
}

// ---------- Native Binary AutoCAD .DWG Support (via @mlightcad/libredwg-web WASM) ----------

interface Transform2D {
  // [a, b, c, d, tx, ty] mapping (x, y) -> (a*x + c*y + tx, b*x + d*y + ty) in CAD WCS
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

const IDENTITY_TRANSFORM: Transform2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

function composeTransform(outer: Transform2D, inner: Transform2D): Transform2D {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

function applyTransform(t: Transform2D, x: number, y: number): Point2D {
  return {
    x: t.a * x + t.c * y + t.tx,
    y: t.b * x + t.d * y + t.ty,
  };
}

function cleanCadText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\P/g, ' ')
    .replace(/\\[LOlo]/g, '')
    .replace(/\\[Ff][^;\\]*?(?:\|[^;\\]*)*;/g, '')
    .replace(/\\[KkCcHhWwTtAaQqSs][^;\\]*;?/g, '')
    .replace(/\\[a-zA-Z]+;?/g, '')
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, 'Ø')
    .replace(/%%%/gi, '%')
    .replace(/\\\\/g, '\\')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .trim();
}

function expandBulgeSegment(p1: Point2D, p2: Point2D, bulge: number): Point2D[] {
  if (!bulge || Math.abs(bulge) < 1e-6) return [p1];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return [p1];

  const theta = 4 * Math.atan(bulge);
  const absTheta = Math.abs(theta);
  const cotHalf = (1 - bulge * bulge) / (2 * bulge);
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  const cx = midX - (dy * cotHalf) / 2;
  const cy = midY + (dx * cotHalf) / 2;

  const r = Math.hypot(p1.x - cx, p1.y - cy);
  const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
  const steps = Math.max(4, Math.min(24, Math.ceil((absTheta / (Math.PI * 2)) * 28)));
  const pts: Point2D[] = [p1];
  for (let i = 1; i < steps; i++) {
    const a = startAngle + (theta * i) / steps;
    pts.push({
      x: cx + r * Math.cos(a),
      y: cy + r * Math.sin(a),
    });
  }
  return pts;
}

function interpolatePolylineVertices(
  vertices: Array<{ x: number; y: number; bulge?: number }>,
  closed: boolean
): Point2D[] {
  if (vertices.length < 2) return vertices.map((v) => ({ x: v.x, y: v.y }));
  const result: Point2D[] = [];
  const count = vertices.length;
  const segCount = closed ? count : count - 1;
  for (let i = 0; i < segCount; i++) {
    const from = vertices[i];
    const to = vertices[(i + 1) % count];
    const segPts = expandBulgeSegment(
      { x: from.x, y: from.y },
      { x: to.x, y: to.y },
      from.bulge ?? 0
    );
    result.push(...segPts);
  }
  if (!closed) {
    const last = vertices[count - 1];
    result.push({ x: last.x, y: last.y });
  }
  return result;
}

function evaluateDeBoor(
  t: number,
  degree: number,
  controlPoints: Point2D[],
  knots: number[],
  weights?: number[]
): Point2D {
  const n = controlPoints.length - 1;
  if (n < 1 || knots.length < n + degree + 2) {
    return controlPoints[0] ?? { x: 0, y: 0 };
  }

  let k = degree;
  for (let i = degree; i <= n; i++) {
    if (t >= knots[i] && t <= knots[i + 1]) {
      k = i;
      break;
    }
  }

  const d: Array<{ x: number; y: number; w: number }> = [];
  for (let j = 0; j <= degree; j++) {
    const idx = Math.max(0, Math.min(n, k - degree + j));
    const w = weights && weights[idx] > 0 ? weights[idx] : 1;
    d.push({
      x: controlPoints[idx].x * w,
      y: controlPoints[idx].y * w,
      w,
    });
  }

  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const leftKnot = knots[k - degree + j];
      const rightKnot = knots[k + 1 + j - r];
      const denom = rightKnot - leftKnot;
      const alpha = denom > 1e-12 ? (t - leftKnot) / denom : 0;
      d[j] = {
        x: (1 - alpha) * d[j - 1].x + alpha * d[j].x,
        y: (1 - alpha) * d[j - 1].y + alpha * d[j].y,
        w: (1 - alpha) * d[j - 1].w + alpha * d[j].w,
      };
    }
  }

  const res = d[degree];
  const invW = res.w > 1e-12 ? 1 / res.w : 1;
  return { x: res.x * invW, y: res.y * invW };
}

function sampleSplinePoints(spline: DwgSplineEntity): Point2D[] {
  const ctrl = spline.controlPoints ?? [];
  const knots = spline.knots ?? [];
  const degree = spline.degree ?? 3;

  if (ctrl.length >= 2 && degree >= 1 && knots.length >= ctrl.length + degree + 1) {
    const uMin = knots[degree];
    const uMax = knots[knots.length - 1 - degree];
    if (Number.isFinite(uMin) && Number.isFinite(uMax) && uMax > uMin) {
      const steps = Math.max(16, Math.min(96, ctrl.length * 6));
      const pts: Point2D[] = [];
      for (let i = 0; i <= steps; i++) {
        const u = uMin + ((uMax - uMin) * i) / steps;
        pts.push(evaluateDeBoor(u, degree, ctrl, knots, spline.weights));
      }
      return pts;
    }
  }

  const fit = spline.fitPoints ?? [];
  if (fit.length >= 2) {
    return fit.map((p) => ({ x: p.x, y: p.y }));
  }
  return ctrl.map((p) => ({ x: p.x, y: p.y }));
}

let libreDwgInitPromise: Promise<import('@mlightcad/libredwg-web').LibreDwgEx> | null = null;
let libreDwgCachedBasePath: string | null = null;

async function getLibreDwgInstance(wasmBasePath: string) {
  if (libreDwgInitPromise && libreDwgCachedBasePath === wasmBasePath) {
    return libreDwgInitPromise;
  }
  libreDwgCachedBasePath = wasmBasePath;
  libreDwgInitPromise = import('@mlightcad/libredwg-web').then(({ LibreDwg }) =>
    LibreDwg.create(wasmBasePath)
  );
  return libreDwgInitPromise;
}

export function convertDwgDatabaseToCadState(
  db: DwgDatabase,
  fileName: string,
  unitOverride: 'auto' | 'mm' | 'cm' | 'm' = 'auto'
): CadDrawingState {
  const insunits = db.header?.INSUNITS ?? 4;
  const { scale, label: unitLabel } = unitScaleToMm(insunits, unitOverride);

  const layerMap = new Map<string, { colorIndex: number; color: number; hidden: boolean }>();
  for (const layer of db.tables?.LAYER?.entries ?? []) {
    layerMap.set(layer.name, {
      colorIndex: layer.colorIndex,
      color: layer.color,
      hidden: Boolean(layer.frozen || layer.off),
    });
  }

  const blockMap = new Map<string, DwgBlockRecordTableEntry>();
  let modelSpaceBlock: DwgBlockRecordTableEntry | null = null;
  for (const btr of db.tables?.BLOCK_RECORD?.entries ?? []) {
    blockMap.set(btr.name, btr);
    if (btr.name?.toUpperCase() === '*MODEL_SPACE') {
      modelSpaceBlock = btr;
    }
  }

  const rootEntities: DwgEntity[] =
    modelSpaceBlock && modelSpaceBlock.entities && modelSpaceBlock.entities.length > 0
      ? modelSpaceBlock.entities
      : (db.entities ?? []).filter((e) => !e.isInPaperSpace);

  const out: CadEntity[] = [];
  const MAX_ENTITIES = 60000;

  const toWorld = (cadX: number, cadY: number, t: Transform2D): Point2D => {
    const p = applyTransform(t, cadX, cadY);
    return { x: p.x * scale, y: -p.y * scale };
  };

  const pushPolyline = (
    rawPts: Point2D[],
    closed: boolean,
    layer: string,
    color: string,
    t: Transform2D,
    flipX: boolean
  ) => {
    if (rawPts.length < 2 || out.length >= MAX_ENTITIES) return;
    const mapped = rawPts.map((pt) => toWorld(flipX ? -pt.x : pt.x, pt.y, t));
    out.push({
      type: 'polyline',
      layer,
      color,
      points: mapped,
      closed,
    });
  };

  const processEntity = (
    ent: DwgEntity,
    t: Transform2D,
    inheritedLayer: string | null,
    inheritedColor: string | null,
    depth: number
  ) => {
    if (out.length >= MAX_ENTITIES) return;
    if (ent.isVisible === false) return;

    const layerName =
      ent.layer && ent.layer !== '0' ? ent.layer : inheritedLayer ?? ent.layer ?? '0';
    const layerMeta = layerMap.get(layerName);
    if (layerMeta?.hidden) return;

    // ByBlock = 0 uses parent INSERT color if available
    const color =
      ent.colorIndex === 0 && inheritedColor
        ? inheritedColor
        : resolveRgbOrAciColor(
            ent.colorIndex,
            ent.color,
            layerMeta?.colorIndex,
            layerMeta?.color
          );

    const extrusion = (ent as { extrusionDirection?: { z?: number } }).extrusionDirection;
    const flipX = extrusion?.z === -1;

    switch (ent.type) {
      case 'LINE': {
        const line = ent as DwgLineEntity;
        if (line.startPoint && line.endPoint) {
          pushPolyline([line.startPoint, line.endPoint], false, layerName, color, t, flipX);
        }
        break;
      }

      case 'LWPOLYLINE': {
        const lw = ent as DwgLWPolylineEntity;
        if (lw.vertices && lw.vertices.length >= 2) {
          const closed = Boolean(lw.flag & 0x200);
          const pts = interpolatePolylineVertices(lw.vertices, closed);
          pushPolyline(pts, closed, layerName, color, t, flipX);
        }
        break;
      }

      case 'POLYLINE2D': {
        const pl = ent as DwgPolyline2dEntity;
        if (pl.vertices && pl.vertices.length >= 2) {
          const closed = Boolean(pl.flag & 1);
          const pts = interpolatePolylineVertices(pl.vertices, closed);
          pushPolyline(pts, closed, layerName, color, t, flipX);
        }
        break;
      }

      case 'POLYLINE3D': {
        const pl = ent as DwgPolyline3dEntity;
        if (pl.vertices && pl.vertices.length >= 2) {
          const closed = Boolean(pl.flag & 1);
          const pts = pl.vertices.map((v) => ({ x: v.x, y: v.y }));
          pushPolyline(pts, closed, layerName, color, t, flipX);
        }
        break;
      }

      case 'CIRCLE': {
        const c = ent as DwgCircleEntity;
        if (c.center && Number.isFinite(c.radius) && c.radius > 0) {
          const steps = 32;
          const pts: Point2D[] = [];
          for (let i = 0; i < steps; i++) {
            const a = (i / steps) * Math.PI * 2;
            pts.push({
              x: c.center.x + c.radius * Math.cos(a),
              y: c.center.y + c.radius * Math.sin(a),
            });
          }
          pushPolyline(pts, true, layerName, color, t, flipX);
        }
        break;
      }

      case 'ARC': {
        const arc = ent as DwgArcEntity;
        if (arc.center && Number.isFinite(arc.radius) && arc.radius > 0) {
          const start = arc.startAngle ?? 0;
          let end = arc.endAngle ?? Math.PI * 2;
          if (end <= start) end += Math.PI * 2;
          const span = Math.min(Math.PI * 2, Math.max(0.01, end - start));
          const steps = Math.max(8, Math.ceil((span / (Math.PI * 2)) * 32));
          const pts: Point2D[] = [];
          for (let i = 0; i <= steps; i++) {
            const a = start + (span * i) / steps;
            pts.push({
              x: arc.center.x + arc.radius * Math.cos(a),
              y: arc.center.y + arc.radius * Math.sin(a),
            });
          }
          pushPolyline(pts, false, layerName, color, t, flipX);
        }
        break;
      }

      case 'ELLIPSE': {
        const el = ent as DwgEllipseEntity;
        if (el.center && el.majorAxisEndPoint) {
          const mx = el.majorAxisEndPoint.x;
          const my = el.majorAxisEndPoint.y;
          const ratio = el.axisRatio ?? 1;
          const start = el.startAngle ?? 0;
          let end = el.endAngle ?? Math.PI * 2;
          if (Math.abs(end - start) < 1e-6) {
            end = start + Math.PI * 2;
          } else if (end <= start) {
            end += Math.PI * 2;
          }
          const span = end - start;
          const closed = Math.abs(span - Math.PI * 2) < 1e-3;
          const steps = Math.max(12, Math.ceil((span / (Math.PI * 2)) * 32));
          const pts: Point2D[] = [];
          const count = closed ? steps : steps + 1;
          for (let i = 0; i < count; i++) {
            const a = start + (span * i) / steps;
            const cosA = Math.cos(a);
            const sinA = Math.sin(a);
            pts.push({
              x: el.center.x + mx * cosA - my * ratio * sinA,
              y: el.center.y + my * cosA + mx * ratio * sinA,
            });
          }
          pushPolyline(pts, closed, layerName, color, t, flipX);
        }
        break;
      }

      case 'SPLINE': {
        const sp = ent as DwgSplineEntity;
        const pts = sampleSplinePoints(sp);
        if (pts.length >= 2) {
          const closed = Boolean(sp.flag & 1);
          pushPolyline(pts, closed, layerName, color, t, flipX);
        }
        break;
      }

      case 'SOLID':
      case '3DFACE': {
        const s = ent as DwgSolidEntity;
        const pts: DwgPoint2D[] = [];
        if (s.corner1) pts.push(s.corner1);
        if (s.corner2) pts.push(s.corner2);
        // Note: AutoCAD SOLID swaps corner3 & corner4 for bowtie order vs 3DFACE
        if (ent.type === 'SOLID') {
          if (s.corner4) pts.push(s.corner4);
          if (s.corner3) pts.push(s.corner3);
        } else {
          if (s.corner3) pts.push(s.corner3);
          if (s.corner4) pts.push(s.corner4);
        }
        if (pts.length >= 3) {
          pushPolyline(
            pts.map((p) => ({ x: p.x, y: p.y })),
            true,
            layerName,
            color,
            t,
            flipX
          );
        }
        break;
      }

      case 'TEXT': {
        const tx = ent as DwgTextEntity;
        const cleaned = cleanCadText(tx.text);
        const pos = tx.startPoint;
        if (cleaned && pos) {
          const px = flipX ? -pos.x : pos.x;
          const scaleMag = Math.hypot(t.a, t.b) || 1;
          out.push({
            type: 'text',
            layer: layerName,
            color,
            position: toWorld(px, pos.y, t),
            text: cleaned,
            heightMm: Math.max(150, (tx.textHeight || 350) * scale * scaleMag),
          });
        }
        break;
      }

      case 'MTEXT': {
        const mtx = ent as DwgMTextEntity;
        const cleaned = cleanCadText(mtx.text);
        const pos = mtx.insertionPoint;
        if (cleaned && pos) {
          const px = flipX ? -pos.x : pos.x;
          const scaleMag = Math.hypot(t.a, t.b) || 1;
          out.push({
            type: 'text',
            layer: layerName,
            color,
            position: toWorld(px, pos.y, t),
            text: cleaned,
            heightMm: Math.max(150, (mtx.textHeight || 350) * scale * scaleMag),
          });
        }
        break;
      }

      case 'INSERT': {
        if (depth >= 4) break;
        const ins = ent as DwgInsertEntity;
        const block = blockMap.get(ins.name);
        if (!block || !block.entities || block.entities.length === 0) break;

        const sx = ins.xScale || 1;
        const sy = ins.yScale || 1;
        const rot = ins.rotation || 0;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const baseX = block.basePoint?.x ?? 0;
        const baseY = block.basePoint?.y ?? 0;

        const cols = Math.max(1, Math.min(20, ins.columnCount || 1));
        const rows = Math.max(1, Math.min(20, ins.rowCount || 1));
        const colSp = ins.columnSpacing || 0;
        const rowSp = ins.rowSpacing || 0;

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const ox = c * colSp;
            const oy = r * rowSp;
            const ipx = (ins.insertionPoint?.x ?? 0) + ox * cosR - oy * sinR;
            const ipy = (ins.insertionPoint?.y ?? 0) + ox * sinR + oy * cosR;

            const localTransform: Transform2D = {
              a: cosR * sx,
              b: sinR * sx,
              c: -sinR * sy,
              d: cosR * sy,
              tx: ipx - (cosR * sx * baseX - sinR * sy * baseY),
              ty: ipy - (sinR * sx * baseX + cosR * sy * baseY),
            };
            const composed = composeTransform(t, localTransform);
            for (const child of block.entities) {
              processEntity(child, composed, layerName, color, depth + 1);
            }
          }
        }
        break;
      }

      case 'DIMENSION': {
        if (depth >= 4) break;
        const dimBlockName = (ent as { name?: string }).name;
        if (!dimBlockName) break;
        const block = blockMap.get(dimBlockName);
        if (!block || !block.entities) break;
        for (const child of block.entities) {
          processEntity(child, t, layerName, color, depth + 1);
        }
        break;
      }

      default:
        break;
    }
  };

  for (const entity of rootEntities) {
    processEntity(entity, IDENTITY_TRANSFORM, null, null, 0);
  }

  return finalizeCadDrawingState(out, fileName, unitLabel);
}

/**
 * Decodes a binary AutoCAD .DWG file (R13..R2018+ AC1032) directly in the browser via LibreDWG WASM.
 */
export async function parseDwgBuffer(
  buffer: ArrayBuffer,
  fileName = 'drawing.dwg',
  unitOverride: 'auto' | 'mm' | 'cm' | 'm' = 'auto',
  wasmBasePath = '/wasm'
): Promise<CadDrawingState> {
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await getLibreDwgInstance(wasmBasePath);
  const dwgPtr = libredwg.dwg_read_data(buffer, Dwg_File_Type.DWG);
  if (!dwgPtr) {
    throw new Error('Không thể giải mã cấu trúc nhị phân trong file DWG.');
  }
  try {
    const db = libredwg.convert(dwgPtr);
    return convertDwgDatabaseToCadState(db, fileName, unitOverride);
  } finally {
    libredwg.dwg_free(dwgPtr);
  }
}
