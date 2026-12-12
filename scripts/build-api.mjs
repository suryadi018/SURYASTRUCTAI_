import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

const endpoints = [
  { exportName: 'handleHealth', outFile: 'api/health.js' },
  { exportName: 'handleAiRecognize', outFile: 'api/ai/recognize.js' },
  { exportName: 'handleAiChat', outFile: 'api/ai/chat.js' },
  { exportName: 'handleAiTutorAnalogy', outFile: 'api/ai/tutor-analogy.js' },
];

for (const ep of endpoints) {
  const outPath = path.resolve(rootDir, ep.outFile);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  await build({
    stdin: {
      contents: `
import { ${ep.exportName}, sendJson } from './server/aiHandlers.ts';

async function handler(req, res) {
  try {
    await ${ep.exportName}(req, res);
  } catch (err) {
    console.error('Unhandled API error in ${ep.outFile}:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    try {
      sendJson(res, 500, { error: msg });
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: msg }));
    }
  }
}

module.exports = handler;
`,
      resolveDir: rootDir,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    packages: 'external',
    minify: false,
    outfile: outPath,
  });
}

console.log(`Bundled ${endpoints.length} zero-dep CommonJS API endpoints into api/*.js`);
