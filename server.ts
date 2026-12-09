import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface ExtractRequestBody {
  message?: string;
  url?: string;
  fileData?: {
    mimeType: string;
    base64: string;
    fileName?: string;
  };
  currentSpecs?: Record<string, unknown>;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  const lower = clean.toLowerCase();
  if (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  ) {
    return true;
  }
  return false;
}

async function validatePublicTargetUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Link URL không hợp lệ. Vui lòng nhập đường dẫn bắt đầu bằng https://');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ đường dẫn http:// hoặc https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Không được phép truy cập địa chỉ nội bộ.');
  }
  if (net.isIP(host) && isPrivateOrBlockedIp(host)) {
    throw new Error('Không được phép truy cập địa chỉ IP nội bộ.');
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error('Tên miền phân giải tới địa chỉ mạng nội bộ không được phép.');
  }
  return parsed;
}

async function fetchSpecUrlSafely(rawUrl: string): Promise<{
  text?: string;
  inlineData?: { mimeType: string; data: string };
  sourceUrl: string;
}> {
  const parsed = await validatePublicTargetUrl(rawUrl);

  const resp = await fetch(parsed.toString(), {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(9000),
    headers: {
      'User-Agent': 'AI-Kiseki-Pro-SpecReader/1.0',
      Accept: 'application/pdf,image/*,text/html,text/plain;q=0.9,*/*;q=0.5',
    },
  });

  if (resp.status >= 300 && resp.status < 400) {
    const loc = resp.headers.get('location');
    if (loc) {
      const nextUrl = new URL(loc, parsed).toString();
      const nextParsed = await validatePublicTargetUrl(nextUrl);
      const followResp = await fetch(nextParsed.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
        headers: { 'User-Agent': 'AI-Kiseki-Pro-SpecReader/1.0' },
      });
      return readSpecResponseBody(followResp, nextParsed.toString());
    }
  }

  return readSpecResponseBody(resp, parsed.toString());
}

async function readSpecResponseBody(resp: Response, sourceUrl: string) {
  if (!resp.ok) {
    throw new Error(`Không thể tải trang thông số từ URL (HTTP ${resp.status}).`);
  }
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const maxBytes = 6 * 1024 * 1024;
  const arrayBuf = await resp.arrayBuffer();
  if (arrayBuf.byteLength > maxBytes) {
    throw new Error('Tệp từ URL vượt quá giới hạn 6MB.');
  }

  if (
    contentType.includes('application/pdf') ||
    contentType.startsWith('image/png') ||
    contentType.startsWith('image/jpeg') ||
    contentType.startsWith('image/webp')
  ) {
    const mime = contentType.split(';')[0].trim();
    return {
      inlineData: {
        mimeType: mime,
        data: Buffer.from(arrayBuf).toString('base64'),
      },
      sourceUrl,
    };
  }

  const rawHtml = Buffer.from(arrayBuf).toString('utf8');
  const cleanText = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18000);

  return { text: cleanText, sourceUrl };
}

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY.trim() !== '' &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  app.post('/api/ai/extract-specs', async (req, res) => {
    try {
      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY chưa được cấu hình trong môi trường máy chủ (Settings > Secrets). / サーバー環境にGEMINI_API_KEYが設定されていません。',
        });
        return;
      }

      const body = req.body as ExtractRequestBody;
      const message = (body.message ?? '').trim();
      const explicitUrl = (body.url ?? '').trim();
      const fileData = body.fileData;
      const currentSpecs = body.currentSpecs ?? {};

      // Auto-detect an http(s) URL pasted directly inside message if explicit url wasn't provided
      const inlineUrlMatch = !explicitUrl ? message.match(/https?:\/\/[^\s<>"]+/) : null;
      const targetUrl = explicitUrl || (inlineUrlMatch ? inlineUrlMatch[0] : '');

      if (!message && !fileData && !targetUrl) {
        res.status(400).json({
          error:
            'Vui lòng nhập yêu cầu, dán link thông số hoặc tải lên tài liệu 仕様書. / メッセージ・URLまたは図面ファイルを入力してください。',
        });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (fileData && fileData.base64 && fileData.mimeType) {
        parts.push({
          inlineData: {
            mimeType: fileData.mimeType,
            data: fileData.base64,
          },
        });
      }

      let fetchedUrlNote = '';
      if (targetUrl) {
        try {
          const fetched = await fetchSpecUrlSafely(targetUrl);
          if (fetched.inlineData) {
            parts.push({ inlineData: fetched.inlineData });
            fetchedUrlNote = `Fetched binary datasheet from URL: ${fetched.sourceUrl}`;
          } else if (fetched.text) {
            fetchedUrlNote = `Fetched webpage spec text from ${fetched.sourceUrl}:\n${fetched.text}`;
          }
        } catch (urlErr: unknown) {
          const msg = urlErr instanceof Error ? urlErr.message : 'Không tải được nội dung từ URL';
          fetchedUrlNote = `URL fetch note (${targetUrl}): ${msg}. Use vehicle model name/hints from URL & message if available.`;
        }
      }

      const promptText = [
        'Current vehicle specs (mm):',
        JSON.stringify(currentSpecs),
        '',
        fetchedUrlNote ? `${fetchedUrlNote}\n` : '',
        'User request / ユーザー入力:',
        message ||
          (targetUrl
            ? `Hãy trích xuất thông số kỹ thuật kích thước xe từ đường dẫn ${targetUrl}.`
            : 'Hãy trích xuất toàn bộ thông số kích thước xe từ tài liệu/hình ảnh đính kèm (仕様書/車検証/シャーシ図面) để cập nhật vào bảng thông số.'),
      ]
        .filter(Boolean)
        .join('\n');

      parts.push({ text: promptText });

      const systemInstruction = `You are a Japanese-Vietnamese heavy transport & civil CAD swept-path engineering assistant for "AI Kiseki-zu Pro (車両軌跡図作成ツール)".
Your job is to extract or update vehicle dimensions in millimeters (mm) from Japanese/Vietnamese vehicle specification sheets (仕様書, 車検証, シャーシ図面, PDF, images), manufacturer URLs, or natural-language commands.

Rules:
1. All dimension values MUST be in millimeters (mm). Convert meters or cm to mm if needed (e.g. 16.09m -> 16090).
2. Classify vehicleType and bodyStyle accurately:
   - Semi-trailer / rơ-moóc: vehicleType = "tractor-trailer", bodyStyle = "lowbed" (低床/重機運搬/16輪/幅>2.6m) or "container" (コンテナ/バン/平ボディトレーラ).
   - Mobile Crane / クレーン / ラフタークレーン / オールテレーンクレーン / xe cẩu: vehicleType = "rigid", bodyStyle = "crane". Include telescopic boom forward projection in tractorFrontOverhang (e.g. 3800-4800mm for 25t-50t rough-terrain crane) and counterweight rear overhang in tractorRearOverhang (e.g. 2800-3800mm).
   - Standard rigid truck (4t, 10t, xe tải thùng, xe ben, xe bồn): vehicleType = "rigid", bodyStyle = "cargo" (trailer fields = 0).
3. Realistic defaults if some dimensions are missing:
   - Trailer: kingpinToRear ≈ 0.68 * trailerLength, trailerFrontOverhang ≈ 1350, tractorWheelbase ≈ 3800, tractorWidth ≈ 2490, tractorFrontOverhang ≈ 1400, tractorRearOverhang ≈ 850, couplerOffset ≈ 450, minTurnRadius ≈ 6800.
   - 25t Rough-Terrain Crane: tractorWheelbase ≈ 3650, tractorWidth ≈ 2620, tractorFrontOverhang ≈ 4150, tractorRearOverhang ≈ 3350, minTurnRadius ≈ 5300.
4. Set shouldUpdateSpecs = true whenever the user provides vehicle specs, uploads a spec sheet, pastes a URL, or asks to configure a vehicle. Set shouldUpdateSpecs = false only for general Q&A.
5. Write "reply" in clear bilingual Vietnamese + Japanese summarizing extracted dimensions in mm.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Bilingual Vietnamese & Japanese summary of extracted specs or answer.',
              },
              shouldUpdateSpecs: {
                type: Type.BOOLEAN,
                description: 'Whether the frontend should apply the extracted specs.',
              },
              specs: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING, description: 'Vehicle label/name' },
                  vehicleType: {
                    type: Type.STRING,
                    description: 'Either "rigid" or "tractor-trailer"',
                  },
                  bodyStyle: {
                    type: Type.STRING,
                    description: 'One of "cargo", "container", "lowbed", "crane"',
                  },
                  tractorWheelbase: { type: Type.NUMBER, description: 'Tractor wheelbase L1 in mm' },
                  tractorWidth: { type: Type.NUMBER, description: 'Tractor width W1 in mm' },
                  tractorFrontOverhang: { type: Type.NUMBER, description: 'Tractor/crane front overhang in mm' },
                  tractorRearOverhang: { type: Type.NUMBER, description: 'Tractor/crane rear overhang in mm' },
                  couplerOffset: { type: Type.NUMBER, description: 'Fifth wheel offset forward from rear axle in mm' },
                  minTurnRadius: { type: Type.NUMBER, description: 'Minimum turning radius R_min in mm' },
                  trailerLength: { type: Type.NUMBER, description: 'Trailer overall length L2 in mm' },
                  trailerWidth: { type: Type.NUMBER, description: 'Trailer overall width W2 in mm' },
                  kingpinToRear: { type: Type.NUMBER, description: 'Kingpin to trailer rear axle group center in mm' },
                  trailerFrontOverhang: { type: Type.NUMBER, description: 'Trailer front overhang ahead of kingpin in mm' },
                  trailerAxleCount: { type: Type.INTEGER, description: 'Number of trailer rear axles (0 to 6)' },
                },
                required: [
                  'name',
                  'vehicleType',
                  'bodyStyle',
                  'tractorWheelbase',
                  'tractorWidth',
                  'tractorFrontOverhang',
                  'tractorRearOverhang',
                  'couplerOffset',
                  'minTurnRadius',
                  'trailerLength',
                  'trailerWidth',
                  'kingpinToRear',
                  'trailerFrontOverhang',
                  'trailerAxleCount',
                ],
              },
            },
            required: ['reply', 'shouldUpdateSpecs', 'specs'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'AI extraction failed';
      console.error('Gemini extract-specs error:', errorMessage);
      res.status(500).json({ error: errorMessage });
    }
  });

  app.post('/api/ai/generate-route', async (req, res) => {
    try {
      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY chưa được cấu hình trong môi trường máy chủ (Settings > Secrets). / サーバー環境にGEMINI_API_KEYが設定されていません。',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const snapshotBase64 = typeof body.snapshotBase64 === 'string' ? body.snapshotBase64.trim() : '';
      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);

      if (!snapshotBase64 || !allowedMimes.has(mimeType)) {
        res.status(400).json({
          error: 'Dữ liệu ảnh bản vẽ không hợp lệ. Vui lòng thử lại.',
        });
        return;
      }

      // Cap base64 image payload size (~8MB encoded string)
      if (snapshotBase64.length > 8 * 1024 * 1024) {
        res.status(413).json({
          error: 'Ảnh phân tích vượt quá dung lượng cho phép.',
        });
        return;
      }

      const rawBounds = (body.bounds ?? {}) as Record<string, unknown>;
      const minX = Number(rawBounds.minX);
      const maxX = Number(rawBounds.maxX);
      const minY = Number(rawBounds.minY);
      const maxY = Number(rawBounds.maxY);
      if (
        !Number.isFinite(minX) ||
        !Number.isFinite(maxX) ||
        !Number.isFinite(minY) ||
        !Number.isFinite(maxY) ||
        maxX <= minX ||
        maxY <= minY
      ) {
        res.status(400).json({
          error: 'Khung tọa độ bản vẽ không hợp lệ.',
        });
        return;
      }

      const allowedModes = new Set(['auto', 'optimize-freehand', 'reverse-in', 'forward-only']);
      const mode =
        typeof body.mode === 'string' && allowedModes.has(body.mode) ? body.mode : 'auto';

      const instruction =
        typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 500) : '';
      const sceneSummary =
        typeof body.sceneSummary === 'string' ? body.sceneSummary.trim().slice(0, 4000) : '';

      // Sanitize numeric vehicle dimensions
      const rawSpecs = (body.specs ?? {}) as Record<string, unknown>;
      const numOr = (v: unknown, fallback: number, min: number, max: number) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
      };
      const vehicleType = rawSpecs.vehicleType === 'tractor-trailer' ? 'tractor-trailer' : 'rigid';
      const bodyStyle =
        typeof rawSpecs.bodyStyle === 'string' &&
        ['cargo', 'container', 'lowbed', 'crane'].includes(rawSpecs.bodyStyle)
          ? rawSpecs.bodyStyle
          : vehicleType === 'tractor-trailer'
          ? 'container'
          : 'cargo';
      const specsSummary = {
        name: typeof rawSpecs.name === 'string' ? rawSpecs.name.slice(0, 120) : 'Vehicle',
        vehicleType,
        bodyStyle,
        tractorWheelbaseMm: numOr(rawSpecs.tractorWheelbase, 3800, 1500, 12000),
        tractorWidthMm: numOr(rawSpecs.tractorWidth, 2490, 1400, 5000),
        tractorFrontOverhangMm: numOr(rawSpecs.tractorFrontOverhang, 1400, 300, 8000),
        tractorRearOverhangMm: numOr(rawSpecs.tractorRearOverhang, 900, 300, 7000),
        minTurnRadiusMm: numOr(rawSpecs.minTurnRadius, 6800, 2500, 25000),
        trailerLengthMm:
          vehicleType === 'tractor-trailer' ? numOr(rawSpecs.trailerLength, 9200, 0, 30000) : 0,
        trailerWidthMm:
          vehicleType === 'tractor-trailer' ? numOr(rawSpecs.trailerWidth, 2490, 0, 5500) : 0,
        kingpinToRearMm:
          vehicleType === 'tractor-trailer' ? numOr(rawSpecs.kingpinToRear, 6700, 0, 22000) : 0,
      };

      // Sanitize optional normalized guide points from user's freehand sketch
      const guidePoints: Array<{ nx: number; ny: number }> = [];
      if (Array.isArray(body.guidePoints)) {
        for (const item of body.guidePoints.slice(0, 80)) {
          if (item && typeof item === 'object') {
            const p = item as Record<string, unknown>;
            const nx = Number(p.nx);
            const ny = Number(p.ny);
            if (Number.isFinite(nx) && Number.isFinite(ny)) {
              guidePoints.push({
                nx: Math.max(0, Math.min(1000, Math.round(nx * 10) / 10)),
                ny: Math.max(0, Math.min(1000, Math.round(ny * 10) / 10)),
              });
            }
          }
        }
      }

      const spanXM = ((maxX - minX) / 1000).toFixed(1);
      const spanYM = ((maxY - minY) / 1000).toFixed(1);

      const modeDirective =
        mode === 'optimize-freehand'
          ? 'MODE = OPTIMIZE_FREEHAND: The user drew a rough magenta dashed guide line from S (green) to G (purple). Keep their intended start and destination, but refine the path cleanly along the actual drivable road/gate centerlines in the PDF/DXF drawing, widening turns to respect minTurnRadiusMm, avoiding all curbs/walls/obstacles (red outlines and road borders), and inserting a realistic Forward→Stop→Reverse backing cusp if the gate/turn is too tight for a forward turn.'
          : mode === 'reverse-in'
          ? 'MODE = REVERSE_IN: Generate an optimal multi-point swept path where the vehicle approaches forward along the main road past the site entrance/gate (reverse=false), pauses at a realistic setup/staging point, and then smoothly backs into the site/bay (reverse=true) with wide, physically feasible curvature.'
          : mode === 'forward-only'
          ? 'MODE = FORWARD_ONLY: Generate a smooth forward-only path (all waypoints MUST have reverse=false) following the widest drivable road lanes and smooth arcs >= minTurnRadiusMm, avoiding all curbs, buildings, and red obstacles.'
          : 'MODE = AUTO_OPTIMAL: Inspect the imported PDF/Image/DXF site plan thoroughly. Identify the main access road, intersections, site gate/entrance, parking/unloading zone, and all red obstacles/curbs. Generate the safest, smoothest optimal vehicle trajectory for this specific vehicle. Use forward-only if a clean wide turn fits; use a realistic forward approach + reverse backing cusp (reverse=true after the staging point) if backing into a tight entrance is safer.';

      const systemInstruction = `You are a senior Japanese-Vietnamese civil engineering swept-path (車両軌跡図 / AutoTURN / Carline) trajectory planner.
You analyze 2D site plan images (imported PDF drawings, drone/site photos, or DXF/DWG CAD plots with a 0..1000 coordinate grid) and output a physically feasible, collision-free sequence of control waypoints for a heavy vehicle.

Coordinate System (CRITICAL):
- The input image spans nx = 0 (left edge) to 1000 (right edge), and ny = 0 (top edge) to 1000 (bottom edge).
- Grid labels (200, 400, 600, 800) are printed along the top and left edges to help you read exact coordinates.
- Every waypoint is the target path of the TRACTOR REAR AXLE center.
- Waypoint[i].reverse means the segment moving FROM Waypoint[i-1] TO Waypoint[i] is driven in REVERSE (true) or FORWARD (false). Waypoint[0].reverse should match Waypoint[1].reverse only if starting in reverse, otherwise false.

Physical Kinematics Rules (CRITICAL):
1. Output 5 to 12 well-spaced waypoints. Avoid jagged zigzags or clustering points too closely together.
2. Respect the vehicle's minimum turning radius (minTurnRadiusMm) and total length/width. For semi-trailers (tractor-trailer), swing WIDE toward the outer edge of the road before turning into a gate/intersection so the trailer rear tires (off-tracking / 内輪差) clear the inner curb!
3. Stay strictly inside drivable roads/open site areas and keep generous clearance (> half vehicle width + safety margin) away from drawn road curbs, gate pillars, buildings, trees, and RED obstacle lines/blocks.
4. For Forward → Reverse backing maneuvers (切り返し / lùi vào công trình):
   - Pull forward past the gate along the road (reverse=false) so the truck and trailer straighten out at a staging point (the cusp point still has reverse=false).
   - Then reverse smoothly back along a gentle curve into the gate/bay (all subsequent waypoints have reverse=true).
   - Never make an unphysical sharp >105° turn in forward gear.
5. Keep all coordinates strictly within nx ∈ [25, 975], ny ∈ [25, 975].
6. Write "summary" in concise, natural bilingual Vietnamese + Japanese (2 sentences max) explaining the chosen road entry, turn clearance, and whether a reverse maneuver was used.`;

      const userPrompt = [
        `Vehicle specifications: ${JSON.stringify(specsSummary)}`,
        `Map dimensions: ${spanXM}m (X: 0..1000) × ${spanYM}m (Y: 0..1000)`,
        sceneSummary ? `Site context:\n${sceneSummary}` : '',
        guidePoints.length >= 2
          ? `User rough guide stroke points (nx, ny): ${JSON.stringify(guidePoints)}`
          : '',
        modeDirective,
        instruction ? `User specific instruction: ${instruction}` : '',
        'Return strict JSON matching the schema with optimal waypoints grounded directly to the visible roads, gates, and clearances in the attached site plan image.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const routeResponseSchema = {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description:
              'Concise bilingual Vietnamese & Japanese explanation of the optimal generated route.',
          },
          maneuverType: {
            type: Type.STRING,
            description: 'One of "forward", "forward-reverse", or "reverse".',
          },
          waypoints: {
            type: Type.ARRAY,
            description:
              'Ordered list of 5 to 12 optimal control waypoints in [0..1000] image coordinates.',
            items: {
              type: Type.OBJECT,
              properties: {
                nx: {
                  type: Type.NUMBER,
                  description: 'Normalized horizontal coordinate (0=left, 1000=right)',
                },
                ny: {
                  type: Type.NUMBER,
                  description: 'Normalized vertical coordinate (0=top, 1000=bottom)',
                },
                reverse: {
                  type: Type.BOOLEAN,
                  description:
                    'True if moving in reverse (後退/Lùi) to reach this waypoint, false for forward (前進/Tiến).',
                },
              },
              required: ['nx', 'ny', 'reverse'],
            },
          },
        },
        required: ['summary', 'maneuverType', 'waypoints'],
      };

      const callPlan: Array<{ model: string; useLowThinking: boolean; waitBeforeMs: number }> = [
        { model: 'gemini-4-hydrogen', useLowThinking: true, waitBeforeMs: 0 },
        { model: 'gemini-4-hydrogen', useLowThinking: true, waitBeforeMs: 750 },
        { model: 'gemini-3.1-flash-lite', useLowThinking: false, waitBeforeMs: 900 },
        { model: 'gemini-4-hydrogen', useLowThinking: true, waitBeforeMs: 1400 },
      ];

      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let lastErr: unknown = null;
      for (let i = 0; i < callPlan.length; i++) {
        const step = callPlan[i];
        if (step.waitBeforeMs > 0) {
          await new Promise((r) => setTimeout(r, step.waitBeforeMs));
        }
        try {
          response = await ai.models.generateContent({
            model: step.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: snapshotBase64,
                  },
                },
                { text: userPrompt },
              ],
            },
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: routeResponseSchema,
              ...(step.useLowThinking
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });
          lastErr = null;
          break;
        } catch (callErr: unknown) {
          lastErr = callErr;
          const msg = callErr instanceof Error ? callErr.message : String(callErr);
          const isTransient =
            msg.includes('503') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('429') ||
            msg.includes('high demand') ||
            msg.includes('500') ||
            msg.includes('INTERNAL');
          if (!isTransient || i === callPlan.length - 1) {
            throw callErr;
          }
        }
      }

      if (!response) {
        throw lastErr ?? new Error('Không nhận được phản hồi từ máy chủ AI.');
      }

      const cleanedRawText = (response.text ?? '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(cleanedRawText) as {
        summary?: unknown;
        maneuverType?: unknown;
        waypoints?: unknown;
      };

      const validWaypoints = Array.isArray(parsed.waypoints)
        ? parsed.waypoints
            .slice(0, 20)
            .map((wp) => {
              const obj = (wp ?? {}) as Record<string, unknown>;
              const nx = Number(obj.nx);
              const ny = Number(obj.ny);
              if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
              return {
                nx: Math.max(5, Math.min(995, nx)),
                ny: Math.max(5, Math.min(995, ny)),
                reverse: mode === 'forward-only' ? false : Boolean(obj.reverse),
              };
            })
            .filter((wp): wp is { nx: number; ny: number; reverse: boolean } => wp !== null)
        : [];

      if (validWaypoints.length < 2) {
        res.status(502).json({
          error:
            'AI chưa xác định đủ điểm lộ trình hợp lệ trên bản vẽ này. Hãy thử vẽ nét gợi ý bằng "Vẽ tự do" hoặc nhập thêm hướng dẫn.',
        });
        return;
      }

      const maneuverType =
        parsed.maneuverType === 'forward-reverse' || parsed.maneuverType === 'reverse'
          ? parsed.maneuverType
          : validWaypoints.some((w) => w.reverse)
          ? 'forward-reverse'
          : 'forward';

      res.json({
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Đã tạo lộ trình tối ưu theo bản vẽ mặt bằng. / 図面に基づき最適走行ルートを生成しました。',
        maneuverType,
        waypoints: validWaypoints,
      });
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : 'AI route generation failed';
      console.error('Gemini generate-route error:', rawMessage);
      const isBusy =
        rawMessage.includes('503') ||
        rawMessage.includes('UNAVAILABLE') ||
        rawMessage.includes('429') ||
        rawMessage.includes('high demand');
      if (isBusy) {
        res.status(503).json({
          error:
            'Hệ thống AI đang tạm thời quá tải (503). Vui lòng ấn thử lại sau vài giây. / AIサーバーが一時的に混雑しています。数秒後に再試行してください。',
        });
        return;
      }
      res.status(500).json({ error: 'Không thể tạo lộ trình bằng AI lúc này. Vui lòng thử lại.' });
    }
  });

  app.post('/api/ai/analyze-crane', async (req, res) => {
    try {
      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY chưa được cấu hình trong môi trường máy chủ (Settings > Secrets). / サーバー環境にGEMINI_API_KEYが設定されていません。',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      const explicitUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const locale = body.locale === 'ja' ? 'ja' : 'vi';
      const fileData =
        body.fileData && typeof body.fileData === 'object'
          ? (body.fileData as { mimeType?: string; base64?: string; fileName?: string })
          : undefined;
      const cargo =
        body.cargo && typeof body.cargo === 'object'
          ? (body.cargo as Record<string, unknown>)
          : undefined;
      const targetRadiusM = Number.isFinite(Number(body.targetRadiusM))
        ? Math.max(3, Math.min(45, Number(body.targetRadiusM)))
        : 10;
      const targetLiftHeightM = Number.isFinite(Number(body.targetLiftHeightM))
        ? Math.max(1.5, Math.min(40, Number(body.targetLiftHeightM)))
        : 6.5;

      const inlineUrlMatch = !explicitUrl ? message.match(/https?:\/\/[^\s<>"]+/) : null;
      const targetUrl = explicitUrl || (inlineUrlMatch ? inlineUrlMatch[0] : '');

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (fileData?.base64 && fileData?.mimeType) {
        if (fileData.base64.length > 10 * 1024 * 1024) {
          res.status(413).json({ error: 'Spec sheet file exceeds maximum size limit (10MB).' });
          return;
        }
        parts.push({
          inlineData: {
            mimeType: fileData.mimeType,
            data: fileData.base64,
          },
        });
      }

      let fetchedUrlNote = '';
      if (targetUrl) {
        try {
          const fetched = await fetchSpecUrlSafely(targetUrl);
          if (fetched.inlineData) {
            parts.push({ inlineData: fetched.inlineData });
            fetchedUrlNote = `Fetched crane datasheet from URL: ${fetched.sourceUrl}`;
          } else if (fetched.text) {
            fetchedUrlNote = `Fetched crane spec text from ${fetched.sourceUrl}:\n${fetched.text}`;
          }
        } catch (urlErr: unknown) {
          const msg = urlErr instanceof Error ? urlErr.message : 'Unable to fetch URL';
          fetchedUrlNote = `URL note (${targetUrl}): ${msg}. Infer from crane model name if available.`;
        }
      }

      const cargoSummary = cargo
        ? {
            name: typeof cargo.name === 'string' ? cargo.name.slice(0, 120) : 'BESS Container',
            lengthMm: Number(cargo.lengthMm) || 6058,
            widthMm: Number(cargo.widthMm) || 2438,
            heightMm: Number(cargo.heightMm) || 2896,
            weightTon: Number(cargo.weightTon) || 28,
          }
        : null;

      const promptText = [
        fetchedUrlNote,
        cargoSummary
          ? `Target lifted cargo (BESS/Cabinet): ${JSON.stringify(cargoSummary)}`
          : 'No specific cargo attached; recommend a practical default lift setup.',
        `Required working radius: ${targetRadiusM} m, target hook/lift clearance height: ${targetLiftHeightM} m.`,
        message
          ? `Engineer note / crane model / spec sheet text:\n${message}`
          : 'Analyze the attached mobile crane spec sheet (クレーン仕様書 / 性能表 / 外観図) or recommend a suitable rough-terrain / all-terrain crane (Tadano, Kato, Kobelco) for this BESS lifting operation.',
        `Respond in ${locale === 'ja' ? 'Japanese (日本語)' : 'Vietnamese (Tiếng Việt)'} for summary and recommendations.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      parts.push({ text: promptText });

      const systemInstruction = `You are a senior Japanese mobile crane lifting & swept-path engineer (移動式クレーン作業計画・玉掛け・揚重計画スペシャリスト).
Analyze crane specification sheets (仕様書, 性能表, PDF/image/URL/text) for Japanese rough-terrain cranes (ラフタークレーン: Tadano GR-250N, GR-500N, GR-700N, Kato SR-250Ri, SR-700L) or all-terrain cranes (オールテレーン 100t-200t).

Rules:
1. Extract exact carrier dimensions in mm: tractorWheelbase (3500-5200), tractorWidth (2600-3000), tractorFrontOverhang (boom projection ahead of front axle, 3800-5400), tractorRearOverhang (counterweight rear overhang, 3100-4600), minTurnRadius (4900-8800). Always set vehicleType="rigid", bodyStyle="crane", trailer fields = 0.
2. Extract or compute realistic lifting setup for the given cargo weight (remembering rigging/hook/spreader beam ~1.0-1.8t) at targetRadiusM and targetLiftHeightM:
   - outriggerMaxSpanMm: typical full outrigger width (e.g. 6600mm for 25t, 7200mm for 50t, 7600mm for 70t, 8200mm for 100t+).
   - outriggerMode: choose "full" for heavy BESS loads (>8t), "mid" or "min" only for very light cabinets in tight alleys.
   - outriggerSpanMm: matches selected outriggerMode (e.g. full = outriggerMaxSpanMm).
   - boomMinLengthM (9.3-12.5), boomMaxLengthM (30.5-50.0).
   - boomLengthM & boomAngleDeg (15..82°): ensure boomLengthM * cos(angle) ≈ targetRadiusM and boom tip height covers cargo height + rigging + targetLiftHeightM with >= 2m headroom.
   - hookDropM: realistic vertical hoist cable drop from boom head (2.0..12.0m).
3. Provide 3-4 concise, practical engineering recommendations covering crane tonnage selection, outrigger span + steel mat sizing (敷鉄板), boom length/angle, and site entry/exit clearance.`;

      const craneSchema = {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          specs: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              vehicleType: { type: Type.STRING },
              bodyStyle: { type: Type.STRING },
              tractorWheelbase: { type: Type.NUMBER },
              tractorWidth: { type: Type.NUMBER },
              tractorFrontOverhang: { type: Type.NUMBER },
              tractorRearOverhang: { type: Type.NUMBER },
              couplerOffset: { type: Type.NUMBER },
              minTurnRadius: { type: Type.NUMBER },
              trailerLength: { type: Type.NUMBER },
              trailerWidth: { type: Type.NUMBER },
              kingpinToRear: { type: Type.NUMBER },
              trailerFrontOverhang: { type: Type.NUMBER },
              trailerAxleCount: { type: Type.INTEGER },
            },
            required: [
              'name',
              'vehicleType',
              'bodyStyle',
              'tractorWheelbase',
              'tractorWidth',
              'tractorFrontOverhang',
              'tractorRearOverhang',
              'couplerOffset',
              'minTurnRadius',
              'trailerLength',
              'trailerWidth',
              'kingpinToRear',
              'trailerFrontOverhang',
              'trailerAxleCount',
            ],
          },
          craneSetup: {
            type: Type.OBJECT,
            properties: {
              ratedCapacityTon: { type: Type.NUMBER },
              counterweightTon: { type: Type.NUMBER },
              outriggerMode: { type: Type.STRING },
              outriggerMaxSpanMm: { type: Type.NUMBER },
              outriggerSpanMm: { type: Type.NUMBER },
              boomMinLengthM: { type: Type.NUMBER },
              boomMaxLengthM: { type: Type.NUMBER },
              boomLengthM: { type: Type.NUMBER },
              boomAngleDeg: { type: Type.NUMBER },
              hookDropM: { type: Type.NUMBER },
            },
            required: [
              'ratedCapacityTon',
              'counterweightTon',
              'outriggerMode',
              'outriggerMaxSpanMm',
              'outriggerSpanMm',
              'boomMinLengthM',
              'boomMaxLengthM',
              'boomLengthM',
              'boomAngleDeg',
              'hookDropM',
            ],
          },
        },
        required: ['summary', 'recommendations', 'specs', 'craneSetup'],
      };

      const callPlan: Array<{ model: string; waitBeforeMs: number }> = [
        { model: 'gemini-4-hydrogen', waitBeforeMs: 0 },
        { model: 'gemini-3.1-flash-lite', waitBeforeMs: 700 },
      ];

      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let lastErr: unknown = null;
      for (let i = 0; i < callPlan.length; i++) {
        const step = callPlan[i];
        if (step.waitBeforeMs > 0) await new Promise((r) => setTimeout(r, step.waitBeforeMs));
        try {
          response = await ai.models.generateContent({
            model: step.model,
            contents: { parts },
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: craneSchema,
            },
          });
          lastErr = null;
          break;
        } catch (callErr: unknown) {
          lastErr = callErr;
          const msg = callErr instanceof Error ? callErr.message : String(callErr);
          const isTransient =
            msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
          if (!isTransient || i === callPlan.length - 1) throw callErr;
        }
      }

      if (!response) throw lastErr ?? new Error('AI crane analysis failed');
      const cleaned = (response.text ?? '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned);
      res.json(parsed);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Crane spec analysis failed';
      console.error('Gemini analyze-crane error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Kiseki-zu Pro server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
