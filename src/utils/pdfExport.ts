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

  // Obj 1: Catalog
  offsets.push(cursor);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(cursor);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Obj 3: Page
  offsets.push(cursor);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Obj 4: JPEG XObject
  offsets.push(cursor);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // Obj 5: Content stream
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

/**
 * Renders a crisp A3 Landscape engineering drawing sheet (2970 x 2100 px)
 * with bilingual Japanese-Vietnamese title block, vehicle specs, legend,
 * swept path, obstacles, background image/PDF, and CAD overlay, then downloads as .PDF.
 */
export async function exportKisekiVisualPdf(opts: PdfExportOptions): Promise<void> {
  const sheetW = 2970;
  const sheetH = 2100;
  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // White paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Outer CAD engineering border
  const margin = 60;
  const footerH = 220;
  const vpX = margin;
  const vpY = margin;
  const vpW = sheetW - margin * 2;
  const vpH = sheetH - margin * 2 - footerH - 20;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(vpX, vpY, vpW, vpH);

  // Compute world bounding box across all visible scene elements
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const includePt = (p: Point2D) => {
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
      { x: opts.cadDrawing.bounds.maxX, y: opts.cadDrawing.bounds.maxY },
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
    includePt({ x: opts.bgImage.offsetX, y: opts.bgImage.offsetY });
    includePt({ x: opts.bgImage.offsetX + wMm, y: opts.bgImage.offsetY + hMm });
  }

  if (!Number.isFinite(minX)) {
    minX = -15000;
    maxX = 15000;
    minY = -10000;
    maxY = 10000;
  }

  const padMm = 3500;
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

  // Clip viewport
  ctx.save();
  ctx.beginPath();
  ctx.rect(vpX, vpY, vpW, vpH);
  ctx.clip();

  // Grid
  if (opts.layers.grid) {
    const stepMm = pxPerMm < 0.03 ? 5000 : 2000;
    const gx0 = Math.floor(minX / stepMm) * stepMm;
    const gy0 = Math.floor(minY / stepMm) * stepMm;
    ctx.strokeStyle = '#e2e8f0';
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

  // Demo site plan
  if (opts.layers.demoSitePlan) {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    for (const poly of DEMO_ROAD_POLYLINES) {
      drawPoly(ctx, poly, toSheet);
      ctx.stroke();
    }
    for (const pil of DEMO_GATE_PILLARS) {
      const tl = toSheet({ x: pil.x, y: pil.y });
      ctx.fillStyle = '#475569';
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
        ctx.strokeStyle = ent.color || '#334155';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (ent.type === 'text') {
        const sp = cadToSheet(ent.position);
        ctx.font = '600 18px sans-serif';
        ctx.fillStyle = ent.color || '#334155';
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
        ctx.fillStyle = isHit ? 'rgba(220,38,38,0.28)' : 'rgba(100,116,139,0.28)';
        ctx.fill();
        ctx.strokeStyle = isHit ? '#dc2626' : '#334155';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
        const sc = toSheet(obs.center);
        const r = Math.max(8, (obs.radiusMm ?? 800) * pxPerMm);
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isHit ? 'rgba(220,38,38,0.3)' : obs.kind === 'tree' ? 'rgba(22,163,74,0.28)' : '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = isHit ? '#dc2626' : '#15803d';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  // Swept Area (20% tint)
  if (opts.layers.sweptArea && opts.simulation.frames.length > 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(2, 132, 199, 0.16)';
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

  // Outer Body Envelopes
  if (opts.layers.outerBody) {
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3.2;
    drawPoly(ctx, opts.simulation.outerEnvelopeLeft, toSheet);
    ctx.stroke();
    drawPoly(ctx, opts.simulation.outerEnvelopeRight, toSheet);
    ctx.stroke();
  }

  // Tire tracks
  if (opts.layers.tireTracks) {
    ctx.save();
    ctx.setLineDash([12, 8]);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2;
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

  // Start, Mid, End vehicle polygons
  if (opts.simulation.frames.length > 0) {
    const idxs = [
      0,
      Math.floor(opts.simulation.frames.length * 0.5),
      opts.simulation.frames.length - 1,
    ];
    const colors = ['#059669', '#0284c7', '#7c3aed'];
    idxs.forEach((fIdx, n) => {
      const fr = opts.simulation.frames[fIdx];
      if (!fr) return;
      ctx.strokeStyle = colors[n];
      ctx.lineWidth = 3;
      drawPoly(ctx, fr.tractorPoly.corners, toSheet, true);
      ctx.stroke();
      if (fr.trailerPoly) {
        drawPoly(ctx, fr.trailerPoly.corners, toSheet, true);
        ctx.stroke();
      }
    });
  }

  // Scale bar inside viewport bottom-left
  const barMm = 10000;
  const barPx = barMm * pxPerMm;
  const sbx = vpX + 40;
  const sby = vpY + vpH - 40;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sbx, sby - 12);
  ctx.lineTo(sbx, sby);
  ctx.lineTo(sbx + barPx, sby);
  ctx.lineTo(sbx + barPx, sby - 12);
  ctx.stroke();
  ctx.font = 'bold 24px monospace';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('10m (10,000mm)', sbx, sby - 20);

  ctx.restore();

  // Viewport border
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(vpX, vpY, vpW, vpH);

  // Engineering Title Block (Bottom Footer)
  const fy = vpY + vpH + 20;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(margin, fy, vpW, footerH);

  // Columns in Title Block
  const col1W = 920;
  const col2W = 1050;
  ctx.beginPath();
  ctx.moveTo(margin + col1W, fy);
  ctx.lineTo(margin + col1W, fy + footerH);
  ctx.moveTo(margin + col1W + col2W, fy);
  ctx.lineTo(margin + col1W + col2W, fy + footerH);
  ctx.stroke();

  // Col 1: Title & Date
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText(opts.projectTitle || '車両軌跡図 / BẢN VẼ PHÂN TÍCH QUỸ ĐẠO XE', margin + 28, fy + 64);
  ctx.font = '24px sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText(`Thiết kế: AI Kiseki-zu Pro (CAD/BIM Swept Path)`, margin + 28, fy + 114);
  ctx.fillText(`Ngày xuất: ${new Date().toLocaleDateString('vi-VN')}  |  Khổ giấy: A3 Ngang`, margin + 28, fy + 162);

  // Col 2: Vehicle & Simulation Telemetry
  const c2x = margin + col1W + 28;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(`Phương tiện: ${opts.specs.name} (${opts.specs.nameVi})`, c2x, fy + 56);
  ctx.font = '22px monospace';
  ctx.fillStyle = '#334155';
  ctx.fillText(
    `L1=${opts.specs.tractorWheelbase}mm  W1=${opts.specs.tractorWidth}mm  R_min=${opts.specs.minTurnRadius}mm`,
    c2x,
    fy + 104
  );
  if (opts.specs.vehicleType === 'tractor-trailer') {
    ctx.fillText(
      `L2=${opts.specs.trailerLength}mm  W2=${opts.specs.trailerWidth}mm  Kingpin=${opts.specs.kingpinToRear}mm`,
      c2x,
      fy + 144
    );
  }
  ctx.fillText(
    `Tổng cự ly: ${(opts.simulation.totalDistanceMm / 1000).toFixed(1)}m  |  Góc gập max: ${opts.simulation.maxArticulationDeg.toFixed(1)}°`,
    c2x,
    fy + 184
  );

  // Col 3: Legend & Safety Verdict
  const c3x = margin + col1W + col2W + 28;
  ctx.font = 'bold 24px sans-serif';
  const hasErr = opts.simulation.violations.length > 0 || hitIds.size > 0;
  ctx.fillStyle = hasErr ? '#dc2626' : '#059669';
  ctx.fillText(
    hasErr
      ? `CẢNH BÁO: ${opts.simulation.violations.length} lỗi góc cua, ${hitIds.size} va chạm`
      : 'KẾT LUẬN: ĐẠT CHUẨN AN TOÀN / 異常なし',
    c3x,
    fy + 58
  );
  ctx.font = '21px sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('— Đỏ liền: Bao ngoài thân xe (車体最外軌跡)', c3x, fy + 106);
  ctx.fillText('-- Xanh đứt: Vệt bánh xe (タイヤ軌跡)', c3x, fy + 144);
  ctx.fillText('■ Vùng xanh: Vùng quét chiếm dụng (掃過領域)', c3x, fy + 182);

  // Convert high-res sheet to JPEG bytes and wrap in PDF 1.4
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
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
