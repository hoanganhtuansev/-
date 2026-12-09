import type {
  BackgroundImageState,
  CadDrawingState,
  LayerVisibility,
  ObstacleCollision,
  Point2D,
  SimulationResult,
  SiteObstacle,
  VehicleSpecs,
} from '../types/kiseki';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from './demoScene';

/**
 * Pure TypeScript PDF 1.4 generator wrapping a compressed JPEG image stream onto an A3 Landscape sheet
 * (1190.55 x 841.89 PDF points = 420 x 297 mm). Unit-testable without DOM dependencies.
 */
export function buildPdfFromJpegBytes(
  jpegBytes: Uint8Array,
  imgWidthPx: number,
  imgHeightPx: number
): Uint8Array {
  const pageW = 1190.55;
  const pageH = 841.89;
  const enc = new TextEncoder();

  const contentStream = `q\n${pageW.toFixed(2)} 0 0 ${pageH.toFixed(2)} 0 0 cm\n/Im1 Do\nQ\n`;
  const contentBytes = enc.encode(contentStream);

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    cursor += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  offsets.push(cursor);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(cursor);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets.push(cursor);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(cursor);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  offsets.push(cursor);
  pushStr(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushStr('endstream\nendobj\n');

  const xrefOffset = cursor;
  pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export interface PdfExportOptions {
  projectTitle?: string;
  specs: VehicleSpecs;
  simulation: SimulationResult;
  layers: LayerVisibility;
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
  obstacles: SiteObstacle[];
  collisions: ObstacleCollision[];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawPoly(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  toSheet: (p: Point2D) => Point2D,
  closed = false
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  const s0 = toSheet(pts[0]);
  ctx.moveTo(s0.x, s0.y);
  for (let i = 1; i < pts.length; i++) {
    const s = toSheet(pts[i]);
    ctx.lineTo(s.x, s.y);
  }
  if (closed) ctx.closePath();
}

function drawArrowhead(ctx: CanvasRenderingContext2D, from: Point2D, to: Point2D, size = 14) {
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(ang - 0.35), to.y - size * Math.sin(ang - 0.35));
  ctx.lineTo(to.x - size * Math.cos(ang + 0.35), to.y - size * Math.sin(ang + 0.35));
  ctx.closePath();
  ctx.fill();
}

function drawDimensionLine(
  ctx: CanvasRenderingContext2D,
  a: Point2D,
  b: Point2D,
  label: string,
  offsetPx = 28
) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 12) return;
  const nx = (-dy / len) * offsetPx;
  const ny = (dx / len) * offsetPx;
  const da = { x: a.x + nx, y: a.y + ny };
  const db = { x: b.x + nx, y: b.y + ny };

  ctx.save();
  ctx.strokeStyle = '#0f172a';
  ctx.fillStyle = '#0f172a';
  ctx.lineWidth = 2;

  // Witness lines
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(da.x, da.y);
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(db.x, db.y);
  // Dimension line
  ctx.moveTo(da.x, da.y);
  ctx.lineTo(db.x, db.y);
  ctx.stroke();

  drawArrowhead(ctx, db, da, 12);
  drawArrowhead(ctx, da, db, 12);

  // Label
  const mx = (da.x + db.x) / 2;
  const my = (da.y + db.y) / 2;
  let ang = Math.atan2(dy, dx);
  if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  ctx.translate(mx, my);
  ctx.rotate(ang);
  ctx.font = 'bold 22px monospace';
  ctx.textAlign = 'center';
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(-tw / 2 - 6, -24, tw + 12, 26);
  ctx.fillStyle = '#0f172a';
  ctx.fillText(label, 0, -4);
  ctx.restore();
}

/**
 * Renders an APS-JK / Carline-Semi style A3 Landscape engineering drawing sheet (2970 x 2100 px)
 * featuring crisp stepped red vehicle footprints, engineering dimension callouts, required swept width,
 * formal Japanese-Vietnamese specification block (車両諸元表), and full PDF/Image/CAD underlays.
 */
export async function exportKisekiVisualPdf(opts: PdfExportOptions): Promise<void> {
  const sheetW = 2970;
  const sheetH = 2100;
  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clean white engineering paper background (APS-JK standard)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheetW, sheetH);

  const margin = 56;
  const rightPanelW = 640;
  const vpX = margin;
  const vpY = margin;
  const vpW = sheetW - margin * 2 - rightPanelW - 24;
  const vpH = sheetH - margin * 2;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(vpX, vpY, vpW, vpH);

  // Compute world bounding box across all visible scene elements
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const includePt = (p: Point2D) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };

  for (const frame of opts.simulation.frames) {
    for (const c of frame.tractorPoly.corners) includePt(c);
    if (frame.trailerPoly) {
      for (const c of frame.trailerPoly.corners) includePt(c);
    }
  }
  if (opts.layers.demoSitePlan) {
    for (const poly of DEMO_ROAD_POLYLINES) {
      for (const p of poly) includePt(p);
    }
  }
  if (opts.layers.obstacles) {
    for (const obs of opts.obstacles) {
      if (obs.center) includePt(obs.center);
      if (obs.points) for (const p of obs.points) includePt(p);
    }
  }
  if (opts.layers.cadOverlay && opts.cadDrawing && opts.cadDrawing.visible) {
    const s = opts.cadDrawing.scaleMultiplier;
    const rot = opts.cadDrawing.rotationRad ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const corners = [
      { x: opts.cadDrawing.bounds.minX, y: opts.cadDrawing.bounds.minY },
      { x: opts.cadDrawing.bounds.maxX, y: opts.cadDrawing.bounds.minY },
      { x: opts.cadDrawing.bounds.maxX, y: opts.cadDrawing.bounds.maxY },
      { x: opts.cadDrawing.bounds.minX, y: opts.cadDrawing.bounds.maxY },
    ];
    for (const c of corners) {
      includePt({
        x: c.x * s * cos - c.y * s * sin + opts.cadDrawing.offsetX,
        y: c.x * s * sin + c.y * s * cos + opts.cadDrawing.offsetY,
      });
    }
  }
  if (opts.bgImage) {
    const wMm = opts.bgImage.naturalWidth * opts.bgImage.mmPerPixel;
    const hMm = opts.bgImage.naturalHeight * opts.bgImage.mmPerPixel;
    const rot = opts.bgImage.rotationRad ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    for (const [lx, ly] of [
      [0, 0],
      [wMm, 0],
      [wMm, hMm],
      [0, hMm],
    ]) {
      includePt({
        x: opts.bgImage.offsetX + lx * cos - ly * sin,
        y: opts.bgImage.offsetY + lx * sin + ly * cos,
      });
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -15000;
    maxX = 15000;
    minY = -10000;
    maxY = 10000;
  }

  const padMm = 4500;
  minX -= padMm;
  minY -= padMm;
  maxX += padMm;
  maxY += padMm;

  const pxPerMm = Math.min(vpW / Math.max(4000, maxX - minX), vpH / Math.max(4000, maxY - minY));
  const worldCx = (minX + maxX) / 2;
  const worldCy = (minY + maxY) / 2;
  const toSheet = (p: Point2D): Point2D => ({
    x: vpX + vpW / 2 + (p.x - worldCx) * pxPerMm,
    y: vpY + vpH / 2 + (p.y - worldCy) * pxPerMm,
  });

  // Clip drawing viewport
  ctx.save();
  ctx.beginPath();
  ctx.rect(vpX, vpY, vpW, vpH);
  ctx.clip();

  // Subtle architectural grid
  if (opts.layers.grid) {
    const stepMm = pxPerMm < 0.03 ? 5000 : 2000;
    const gx0 = Math.floor(minX / stepMm) * stepMm;
    const gy0 = Math.floor(minY / stepMm) * stepMm;
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let x = gx0; x <= maxX; x += stepMm) {
      const sx = toSheet({ x, y: 0 }).x;
      ctx.beginPath();
      ctx.moveTo(sx, vpY);
      ctx.lineTo(sx, vpY + vpH);
      ctx.stroke();
    }
    for (let y = gy0; y <= maxY; y += stepMm) {
      const sy = toSheet({ x: 0, y }).y;
      ctx.beginPath();
      ctx.moveTo(vpX, sy);
      ctx.lineTo(vpX + vpW, sy);
      ctx.stroke();
    }
  }

  // Background image/PDF
  if (opts.bgImage) {
    try {
      const img = await loadImage(opts.bgImage.dataUrl);
      const anchor = toSheet({ x: opts.bgImage.offsetX, y: opts.bgImage.offsetY });
      const drawW = img.naturalWidth * opts.bgImage.mmPerPixel * pxPerMm;
      const drawH = img.naturalHeight * opts.bgImage.mmPerPixel * pxPerMm;
      ctx.save();
      ctx.globalAlpha = opts.bgImage.opacity;
      ctx.translate(anchor.x, anchor.y);
      if (opts.bgImage.rotationRad) ctx.rotate(opts.bgImage.rotationRad);
      ctx.drawImage(img, 0, 0, drawW, drawH);
      ctx.restore();
    } catch {
      // ignore unloadable bg image
    }
  }

  // Demo site plan (crisp black engineering road lines like APS-JK)
  if (opts.layers.demoSitePlan) {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3.2;
    for (const poly of DEMO_ROAD_POLYLINES) {
      drawPoly(ctx, poly, toSheet);
      ctx.stroke();
    }
    for (const pil of DEMO_GATE_PILLARS) {
      const tl = toSheet({ x: pil.x, y: pil.y });
      ctx.fillStyle = '#334155';
      ctx.fillRect(tl.x, tl.y, pil.w * pxPerMm, pil.h * pxPerMm);
    }
  }

  // CAD Overlay
  if (opts.layers.cadOverlay && opts.cadDrawing && opts.cadDrawing.visible) {
    const s = opts.cadDrawing.scaleMultiplier;
    const rot = opts.cadDrawing.rotationRad ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const cadToSheet = (p: Point2D) =>
      toSheet({
        x: p.x * s * cos - p.y * s * sin + opts.cadDrawing!.offsetX,
        y: p.x * s * sin + p.y * s * cos + opts.cadDrawing!.offsetY,
      });

    for (const ent of opts.cadDrawing.entities) {
      if (ent.type === 'polyline') {
        drawPoly(ctx, ent.points, cadToSheet, ent.closed);
        ctx.strokeStyle = ent.color || '#1e293b';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (ent.type === 'text') {
        const sp = cadToSheet(ent.position);
        ctx.font = '600 18px sans-serif';
        ctx.fillStyle = ent.color || '#1e293b';
        ctx.fillText(ent.text, sp.x, sp.y);
      }
    }
  }

  // Obstacles
  const hitIds = new Set(opts.collisions.map((c) => c.obstacleId));
  if (opts.layers.obstacles) {
    for (const obs of opts.obstacles) {
      const isHit = hitIds.has(obs.id);
      if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
        drawPoly(ctx, obs.points, toSheet);
        ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
        ctx.lineWidth = Math.max(5, (obs.thicknessMm ?? 280) * pxPerMm);
        ctx.stroke();
      } else if (obs.kind === 'building' && obs.center) {
        const hw = (obs.widthMm ?? 3000) / 2;
        const hd = (obs.depthMm ?? 2500) / 2;
        const ang = obs.angleRad ?? 0;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const corners = [
          { x: -hw, y: -hd },
          { x: hw, y: -hd },
          { x: hw, y: hd },
          { x: -hw, y: hd },
        ].map((c) => ({
          x: obs.center!.x + c.x * cos - c.y * sin,
          y: obs.center!.y + c.x * sin + c.y * cos,
        }));
        drawPoly(ctx, corners, toSheet, true);
        ctx.fillStyle = isHit ? 'rgba(220,38,38,0.22)' : 'rgba(100,116,139,0.2)';
        ctx.fill();
        ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
        const sc = toSheet(obs.center);
        const r = Math.max(8, (obs.radiusMm ?? 800) * pxPerMm);
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isHit ? 'rgba(220,38,38,0.25)' : obs.kind === 'tree' ? 'rgba(22,163,74,0.2)' : '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = isHit ? '#dc2626' : '#15803d';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  // Light swept area wash
  if (opts.layers.sweptArea && opts.simulation.frames.length > 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.06)';
    for (let i = 0; i < opts.simulation.frames.length; i += 2) {
      const f = opts.simulation.frames[i];
      drawPoly(ctx, f.tractorPoly.corners, toSheet, true);
      ctx.fill();
      if (f.trailerPoly) {
        drawPoly(ctx, f.trailerPoly.corners, toSheet, true);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // APS-JK Signature: Crisp Stepped Red Vehicle Footprints along the full trajectory
  if (opts.simulation.frames.length > 1) {
    const stepCount = Math.max(10, Math.min(24, Math.round(opts.simulation.totalDistanceMm / 3200)));
    const stride = Math.max(1, Math.floor((opts.simulation.frames.length - 1) / stepCount));
    ctx.save();
    for (let idx = 0; idx < opts.simulation.frames.length; idx += stride) {
      const fr = opts.simulation.frames[idx];
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = idx === 0 ? 3.2 : 2.1;
      drawPoly(ctx, fr.tractorPoly.corners, toSheet, true);
      ctx.stroke();
      if (fr.trailerPoly) {
        drawPoly(ctx, fr.trailerPoly.corners, toSheet, true);
        ctx.stroke();
      }
    }
    // Always draw final frame crisply
    const lastFr = opts.simulation.frames[opts.simulation.frames.length - 1];
    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = 3.2;
    drawPoly(ctx, lastFr.tractorPoly.corners, toSheet, true);
    ctx.stroke();
    if (lastFr.trailerPoly) {
      drawPoly(ctx, lastFr.trailerPoly.corners, toSheet, true);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Outer Body Envelopes (bold continuous red lines)
  if (opts.layers.outerBody) {
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3;
    drawPoly(ctx, opts.simulation.outerEnvelopeLeft, toSheet);
    ctx.stroke();
    drawPoly(ctx, opts.simulation.outerEnvelopeRight, toSheet);
    ctx.stroke();
  }

  // Tire tracks (dashed blue)
  if (opts.layers.tireTracks) {
    ctx.save();
    ctx.setLineDash([12, 8]);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.8;
    drawPoly(ctx, opts.simulation.tractorFrontLeftTireTrack, toSheet);
    ctx.stroke();
    drawPoly(ctx, opts.simulation.tractorFrontRightTireTrack, toSheet);
    ctx.stroke();
    drawPoly(ctx, opts.simulation.trailerRearLeftTireTrack, toSheet);
    ctx.stroke();
    drawPoly(ctx, opts.simulation.trailerRearRightTireTrack, toSheet);
    ctx.stroke();
    ctx.restore();
  }

  // Forward (green) vs Reverse (orange) center spine
  if (opts.layers.waypoints && opts.simulation.smoothPath.length > 1) {
    for (let i = 1; i < opts.simulation.smoothPath.length; i++) {
      const a = toSheet(opts.simulation.smoothPath[i - 1]);
      const b = toSheet(opts.simulation.smoothPath[i]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = opts.simulation.smoothPath[i].reverse ? '#ea580c' : '#059669';
      ctx.lineWidth = 2.4;
      ctx.setLineDash(opts.simulation.smoothPath[i].reverse ? [10, 8] : []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // APS-JK Engineering Dimension Callouts on Start Vehicle & Peak Turn
  let maxSweptWidthMm = 0;
  let maxSweptIdx = 0;
  const envLen = Math.min(
    opts.simulation.outerEnvelopeLeft.length,
    opts.simulation.outerEnvelopeRight.length
  );
  for (let i = 0; i < envLen; i++) {
    const d = Math.hypot(
      opts.simulation.outerEnvelopeLeft[i].x - opts.simulation.outerEnvelopeRight[i].x,
      opts.simulation.outerEnvelopeLeft[i].y - opts.simulation.outerEnvelopeRight[i].y
    );
    if (d > maxSweptWidthMm) {
      maxSweptWidthMm = d;
      maxSweptIdx = i;
    }
  }

  if (opts.simulation.frames.length > 0) {
    const f0 = opts.simulation.frames[0];
    const [fl, fr, rr, rl] = f0.tractorPoly.corners;
    // Vehicle width dimension on start vehicle
    drawDimensionLine(
      ctx,
      toSheet(fl),
      toSheet(fr),
      `${opts.specs.tractorWidth}`,
      34
    );
    // Overall vehicle length dimension on start vehicle
    const rearEnd = f0.trailerPoly ? f0.trailerPoly.corners[3] : rl;
    const isSemi = opts.specs.vehicleType === 'tractor-trailer';
    const totalLenMm = isSemi
      ? Math.max(
          opts.specs.tractorFrontOverhang +
            opts.specs.tractorWheelbase +
            opts.specs.tractorRearOverhang,
          opts.specs.tractorFrontOverhang +
            opts.specs.tractorWheelbase -
            opts.specs.couplerOffset +
            opts.specs.kingpinToRear +
            Math.max(200, opts.specs.trailerLength - opts.specs.trailerFrontOverhang - opts.specs.kingpinToRear)
        )
      : opts.specs.tractorFrontOverhang +
        opts.specs.tractorWheelbase +
        opts.specs.tractorRearOverhang;
    drawDimensionLine(ctx, toSheet(rearEnd), toSheet(fl), `全長 ${Math.round(totalLenMm)}`, 44);

    // Max Required Swept Width circle & callout (just like APS-JK's 5300 diameter circle!)
    if (envLen > 4 && maxSweptWidthMm > opts.specs.tractorWidth + 150) {
      const pL = toSheet(opts.simulation.outerEnvelopeLeft[maxSweptIdx]);
      const pR = toSheet(opts.simulation.outerEnvelopeRight[maxSweptIdx]);
      const mid = { x: (pL.x + pR.x) / 2, y: (pL.y + pR.y) / 2 };
      const radPx = Math.hypot(pL.x - pR.x, pL.y - pR.y) / 2;
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mid.x, mid.y, radPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawDimensionLine(ctx, pL, pR, `所要占有幅 ${Math.round(maxSweptWidthMm)}`, 0);
    }

    // Min Turn Radius label arrow if curved
    if (Number.isFinite(opts.simulation.minEncounteredTurnRadiusMm)) {
      let tightIdx = 0;
      let bestR = Infinity;
      for (const f of opts.simulation.frames) {
        if (f.effectiveTurnRadiusMm < bestR) {
          bestR = f.effectiveTurnRadiusMm;
          tightIdx = f.index;
        }
      }
      const tf = opts.simulation.frames[tightIdx];
      const sp = toSheet(tf.tractorFrontAxle);
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(sp.x + 110, sp.y - 75);
      ctx.lineTo(sp.x + 310, sp.y - 75);
      ctx.stroke();
      drawArrowhead(ctx, { x: sp.x + 110, y: sp.y - 75 }, sp, 13);
      ctx.font = 'bold 24px monospace';
      ctx.fillText(`R = ${Math.round(bestR)} mm`, sp.x + 120, sp.y - 84);
      ctx.restore();
    }
    void rr;
  }

  // Scale bar bottom-left of viewport
  const barMm = 10000;
  const barPx = barMm * pxPerMm;
  const sbx = vpX + 36;
  const sby = vpY + vpH - 36;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sbx, sby - 14);
  ctx.lineTo(sbx, sby);
  ctx.lineTo(sbx + barPx, sby);
  ctx.lineTo(sbx + barPx, sby - 14);
  ctx.stroke();
  ctx.font = 'bold 24px monospace';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('10m (10,000mm)', sbx, sby - 22);

  ctx.restore();

  // Viewport crisp black border
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(vpX, vpY, vpW, vpH);

  // === RIGHT SIDE: APS-JK FORMAL ENGINEERING SPECIFICATION SHEET (車両諸元表) ===
  const rx = vpX + vpW + 24;
  const ry = margin;
  const rw = rightPanelW;
  const rh = vpH;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(rx, ry, rw, rh);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(rx, ry, rw, rh);

  // Header band
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(rx, ry, rw, 118);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('車両軌跡図 / BẢN VẼ QUỸ ĐẠO', rx + 26, ry + 54);
  ctx.font = '22px sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(opts.projectTitle || 'AI Kiseki-zu Pro (JASO Z 006-92)', rx + 26, ry + 94);

  const isSemi = opts.specs.vehicleType === 'tractor-trailer';
  const totalLenMm = isSemi
    ? Math.max(
        opts.specs.tractorFrontOverhang +
          opts.specs.tractorWheelbase +
          opts.specs.tractorRearOverhang,
        opts.specs.tractorFrontOverhang +
          opts.specs.tractorWheelbase -
          opts.specs.couplerOffset +
          opts.specs.kingpinToRear +
          Math.max(200, opts.specs.trailerLength - opts.specs.trailerFrontOverhang - opts.specs.kingpinToRear)
      )
    : opts.specs.tractorFrontOverhang +
      opts.specs.tractorWheelbase +
      opts.specs.tractorRearOverhang;
  const approxScale = Math.max(50, Math.round(1 / (pxPerMm * (2970 / 420)) / 10) * 10);
  const hasRev = opts.simulation.frames.some((f) => f.reverse);

  const specItems: Array<[string, string]> = [
    ['車両名 / Tên xe', opts.specs.name],
    ['車種 / Loại xe', isSemi ? 'セミトレーラ / Đầu kéo' : '単車 / Xe tải liền'],
    ['全長 / Tổng chiều dài', `${Math.round(totalLenMm).toLocaleString()} mm`],
    ['車幅 / Chiều rộng', `${opts.specs.tractorWidth.toLocaleString()} mm`],
    ['軸距 (L1) / Cơ sở', `${opts.specs.tractorWheelbase.toLocaleString()} mm`],
    ['FOH1 / ROH1', `${opts.specs.tractorFrontOverhang} / ${opts.specs.tractorRearOverhang} mm`],
    ...(isSemi
      ? ([
          ['トレーラ長 (L2)', `${opts.specs.trailerLength.toLocaleString()} mm`],
          ['トレーラ幅 (W2)', `${opts.specs.trailerWidth.toLocaleString()} mm`],
          ['キングピン〜後軸', `${opts.specs.kingpinToRear.toLocaleString()} mm`],
          ['後軸数 / Số trục', `${opts.specs.trailerAxleCount} 軸`],
        ] as Array<[string, string]>)
      : []),
    ['最小回転半径 R_min', `${opts.specs.minTurnRadius.toLocaleString()} mm`],
    [
      '実最小半径 / R thực tế',
      Number.isFinite(opts.simulation.minEncounteredTurnRadiusMm)
        ? `${Math.round(opts.simulation.minEncounteredTurnRadiusMm).toLocaleString()} mm`
        : '直進 / Thẳng',
    ],
    ['所要占有幅 / Rộng quét', `${Math.round(maxSweptWidthMm || opts.specs.tractorWidth).toLocaleString()} mm`],
    ['最大連結角 / Góc gập', `${opts.simulation.maxArticulationDeg.toFixed(1)}°`],
    ['走行距離 / Quãng đường', `${(opts.simulation.totalDistanceMm / 1000).toFixed(1)} m`],
    ['走行モード / Chế độ', hasRev ? '前進 + 後退 (Tiến + Lùi)' : '前進走行 (Tiến)'],
    ['スケール / Tỷ lệ', `≈ 1 / ${approxScale}`],
    ['作成日 / Ngày xuất', new Date().toLocaleDateString('vi-VN')],
  ];

  let curY = ry + 158;
  ctx.font = 'bold 26px sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('車両諸元表 / THÔNG SỐ KỸ THUẬT', rx + 26, curY);
  curY += 18;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(rx + 24, curY);
  ctx.lineTo(rx + rw - 24, curY);
  ctx.stroke();
  curY += 42;

  for (const [k, v] of specItems) {
    ctx.font = '21px sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText(k, rx + 26, curY);
    ctx.font = 'bold 22px monospace';
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'right';
    ctx.fillText(v, rx + rw - 26, curY);
    ctx.textAlign = 'left';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rx + 24, curY + 14);
    ctx.lineTo(rx + rw - 24, curY + 14);
    ctx.stroke();
    curY += 54;
  }

  // Safety Verdict Box
  curY += 20;
  const hasErr = opts.simulation.violations.length > 0 || hitIds.size > 0;
  ctx.fillStyle = hasErr ? '#fef2f2' : '#ecfdf5';
  ctx.strokeStyle = hasErr ? '#dc2626' : '#059669';
  ctx.lineWidth = 2.5;
  ctx.fillRect(rx + 24, curY, rw - 48, 108);
  ctx.strokeRect(rx + 24, curY, rw - 48, 108);
  ctx.font = 'bold 25px sans-serif';
  ctx.fillStyle = hasErr ? '#dc2626' : '#047857';
  ctx.fillText(
    hasErr ? '判定: 干渉・規格外あり / CẢNH BÁO' : '判定: 異常なし / ĐẠT CHUẨN',
    rx + 42,
    curY + 46
  );
  ctx.font = '20px sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText(
    hasErr
      ? `Lỗi góc cua: ${opts.simulation.violations.length} | Va chạm: ${hitIds.size}`
      : 'An toàn bán kính quay & không va chạm vật cản',
    rx + 42,
    curY + 84
  );

  // Legend at bottom of right panel
  const legY = ry + rh - 210;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rx + 24, legY - 26);
  ctx.lineTo(rx + rw - 24, legY - 26);
  ctx.stroke();

  ctx.font = 'bold 22px sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('凡例 / CHÚ THÍCH BẢN VẼ', rx + 26, legY + 6);

  const legendRows: Array<[string, string, boolean]> = [
    ['#dc2626', '車体軌跡・最外縁 (Khung xe & bao ngoài)', false],
    ['#0284c7', 'タイヤ走行軌跡 (Vệt bánh xe)', true],
    ['#059669', '前進経路 (Lộ trình tiến)', false],
    ['#ea580c', '後退経路 (Lộ trình lùi)', true],
  ];
  legendRows.forEach(([color, label, dashed], idx) => {
    const ly = legY + 46 + idx * 38;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    if (dashed) ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(rx + 28, ly - 6);
    ctx.lineTo(rx + 78, ly - 6);
    ctx.stroke();
    ctx.restore();
    ctx.font = '20px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(label, rx + 92, ly);
  });

  // Convert high-res sheet to JPEG bytes and wrap in PDF 1.4
  const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
  const base64 = dataUrl.split(',')[1];
  const binStr = atob(base64);
  const jpegBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    jpegBytes[i] = binStr.charCodeAt(i);
  }

  const pdfBytes = buildPdfFromJpegBytes(jpegBytes, sheetW, sheetH);
  const outBuffer = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([outBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kiseki-zu-${Date.now()}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}
