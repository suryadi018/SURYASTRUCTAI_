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
function getConfiguredGeminiKeys() {
  const candidates = [];
  const pushKey = (raw) => {
    const trimmed = (raw || "").trim();
    if (!trimmed || trimmed === "MY_GEMINI_API_KEY") return;
    if (!candidates.includes(trimmed)) candidates.push(trimmed);
  };
  if (process.env.GEMINI_API_KEYS) {
    for (const part of process.env.GEMINI_API_KEYS.split(/[\s,;]+/)) {
      pushKey(part);
    }
  }
  pushKey(process.env.GEMINI_API_KEY);
  for (let i = 2; i <= 10; i += 1) {
    pushKey(process.env[`GEMINI_API_KEY_${i}`]);
  }
  return candidates;
}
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
  const apiKey = params.apiKey || getConfiguredGeminiKeys()[0];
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
        process.env.VERCEL ? params.model === PRIMARY_MODEL ? 14e3 : 2e4 : params.model === PRIMARY_MODEL ? 16e3 : 24e3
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
  const keys = getConfiguredGeminiKeys();
  if (keys.length === 0 && !customGenerateFn) {
    return Promise.reject(new Error("GEMINI_API_KEY is not configured in the server environment."));
  }
  if (customGenerateFn) {
    return customGenerateFn({
      ...params,
      apiKey: params.apiKey || keys[0]
    });
  }
  return callGeminiRest(params);
}
var PRIMARY_MODEL = "gemini-4-hydrogen";
var FALLBACK_MODEL = "gemini-3.5-flash-lite";
var primaryCooldownUntil = 0;
var keyCooldownUntil = /* @__PURE__ */ new Map();
var keyRotationCursor = 0;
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
function pickOrderedKeys() {
  const keys = getConfiguredGeminiKeys();
  if (keys.length <= 1) return keys;
  const startIdx = keyRotationCursor % keys.length;
  keyRotationCursor = (keyRotationCursor + 1) % keys.length;
  const rotated = [...keys.slice(startIdx), ...keys.slice(0, startIdx)];
  const now = Date.now();
  const healthy = rotated.filter((k) => now >= (keyCooldownUntil.get(k) ?? 0));
  const cooled = rotated.filter((k) => now < (keyCooldownUntil.get(k) ?? 0));
  return [...healthy, ...cooled];
}
async function runWithModelFallbackAndRetry(operation, preferredModel, deadlineMs = Date.now() + 45e3) {
  const now = Date.now();
  const primaryActive = now >= primaryCooldownUntil && preferredModel !== FALLBACK_MODEL;
  const orderedKeys = pickOrderedKeys();
  const keyPool = orderedKeys.length > 0 ? orderedKeys : [void 0];
  const baseModels = primaryActive ? [PRIMARY_MODEL, FALLBACK_MODEL] : [FALLBACK_MODEL, PRIMARY_MODEL];
  const attempts = [];
  for (const model of baseModels) {
    for (const apiKey of keyPool) {
      attempts.push({ model, apiKey, waitBeforeMs: 0 });
    }
  }
  attempts.push({ model: FALLBACK_MODEL, apiKey: keyPool[0], waitBeforeMs: 900 });
  const exhaustedModels = /* @__PURE__ */ new Set();
  const exhaustedKeyModels = /* @__PURE__ */ new Set();
  let lastErr;
  let lastWasImmediateSkip = false;
  let timeoutRetries = 0;
  for (const step of attempts) {
    const kmKey = `${step.model}::${step.apiKey || "default"}`;
    if (exhaustedModels.has(step.model)) continue;
    if (step.waitBeforeMs === 0 && exhaustedKeyModels.has(kmKey)) continue;
    if (Date.now() >= deadlineMs && lastErr) break;
    if (step.waitBeforeMs > 0 && !lastWasImmediateSkip) {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 200 && lastErr) break;
      const jitter = Math.round(step.waitBeforeMs * (0.8 + Math.random() * 0.4));
      await sleep(Math.min(jitter, Math.max(0, remaining - 200)));
    }
    lastWasImmediateSkip = false;
    try {
      const result = await operation(step.model, step.apiKey);
      return { result, modelUsed: step.model };
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      if (parsed.code === 404) {
        exhaustedModels.add(step.model);
        lastWasImmediateSkip = true;
        if (step.model === PRIMARY_MODEL) primaryCooldownUntil = Date.now() + 3e5;
      } else if (parsed.code === 429) {
        exhaustedKeyModels.add(kmKey);
        if (step.apiKey) {
          keyCooldownUntil.set(step.apiKey, Date.now() + 65e3);
        }
        if (step.model === PRIMARY_MODEL && keyPool.length <= 1) {
          primaryCooldownUntil = Date.now() + 18e4;
          exhaustedModels.add(PRIMARY_MODEL);
        }
        lastWasImmediateSkip = true;
      } else if (parsed.code === 403 || parsed.code === 400) {
        exhaustedKeyModels.add(kmKey);
        if (step.apiKey && parsed.code === 403) {
          keyCooldownUntil.set(step.apiKey, Date.now() + 3e5);
        }
        const hasAnotherKey = keyPool.some((k) => k !== step.apiKey && !exhaustedKeyModels.has(`${step.model}::${k || "default"}`));
        if (!parsed.retryable && !hasAnotherKey) {
          throw err;
        }
        lastWasImmediateSkip = true;
      } else if (parsed.code === 504) {
        timeoutRetries += 1;
        if (step.model === PRIMARY_MODEL) {
          primaryCooldownUntil = Date.now() + 12e4;
          exhaustedModels.add(PRIMARY_MODEL);
          lastWasImmediateSkip = true;
        } else if (timeoutRetries >= 2) {
          break;
        }
      } else if (step.model === PRIMARY_MODEL && parsed.retryable) {
        primaryCooldownUntil = Date.now() + 18e4;
        lastWasImmediateSkip = true;
      }
      console.warn(`Gemini attempt failed on ${step.model} (code ${parsed.code}), rotating key/model...`);
    }
  }
  throw lastErr;
}
var RECOGNIZE_CACHE_TTL_MS = 20 * 6e4;
var recognitionSchema = {
  type: SchemaType.OBJECT,
  properties: {
    isReadable: { type: SchemaType.BOOLEAN },
    clarificationNeeded: { type: SchemaType.STRING },
    title: { type: SchemaType.STRING },
    structureType: { type: SchemaType.STRING },
    materialName: { type: SchemaType.STRING },
    extractedProblemText: { type: SchemaType.STRING },
    assumptions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    requestedTasks: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          number: { type: SchemaType.STRING },
          question: { type: SchemaType.STRING },
          weightPercent: { type: SchemaType.NUMBER },
          category: { type: SchemaType.STRING },
          targetNodes: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
          targetMembers: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
          profileMentions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } }
        },
        required: ["number", "question"]
      }
    },
    materialNotes: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    extraNotes: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    loadCombinationFormula: { type: SchemaType.STRING },
    nodes: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          label: { type: SchemaType.STRING },
          x: { type: SchemaType.NUMBER },
          y: { type: SchemaType.NUMBER },
          support: { type: SchemaType.STRING }
        },
        required: ["id", "label", "x", "y", "support"]
      }
    },
    members: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          label: { type: SchemaType.STRING },
          startNodeId: { type: SchemaType.STRING },
          endNodeId: { type: SchemaType.STRING },
          E: { type: SchemaType.NUMBER },
          A: { type: SchemaType.NUMBER },
          I: { type: SchemaType.NUMBER },
          h: { type: SchemaType.NUMBER },
          memberType: { type: SchemaType.STRING }
        },
        required: ["id", "label", "startNodeId", "endNodeId", "memberType"]
      }
    },
    pointLoads: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          memberId: { type: SchemaType.STRING },
          positionRatio: { type: SchemaType.NUMBER },
          magnitude: { type: SchemaType.NUMBER },
          angleDeg: { type: SchemaType.NUMBER },
          direction: { type: SchemaType.STRING },
          label: { type: SchemaType.STRING }
        },
        required: ["id", "memberId", "positionRatio", "magnitude", "angleDeg", "direction"]
      }
    },
    distributedLoads: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          memberId: { type: SchemaType.STRING },
          startRatio: { type: SchemaType.NUMBER },
          endRatio: { type: SchemaType.NUMBER },
          startMag: { type: SchemaType.NUMBER },
          endMag: { type: SchemaType.NUMBER },
          direction: { type: SchemaType.STRING },
          label: { type: SchemaType.STRING }
        },
        required: ["id", "memberId", "startRatio", "endRatio", "startMag", "endMag", "direction"]
      }
    },
    momentLoads: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          memberId: { type: SchemaType.STRING },
          positionRatio: { type: SchemaType.NUMBER },
          magnitude: { type: SchemaType.NUMBER },
          label: { type: SchemaType.STRING }
        },
        required: ["id", "memberId", "positionRatio", "magnitude"]
      }
    },
    nodalLoads: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING },
          nodeId: { type: SchemaType.STRING },
          fx: { type: SchemaType.NUMBER },
          fy: { type: SchemaType.NUMBER },
          mz: { type: SchemaType.NUMBER },
          label: { type: SchemaType.STRING }
        },
        required: ["id", "nodeId", "fx", "fy", "mz"]
      }
    }
  },
  required: [
    "isReadable",
    "title",
    "structureType",
    "extractedProblemText",
    "nodes",
    "members",
    "pointLoads",
    "distributedLoads",
    "momentLoads",
    "nodalLoads"
  ]
};
async function handleAiAnswerTasks(req, res) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  try {
    const {
      modelTitle,
      materialNotes,
      extraNotes,
      loadCombinationFormula,
      solverDigest,
      deterministicAnswers
    } = await readJsonBody(req);
    if (!Array.isArray(deterministicAnswers) || deterministicAnswers.length === 0) {
      sendJson(res, 400, { error: "Daftar pertanyaan soal belum tersedia untuk dijawab." });
      return;
    }
    if (deterministicAnswers.length > 20) {
      sendJson(res, 400, { error: "Jumlah pertanyaan maksimal 20 item per permintaan." });
      return;
    }
    const answerSchema = {
      type: SchemaType.OBJECT,
      properties: {
        answers: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: {
              taskId: { type: SchemaType.STRING },
              number: { type: SchemaType.STRING },
              summaryAnswer: { type: SchemaType.STRING },
              calculationSteps: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
              assumptions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } }
            },
            required: ["taskId", "number", "summaryAnswer", "calculationSteps"]
          }
        }
      },
      required: ["answers"]
    };
    const prompt = `Anda adalah Guru Besar Teknik Sipil & Analisis Struktur (SURYASTRUCT AI).
Tugas Anda: tulis jawaban akademik yang lengkap, jelas, sistematis, dan siap dimasukkan ke laporan kuliah (bahasa Indonesia baku) untuk SETIAP pertanyaan soal di bawah ini.

ATURAN AKURASI MUTLAK:
1. GUNAKAN HANYA ANGKA hasil solver komputasi & kalkulator deterministik di bawah ini. DILARANG KERAS mengarang angka baru yang bertentangan dengan hasil solver!
2. Untuk setiap nomor soal:
   - "summaryAnswer": Jawaban langsung & kesimpulan inti (1\u20132 kalimat padat dengan angka eksak & status aman/tidak).
   - "calculationSteps": 3\u20136 langkah penyelesaian matematis yang runtut, jelas, dan mudah diikuti mahasiswa (cantumkan rumus, substitusi angka dari solver, dan interpretasi fisik).
   - "assumptions": 1\u20133 asumsi teknik relevan (contoh: K=1,0, E=200 GPa BJ-37, profil WF yang dipakai, SNI 1726 untuk P-\u0394).
3. Pastikan setiap item "taskId" dan "number" dikembalikan persis sama dengan input.

JUDUL SOAL: ${String(modelTitle || "Analisis Struktur").slice(0, 200)}
${Array.isArray(materialNotes) && materialNotes.length > 0 ? `DATA MATERIAL:
- ${materialNotes.slice(0, 10).join("\n- ")}
` : ""}${Array.isArray(extraNotes) && extraNotes.length > 0 ? `KETERANGAN TAMBAHAN:
- ${extraNotes.slice(0, 10).join("\n- ")}
` : ""}${loadCombinationFormula ? `KOMBINASI BEBAN: ${String(loadCombinationFormula).slice(0, 120)}
` : ""}
RINGKASAN HASIL SOLVER FEM (SUMBER KEBENARAN):
${String(solverDigest || "").slice(0, 8e3)}

DAFTAR PERTANYAAN & HASIL DETERMINISTIK:
${JSON.stringify(deterministicAnswers)}`;
    const { result: response, modelUsed } = await runWithModelFallbackAndRetry(
      (modelName, apiKey) => generateWithActiveTransport({
        model: modelName,
        apiKey,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: "LOW" },
          responseMimeType: "application/json",
          responseSchema: answerSchema
        }
      })
    );
    const parsed = JSON.parse((response.text ?? "{}").trim());
    sendJson(res, 200, {
      answers: Array.isArray(parsed.answers) ? parsed.answers : [],
      modelUsed
    });
  } catch (err) {
    console.error("AI answer tasks error:", err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable
    });
  }
}

export default async function handler(req, res) {
  try {
    await handleAiAnswerTasks(req, res);
  } catch (err) {
    console.error('Unhandled API error in api/ai/answer-tasks.mjs:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    try {
      sendJson(res, 500, { error: msg });
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: msg }));
    }
  }
}
