import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  getConfiguredGeminiKeys,
  handleAiAnswerTasks,
  handleAiChat,
  handleAiPhotoCorrect,
  handleAiRecognize,
  handleAiTutorAnalogy,
  handleHealth,
  setGeminiTransport,
} from './server/aiHandlers.ts';

dotenv.config();

setGeminiTransport(async ({ model, apiKey: overrideKey, contents, config }) => {
  const apiKey = overrideKey || getConfiguredGeminiKeys()[0];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  const timeoutMs = model === 'gemini-4-hydrogen' ? 16_000 : 28_000;
  const response = await Promise.race([
    ai.models.generateContent({
      model,
      contents,
      config: config
        ? {
            systemInstruction: config.systemInstruction,
            responseMimeType: config.responseMimeType,
            responseSchema: config.responseSchema as Record<string, Type> | undefined,
            thinkingConfig: config.thinkingConfig?.thinkingLevel
              ? {
                  thinkingLevel:
                    ThinkingLevel[config.thinkingConfig.thinkingLevel as keyof typeof ThinkingLevel] ||
                    ThinkingLevel.LOW,
                }
              : undefined,
          }
        : undefined,
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Gemini request timeout after ${timeoutMs}ms`)), timeoutMs)
    ),
  ]);
  return { text: response.text };
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '25mb' }));

// Graceful JSON parse error response (avoid leaking stack traces)
app.use((err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
    const status = err.type === 'entity.too.large' ? 413 : 400;
    res.status(status).json({
      error:
        status === 413
          ? 'Ukuran data unggahan terlalu besar. Perkecil resolusi gambar lalu coba lagi.'
          : 'Format data permintaan JSON tidak valid.',
    });
    return;
  }
  next(err);
});

// Lightweight per-IP rate limiter for AI endpoints (generous burst for real users)
const aiRateMap = new Map<string, { count: number; resetAt: number }>();
const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_MAX = 40;

function aiRateLimiter(req: express.Request, res: express.Response, next: express.NextFunction) {
  const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  const now = Date.now();
  const entry = aiRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    aiRateMap.set(ip, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
    if (aiRateMap.size > 500) {
      for (const [k, v] of aiRateMap) {
        if (now > v.resetAt) aiRateMap.delete(k);
      }
    }
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > AI_RATE_MAX) {
    res.status(429).json({
      error: 'Terlalu banyak permintaan AI dalam 1 menit. Tunggu sebentar lalu coba lagi.',
    });
    return;
  }
  next();
}

app.get('/api/health', (req, res) => {
  handleHealth(req, res);
});

app.post('/api/ai/recognize', aiRateLimiter, async (req, res) => {
  await handleAiRecognize(req, res);
});

app.post('/api/ai/chat', aiRateLimiter, async (req, res) => {
  await handleAiChat(req, res);
});

app.post('/api/ai/tutor-analogy', aiRateLimiter, async (req, res) => {
  await handleAiTutorAnalogy(req, res);
});

app.post('/api/ai/correct', aiRateLimiter, async (req, res) => {
  await handleAiPhotoCorrect(req, res);
});

app.post('/api/ai/answer-tasks', aiRateLimiter, async (req, res) => {
  await handleAiAnswerTasks(req, res);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SURYASTRUCT AI server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
