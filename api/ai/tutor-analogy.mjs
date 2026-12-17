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
var SchemaType = {
  OBJECT: "OBJECT",
  STRING: "STRING",
  NUMBER: "NUMBER",
  BOOLEAN: "BOOLEAN",
  ARRAY: "ARRAY"
};
var customGenerateFn = null;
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
async function readJsonBody(req) {
  if (req.body !== void 0 && req.body !== null) {
    if (typeof req.body === "string") {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString("utf8").trim();
      return str ? JSON.parse(str) : {};
    }
    return req.body;
  }
  if (typeof req.on !== "function") {
    return {};
  }
  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    req.on?.("data", (chunk) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on?.("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on?.("error", (err) => {
      reject(err);
    });
  });
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}
async function callGeminiRest(params) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in the server environment.");
  }
  const normalizedContents = typeof params.contents === "string" ? [{ role: "user", parts: [{ text: params.contents }] }] : [{ role: "user", parts: params.contents.parts }];
  const sendRestRequest = async (includeThinkingConfig) => {
    const generationConfig = {};
    if (params.config?.responseMimeType) {
      generationConfig.responseMimeType = params.config.responseMimeType;
    }
    if (params.config?.responseSchema) {
      generationConfig.responseSchema = params.config.responseSchema;
    }
    if (includeThinkingConfig && params.config?.thinkingConfig) {
      generationConfig.thinkingConfig = params.config.thinkingConfig;
    }
    const body = {
      contents: normalizedContents
    };
    if (params.config?.systemInstruction) {
      body.systemInstruction = { parts: [{ text: params.config.systemInstruction }] };
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      params.model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "aistudio-build"
      },
      body: JSON.stringify(body),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(
        process.env.VERCEL ? params.model === PRIMARY_MODEL ? 14e3 : 25e3 : params.model === PRIMARY_MODEL ? 15e3 : 28e3
      ) : void 0
    });
    const rawText2 = await response.text();
    if (!response.ok) {
      const err = new Error(rawText2 || `Gemini HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return rawText2;
  };
  let rawText;
  try {
    rawText = await sendRestRequest(true);
  } catch (err) {
    const status = err?.status;
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (status === 400 && (msg.includes("thinking") || msg.includes("thinkinglevel"))) {
      rawText = await sendRestRequest(false);
    } else {
      throw err;
    }
  }
  const parsed = JSON.parse(rawText);
  const parts = parsed?.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
  return { text };
}
function generateWithActiveTransport(params) {
  if (!process.env.GEMINI_API_KEY) {
    return Promise.reject(new Error("GEMINI_API_KEY is not configured in the server environment."));
  }
  if (customGenerateFn) {
    return customGenerateFn(params);
  }
  return callGeminiRest(params);
}
var PRIMARY_MODEL = "gemini-4-hydrogen";
var FALLBACK_MODEL = "gemini-3.5-flash-lite";
var primaryCooldownUntil = 0;
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function parseGeminiError(err) {
  const rawMsg = err instanceof Error ? err.message : String(err || "");
  let code = 500;
  let innerMessage = rawMsg;
  const maybeStatus = err?.status ?? err?.code;
  if (typeof maybeStatus === "number" && maybeStatus >= 400) {
    code = maybeStatus;
  }
  try {
    const jsonStart = rawMsg.indexOf("{");
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMsg.slice(jsonStart));
      if (parsed?.error?.code) code = parsed.error.code;
      if (parsed?.error?.message) innerMessage = parsed.error.message;
    }
  } catch {
  }
  const lower = `${rawMsg} ${innerMessage}`.toLowerCase();
  if (code === 503 || lower.includes("unavailable") || lower.includes("high demand") || lower.includes("overloaded")) {
    return {
      code: 503,
      retryable: true,
      message: 'Server AI sedang mengalami lonjakan permintaan sementara (503). Sistem sudah mencoba ulang otomatis dengan model cadangan; tunggu beberapa detik lalu tekan "Coba Lagi".'
    };
  }
  if (code === 404 || lower.includes("is not found for api version") || lower.includes("not supported for generatecontent")) {
    return {
      code: 404,
      retryable: true,
      message: innerMessage || "Model AI tidak tersedia."
    };
  }
  if (code === 429 || lower.includes("resource_exhausted") || lower.includes("quota")) {
    return {
      code: 429,
      retryable: true,
      message: "Batas permintaan AI sementara tercapai (429). Tunggu sejenak sebelum mencoba lagi atau periksa kuota di Settings > Secrets."
    };
  }
  if (code === 403 || lower.includes("permission_denied") || lower.includes("api_key_invalid") || lower.includes("api key") || lower.includes("gemini_api_key")) {
    return {
      code: code === 403 ? 403 : 400,
      retryable: false,
      message: "Akses Gemini API ditolak atau kunci API belum dikonfigurasi/valid. Periksa GEMINI_API_KEY pada Environment Variables / Settings > Secrets."
    };
  }
  if (lower.includes("etimedout") || lower.includes("econnreset") || lower.includes("fetch failed") || lower.includes("timeout") || lower.includes("aborted")) {
    return {
      code: 504,
      retryable: true,
      message: 'Koneksi ke layanan AI terputus sementara. Silakan tekan "Coba Lagi".'
    };
  }
  return {
    code: code >= 400 && code < 600 ? code : 500,
    retryable: code >= 500,
    message: innerMessage || "Terjadi kendala saat memproses permintaan AI."
  };
}
async function runWithModelFallbackAndRetry(operation, preferredModel, deadlineMs = Date.now() + 45e3) {
  const now = Date.now();
  const primaryActive = now >= primaryCooldownUntil && preferredModel !== FALLBACK_MODEL;
  const plan = primaryActive ? [
    { model: PRIMARY_MODEL, waitBeforeMs: 0 },
    { model: FALLBACK_MODEL, waitBeforeMs: 0 },
    { model: FALLBACK_MODEL, waitBeforeMs: 700 },
    { model: FALLBACK_MODEL, waitBeforeMs: 1400 }
  ] : [
    { model: FALLBACK_MODEL, waitBeforeMs: 0 },
    { model: FALLBACK_MODEL, waitBeforeMs: 700 },
    { model: FALLBACK_MODEL, waitBeforeMs: 1400 },
    { model: PRIMARY_MODEL, waitBeforeMs: 700 }
  ];
  const exhaustedModels = /* @__PURE__ */ new Set();
  let lastErr;
  let lastWasImmediateSkip = false;
  let timeoutRetries = 0;
  let fallback429Retries = 0;
  for (const step of plan) {
    if (exhaustedModels.has(step.model)) {
      continue;
    }
    if (Date.now() >= deadlineMs && lastErr) {
      break;
    }
    if (step.waitBeforeMs > 0 && !lastWasImmediateSkip) {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 200 && lastErr) break;
      const jitter = Math.round(step.waitBeforeMs * (0.8 + Math.random() * 0.4));
      await sleep(Math.min(jitter, Math.max(0, remaining - 200)));
    }
    lastWasImmediateSkip = false;
    try {
      const result = await operation(step.model);
      return { result, modelUsed: step.model };
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      if (parsed.code === 404) {
        exhaustedModels.add(step.model);
        lastWasImmediateSkip = true;
        if (step.model === PRIMARY_MODEL) primaryCooldownUntil = Date.now() + 3e5;
      } else if (parsed.code === 429) {
        if (step.model === PRIMARY_MODEL) {
          primaryCooldownUntil = Date.now() + 3e5;
          exhaustedModels.add(PRIMARY_MODEL);
          lastWasImmediateSkip = true;
        } else {
          fallback429Retries += 1;
          if (fallback429Retries >= 2) {
            break;
          }
          await sleep(Math.min(1800, Math.max(0, deadlineMs - Date.now() - 500)));
          lastWasImmediateSkip = true;
        }
      } else if (parsed.code === 504) {
        timeoutRetries += 1;
        if (step.model === PRIMARY_MODEL) {
          primaryCooldownUntil = Date.now() + 18e4;
          exhaustedModels.add(PRIMARY_MODEL);
          lastWasImmediateSkip = true;
        } else if (timeoutRetries >= 2) {
          break;
        }
      } else if (step.model === PRIMARY_MODEL && parsed.retryable) {
        primaryCooldownUntil = Date.now() + 24e4;
        lastWasImmediateSkip = true;
      }
      if (!parsed.retryable) {
        throw err;
      }
      console.warn(`Gemini transient failure on ${step.model} (code ${parsed.code}), switching/retrying...`);
    }
  }
  throw lastErr;
}
var RECOGNIZE_CACHE_TTL_MS = 20 * 6e4;
async function handleAiTutorAnalogy(req, res) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  try {
    const { modelSummary, solverContext } = await readJsonBody(req);
    const { result: response } = await runWithModelFallbackAndRetry(
      (modelName) => generateWithActiveTransport({
        model: modelName,
        contents: `Buat analogi visual dunia nyata dan penjelasan konseptual terstruktur untuk persoalan struktur berikut agar mahasiswa teknik sipil langsung memahami mekanisme gaya, reaksi, geser, momen lentur, dan deformasi:

Model:
${modelSummary}

Hasil Solver:
${solverContext}`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: SchemaType.OBJECT,
            properties: {
              analogyTitle: { type: SchemaType.STRING },
              realWorldExample: { type: SchemaType.STRING },
              whyReactionsOccur: { type: SchemaType.STRING },
              whyShearChanges: { type: SchemaType.STRING },
              whyMomentPeaks: { type: SchemaType.STRING },
              loadShearMomentRelation: { type: SchemaType.STRING }
            },
            required: [
              "analogyTitle",
              "realWorldExample",
              "whyReactionsOccur",
              "whyShearChanges",
              "whyMomentPeaks",
              "loadShearMomentRelation"
            ]
          }
        }
      })
    );
    sendJson(res, 200, JSON.parse((response.text ?? "{}").trim()));
  } catch (err) {
    console.error("AI tutor analogy error:", err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable
    });
  }
}

export default async function handler(req, res) {
  try {
    await handleAiTutorAnalogy(req, res);
  } catch (err) {
    console.error('Unhandled API error in api/ai/tutor-analogy.mjs:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    try {
      sendJson(res, 500, { error: msg });
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: msg }));
    }
  }
}
