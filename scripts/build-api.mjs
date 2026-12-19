import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

const endpoints = [
  { exportName: 'handleHealth', outFile: 'api/health.mjs' },
  { exportName: 'handleAiRecognize', outFile: 'api/ai/recognize.mjs' },
  { exportName: 'handleAiPhotoCorrect', outFile: 'api/ai/correct.mjs' },
  { exportName: 'handleAiAnswerTasks', outFile: 'api/ai/answer-tasks.mjs' },
  { exportName: 'handleAiChat', outFile: 'api/ai/chat.mjs' },
  { exportName: 'handleAiTutorAnalogy', outFile: 'api/ai/tutor-analogy.mjs' },
];

for (const ep of endpoints) {
  const outPath = path.resolve(rootDir, ep.outFile);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const result = await build({
    stdin: {
      contents: `import { ${ep.exportName}, sendJson } from './server/aiHandlers.ts';\nexport { ${ep.exportName} as _fn, sendJson as _sendJson };`,
      resolveDir: rootDir,
      loader: 'ts',
    },
    bundle: true,
    treeShaking: true,
    platform: 'node',
    target: 'node18',
    format: 'esm',
    packages: 'external',
    minify: false,
    write: false,
  });

  const bundledCode = result.outputFiles[0].text.replace(
    /export\s*\{[\s\S]*?\};?\s*$/,
    ''
  );

  const finalCode = `${bundledCode}
export default async function handler(req, res) {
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
`;

  fs.writeFileSync(outPath, finalCode, 'utf8');
}

console.log(`Bundled ${endpoints.length} zero-dep pure ESM API endpoints into api/*.mjs`);
