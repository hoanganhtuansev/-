import * as pdfjsLib from 'pdfjs-dist';
import type { Point2D } from '../types/kiseki';

// Use bundled worker via Vite asset URL so zero external network requests are needed
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface VectorPolyline2D {
  points: Point2D[];
  closed: boolean;
}

export interface RenderedPdfPage {
  dataUrl: string;
  width: number;
  height: number;
  pageNumber: number;
  totalPages: number;
  vectorPolylines: VectorPolyline2D[];
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): Point2D {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function sampleCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  steps = 6
): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x:
        u * u * u * p0.x +
        3 * u * u * t * p1.x +
        3 * u * t * t * p2.x +
        t * t * t * p3.x,
      y:
        u * u * u * p0.y +
        3 * u * u * t * p1.y +
        3 * u * t * t * p2.y +
        t * t * t * p3.y,
    });
  }
  return out;
}

function sampleQuadratic(p0: Point2D, p1: Point2D, p2: Point2D, steps = 5): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    });
  }
  return out;
}

/**
 * Extracts crisp vector polylines directly from a PDF page's operator list
 * in rendered pixel coordinates matching `viewport.transform`.
 * Supports pdfjs-dist v5 packed constructPath arrays as well as legacy op arrays.
 */
export function extractPdfVectorsFromOpList(
  opList: { fnArray: number[]; argsArray: unknown[] },
  viewportTransform: number[],
  pageWidthPx: number,
  pageHeightPx: number,
  maxPolylines = 12000
): VectorPolyline2D[] {
  const OPS = pdfjsLib.OPS;
  const polylines: VectorPolyline2D[] = [];

  const initCtm: Matrix6 = [
    viewportTransform[0] ?? 1,
    viewportTransform[1] ?? 0,
    viewportTransform[2] ?? 0,
    viewportTransform[3] ?? 1,
    viewportTransform[4] ?? 0,
    viewportTransform[5] ?? 0,
  ];
  let ctm: Matrix6 = [...initCtm];
  const stack: Matrix6[] = [];

  const pushSubpath = (pts: Point2D[], closed: boolean, isFillOnly: boolean) => {
    if (pts.length < 2 || polylines.length >= maxPolylines) return;
    // Skip giant full-page background fill rectangles
    if (isFillOnly && pts.length <= 5) {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      if (maxX - minX > pageWidthPx * 0.94 && maxY - minY > pageHeightPx * 0.94) {
        return;
      }
    }
    // Filter out sub-pixel noise
    const clean: Point2D[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) >= 0.4) {
        clean.push(pts[i]);
      }
    }
    if (clean.length >= 2) {
      polylines.push({ points: clean, closed });
    }
  };

  for (let i = 0; i < opList.fnArray.length && polylines.length < maxPolylines; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[];

    if (fn === OPS.save) {
      stack.push([...ctm]);
    } else if (fn === OPS.restore) {
      const popped = stack.pop();
      if (popped) ctm = popped;
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, [
        Number(args[0]),
        Number(args[1]),
        Number(args[2]),
        Number(args[3]),
        Number(args[4]),
        Number(args[5]),
      ]);
    } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
      // pdfjs-dist v5 format: args[0] = paintOp (number), args[1] = [Float32Array | number[]]
      if (typeof args[0] === 'number') {
        const paintOp = args[0];
        if (paintOp === OPS.endPath) continue;
        const isFillOnly = paintOp === OPS.fill || paintOp === OPS.eoFill;
        const rawArr = Array.isArray(args[1]) ? args[1][0] : args[1];
        if (!rawArr || typeof (rawArr as ArrayLike<number>).length !== 'number') continue;
        const data = rawArr as ArrayLike<number>;

        let current: Point2D[] = [];
        let cursor = 0;
        while (cursor < data.length) {
          const cmd = data[cursor++];
          if (cmd === 0) {
            // moveTo(x, y)
            if (current.length >= 2) pushSubpath(current, false, isFillOnly);
            const pt = applyMatrix(ctm, data[cursor++], data[cursor++]);
            current = [pt];
          } else if (cmd === 1) {
            // lineTo(x, y)
            const pt = applyMatrix(ctm, data[cursor++], data[cursor++]);
            current.push(pt);
          } else if (cmd === 2) {
            // curveTo(cp1x, cp1y, cp2x, cp2y, x, y)
            const cp1 = applyMatrix(ctm, data[cursor++], data[cursor++]);
            const cp2 = applyMatrix(ctm, data[cursor++], data[cursor++]);
            const end = applyMatrix(ctm, data[cursor++], data[cursor++]);
            const start = current[current.length - 1] ?? cp1;
            current.push(...sampleCubic(start, cp1, cp2, end, 6));
          } else if (cmd === 3) {
            // quadraticCurveTo(cpx, cpy, x, y)
            const cp = applyMatrix(ctm, data[cursor++], data[cursor++]);
            const end = applyMatrix(ctm, data[cursor++], data[cursor++]);
            const start = current[current.length - 1] ?? cp;
            current.push(...sampleQuadratic(start, cp, end, 5));
          } else if (cmd === 4) {
            // closePath
            if (current.length >= 2) pushSubpath(current, true, isFillOnly);
            current = [];
          } else {
            break;
          }
        }
        if (current.length >= 2) pushSubpath(current, false, isFillOnly);
      } else if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        // Legacy pdfjs constructPath format: args[0] = subOps[], args[1] = coords[]
        const subOps = args[0] as number[];
        const coords = args[1] as number[];
        let cIdx = 0;
        let current: Point2D[] = [];
        for (const subOp of subOps) {
          if (subOp === OPS.moveTo) {
            if (current.length >= 2) pushSubpath(current, false, false);
            current = [applyMatrix(ctm, coords[cIdx++], coords[cIdx++])];
          } else if (subOp === OPS.lineTo) {
            current.push(applyMatrix(ctm, coords[cIdx++], coords[cIdx++]));
          } else if (subOp === OPS.curveTo) {
            const cp1 = applyMatrix(ctm, coords[cIdx++], coords[cIdx++]);
            const cp2 = applyMatrix(ctm, coords[cIdx++], coords[cIdx++]);
            const end = applyMatrix(ctm, coords[cIdx++], coords[cIdx++]);
            const start = current[current.length - 1] ?? cp1;
            current.push(...sampleCubic(start, cp1, cp2, end, 6));
          } else if (subOp === OPS.rectangle) {
            if (current.length >= 2) pushSubpath(current, false, false);
            const rx = coords[cIdx++];
            const ry = coords[cIdx++];
            const rw = coords[cIdx++];
            const rh = coords[cIdx++];
            pushSubpath(
              [
                applyMatrix(ctm, rx, ry),
                applyMatrix(ctm, rx + rw, ry),
                applyMatrix(ctm, rx + rw, ry + rh),
                applyMatrix(ctm, rx, ry + rh),
              ],
              true,
              false
            );
            current = [];
          } else if (subOp === OPS.closePath) {
            if (current.length >= 2) pushSubpath(current, true, false);
            current = [];
          }
        }
        if (current.length >= 2) pushSubpath(current, false, false);
      }
    }
  }

  return polylines;
}

function perpDist(pt: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
  return Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x) / Math.sqrt(lenSq);
}

function simplifyPolylinePx(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyPolylinePx(pts.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolylinePx(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [pts[0], pts[pts.length - 1]];
}

/**
 * Fallback vectorizer for scanned PDFs and drone/satellite raster images when no embedded PDF
 * vectors exist. Traces strong structural edges into clean AutoCAD-ready polylines in image pixel space.
 */
export async function vectorizeImageDataUrlToPolylines(
  dataUrl: string,
  naturalWidth: number,
  naturalHeight: number,
  maxAnalysisDim = 420,
  maxPolylines = 2200
): Promise<VectorPolyline2D[]> {
  if (typeof document === 'undefined' || naturalWidth <= 0 || naturalHeight <= 0) return [];
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxAnalysisDim / Math.max(naturalWidth, naturalHeight));
  const w = Math.max(32, Math.round(naturalWidth * scale));
  const h = Math.max(32, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] = Math.round(imgData[o] * 0.299 + imgData[o + 1] * 0.587 + imgData[o + 2] * 0.114);
  }

  // Sobel edge magnitude + simple non-maximum thinning
  const edges = new Uint8Array(w * h);
  const mag = new Float32Array(w * h);
  let sumMag = 0;
  let countMag = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const gx =
        -gray[idx - w - 1] +
        gray[idx - w + 1] -
        2 * gray[idx - 1] +
        2 * gray[idx + 1] -
        gray[idx + w - 1] +
        gray[idx + w + 1];
      const gy =
        -gray[idx - w - 1] -
        2 * gray[idx - w] -
        gray[idx - w + 1] +
        gray[idx + w - 1] +
        2 * gray[idx + w] +
        gray[idx + w + 1];
      const m = Math.hypot(gx, gy);
      mag[idx] = m;
      if (m > 25) {
        sumMag += m;
        countMag++;
      }
    }
  }
  const threshold = Math.max(70, Math.min(180, countMag > 0 ? (sumMag / countMag) * 1.15 : 100));
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const m = mag[idx];
      if (m >= threshold) {
        // Keep ridge pixels to avoid double-thick edge blobs
        const isRidge =
          (m >= mag[idx - 1] && m >= mag[idx + 1]) ||
          (m >= mag[idx - w] && m >= mag[idx + w]);
        if (isRidge) edges[idx] = 1;
      }
    }
  }

  // Trace connected 8-neighbor edge chains
  const visited = new Uint8Array(w * h);
  const dirs = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  const invScaleX = naturalWidth / w;
  const invScaleY = naturalHeight / h;
  const result: VectorPolyline2D[] = [];

  for (let y = 1; y < h - 1 && result.length < maxPolylines; y++) {
    for (let x = 1; x < w - 1 && result.length < maxPolylines; x++) {
      const startIdx = y * w + x;
      if (!edges[startIdx] || visited[startIdx]) continue;

      const chain: Point2D[] = [];
      let cx = x;
      let cy = y;
      visited[startIdx] = 1;
      chain.push({ x: cx * invScaleX, y: cy * invScaleY });

      let steps = 0;
      while (steps < 400) {
        steps++;
        let nextX = -1;
        let nextY = -1;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx <= 0 || nx >= w - 1 || ny <= 0 || ny >= h - 1) continue;
          const nIdx = ny * w + nx;
          if (edges[nIdx] && !visited[nIdx]) {
            nextX = nx;
            nextY = ny;
            break;
          }
        }
        if (nextX === -1) break;
        visited[nextY * w + nextX] = 1;
        cx = nextX;
        cy = nextY;
        chain.push({ x: cx * invScaleX, y: cy * invScaleY });
      }

      if (chain.length >= 6) {
        const simplified = simplifyPolylinePx(chain, Math.max(1.5, invScaleX * 1.35));
        if (simplified.length >= 2) {
          const closed =
            simplified.length >= 4 &&
            Math.hypot(
              simplified[0].x - simplified[simplified.length - 1].x,
              simplified[0].y - simplified[simplified.length - 1].y
            ) <=
              invScaleX * 4;
          result.push({ points: simplified, closed });
        }
      }
    }
  }

  return result;
}

/**
 * Renders a PDF page onto an offscreen canvas at high resolution, exports a PNG dataUrl,
 * and extracts native PDF vector paths (lines, polylines, rectangles, curves) for 1:1 DXF export.
 */
export async function renderPdfPageToDataUrl(
  file: File,
  pageNumber = 1,
  renderScale = 2.5
): Promise<RenderedPdfPage> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const clampedPage = Math.max(1, Math.min(pdf.numPages, pageNumber));
  const page = await pdf.getPage(clampedPage);
  const viewport = page.getViewport({ scale: renderScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Không thể khởi tạo Canvas 2D để đọc file PDF.');
  }

  // White background behind transparent CAD PDF vectors
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
  }).promise;

  let vectorPolylines: VectorPolyline2D[] = [];
  try {
    const opList = await page.getOperatorList();
    vectorPolylines = extractPdfVectorsFromOpList(
      opList,
      viewport.transform,
      canvas.width,
      canvas.height
    );
  } catch {
    vectorPolylines = [];
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    pageNumber: clampedPage,
    totalPages: pdf.numPages,
    vectorPolylines,
  };
}
