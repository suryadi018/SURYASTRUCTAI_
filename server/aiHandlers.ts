import { solveStructure } from '../src/engine/solver.ts';
import {
  angleDegFromDirection,
  getDistributedArrowVector,
  resolvePointLoadVector,
} from '../src/engine/loadVectors.ts';
import { renderWireframePngBase64 } from '../src/utils/wireframePng.ts';
import type {
  DistributedLoad,
  PointLoad,
  StructuralLoad,
  StructuralMember,
  StructuralModel,
  StructuralNode,
  StructureType,
  SupportType,
} from '../src/engine/types.ts';

const SchemaType = {
  OBJECT: 'OBJECT',
  STRING: 'STRING',
  NUMBER: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
  ARRAY: 'ARRAY',
} as const;

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface GeminiGenerateParams {
  model: string;
  contents: string | { parts: GeminiPart[] };
  config?: {
    systemInstruction?: string;
    thinkingConfig?: { thinkingLevel?: string };
    responseMimeType?: string;
    responseSchema?: unknown;
  };
}

export type GeminiGenerateFn = (params: GeminiGenerateParams) => Promise<{ text?: string }>;

let customGenerateFn: GeminiGenerateFn | null = null;

export function setGeminiTransport(fn: GeminiGenerateFn | null): void {
  customGenerateFn = fn;
}

export interface ApiRequest {
  method?: string;
  body?: unknown;
  on?: (event: string, listener: (chunk: Buffer | string) => void) => void;
}

export interface ApiResponse {
  statusCode?: number;
  status?: (code: number) => ApiResponse | void;
  json?: (body: unknown) => void;
  setHeader?: (name: string, value: string) => void;
  end?: (chunk?: string) => void;
}

export function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const target = res.status(statusCode);
    if (target && typeof target.json === 'function') {
      target.json(payload);
      return;
    }
    res.json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
  res.end?.(JSON.stringify(payload));
}

export async function readJsonBody<T = Record<string, unknown>>(req: ApiRequest): Promise<T> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return (req.body.trim() ? JSON.parse(req.body) : {}) as T;
    }
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString('utf8').trim();
      return (str ? JSON.parse(str) : {}) as T;
    }
    return req.body as T;
  }

  if (typeof req.on !== 'function') {
    return {} as T;
  }

  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on?.('data', (chunk) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on?.('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on?.('error', (err) => {
      reject(err);
    });
  });

  if (!raw.trim()) return {} as T;
  return JSON.parse(raw) as T;
}

async function callGeminiRest(params: GeminiGenerateParams): Promise<{ text: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  const normalizedContents =
    typeof params.contents === 'string'
      ? [{ role: 'user', parts: [{ text: params.contents }] }]
      : [{ role: 'user', parts: params.contents.parts }];

  const sendRestRequest = async (includeThinkingConfig: boolean): Promise<string> => {
    const generationConfig: Record<string, unknown> = {};
    if (params.config?.responseMimeType) {
      generationConfig.responseMimeType = params.config.responseMimeType;
    }
    if (params.config?.responseSchema) {
      generationConfig.responseSchema = params.config.responseSchema;
    }
    if (includeThinkingConfig && params.config?.thinkingConfig) {
      generationConfig.thinkingConfig = params.config.thinkingConfig;
    }

    const body: Record<string, unknown> = {
      contents: normalizedContents,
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
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(body),
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(45_000)
        : undefined,
    });

    const rawText = await response.text();
    if (!response.ok) {
      const err = new Error(rawText || `Gemini HTTP ${response.status}`) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }
    return rawText;
  };

  let rawText: string;
  try {
    rawText = await sendRestRequest(true);
  } catch (err) {
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (status === 400 && (msg.includes('thinking') || msg.includes('thinkinglevel'))) {
      rawText = await sendRestRequest(false);
    } else {
      throw err;
    }
  }

  const parsed = JSON.parse(rawText) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  };
  const parts = parsed?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  return { text };
}

function generateWithActiveTransport(params: GeminiGenerateParams): Promise<{ text?: string }> {
  if (!process.env.GEMINI_API_KEY) {
    return Promise.reject(new Error('GEMINI_API_KEY is not configured in the server environment.'));
  }
  if (customGenerateFn) {
    return customGenerateFn(params);
  }
  return callGeminiRest(params);
}

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
let primaryCooldownUntil = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseGeminiError(err: unknown): { code: number; message: string; retryable: boolean } {
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  let code = 500;
  let innerMessage = rawMsg;

  const maybeStatus =
    (err as { status?: number; code?: number })?.status ??
    (err as { status?: number; code?: number })?.code;
  if (typeof maybeStatus === 'number' && maybeStatus >= 400) {
    code = maybeStatus;
  }

  try {
    const jsonStart = rawMsg.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMsg.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error?.code) code = parsed.error.code;
      if (parsed?.error?.message) innerMessage = parsed.error.message;
    }
  } catch {
    // Keep rawMsg if not JSON-wrapped
  }

  const lower = `${rawMsg} ${innerMessage}`.toLowerCase();
  if (
    code === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      code: 503,
      retryable: true,
      message:
        'Server AI sedang mengalami lonjakan permintaan sementara (503). Sistem sudah mencoba ulang otomatis dengan model cadangan; tunggu beberapa detik lalu tekan "Coba Lagi".',
    };
  }
  if (code === 404 || lower.includes('is not found for api version') || lower.includes('not supported for generatecontent')) {
    return {
      code: 404,
      retryable: true,
      message: innerMessage || 'Model AI tidak tersedia.',
    };
  }
  if (code === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      code: 429,
      retryable: true,
      message:
        'Batas permintaan AI sementara tercapai (429). Tunggu sejenak sebelum mencoba lagi atau periksa kuota di Settings > Secrets.',
    };
  }
  if (
    code === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key') ||
    lower.includes('gemini_api_key')
  ) {
    return {
      code: code === 403 ? 403 : 400,
      retryable: false,
      message:
        'Akses Gemini API ditolak atau kunci API belum dikonfigurasi/valid. Periksa GEMINI_API_KEY pada Environment Variables / Settings > Secrets.',
    };
  }
  if (
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return {
      code: 504,
      retryable: true,
      message: 'Koneksi ke layanan AI terputus sementara. Silakan tekan "Coba Lagi".',
    };
  }

  return {
    code: code >= 400 && code < 600 ? code : 500,
    retryable: code >= 500,
    message: innerMessage || 'Terjadi kendala saat memproses permintaan AI.',
  };
}

async function runWithModelFallbackAndRetry<T>(
  operation: (modelName: string) => Promise<T>,
  preferredModel?: string
): Promise<{ result: T; modelUsed: string }> {
  const now = Date.now();
  const primaryActive = now >= primaryCooldownUntil && preferredModel !== FALLBACK_MODEL;

  const plan: Array<{ model: string; waitBeforeMs: number }> = primaryActive
    ? [
        { model: PRIMARY_MODEL, waitBeforeMs: 0 },
        { model: PRIMARY_MODEL, waitBeforeMs: 500 },
        { model: FALLBACK_MODEL, waitBeforeMs: 200 },
        { model: FALLBACK_MODEL, waitBeforeMs: 1200 },
      ]
    : [
        { model: FALLBACK_MODEL, waitBeforeMs: 0 },
        { model: FALLBACK_MODEL, waitBeforeMs: 800 },
        { model: FALLBACK_MODEL, waitBeforeMs: 2000 },
      ];

  const exhaustedModels = new Set<string>();
  let lastErr: unknown;
  let lastWasImmediateSkip = false;

  for (const step of plan) {
    if (exhaustedModels.has(step.model)) {
      continue;
    }
    if (step.waitBeforeMs > 0 && !lastWasImmediateSkip) {
      await sleep(step.waitBeforeMs);
    }
    lastWasImmediateSkip = false;
    try {
      const result = await operation(step.model);
      return { result, modelUsed: step.model };
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      if (parsed.code === 404 || parsed.code === 429) {
        exhaustedModels.add(step.model);
        lastWasImmediateSkip = true;
        if (step.model === PRIMARY_MODEL) primaryCooldownUntil = Date.now() + 60_000;
      } else if (step.model === PRIMARY_MODEL && parsed.retryable) {
        primaryCooldownUntil = Date.now() + 30_000;
      }
      if (!parsed.retryable) {
        throw err;
      }
      console.warn(`Gemini transient failure on ${step.model} (code ${parsed.code}), switching/retrying...`);
    }
  }
  throw lastErr;
}

export function handleHealth(_req: ApiRequest, res: ApiResponse): void {
  sendJson(res, 200, { ok: true, hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
}

export async function handleAiRecognize(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const reqStartMs = Date.now();
  const isVercelServerless = Boolean(process.env.VERCEL);

  try {
    const { imageBase64, mimeType, problemText } = await readJsonBody<{
      imageBase64?: string;
      mimeType?: string;
      problemText?: string;
    }>(req);

    if (!imageBase64 && (!problemText || !problemText.trim())) {
      sendJson(res, 400, { error: 'Unggah gambar/PDF soal atau isi deskripsi soal terlebih dahulu.' });
      return;
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (imageBase64 && mimeType) {
      const cleanedBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      parts.push({
        inlineData: {
          mimeType,
          data: cleanedBase64,
        },
      });
    }

    const hasImage = Boolean(imageBase64 && mimeType);
    const instruction = `You are a Senior Structural Engineer and Computational Mechanics OCR Specialist.
Analyze the provided structural engineering problem (${hasImage ? 'image/PDF uploaded by user' : 'text description'}) and extract the exact digital structural model AUTOMATICALLY.
CRITICAL RULES:
1. NEVER invent or fabricate dimensions, loads, or supports that are not clearly visible or stated.
2. If the image is blurry, unreadable, or missing key numerical values (such as span length L or load magnitude P/q), set "isReadable" to false (or set "clarificationNeeded" explaining exactly which numbers are missing or ambiguous) while extracting whatever IS readable.
3. AUTOMATIC PROBLEM DESCRIPTION ("extractedProblemText"):
   - Write a complete, natural, fluent Indonesian civil engineering problem statement describing EVERYTHING visible in the photo/problem: structure type, node labels (A, B, C, ...), member lengths/coordinates in meters, support type at every support node (sendi/pin, rol/roller, jepit/fixed), and every load (terpusat P in kN, merata/segitiga/trapesium q in kN/m, momen M in kNm, gaya simpul Fx/Fy) along with its exact position/span.
4. AUTOMATIC CLASSIFICATION: You MUST automatically determine both "title" and "structureType" directly from the problem — the user does NOT select them manually.
   - "title": Write a concise, informative Indonesian engineering title summarizing the structure, supports, span, and loads.
   - "structureType": Choose strictly ONE of: "beam", "cantilever", "overhang", "continuous_beam", "frame", "truss".
5. DIMENSION NOTATION "N@Lm" (CRITICAL!):
   - Engineering drawings often write repeated bay spacing as "2@2m", "3@2m", "7@2m" meaning COUNT × SPACING (2×2m = 4m, 3×2m = 6m, 7×2m = 14m).
   - Due to font scaling/anti-aliasing, "@" frequently looks like "0" (e.g., "202 m" = 2@2m = 4 m total; "302 m" = 3@2m = 6 m total; "702 m" = 7@2m = 14 m total).
   - ALWAYS cross-check vertical heights against horizontal widths (e.g. 4m, 3m, 2m, 1m). A truss 8m wide NEVER has 202m, 302m, or 702m height! Convert all bay stacks into exact meter coordinates starting from y=0 at the bottom supports.
   - Trace vertical extension lines of bottom horizontal dimension chains strictly left-to-right, distinguishing column faces from centered support axes (e.g., if a dimension line ends on a support's centerline beneath a symmetric V-leg, center that upper tower ±half-width symmetrically around that support's X coordinate: e.g. 4m + 3m = 7m support centerline with 1m half-width -> chords at x=6 and x=8) so X-coordinates match the drawing's exact geometry.
6. UNIQUE NODE IDS & COMPLETE JOINT COVERAGE (CRITICAL FOR MULTI-JOINT TRUSSES):
   - Extract EVERY SINGLE geometric joint in the ENTIRE drawing (all supports at y=0, every intermediate floor/bay joint, all top chord joints, across ALL towers/bays — left, middle, and right).
   - Every distinct geometric joint MUST have a STRICTLY UNIQUE "id" (e.g., "nA", "nB", "nH1", "nH2" or "n1", "n2", ...) and a SHORT concise "label" (1–3 characters like "A", "B", "H1", "H2", "T1", "T2" — NEVER long "_left"/"_right" suffixes!).
   - If two separate joints share the same printed letter (e.g. "H" or "T"), NEVER reuse the same "id"! Give distinct IDs ("nH1", "nH2") and short distinct labels ("H1", "H2").
   - Convert all coordinates to meters (m) from bottom-left origin (0,0), and all loads to kN or kN/m.
7. COMPLETE MEMBER CONNECTIVITY (DO NOT STOP EARLY OR EXTRACT ONLY QUESTION SUBSET!):
   - CRITICAL WARNING: Exam/textbook text often asks to solve a small subset of bars (e.g. "Hitung gaya dalam pada batang WA, AX, XE, AE, EB, EF dan AB"). NEVER output only those 5–7 asked bars! You MUST output EVERY SINGLE physical bar/line segment drawn in the ENTIRE structural diagram (every vertical chord, inclined outer chord, horizontal level beam, horizontal inter-tower tie link, and every diagonal brace — often 30–55+ bars in a compound truss)!
   - CHECK EVERY SINGLE RECTANGULAR/TRAPEZOIDAL BAY IN TRUSSES: In a multi-story truss tower (e.g. 6 stacked bays from y=2 to y=14, plus 5 stacked bays on the left tower), inspect EACH bay carefully bottom-to-top and include its diagonal bracing bar ("/" or "\\") AND ALL horizontal tie bars bridging between towers! Unless two diagonals literally cross at the center of that cell in an "X" in the photo, each bay MUST have ONLY ONE diagonal ("/" OR "\\", NEVER BOTH!). Pay special attention to whether each bay slopes "\\" (top-left to bottom-right) or "/" (bottom-left to top-right) — do NOT flip "\\" to "/" in upper bays!
   - ZERO nodes may be left disconnected (degree = 0)! Verify every single node in "nodes" is connected by at least 2 non-collinear members (or 1 for cantilever/overhang tips).
   - Ensure every member's startNodeId/endNodeId references an exact valid node "id" from "nodes" and startNodeId !== endNodeId.
8. SUPPORT DETECTION RULES (VERY IMPORTANT):
   - Support types allowed: "none", "pin", "roller", "roller_x", "fixed".
   - Carefully distinguish PIN ("pin" = sendi, triangle resting directly on hatched ground line without rollers/gap, resists BOTH Fx and Fy) vs ROLLER ("roller" = rol, circle resting above hatched ground or triangle sitting on circles/wheels, resists Fy only). Note: Multiple supports can be triangles resting directly on hatched ground (e.g. BOTH left and middle supports = "pin", right support = "roller").
   - If horizontal loads (fx != 0) act on the structure, double-check every support symbol carefully so pin/fixed supports are accurately labeled.
9. COMPLETE LOAD EXTRACTION — CONCENTRATED FORCES, MOMENTS & DISTRIBUTED LOADS (CRITICAL!):
   - Scan EVERY SINGLE part of the drawing for external loads:
     a) JOINT CONCENTRATED LOADS -> "nodalLoads":
        - Check ABOVE top chord joints (e.g. downward arrow pointing onto C = 50 kN -> fy: -50, D = 20 kN -> fy: -20).
        - Check BELOW bottom chord joints! Downward arrows dangling BELOW a bottom joint (e.g. 25 kN ↓ pulling down from joint F) are STILL negative Y: fx=0, fy=-25! Upward arrows pushing up on a joint have fy > 0.
        - Check LEFT/RIGHT sides of joints (e.g. +10 kN rightward -> fx=+10, leftward -> fx=-10).
        - If a concentrated moment arc acts directly ON a joint, set "mz" (negative for clockwise, positive for counter-clockwise).
     b) MEMBER POINT LOADS -> "pointLoads":
        - Check EVERY vertical column, horizontal beam, and inclined rafter along its span/height!
        - "positionRatio": 0.0 (startNode) to 1.0 (endNode) — measure STRICTLY from startNode toward endNode (e.g. mid-span = 0.5). For horizontal/inclined beams, prefer left-to-right node ordering (startNode.x <= endNode.x).
        - ALWAYS extract a POSITIVE "magnitude" (> 0) AND BOTH explicit "direction" AND "angleDeg" matching the arrow head direction in the drawing:
          * "right" (angleDeg: 0): horizontal arrow pointing RIGHT (→), e.g. 30 kN horizontal arrow pointing right onto a vertical column -> direction: "right", angleDeg: 0 (NEVER put 90!)
          * "down" (angleDeg: 90): vertical arrow pointing DOWN (↓), e.g. 50 kN pointing down at C -> direction: "down", angleDeg: 90
          * "left" (angleDeg: 180): horizontal arrow pointing LEFT (←)
          * "up" (angleDeg: -90): vertical arrow pointing UP (↑), e.g. 50 kN pushing UPWARD at D -> direction: "up", angleDeg: -90 (NEVER confuse upward ↑ with downward ↓!)
          * "angled": inclined/oblique arrow where cos(angleDeg) is X direction and -sin(angleDeg) is Y direction.
     c) CONCENTRATED MOMENTS ON MEMBERS -> "momentLoads":
        - Look carefully for ANY curved circular/C-shaped arrow labeled in kN·m or kNm on vertical columns, beams, or overhangs (e.g. "60 kN·m" clockwise arc at mid-height of column DE)!
        - Extract EVERY curved moment arrow with "positionRatio" (0..1) and "magnitude": NEGATIVE (e.g. -60) for CLOCKWISE (↻ / searah jarum jam), POSITIVE (e.g. +60) for COUNTER-CLOCKWISE (↺ / berlawanan jarum jam)!
     d) DISTRIBUTED LOADS -> "distributedLoads":
        - Uniform rectangular, triangular, or trapezoidal load arrow banks (e.g. q = 40 kN/m on cantilever W-A, or 10 kN/m ← horizontal wind load on column E-F):
        - "startRatio".."endRatio" (0..1 from startNode to endNode), POSITIVE "startMag" & "endMag" in kN/m, AND explicit "direction":
          * "down": arrows point VERTICALLY DOWNWARD (↓) — use this for gravity loads on horizontal OR inclined beams/rafters (e.g. 20 kN/m ↓ on sloped beam AB)!
          * "up": arrows point VERTICALLY UPWARD (↑)
          * "left": arrows point HORIZONTALLY LEFTWARD (←) — e.g. 10 kN/m ← pushing leftward on the right face of vertical column EF -> direction: "left", startMag: 10, endMag: 10!
          * "right": arrows point HORIZONTALLY RIGHTWARD (→) — e.g. wind load pushing rightward on the left face of a vertical column -> direction: "right"
          * "local_perp": ONLY if arrows are drawn explicitly perpendicular to an inclined member instead of vertical/horizontal.
   - Set "memberType": "truss" on unloaded pin-jointed axial truss bars, and "beam" or "column" on members carrying transverse bending loads, UDLs, cantilevers, or concentrated moments!
   - STRICT RULE: NEVER emit any load with 0 magnitude (do NOT add dummy pointLoads with magnitude=0 or nodalLoads with fx=0, fy=0, mz=0). Do NOT place external loads at ground supports unless an external load arrow explicitly points directly at the support symbol.
10. Provide reasonable structural steel/concrete E (GPa), A (cm^2), I (cm^4), h (mm) if not specified, and state that assumption in Indonesian in "assumptions".`;

    const recognitionSchema = {
      type: SchemaType.OBJECT,
      properties: {
        isReadable: { type: SchemaType.BOOLEAN },
        clarificationNeeded: { type: SchemaType.STRING },
        title: { type: SchemaType.STRING },
        structureType: { type: SchemaType.STRING },
        materialName: { type: SchemaType.STRING },
        extractedProblemText: { type: SchemaType.STRING },
        assumptions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
        nodes: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: {
              id: { type: SchemaType.STRING },
              label: { type: SchemaType.STRING },
              x: { type: SchemaType.NUMBER },
              y: { type: SchemaType.NUMBER },
              support: { type: SchemaType.STRING },
            },
            required: ['id', 'label', 'x', 'y', 'support'],
          },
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
              memberType: { type: SchemaType.STRING },
            },
            required: ['id', 'label', 'startNodeId', 'endNodeId', 'E', 'A', 'I', 'h', 'memberType'],
          },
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
              label: { type: SchemaType.STRING },
            },
            required: ['id', 'memberId', 'positionRatio', 'magnitude', 'angleDeg', 'direction'],
          },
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
              label: { type: SchemaType.STRING },
            },
            required: ['id', 'memberId', 'startRatio', 'endRatio', 'startMag', 'endMag', 'direction'],
          },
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
              label: { type: SchemaType.STRING },
            },
            required: ['id', 'memberId', 'positionRatio', 'magnitude'],
          },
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
              label: { type: SchemaType.STRING },
            },
            required: ['id', 'nodeId', 'fx', 'fy', 'mz'],
          },
        },
      },
      required: [
        'isReadable',
        'title',
        'structureType',
        'extractedProblemText',
        'nodes',
        'members',
        'pointLoads',
        'distributedLoads',
        'momentLoads',
        'nodalLoads',
      ],
    };

    interface CleanNode {
      id: string;
      label: string;
      x: number;
      y: number;
      support: string;
      [key: string]: unknown;
    }

    interface CleanMember {
      id: string;
      label: string;
      startNodeId: string;
      endNodeId: string;
      E: number;
      A: number;
      I: number;
      h: number;
      memberType: string;
      [key: string]: unknown;
    }

    const sanitizeRecognized = (rawParsed: Record<string, unknown>) => {
      const seenNodeIds = new Set<string>();
      const rawNodes = Array.isArray(rawParsed.nodes)
        ? (rawParsed.nodes as Array<Record<string, unknown>>)
        : [];
      const cleanNodes: CleanNode[] = rawNodes.map((n, idx) => {
        let id = String(n.id || `n${idx + 1}`).trim() || `n${idx + 1}`;
        if (seenNodeIds.has(id)) {
          let suffix = 2;
          while (seenNodeIds.has(`${id}_${suffix}`)) suffix += 1;
          id = `${id}_${suffix}`;
        }
        seenNodeIds.add(id);
        return {
          ...n,
          id,
          label: String(n.label || id),
          x: Number.isFinite(Number(n.x)) ? Number(n.x) : 0,
          y: Number.isFinite(Number(n.y)) ? Number(n.y) : 0,
          support: ['none', 'pin', 'roller', 'roller_x', 'fixed'].includes(String(n.support))
            ? String(n.support)
            : 'none',
        };
      });

      const validNodeMap = new Map<string, CleanNode>(cleanNodes.map((n) => [n.id, n]));
      const labelLookup = new Map<string, string>();
      for (const n of cleanNodes) {
        const lowerLabel = n.label.trim().toLowerCase();
        if (!labelLookup.has(lowerLabel)) labelLookup.set(lowerLabel, n.id);
        const stripped = n.id.replace(/^n/i, '').toLowerCase();
        if (stripped && !labelLookup.has(stripped)) labelLookup.set(stripped, n.id);
      }

      const resolveNodeId = (ref: string): string => {
        const trimmed = ref.trim();
        if (validNodeMap.has(trimmed)) return trimmed;
        const lower = trimmed.toLowerCase();
        if (labelLookup.has(lower)) return labelLookup.get(lower)!;
        const withPrefix = `n${trimmed}`;
        if (validNodeMap.has(withPrefix)) return withPrefix;
        return '';
      };

      const seenMemberIds = new Set<string>();
      const seenEdgePairs = new Set<string>();
      const rawMembers = Array.isArray(rawParsed.members)
        ? (rawParsed.members as Array<Record<string, unknown>>)
        : [];
      const cleanMembers: CleanMember[] = rawMembers
        .map((m, idx: number): CleanMember | null => {
          let id = String(m.id || `m${idx + 1}`).trim() || `m${idx + 1}`;
          if (seenMemberIds.has(id)) {
            let suffix = 2;
            while (seenMemberIds.has(`${id}_${suffix}`)) suffix += 1;
            id = `${id}_${suffix}`;
          }
          seenMemberIds.add(id);
          const sId = resolveNodeId(String(m.startNodeId || ''));
          const eId = resolveNodeId(String(m.endNodeId || ''));
          const n1 = validNodeMap.get(sId);
          const n2 = validNodeMap.get(eId);
          if (!n1 || !n2 || sId === eId) return null;
          if (Math.hypot(n2.x - n1.x, n2.y - n1.y) < 1e-5) return null;
          const pairKey = [sId, eId].sort().join('::');
          if (seenEdgePairs.has(pairKey)) return null;
          seenEdgePairs.add(pairKey);

          const defaultMemberType = rawParsed.structureType === 'truss' ? 'truss' : 'beam';
          return {
            ...m,
            id,
            label: String(m.label || `${n1.label}-${n2.label}`),
            startNodeId: sId,
            endNodeId: eId,
            E: Number(m.E) > 0 ? Number(m.E) : 200,
            A: Number(m.A) > 0 ? Number(m.A) : 53.8,
            I: Number(m.I) > 0 ? Number(m.I) : 8356,
            h: Number(m.h) > 0 ? Number(m.h) : 300,
            memberType: ['beam', 'column', 'truss'].includes(String(m.memberType))
              ? String(m.memberType)
              : defaultMemberType,
          };
        })
        .filter((m): m is CleanMember => m !== null);

      const memberLookup = new Map<string, CleanMember>();
      const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const m of cleanMembers) {
        memberLookup.set(m.id.toLowerCase(), m);
        memberLookup.set(normKey(m.id), m);
        memberLookup.set(normKey(m.label), m);
        const n1 = validNodeMap.get(m.startNodeId);
        const n2 = validNodeMap.get(m.endNodeId);
        if (n1 && n2) {
          const k12 = normKey(`${n1.label}${n2.label}`);
          const k21 = normKey(`${n2.label}${n1.label}`);
          if (!memberLookup.has(k12)) memberLookup.set(k12, m);
          if (!memberLookup.has(k21)) memberLookup.set(k21, m);
        }
      }
      const resolveMember = (ref: string): CleanMember | undefined => {
        const trimmed = ref.trim();
        if (!trimmed) return undefined;
        return memberLookup.get(trimmed.toLowerCase()) || memberLookup.get(normKey(trimmed));
      };

      const cleanPointLoads = (Array.isArray(rawParsed.pointLoads) ? rawParsed.pointLoads : [])
        .map((l: Record<string, unknown>) => {
          const resolved = resolveMember(String(l.memberId || ''));
          const rawMag = Number(l.magnitude) || 0;
          if (!resolved || Math.abs(rawMag) <= 1e-4) return null;
          const rawDir = String(l.direction || '').toLowerCase();
          const dirEnum: PointLoad['direction'] = ['down', 'up', 'left', 'right', 'angled'].includes(rawDir)
            ? (rawDir as PointLoad['direction'])
            : undefined;
          const dirAngle = angleDegFromDirection(dirEnum);
          let angleDeg = dirAngle !== null ? dirAngle : Number(l.angleDeg ?? 90);
          let mag = rawMag;
          let finalDir: PointLoad['direction'] = dirEnum;
          if (mag < 0) {
            mag = Math.abs(mag);
            angleDeg = ((angleDeg + 180 + 540) % 360) - 180;
            if (dirEnum === 'down') finalDir = 'up';
            else if (dirEnum === 'up') finalDir = 'down';
            else if (dirEnum === 'left') finalDir = 'right';
            else if (dirEnum === 'right') finalDir = 'left';
          }
          const posRatio = Math.max(0, Math.min(1, Number(l.positionRatio ?? 0.5) || 0.5));
          return {
            ...l,
            memberId: resolved.id,
            positionRatio: posRatio,
            magnitude: mag,
            angleDeg,
            direction: finalDir,
          };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      const cleanDistLoads = (
        Array.isArray(rawParsed.distributedLoads) ? rawParsed.distributedLoads : []
      )
        .map((l: Record<string, unknown>) => {
          const resolved = resolveMember(String(l.memberId || ''));
          let sMag = Number(l.startMag) || 0;
          let eMag = Number(l.endMag ?? l.startMag) || 0;
          if (!resolved || (Math.abs(sMag) <= 1e-4 && Math.abs(eMag) <= 1e-4)) return null;
          const rawDir = String(l.direction || 'down').toLowerCase();
          let direction: NonNullable<DistributedLoad['direction']> = [
            'down',
            'up',
            'left',
            'right',
            'local_perp',
          ].includes(rawDir)
            ? (rawDir as NonNullable<DistributedLoad['direction']>)
            : 'down';
          if (sMag <= 0 && eMag <= 0 && (sMag < 0 || eMag < 0)) {
            sMag = Math.abs(sMag);
            eMag = Math.abs(eMag);
            if (direction === 'down') direction = 'up';
            else if (direction === 'up') direction = 'down';
            else if (direction === 'left') direction = 'right';
            else if (direction === 'right') direction = 'left';
          }
          const startRatio = Math.max(0, Math.min(1, Number(l.startRatio ?? 0)));
          const endRatio = Math.max(0, Math.min(1, Number(l.endRatio ?? 1)));
          return {
            ...l,
            memberId: resolved.id,
            startRatio,
            endRatio,
            startMag: sMag,
            endMag: eMag,
            direction,
          };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      const cleanMomentLoads = (
        Array.isArray(rawParsed.momentLoads) ? rawParsed.momentLoads : []
      )
        .map((l: Record<string, unknown>) => {
          const resolved = resolveMember(String(l.memberId || ''));
          const mag = Number(l.magnitude) || 0;
          if (!resolved || Math.abs(mag) <= 1e-4) return null;
          return { ...l, memberId: resolved.id, magnitude: mag };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      // Any truss-tagged member carrying intermediate transverse/moment/distributed loads MUST behave as flexural beam/column
      const flexuralMemberIds = new Set<string>([
        ...cleanPointLoads.map((l) => l.memberId),
        ...cleanDistLoads.map((l) => l.memberId),
        ...cleanMomentLoads.map((l) => l.memberId),
      ]);
      for (const m of cleanMembers) {
        if (m.memberType === 'truss' && flexuralMemberIds.has(m.id)) {
          const n1 = validNodeMap.get(m.startNodeId);
          const n2 = validNodeMap.get(m.endNodeId);
          const isVertical = n1 && n2 && Math.abs(n2.x - n1.x) < 0.25;
          m.memberType = isVertical ? 'column' : 'beam';
        }
      }

      const cleanNodalLoads = (Array.isArray(rawParsed.nodalLoads) ? rawParsed.nodalLoads : [])
        .map((l: Record<string, unknown>) => {
          const resolved = resolveNodeId(String(l.nodeId || ''));
          const fx = Number(l.fx) || 0;
          const fy = Number(l.fy) || 0;
          const mz = Number(l.mz) || 0;
          if (!resolved || Math.hypot(fx, fy, mz) <= 1e-4) return null;
          return { ...l, nodeId: resolved, fx, fy, mz };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      return {
        rawParsed,
        cleanNodes,
        cleanMembers,
        cleanPointLoads,
        cleanDistLoads,
        cleanMomentLoads,
        cleanNodalLoads,
      };
    };

    const buildAuditModel = (clean: ReturnType<typeof sanitizeRecognized>): StructuralModel => {
      const stypeRaw = String(clean.rawParsed.structureType || 'truss');
      const structureType: StructureType = (
        ['beam', 'cantilever', 'overhang', 'continuous_beam', 'frame', 'truss'].includes(stypeRaw)
          ? stypeRaw
          : 'truss'
      ) as StructureType;

      const nodes: StructuralNode[] = clean.cleanNodes.map((n) => ({
        id: n.id,
        label: n.label,
        x: n.x,
        y: n.y,
        support: n.support as SupportType,
      }));
      const members: StructuralMember[] = clean.cleanMembers.map((m) => ({
        id: m.id,
        label: m.label,
        startNodeId: m.startNodeId,
        endNodeId: m.endNodeId,
        E: m.E,
        A: m.A,
        I: m.I,
        h: m.h,
        memberType: (m.memberType as 'beam' | 'column' | 'truss') || 'truss',
      }));
      const loads: StructuralLoad[] = [
        ...clean.cleanPointLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `p${i + 1}`),
          type: 'point' as const,
          memberId: String(l.memberId),
          positionRatio: Number(l.positionRatio) || 0.5,
          magnitude: Number(l.magnitude) || 0,
          angleDeg: Number(l.angleDeg ?? 90),
          direction: (l.direction as PointLoad['direction']) || undefined,
          label: l.label ? String(l.label) : undefined,
        })),
        ...clean.cleanDistLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `d${i + 1}`),
          type: 'distributed' as const,
          memberId: String(l.memberId),
          startRatio: Number(l.startRatio) || 0,
          endRatio: Number(l.endRatio ?? 1),
          startMag: Number(l.startMag) || 0,
          endMag: Number(l.endMag) || 0,
          direction: (l.direction as DistributedLoad['direction']) || 'down',
          label: l.label ? String(l.label) : undefined,
        })),
        ...clean.cleanMomentLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `ml${i + 1}`),
          type: 'moment' as const,
          memberId: String(l.memberId),
          positionRatio: Number(l.positionRatio) || 0.5,
          magnitude: Number(l.magnitude) || 0,
          label: l.label ? String(l.label) : undefined,
        })),
        ...clean.cleanNodalLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `nl${i + 1}`),
          type: 'nodal' as const,
          nodeId: String(l.nodeId),
          fx: Number(l.fx) || 0,
          fy: Number(l.fy) || 0,
          mz: Number(l.mz) || 0,
          label: l.label ? String(l.label) : undefined,
        })),
      ];
      return {
        id: 'audit',
        title: String(clean.rawParsed.title || 'Audit'),
        course: 'Analisis Struktur',
        structureType,
        problemText: '',
        materialName: String(clean.rawParsed.materialName || 'Baja'),
        units: { force: 'kN', length: 'm' },
        nodes,
        members,
        loads,
        meshRefinement: 4,
        assumptions: [],
      };
    };

    const auditTopology = (clean: ReturnType<typeof sanitizeRecognized>) => {
      const issues: string[] = [];
      const adj = new Map<string, Set<string>>();
      const nodeMap = new Map(clean.cleanNodes.map((n) => [n.id, n]));
      for (const n of clean.cleanNodes) adj.set(n.id, new Set());
      for (const m of clean.cleanMembers) {
        adj.get(m.startNodeId)?.add(m.endNodeId);
        adj.get(m.endNodeId)?.add(m.startNodeId);
      }

      const isolated = clean.cleanNodes.filter((n) => (adj.get(n.id)?.size ?? 0) === 0);
      if (isolated.length > 0) {
        issues.push(
          `Isolated nodes with ZERO connected bars: ${isolated.map((n) => `${n.id}(${n.label} @ ${n.x},${n.y})`).join(', ')}. Every joint in the drawing MUST have its connecting chords, verticals, and diagonals in "members"!`
        );
      }

      // Connected component check
      const visited = new Set<string>();
      let components = 0;
      for (const n of clean.cleanNodes) {
        if (visited.has(n.id)) continue;
        components += 1;
        const q = [n.id];
        visited.add(n.id);
        while (q.length > 0) {
          const cur = q.shift()!;
          for (const nb of adj.get(cur) || []) {
            if (!visited.has(nb)) {
              visited.add(nb);
              q.push(nb);
            }
          }
        }
      }
      if (components > 1 && clean.cleanNodes.length >= 3) {
        issues.push(
          `The structure is split into ${components} disconnected subgraphs. Check if horizontal connecting tie bars between towers/bays were omitted!`
        );
      }

      const xs = clean.cleanNodes.map((n) => n.x);
      const ys = clean.cleanNodes.map((n) => n.y);
      const spanX = xs.length ? Math.max(1, Math.max(...xs) - Math.min(...xs)) : 1;
      const maxY = ys.length ? Math.max(...ys) : 0;
      const spanY = ys.length ? Math.max(1, Math.max(...ys) - Math.min(...ys)) : 1;
      if (spanY > 15 * spanX && maxY >= 100) {
        issues.push(
          `Unrealistic Y scale (maxY=${maxY}m vs width=${spanX}m). You likely misread "N@Lm" bay notation (e.g. "2@2m"=4m, "3@2m"=6m, "7@2m"=14m) as "202m", "302m", "702m". Recompute EVERY node y-coordinate in true meters!`
        );
      }

      const stype = String(clean.rawParsed.structureType || '');
      const underConnectedTruss =
        stype === 'truss' &&
        clean.cleanNodes.length >= 6 &&
        clean.cleanMembers.length < Math.round(clean.cleanNodes.length * 1.35);
      if (underConnectedTruss) {
        issues.push(
          `Critically incomplete truss extraction (${clean.cleanMembers.length} bars for ${clean.cleanNodes.length} nodes). A complete 2D truss needs roughly 2*nodes - 3 bars (~${2 * clean.cleanNodes.length - 3} bars). Do NOT stop early — trace EVERY bay bottom-to-top across ALL towers and output ALL chords, verticals, horizontals, and single diagonals!`
        );
      }

      // Detect compact 4-node truss panels: both unbraced quads AND X-braced quads (double diagonals)
      const unbracedQuads: string[] = [];
      const xBracedQuads: string[] = [];
      if (stype === 'truss' && clean.cleanNodes.length >= 4) {
        const seenQuads = new Set<string>();
        const ids = clean.cleanNodes.map((n) => n.id);
        for (const aId of ids) {
          const aNbrs = Array.from(adj.get(aId) || []);
          for (let i = 0; i < aNbrs.length; i++) {
            for (let j = i + 1; j < aNbrs.length; j++) {
              const bId = aNbrs[i];
              const dId = aNbrs[j];
              const hasDiagBD = Boolean(adj.get(bId)?.has(dId));
              const bNbrs = adj.get(bId) || new Set<string>();
              const dNbrs = adj.get(dId) || new Set<string>();
              for (const cId of bNbrs) {
                if (cId === aId || cId === dId || !dNbrs.has(cId)) continue;
                const hasDiagAC = Boolean(adj.get(aId)?.has(cId));
                if (hasDiagBD !== hasDiagAC) continue; // properly single-braced quad!
                const quadKey = [aId, bId, cId, dId].sort().join('|');
                if (seenQuads.has(quadKey)) continue;
                seenQuads.add(quadKey);

                const pts = [aId, bId, cId, dId].map((id) => nodeMap.get(id)!).filter(Boolean);
                if (pts.length !== 4) continue;
                const qxs = pts.map((p) => p.x);
                const qys = pts.map((p) => p.y);
                const qw = Math.max(...qxs) - Math.min(...qxs);
                const qh = Math.max(...qys) - Math.min(...qys);
                if (
                  qw > 0.25 &&
                  qh > 0.25 &&
                  qw <= Math.max(4.5, spanX * 0.56) &&
                  qh <= Math.max(3.5, spanY * 0.35)
                ) {
                  const quadLabel = `[${pts.map((p) => `${p.label}(${p.x},${p.y})`).join(' - ')}]`;
                  if (!hasDiagBD && !hasDiagAC) {
                    unbracedQuads.push(quadLabel);
                  } else if (hasDiagBD && hasDiagAC) {
                    const edgeDiag1 = clean.cleanMembers.find(
                      (m) =>
                        (m.startNodeId === aId && m.endNodeId === cId) ||
                        (m.startNodeId === cId && m.endNodeId === aId)
                    );
                    const edgeDiag2 = clean.cleanMembers.find(
                      (m) =>
                        (m.startNodeId === bId && m.endNodeId === dId) ||
                        (m.startNodeId === dId && m.endNodeId === bId)
                    );
                    const fmtDiag = (m: CleanMember | undefined) => {
                      if (!m) return '';
                      const s = nodeMap.get(m.startNodeId)!;
                      const e = nodeMap.get(m.endNodeId)!;
                      const slope = (e.x - s.x) * (e.y - s.y) < 0 ? '\\ (TL->BR)' : '/ (BL->TR)';
                      return `${m.id}:${s.label}->${e.label} [${slope}]`;
                    };
                    xBracedQuads.push(`${quadLabel} has BOTH ${fmtDiag(edgeDiag1)} AND ${fmtDiag(edgeDiag2)}`);
                  }
                }
              }
            }
          }
        }
        if (unbracedQuads.length > 0) {
          issues.push(
            `Found ${unbracedQuads.length} un-braced rectangular/trapezoidal truss bay(s) missing diagonal bracing: ${unbracedQuads.slice(0, 8).join('; ')}. Inspect the photo closely inside EACH of these bays and add its visible diagonal bar ("/" or "\\") to "members"!`
          );
        }
      }

      // Detect collinear degree-2 unsupported truss joints (missing horizontal/diagonal bar causes ux/uy collapse)
      const collinearUnbraced: string[] = [];
      if (stype === 'truss' && clean.cleanNodes.length >= 4) {
        for (const n of clean.cleanNodes) {
          if (n.support !== 'none') continue;
          const nbrIds = Array.from(adj.get(n.id) || []);
          if (nbrIds.length !== 2) continue;
          const nb1 = nodeMap.get(nbrIds[0]);
          const nb2 = nodeMap.get(nbrIds[1]);
          if (!nb1 || !nb2) continue;
          const dx1 = nb1.x - n.x;
          const dy1 = nb1.y - n.y;
          const dx2 = nb2.x - n.x;
          const dy2 = nb2.y - n.y;
          const l1 = Math.hypot(dx1, dy1) || 1;
          const l2 = Math.hypot(dx2, dy2) || 1;
          const cross = Math.abs((dx1 * dy2 - dy1 * dx2) / (l1 * l2));
          if (cross < 0.08) {
            collinearUnbraced.push(`${n.label}(${n.id} @ ${n.x},${n.y})`);
          }
        }
        if (collinearUnbraced.length > 0) {
          issues.push(
            `Found ${collinearUnbraced.length} unsupported truss joint(s) connected ONLY by two collinear straight bars (causing kinematic collapse): ${collinearUnbraced.join(', ')}. Inspect the photo at each listed node's exact (x, y) level and add the missing horizontal floor beam and/or diagonal brace connecting that joint to the opposite chord!`
          );
        }
      }

      // Physical stiffness matrix check
      let solverValid = true;
      let maxDeflMM = 0;
      if (clean.cleanNodes.length >= 2 && clean.cleanMembers.length >= 1) {
        try {
          const sim = solveStructure(buildAuditModel(clean));
          solverValid = sim.valid;
          maxDeflMM = sim.extrema.maxDeflectionMM;
          if (!sim.valid || (stype === 'truss' && maxDeflMM > 250)) {
            issues.push(
              `Structural stiffness verification failed (${!sim.valid ? sim.error || 'singular stiffness matrix' : `collapse deflection δ=${maxDeflMM.toFixed(1)} mm`}). Re-check ALL missing diagonal braces, horizontal floor/tie bars at every y-level, and exact support symbols (pin triangle on ground vs roller circle)!`
            );
          }
        } catch {
          // Ignore unexpected audit edge errors
        }
      }

      // Detect diagonals that jump multiple stories and cross an intermediate horizontal bar
      const crossingFloorBars: string[] = [];
      if (stype === 'truss') {
        for (let i = 0; i < clean.cleanMembers.length; i++) {
          const m1 = clean.cleanMembers[i];
          const a1 = nodeMap.get(m1.startNodeId);
          const a2 = nodeMap.get(m1.endNodeId);
          if (!a1 || !a2) continue;
          const isHoriz1 = Math.abs(a2.y - a1.y) < 0.08 && Math.abs(a2.x - a1.x) > 0.25;
          const isDiag1 = Math.abs(a2.x - a1.x) > 0.15 && Math.abs(a2.y - a1.y) > 0.15;
          if (!isHoriz1 && !isDiag1) continue;
          for (let j = i + 1; j < clean.cleanMembers.length; j++) {
            const m2 = clean.cleanMembers[j];
            if (
              m1.startNodeId === m2.startNodeId ||
              m1.startNodeId === m2.endNodeId ||
              m1.endNodeId === m2.startNodeId ||
              m1.endNodeId === m2.endNodeId
            ) {
              continue;
            }
            const b1 = nodeMap.get(m2.startNodeId);
            const b2 = nodeMap.get(m2.endNodeId);
            if (!b1 || !b2) continue;
            const isHoriz2 = Math.abs(b2.y - b1.y) < 0.08 && Math.abs(b2.x - b1.x) > 0.25;
            const isDiag2 = Math.abs(b2.x - b1.x) > 0.15 && Math.abs(b2.y - b1.y) > 0.15;
            if (!((isDiag1 && isHoriz2) || (isDiag2 && isHoriz1))) continue;

            // Segment intersection (t, u in (0.05, 0.95))
            const dx1 = a2.x - a1.x;
            const dy1 = a2.y - a1.y;
            const dx2 = b2.x - b1.x;
            const dy2 = b2.y - b1.y;
            const det = dx1 * dy2 - dy1 * dx2;
            if (Math.abs(det) < 1e-6) continue;
            const t = ((b1.x - a1.x) * dy2 - (b1.y - a1.y) * dx2) / det;
            const u = ((b1.x - a1.x) * dy1 - (b1.y - a1.y) * dx1) / det;
            if (t > 0.05 && t < 0.95 && u > 0.05 && u < 0.95) {
              const diag = isDiag1
                ? `${m1.id}(${a1.label}[${a1.x},${a1.y}]->${a2.label}[${a2.x},${a2.y}])`
                : `${m2.id}(${b1.label}[${b1.x},${b1.y}]->${b2.label}[${b2.x},${b2.y}])`;
              const horiz = isHoriz1
                ? `${m1.id}(${a1.label}->${a2.label} @ y=${a1.y})`
                : `${m2.id}(${b1.label}->${b2.label} @ y=${b1.y})`;
              crossingFloorBars.push(`${diag} crosses horizontal floor bar ${horiz}`);
            }
          }
        }
        if (crossingFloorBars.length > 0) {
          issues.push(
            `Found ${crossingFloorBars.length} multi-story diagonal(s) crossing THROUGH an intermediate horizontal floor bar instead of connecting adjacent 1-story floor levels: ${crossingFloorBars.slice(0, 6).join('; ')}. Split/reconnect EVERY bay diagonal cleanly to connect adjacent floor levels (e.g. y_k to y_{k+1}) without jumping over floor bars!`
          );
        }
      }

      const horizontalSummary = clean.cleanMembers
        .map((m) => {
          const n1 = nodeMap.get(m.startNodeId);
          const n2 = nodeMap.get(m.endNodeId);
          if (!n1 || !n2) return null;
          if (Math.abs(n2.y - n1.y) > 0.08 || Math.abs(n2.x - n1.x) < 0.25) return null;
          const left = n1.x <= n2.x ? n1 : n2;
          const right = n1.x <= n2.x ? n2 : n1;
          return {
            y: left.y,
            x: left.x,
            text: `y=${left.y}: ${left.label}(${left.x})-${right.label}(${right.x}) [width=${(right.x - left.x).toFixed(2)}m]`,
          };
        })
        .filter((h): h is NonNullable<typeof h> => h !== null)
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((h) => h.text);

      const diagSummary = clean.cleanMembers
        .map((m) => {
          const n1 = nodeMap.get(m.startNodeId);
          const n2 = nodeMap.get(m.endNodeId);
          if (!n1 || !n2) return null;
          const dx = n2.x - n1.x;
          const dy = n2.y - n1.y;
          if (Math.abs(dx) <= 0.15 || Math.abs(dy) <= 0.15) return null;
          const left = n1.x <= n2.x ? n1 : n2;
          const right = n1.x <= n2.x ? n2 : n1;
          const slope =
            (right.x - left.x) * (right.y - left.y) < 0 ? '\\ BLUE (TL->BR)' : '/ ORANGE (BL->TR)';
          return {
            minY: Math.min(n1.y, n2.y),
            midX: (n1.x + n2.x) / 2,
            text: `${m.id} (${left.label}[${left.x},${left.y}]->${right.label}[${right.x},${right.y}]): ${slope}`,
          };
        })
        .filter((d): d is NonNullable<typeof d> => d !== null)
        .sort((a, b) => a.midX - b.midX || a.minY - b.minY)
        .map((d) => d.text);

      const totalExtractedLoads =
        clean.cleanNodalLoads.length +
        clean.cleanPointLoads.length +
        clean.cleanDistLoads.length +
        clean.cleanMomentLoads.length;

      // Cross-check extracted text/title against structured load arrays so mentioned loads are never dropped
      const descText = `${String(clean.rawParsed.title || '')} ${String(clean.rawParsed.extractedProblemText || '')}`.toLowerCase();
      let consistencyPenalty = 0;
      if (/(merata|terdistribusi|kN\/m|kn\/m|udl)/i.test(descText) && clean.cleanDistLoads.length === 0) {
        consistencyPenalty += 180;
        issues.push(
          `CONSISTENCY ERROR: Problem text/title mentions a distributed load ("merata" / "kN/m"), but "distributedLoads" is EMPTY []. Inspect Image 1 (e.g. overhang/cantilever or beam) and populate "distributedLoads" immediately!`
        );
      }
      if (
        /(momen|kn[·.\s*]?m\b)/i.test(descText) &&
        clean.cleanMomentLoads.length === 0 &&
        clean.cleanNodalLoads.every((l) => Math.abs(l.mz) <= 1e-4)
      ) {
        consistencyPenalty += 180;
        issues.push(
          `CONSISTENCY ERROR: Problem text/title mentions a concentrated moment ("momen" / "kN·m"), but "momentLoads" is EMPTY [] and all nodal mz=0! Extract the curved moment arrow into "momentLoads" (memberId, positionRatio, magnitude negative for CW, positive for CCW)!`
        );
      }

      const score =
        (solverValid && maxDeflMM <= 250 ? 1000 : 0) +
        (totalExtractedLoads > 0 ? 120 : -300) -
        consistencyPenalty +
        (isolated.length === 0 ? 100 : -isolated.length * 25) +
        (components <= 1 ? 100 : -components * 40) -
        (underConnectedTruss ? 400 : 0) -
        unbracedQuads.length * 40 -
        collinearUnbraced.length * 40 -
        xBracedQuads.length * 45 -
        crossingFloorBars.length * 50;

      return {
        issues,
        xBracedQuads,
        diagSummary,
        horizontalSummary,
        isolatedCount: isolated.length,
        components,
        unbracedCount: unbracedQuads.length,
        collinearCount: collinearUnbraced.length,
        xBracedCount: xBracedQuads.length,
        solverValid,
        maxDeflMM,
        score,
      };
    };

    const buildWireframePreviewPart = (clean: ReturnType<typeof sanitizeRecognized>) => {
      const nodeMap = new Map(clean.cleanNodes.map((n) => [n.id, n]));
      const memberMap = new Map(clean.cleanMembers.map((m) => [m.id, m]));
      const hasUpwardBar = (nid: string) => {
        const nd = nodeMap.get(nid);
        if (!nd) return false;
        return clean.cleanMembers.some((m) => {
          const otherId =
            m.startNodeId === nid ? m.endNodeId : m.endNodeId === nid ? m.startNodeId : '';
          const other = otherId ? nodeMap.get(otherId) : undefined;
          return Boolean(other && other.y > nd.y + 0.25 && Math.abs(other.x - nd.x) < 0.25);
        });
      };
      const wfLoads = [
        ...clean.cleanNodalLoads.flatMap((l) => {
          const nd = nodeMap.get(l.nodeId);
          if (!nd) return [];
          const out: Array<{
            kind: 'nodal' | 'point' | 'distributed' | 'moment';
            x: number;
            y: number;
            fx?: number;
            fy?: number;
            mag?: number;
            placeBelow?: boolean;
          }> = [];
          if (Math.abs(l.fx) > 1e-4 || Math.abs(l.fy) > 1e-4) {
            out.push({
              kind: 'nodal',
              x: nd.x,
              y: nd.y,
              fx: l.fx,
              fy: l.fy,
              placeBelow: nd.support === 'none' && hasUpwardBar(nd.id),
            });
          }
          if (Math.abs(l.mz) > 1e-4) {
            out.push({ kind: 'moment', x: nd.x, y: nd.y, mag: l.mz });
          }
          return out;
        }),
        ...clean.cleanPointLoads.map((l: Record<string, unknown>) => {
          const m = memberMap.get(String(l.memberId || ''));
          const n1 = m ? nodeMap.get(m.startNodeId) : undefined;
          const n2 = m ? nodeMap.get(m.endNodeId) : undefined;
          if (!n1 || !n2) return null;
          const r = Number(l.positionRatio ?? 0.5);
          const mag = Number(l.magnitude) || 0;
          const { fx, fy } = resolvePointLoadVector(mag, Number(l.angleDeg ?? 90));
          return {
            kind: 'point' as const,
            x: n1.x + r * (n2.x - n1.x),
            y: n1.y + r * (n2.y - n1.y),
            fx,
            fy,
          };
        }),
        ...clean.cleanDistLoads.map((l: Record<string, unknown>) => {
          const m = memberMap.get(String(l.memberId || ''));
          const n1 = m ? nodeMap.get(m.startNodeId) : undefined;
          const n2 = m ? nodeMap.get(m.endNodeId) : undefined;
          if (!n1 || !n2) return null;
          const mLen = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
          const cos = (n2.x - n1.x) / mLen;
          const sin = (n2.y - n1.y) / mLen;
          const r1 = Number(l.startRatio ?? 0);
          const r2 = Number(l.endRatio ?? 1);
          const sMag = Number(l.startMag ?? 0);
          const eMag = Number(l.endMag ?? sMag);
          const dir = (l.direction as DistributedLoad['direction']) || 'down';
          const { dirX, dirY } = getDistributedArrowVector(dir, 1, cos, sin);
          return {
            kind: 'distributed' as const,
            x: n1.x + r1 * (n2.x - n1.x),
            y: n1.y + r1 * (n2.y - n1.y),
            x2: n1.x + r2 * (n2.x - n1.x),
            y2: n1.y + r2 * (n2.y - n1.y),
            dirX,
            dirY,
            mag: sMag,
            mag2: eMag,
          };
        }),
        ...clean.cleanMomentLoads.map((l: Record<string, unknown>) => {
          const m = memberMap.get(String(l.memberId || ''));
          const n1 = m ? nodeMap.get(m.startNodeId) : undefined;
          const n2 = m ? nodeMap.get(m.endNodeId) : undefined;
          if (!n1 || !n2) return null;
          const r = Number(l.positionRatio ?? 0.5);
          return {
            kind: 'moment' as const,
            x: n1.x + r * (n2.x - n1.x),
            y: n1.y + r * (n2.y - n1.y),
            mag: Number(l.magnitude) || 0,
          };
        }),
      ].filter((x): x is NonNullable<typeof x> => x !== null);

      const base64 = renderWireframePngBase64(
        clean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support })),
        clean.cleanMembers.map((m) => ({ startNodeId: m.startNodeId, endNodeId: m.endNodeId })),
        wfLoads
      );
      return {
        inlineData: {
          mimeType: 'image/png',
          data: base64,
        },
      };
    };

    parts.push({
      text: `${instruction}\n\nAdditional user text / context:\n${problemText && problemText.trim() ? problemText : '(None provided — extract EVERYTHING purely from the uploaded photo/PDF)'}`,
    });

    const { result: response1, modelUsed: modelUsed1 } = await runWithModelFallbackAndRetry((modelName) =>
      generateWithActiveTransport({
        model: modelName,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: 'HIGH' },
          responseMimeType: 'application/json',
          responseSchema: recognitionSchema,
        },
      })
    );

    const parsed1 = JSON.parse((response1.text ?? '{}').trim()) as Record<string, unknown>;
    let finalClean = sanitizeRecognized(parsed1);
    let finalModelUsed = modelUsed1;
    let bestAudit = auditTopology(finalClean);
    let lastAttemptHadIssues = bestAudit.issues.length > 0;
    console.log(
      `AI OCR Pass-1 loads: nodal=${finalClean.cleanNodalLoads.length}, point=${finalClean.cleanPointLoads.length}, dist=${finalClean.cleanDistLoads.length}, moment=${finalClean.cleanMomentLoads.length}, score=${bestAudit.score}`
    );

    const isRasterImage = Boolean(hasImage && (!mimeType || mimeType.startsWith('image/')));
    // Run closed-loop side-by-side Visual Diff Verification (Pass 2 always when raster image uploaded, Pass 3 if audit issues remain and budget allows)
    for (let pass = 2; pass <= 3 && hasImage; pass += 1) {
      if (isVercelServerless && Date.now() - reqStartMs > 38_000) {
        console.warn(`AI OCR skipping Pass-${pass} to stay within serverless execution timeout budget.`);
        break;
      }
      if (pass === 3 && bestAudit.issues.length === 0 && bestAudit.xBracedCount === 0 && !lastAttemptHadIssues) {
        break;
      }
      const issueSummary = [
        ...bestAudit.issues,
        ...(bestAudit.xBracedQuads.length > 0
          ? [
              `X-Bracing Warning: Detected BOTH diagonals ("/" AND "\\") inside ${bestAudit.xBracedQuads.length} bay(s): ${bestAudit.xBracedQuads.slice(0, 6).join('; ')}. If the original photo shows ONLY ONE diagonal in any of these bays, REMOVE the phantom second diagonal!`,
            ]
          : []),
      ];

      console.warn(`AI OCR Pass-${pass} visual & physics verification (${issueSummary.length} flags)`);
      const wireframePart = isRasterImage ? buildWireframePreviewPart(finalClean) : null;
      const repairPrompt = `VISUAL FIDELITY & PHYSICS VERIFICATION PASS #${pass}:
${wireframePart ? 'You are given TWO IMAGES: Image 1 is the user\'s ORIGINAL problem photo. Image 2 is the CAD WIREFRAME RECONSTRUCTION of your previous JSON (coordinate grid in meters, horizontal/vertical bars=black, "\\" diagonals (top-left->bottom-right)=BLUE, "/" diagonals (bottom-left->top-right)=ORANGE, green triangles=pin, blue circles=roller, red arrows=concentrated P/nodal loads with values, amber arrows=distributed load Q, purple curved arcs=concentrated moment M).' : ''}
Compare Image 1 vs Image 2 carefully bar-by-bar, joint-by-joint, load-by-load, and moment-by-moment:

${issueSummary.length > 0 ? `Detected engineering/geometry warnings to check:\n${issueSummary.map((iss, idx) => `${idx + 1}. ${iss}`).join('\n')}\n` : ''}${bestAudit.horizontalSummary.length > 0 ? `Horizontal floor/tie widths currently in Image 2 (verify tapered top widths vs Image 1 dimensions, e.g. 4m base tapering to 2m top):\n${bestAudit.horizontalSummary.map((h) => `  - ${h}`).join('\n')}\n\n` : ''}${bestAudit.diagSummary.length > 0 ? `Slanted/Diagonal bars currently in Image 2 (verify EVERY ONE connects ADJACENT 1-bay floor levels AND matches Image 1 slope BLUE "\\" vs ORANGE "/"):\n${bestAudit.diagSummary.map((d, idx) => `  ${idx + 1}. ${d}`).join('\n')}\n\n` : ''}CRITICAL VISUAL, GEOMETRIC & LOAD CHECKLIST (FIX EVERY MISMATCH!):
1. GAPS & MULTI-TOWER SPACING: If Image 1 shows an open clear horizontal gap between two towers/bays bridged only at specific tie levels (e.g. gap bridged only at certain floors), verify Image 2 shows that exact gap! NEVER merge distinct vertical columns together at the same X coordinate!
2. SINGLE DIAGONAL ORIENTATION & NO PHANTOM X-BRACES: Compare EVERY bay inside Image 1 vs Image 2:
   - EVERY bay diagonal MUST span ONLY 1 single bay (adjacent floor levels y_k -> y_{k+1}), NEVER jumping across an intermediate horizontal bar!
   - If Image 2 shows BOTH a BLUE "\\" and an ORANGE "/" crossing inside a single bay where Image 1 ONLY has ONE black diagonal line, DELETE the phantom extra diagonal member immediately!
   - Check EVERY bay's diagonal direction ("\\" BLUE top-left->bottom-right vs "/" ORANGE bottom-left->top-right) against Image 1 — if ANY bay's diagonal slopes the opposite way, replace its endpoints!
3. EXACT DIMENSION & CHORD GEOMETRY: Verify X and Y coordinates strictly match the dimension lines in Image 1 (tapered outer chords, support V-legs & centerlines).
4. SUPPORTS: Verify green pins vs blue rollers vs fixed blocks match Image 1, and do NOT add phantom lateral arrows at y=0 supports unless explicitly drawn in Image 1.
5. COMPLETE EXTERNAL LOADS & CONCENTRATED MOMENTS AUDIT (CRITICAL!):
   Compare EVERY load in Image 1 against the red/amber/purple load markings in Image 2 AND the previous load arrays below (DO NOT drop valid loads like UDL q or moment M when adding missing loads!):
   - TOP CHORD & CANTILEVER LOADS: Are ALL downward/angled arrows at top joints (e.g. 50 kN at C, 20 kN at D) and ALL distributed loads (q kN/m rectangular/triangular arrow banks, e.g. 40 kN/m on W-A) present in "nodalLoads" / "distributedLoads"?
   - BOTTOM CHORD HANGING/POINTING LOADS: Look BELOW the bottom chord joints! Are ANY downward arrows pulling below bottom joints (e.g. 25 kN ↓ below node F) missing from "nodalLoads"? ADD THEM (fy negative)!
   - COLUMN & BEAM POINT LOADS: Check EVERY vertical column and horizontal/inclined beam for mid-span/mid-height arrows ("pointLoads" with exact direction AND angleDeg: "right"/0=→, "down"/90=↓, "left"/180=←, "up"/-90=↑). Compare EVERY red arrow direction in Image 2 against Image 1 — if a force points UP (↑), RIGHT (→), or LEFT (←) in Image 1, Image 2 MUST point that EXACT same direction!
   - DISTRIBUTED LOAD DIRECTIONS: Check EVERY amber UDL arrow bank in Image 2 vs Image 1! Vertical downward gravity loads (even on inclined beams) MUST use direction:"down" (↓); horizontal leftward wind loads on the right face of a vertical column MUST use direction:"left" (←); horizontal rightward wind loads MUST use direction:"right" (→); upward UDLs MUST use direction:"up" (↑).
   - CONCENTRATED MOMENT ARCS (CW / CCW): Scan EVERY column (especially right-hand vertical members like D-E!), beam, and joint in Image 1 for ANY curved moment arrow labeled in kN·m or kNm (e.g. 60 kN·m clockwise ↻ on column DE)! Put it in "momentLoads" (or nodalLoads.mz) with negative magnitude (-60) for CLOCKWISE and positive for COUNTER-CLOCKWISE! Make sure any member carrying a mid-span pointLoad, distributedLoad, or momentLoad has memberType="beam" or "column" (NOT "truss").

Previous nodes (${finalClean.cleanNodes.length}): ${JSON.stringify(
        finalClean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support }))
      )}
${
  finalClean.cleanMembers.length >= Math.round(finalClean.cleanNodes.length * 1.25) ||
  finalClean.rawParsed.structureType !== 'truss'
    ? `Previous members (${finalClean.cleanMembers.length}): ${JSON.stringify(
        finalClean.cleanMembers.map((m) => ({ id: m.id, s: m.startNodeId, e: m.endNodeId, t: m.memberType }))
      )}`
    : `(Previous member list was critically incomplete at ${finalClean.cleanMembers.length} bars — trace EVERY single bar fresh across ALL bays of Image 1!)`
}
Previous nodalLoads (${finalClean.cleanNodalLoads.length}): ${JSON.stringify(finalClean.cleanNodalLoads)}
Previous pointLoads (${finalClean.cleanPointLoads.length}): ${JSON.stringify(finalClean.cleanPointLoads)}
Previous distributedLoads (${finalClean.cleanDistLoads.length}): ${JSON.stringify(finalClean.cleanDistLoads)}
Previous momentLoads (${finalClean.cleanMomentLoads.length}): ${JSON.stringify(finalClean.cleanMomentLoads)}

Return the 100% geometrically and load-accurate JSON model matching Image 1.

${instruction}`;

      try {
        const repairParts = wireframePart
          ? [parts[0], wireframePart, { text: repairPrompt }]
          : [parts[0], { text: repairPrompt }];
        const { result: responseNext, modelUsed: modelUsedNext } = await runWithModelFallbackAndRetry(
          (modelName) =>
            generateWithActiveTransport({
              model: modelName,
              contents: { parts: repairParts },
              config: {
                thinkingConfig: { thinkingLevel: 'HIGH' },
                responseMimeType: 'application/json',
                responseSchema: recognitionSchema,
              },
            }),
          bestAudit.issues.length > 0 ? undefined : finalModelUsed
        );
        const parsedNext = JSON.parse((responseNext.text ?? '{}').trim()) as Record<string, unknown>;
        const cleanNext = sanitizeRecognized(parsedNext);
        const auditNext = auditTopology(cleanNext);
        lastAttemptHadIssues = auditNext.issues.length > 0;
        console.log(
          `AI OCR Pass-${pass} loads: nodal=${cleanNext.cleanNodalLoads.length}, point=${cleanNext.cleanPointLoads.length}, dist=${cleanNext.cleanDistLoads.length}, moment=${cleanNext.cleanMomentLoads.length}, score=${auditNext.score}`
        );
        const nextLoadCount =
          cleanNext.cleanNodalLoads.length +
          cleanNext.cleanPointLoads.length +
          cleanNext.cleanDistLoads.length +
          cleanNext.cleanMomentLoads.length;
        const bestLoadCount =
          finalClean.cleanNodalLoads.length +
          finalClean.cleanPointLoads.length +
          finalClean.cleanDistLoads.length +
          finalClean.cleanMomentLoads.length;
        if (
          cleanNext.cleanNodes.length >= 2 &&
          cleanNext.cleanMembers.length >= 1 &&
          (auditNext.score > bestAudit.score ||
            (auditNext.score === bestAudit.score &&
              (nextLoadCount >= bestLoadCount || auditNext.issues.length < bestAudit.issues.length)))
        ) {
          finalClean = cleanNext;
          finalModelUsed = modelUsedNext;
          bestAudit = auditNext;
        }
      } catch (repairErr) {
        console.warn(`AI OCR Pass-${pass} visual-diff warning:`, repairErr);
        break;
      }
    }

    sendJson(res, 200, {
      ...finalClean.rawParsed,
      nodes: finalClean.cleanNodes,
      members: finalClean.cleanMembers,
      pointLoads: finalClean.cleanPointLoads,
      distributedLoads: finalClean.cleanDistLoads,
      momentLoads: finalClean.cleanMomentLoads,
      nodalLoads: finalClean.cleanNodalLoads,
      modelUsed: finalModelUsed,
    });
  } catch (err: unknown) {
    console.error('AI recognize error:', err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
}

export async function handleAiChat(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const { message, history, modelSummary, solverContext } = await readJsonBody<{
      message: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      modelSummary: string;
      solverContext: string;
    }>(req);

    if (!message || !message.trim()) {
      sendJson(res, 400, { error: 'Message is required.' });
      return;
    }

    const systemInstruction = `You are SURYASTRUCT AI Engineering Tutor — an expert Civil & Structural Engineering Professor.
Answer the student's question in clear, educational Indonesian (or English if they ask in English) based STRICTLY on the verified computational solver results below.
NEVER invent or contradict calculated numbers. Explain physical intuition, equilibrium equations, why N/Q/M behave the way they do, and relate math to real structural behavior.

ACTIVE STRUCTURAL MODEL:
${modelSummary}

VERIFIED COMPUTATIONAL SOLVER RESULTS:
${solverContext}`;

    const historyText = (history || [])
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'Mahasiswa' : 'Tutor'}: ${h.text}`)
      .join('\n');

    const { result: response } = await runWithModelFallbackAndRetry((modelName) =>
      generateWithActiveTransport({
        model: modelName,
        contents: `${historyText ? `Riwayat percakapan:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa: ${message}`,
        config: {
          systemInstruction,
        },
      })
    );

    sendJson(res, 200, { reply: response.text || 'Maaf, tidak ada respons yang dihasilkan.' });
  } catch (err: unknown) {
    console.error('AI chat error:', err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
}

export async function handleAiTutorAnalogy(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const { modelSummary, solverContext } = await readJsonBody<{
      modelSummary: string;
      solverContext: string;
    }>(req);

    const { result: response } = await runWithModelFallbackAndRetry((modelName) =>
      generateWithActiveTransport({
        model: modelName,
        contents: `Buat analogi visual dunia nyata dan penjelasan konseptual terstruktur untuk persoalan struktur berikut agar mahasiswa teknik sipil langsung memahami mekanisme gaya, reaksi, geser, momen lentur, dan deformasi:\n\nModel:\n${modelSummary}\n\nHasil Solver:\n${solverContext}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: SchemaType.OBJECT,
            properties: {
              analogyTitle: { type: SchemaType.STRING },
              realWorldExample: { type: SchemaType.STRING },
              whyReactionsOccur: { type: SchemaType.STRING },
              whyShearChanges: { type: SchemaType.STRING },
              whyMomentPeaks: { type: SchemaType.STRING },
              loadShearMomentRelation: { type: SchemaType.STRING },
            },
            required: [
              'analogyTitle',
              'realWorldExample',
              'whyReactionsOccur',
              'whyShearChanges',
              'whyMomentPeaks',
              'loadShearMomentRelation',
            ],
          },
        },
      })
    );

    sendJson(res, 200, JSON.parse((response.text ?? '{}').trim()));
  } catch (err: unknown) {
    console.error('AI tutor analogy error:', err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
}
