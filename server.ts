import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface ExtractRequestBody {
  message?: string;
  fileData?: {
    mimeType: string;
    base64: string;
    fileName?: string;
  };
  currentSpecs?: Record<string, unknown>;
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
      const fileData = body.fileData;
      const currentSpecs = body.currentSpecs ?? {};

      if (!message && !fileData) {
        res.status(400).json({
          error: 'Vui lòng nhập yêu cầu hoặc tải lên tài liệu thông số xe. / メッセージまたは図面ファイルを入力してください。',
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

      const promptText = [
        'Current vehicle specs (mm):',
        JSON.stringify(currentSpecs),
        '',
        'User request / ユーザー入力:',
        message || 'Hãy trích xuất toàn bộ thông số kích thước xe từ tài liệu/hình ảnh đính kèm (仕様書/車検証/シャーシ図面) để cập nhật vào bảng thông số.',
      ].join('\n');

      parts.push({ text: promptText });

      const systemInstruction = `You are a Japanese-Vietnamese heavy transport & civil CAD swept-path engineering assistant for "AI Kiseki-zu Pro (車両軌跡図作成ツール)".
Your job is to extract or update vehicle dimensions in millimeters (mm) from Japanese/Vietnamese vehicle specification sheets (仕様書, 車検証, シャーシ図面, PDF, images) or user natural-language commands.

Rules:
1. All dimension values MUST be in millimeters (mm). Convert meters or cm to mm if needed (e.g. 16.09m -> 16090).
2. If the user provides partial specs (e.g. "rơ-moóc dài 16090mm, rộng 2990mm, 4 trục sau"), keep sensible values from currentSpecs for unspecified fields or compute realistic heavy-duty Japanese transport defaults:
   - For a semi-trailer / rơ-moóc: vehicleType = "tractor-trailer".
   - For a rigid truck (4t, 10t, xe tải thùng): vehicleType = "rigid" (trailer fields can stay 0 or current values).
   - Realistic defaults if missing on a new trailer: kingpinToRear ≈ 0.68 * trailerLength, trailerFrontOverhang ≈ 1350, tractorWheelbase ≈ 3800, tractorWidth ≈ 2490, tractorFrontOverhang ≈ 1400, tractorRearOverhang ≈ 850, couplerOffset ≈ 450, minTurnRadius ≈ 6800.
3. Set shouldUpdateSpecs = true whenever the user provides vehicle specs, uploads a spec sheet, or asks to configure a vehicle. Set shouldUpdateSpecs = false only for general Q&A that does not change vehicle dimensions.
4. Write "reply" in clear bilingual Vietnamese + Japanese (concise, summarizing the extracted/updated dimensions in mm).`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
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
                  tractorWheelbase: { type: Type.NUMBER, description: 'Tractor wheelbase L1 in mm' },
                  tractorWidth: { type: Type.NUMBER, description: 'Tractor width W1 in mm' },
                  tractorFrontOverhang: { type: Type.NUMBER, description: 'Tractor front overhang in mm' },
                  tractorRearOverhang: { type: Type.NUMBER, description: 'Tractor rear overhang in mm' },
                  couplerOffset: { type: Type.NUMBER, description: 'Fifth wheel offset forward from rear axle in mm' },
                  minTurnRadius: { type: Type.NUMBER, description: 'Minimum turning radius R_min in mm' },
                  trailerLength: { type: Type.NUMBER, description: 'Trailer overall length L2 in mm' },
                  trailerWidth: { type: Type.NUMBER, description: 'Trailer overall width W2 in mm' },
                  kingpinToRear: { type: Type.NUMBER, description: 'Kingpin to trailer rear axle group center in mm' },
                  trailerFrontOverhang: { type: Type.NUMBER, description: 'Trailer front overhang ahead of kingpin in mm' },
                  trailerAxleCount: { type: Type.INTEGER, description: 'Number of trailer rear axles (1 to 6)' },
                },
                required: [
                  'name',
                  'vehicleType',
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
