import * as pdfjsLib from 'pdfjs-dist';

// Use bundled worker via Vite asset URL so zero external network requests are needed
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface RenderedPdfPage {
  dataUrl: string;
  width: number;
  height: number;
  pageNumber: number;
  totalPages: number;
}

/**
 * Renders a PDF page onto an offscreen canvas at high resolution and exports a PNG dataUrl
 * suitable for 2D background tracing and 3D ground texture projection.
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

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    pageNumber: clampedPage,
    totalPages: pdf.numPages,
  };
}
