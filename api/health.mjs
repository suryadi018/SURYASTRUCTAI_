// src/utils/wireframePng.ts
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

// server/aiHandlers.ts
function sendJson(res, statusCode, payload) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    const target = res.status(statusCode);
    if (target && typeof target.json === "function") {
      target.json(payload);
      return;
    }
    res.json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader?.("Content-Type", "application/json; charset=utf-8");
  res.end?.(JSON.stringify(payload));
}
var RECOGNIZE_CACHE_TTL_MS = 20 * 6e4;
function handleHealth(_req, res) {
  sendJson(res, 200, { ok: true, hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
}

export default async function handler(req, res) {
  try {
    await handleHealth(req, res);
  } catch (err) {
    console.error('Unhandled API error in api/health.mjs:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    try {
      sendJson(res, 500, { error: msg });
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: msg }));
    }
  }
}
