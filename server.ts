import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  handleAiChat,
  handleAiRecognize,
  handleAiTutorAnalogy,
  handleHealth,
} from './server/aiHandlers.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (req, res) => {
  handleHealth(req, res);
});

app.post('/api/ai/recognize', async (req, res) => {
  await handleAiRecognize(req, res);
});

app.post('/api/ai/chat', async (req, res) => {
  await handleAiChat(req, res);
});

app.post('/api/ai/tutor-analogy', async (req, res) => {
  await handleAiTutorAnalogy(req, res);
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
