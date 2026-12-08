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
  9: '#94a3b8',
};

function getAciColor(code: number | undefined): string {
  if (code === undefined) return '#475569';
  return ACI_COLORS[Math.abs(code)] || '#475569';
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
      const cleaned = textStr.replace(/\\P/g, ' ').replace(/\{|\}/g, '').trim();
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

  // Compute bounding box
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const ent of entities) {
    if (ent.type === 'polyline') {
      for (const pt of ent.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    } else {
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

  // If the CAD coordinates come from GIS/state-plane coordinates far away from origin,
  // compute an offset that centers the drawing around (5000, 5000).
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
