import { createHash } from 'node:crypto';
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
  apiKey?: string;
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

export function getConfiguredGeminiKeys(): string[] {
  const candidates: string[] = [];
  const pushKey = (raw?: string) => {
    const trimmed = (raw || '').trim();
    if (!trimmed || trimmed === 'MY_GEMINI_API_KEY') return;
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
  const apiKey = params.apiKey || getConfiguredGeminiKeys()[0];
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
        ? AbortSignal.timeout(
            process.env.VERCEL
              ? params.model === PRIMARY_MODEL
                ? 14_000
                : 20_000
              : params.model === PRIMARY_MODEL
                ? 16_000
                : 24_000
          )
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
  const keys = getConfiguredGeminiKeys();
  if (keys.length === 0 && !customGenerateFn) {
    return Promise.reject(new Error('GEMINI_API_KEY is not configured in the server environment.'));
  }
  if (customGenerateFn) {
    return customGenerateFn({
      ...params,
      apiKey: params.apiKey || keys[0],
    });
  }
  return callGeminiRest(params);
}

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
let primaryCooldownUntil = 0;
const keyCooldownUntil = new Map<string, number>();
let keyRotationCursor = 0;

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

function pickOrderedKeys(): string[] {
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

async function runWithModelFallbackAndRetry<T>(
  operation: (modelName: string, apiKey?: string) => Promise<T>,
  preferredModel?: string,
  deadlineMs = Date.now() + 45_000
): Promise<{ result: T; modelUsed: string }> {
  const now = Date.now();
  const primaryActive = now >= primaryCooldownUntil && preferredModel !== FALLBACK_MODEL;
  const orderedKeys = pickOrderedKeys();
  const keyPool: Array<string | undefined> = orderedKeys.length > 0 ? orderedKeys : [undefined];

  const baseModels = primaryActive
    ? [PRIMARY_MODEL, FALLBACK_MODEL]
    : [FALLBACK_MODEL, PRIMARY_MODEL];

  const attempts: Array<{ model: string; apiKey?: string; waitBeforeMs: number }> = [];
  for (const model of baseModels) {
    for (const apiKey of keyPool) {
      attempts.push({ model, apiKey, waitBeforeMs: 0 });
    }
  }
  // Add one short backoff retry on fallback model if all keys hit transient limits
  attempts.push({ model: FALLBACK_MODEL, apiKey: keyPool[0], waitBeforeMs: 900 });

  const exhaustedModels = new Set<string>();
  const exhaustedKeyModels = new Set<string>();
  let lastErr: unknown;
  let lastWasImmediateSkip = false;
  let timeoutRetries = 0;

  for (const step of attempts) {
    const kmKey = `${step.model}::${step.apiKey || 'default'}`;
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
        if (step.model === PRIMARY_MODEL) primaryCooldownUntil = Date.now() + 300_000;
      } else if (parsed.code === 429) {
        exhaustedKeyModels.add(kmKey);
        if (step.apiKey) {
          keyCooldownUntil.set(step.apiKey, Date.now() + 65_000);
        }
        // Cool primary model only when single-key or all keys rate-limited on it
        if (step.model === PRIMARY_MODEL && keyPool.length <= 1) {
          primaryCooldownUntil = Date.now() + 180_000;
          exhaustedModels.add(PRIMARY_MODEL);
        }
        lastWasImmediateSkip = true;
      } else if (parsed.code === 403 || parsed.code === 400) {
        exhaustedKeyModels.add(kmKey);
        if (step.apiKey && parsed.code === 403) {
          keyCooldownUntil.set(step.apiKey, Date.now() + 300_000);
        }
        // Rotate to another key if multiple exist; only throw immediately if last option
        const hasAnotherKey = keyPool.some((k) => k !== step.apiKey && !exhaustedKeyModels.has(`${step.model}::${k || 'default'}`));
        if (!parsed.retryable && !hasAnotherKey) {
          throw err;
        }
        lastWasImmediateSkip = true;
      } else if (parsed.code === 504) {
        timeoutRetries += 1;
        if (step.model === PRIMARY_MODEL) {
          primaryCooldownUntil = Date.now() + 120_000;
          exhaustedModels.add(PRIMARY_MODEL);
          lastWasImmediateSkip = true;
        } else if (timeoutRetries >= 2) {
          break;
        }
      } else if (step.model === PRIMARY_MODEL && parsed.retryable) {
        primaryCooldownUntil = Date.now() + 180_000;
        lastWasImmediateSkip = true;
      }
      console.warn(`Gemini attempt failed on ${step.model} (code ${parsed.code}), rotating key/model...`);
    }
  }
  throw lastErr;
}

const RECOGNIZE_CACHE_MAX = 32;
const RECOGNIZE_CACHE_TTL_MS = 20 * 60_000;
const recognizeCache = new Map<string, { timestamp: number; payload: Record<string, unknown> }>();
const inFlightRecognize = new Map<string, Promise<Record<string, unknown>>>();

function getCachedRecognize(cacheKey: string): Record<string, unknown> | null {
  const entry = recognizeCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > RECOGNIZE_CACHE_TTL_MS) {
    recognizeCache.delete(cacheKey);
    return null;
  }
  // Refresh LRU order
  recognizeCache.delete(cacheKey);
  recognizeCache.set(cacheKey, entry);
  return entry.payload;
}

function setCachedRecognize(cacheKey: string, payload: Record<string, unknown>): void {
  if (recognizeCache.size >= RECOGNIZE_CACHE_MAX) {
    const oldestKey = recognizeCache.keys().next().value;
    if (oldestKey) recognizeCache.delete(oldestKey);
  }
  recognizeCache.set(cacheKey, { timestamp: Date.now(), payload });
}

export function handleHealth(_req: ApiRequest, res: ApiResponse): void {
  const keys = getConfiguredGeminiKeys();
  sendJson(res, 200, { ok: true, hasGeminiKey: keys.length > 0, keyPoolSize: keys.length });
}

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
              profileMentions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
            },
            required: ['number', 'question'],
          },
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
            required: ['id', 'label', 'startNodeId', 'endNodeId', 'memberType'],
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
      const cleanNodes: CleanNode[] = [];
      const nodeAliasMap = new Map<string, string>();
      for (let idx = 0; idx < rawNodes.length; idx++) {
        const n = rawNodes[idx];
        const rawId = String(n.id || `n${idx + 1}`).trim() || `n${idx + 1}`;
        const nx = Number.isFinite(Number(n.x)) ? Number(n.x) : 0;
        const ny = Number.isFinite(Number(n.y)) ? Number(n.y) : 0;
        const nSupp = ['none', 'pin', 'roller', 'roller_x', 'fixed'].includes(String(n.support))
          ? String(n.support)
          : 'none';
        // Merge accidental duplicate-coordinate nodes emitted at the exact same joint
        const coordDup = cleanNodes.find((existing) => Math.hypot(existing.x - nx, existing.y - ny) < 0.05);
        if (coordDup) {
          if (coordDup.support === 'none' && nSupp !== 'none') {
            coordDup.support = nSupp;
          }
          if (!nodeAliasMap.has(rawId)) nodeAliasMap.set(rawId, coordDup.id);
          continue;
        }
        let id = rawId;
        if (seenNodeIds.has(id)) {
          let suffix = 2;
          while (seenNodeIds.has(`${id}_${suffix}`)) suffix += 1;
          id = `${id}_${suffix}`;
        }
        seenNodeIds.add(id);
        cleanNodes.push({
          ...n,
          id,
          label: String(n.label || id),
          x: nx,
          y: ny,
          support: nSupp,
        });
      }

      const validNodeMap = new Map<string, CleanNode>(cleanNodes.map((n) => [n.id, n]));
      const labelCounts = new Map<string, number>();
      for (const n of cleanNodes) {
        const l = n.label.trim().toLowerCase();
        labelCounts.set(l, (labelCounts.get(l) ?? 0) + 1);
      }
      const labelLookup = new Map<string, string>();
      for (const n of cleanNodes) {
        const lowerLabel = n.label.trim().toLowerCase();
        // Only register unambiguous unique labels in labelLookup
        if ((labelCounts.get(lowerLabel) ?? 0) === 1 && !labelLookup.has(lowerLabel)) {
          labelLookup.set(lowerLabel, n.id);
        }
        const stripped = n.id.replace(/^n/i, '').toLowerCase();
        if (stripped && !labelLookup.has(stripped)) labelLookup.set(stripped, n.id);
      }

      const resolveNodeId = (ref: string): string => {
        const trimmed = ref.trim();
        if (validNodeMap.has(trimmed)) return trimmed;
        if (nodeAliasMap.has(trimmed)) return nodeAliasMap.get(trimmed)!;
        const lower = trimmed.toLowerCase();
        if (labelLookup.has(lower)) return labelLookup.get(lower)!;
        const withPrefix = `n${trimmed}`;
        if (validNodeMap.has(withPrefix)) return withPrefix;
        if (nodeAliasMap.has(withPrefix)) return nodeAliasMap.get(withPrefix)!;
        return '';
      };

      const seenMemberIds = new Set<string>();
      const seenEdgePairs = new Set<string>();
      const flippedMemberIds = new Set<string>();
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

          // Enforce canonical orientation (left-to-right for beams/inclined, bottom-to-top for columns)
          // so local coordinates, load ratios, and SvgDiagramCanvas N/Q/M offsets never invert!
          const dx = n2.x - n1.x;
          const dy = n2.y - n1.y;
          const needsCanonicalFlip =
            (Math.abs(dx) > 0.05 && dx < 0) ||
            (Math.abs(dx) <= 0.05 && dy < 0);
          const finalStartId = needsCanonicalFlip ? eId : sId;
          const finalEndId = needsCanonicalFlip ? sId : eId;
          const finalN1 = needsCanonicalFlip ? n2 : n1;
          const finalN2 = needsCanonicalFlip ? n1 : n2;
          if (needsCanonicalFlip) {
            flippedMemberIds.add(id);
          }

          let cleanLabel = String(m.label || `${finalN1.label}-${finalN2.label}`);
          if (needsCanonicalFlip && cleanLabel === `${n1.label}-${n2.label}`) {
            cleanLabel = `${finalN1.label}-${finalN2.label}`;
          }

          const defaultMemberType = rawParsed.structureType === 'truss' ? 'truss' : 'beam';
          return {
            ...m,
            id,
            label: cleanLabel,
            startNodeId: finalStartId,
            endNodeId: finalEndId,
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

      // Remove redundant full-span members that overlap existing shorter collinear sub-chains (e.g. A->C emitted alongside A->B and B->C)
      const redundantParentSubMap = new Map<
        string,
        Array<{ sub: CleanMember; tStart: number; tEnd: number }>
      >();
      const redundantParentIds = new Set<string>();
      for (const m of cleanMembers) {
        const a = validNodeMap.get(m.startNodeId);
        const b = validNodeMap.get(m.endNodeId);
        if (!a || !b) continue;
        const ux = b.x - a.x;
        const uy = b.y - a.y;
        const lenSq = ux * ux + uy * uy;
        const len = Math.sqrt(lenSq);
        if (len < 1e-4) continue;

        const collinearSegments: Array<{ sub: CleanMember; tStart: number; tEnd: number }> = [];
        for (const other of cleanMembers) {
          if (other.id === m.id) continue;
          const o1 = validNodeMap.get(other.startNodeId);
          const o2 = validNodeMap.get(other.endNodeId);
          if (!o1 || !o2) continue;
          const t1 = ((o1.x - a.x) * ux + (o1.y - a.y) * uy) / lenSq;
          const t2 = ((o2.x - a.x) * ux + (o2.y - a.y) * uy) / lenSq;
          const perp1 = Math.abs((o1.x - a.x) * uy - (o1.y - a.y) * ux) / len;
          const perp2 = Math.abs((o2.x - a.x) * uy - (o2.y - a.y) * ux) / len;
          if (perp1 > 0.05 || perp2 > 0.05) continue;
          const tMin = Math.min(t1, t2);
          const tMax = Math.max(t1, t2);
          if (tMin >= -0.02 && tMax <= 1.02 && tMax - tMin < 0.98 && tMax - tMin > 0.02) {
            collinearSegments.push({ sub: other, tStart: t1, tEnd: t2 });
          }
        }
        if (collinearSegments.length >= 2) {
          const sorted = [...collinearSegments].sort(
            (s1, s2) => Math.min(s1.tStart, s1.tEnd) - Math.min(s2.tStart, s2.tEnd)
          );
          let coveredUntil = 0;
          let isFullyCovered = true;
          for (const seg of sorted) {
            const sMin = Math.min(seg.tStart, seg.tEnd);
            const sMax = Math.max(seg.tStart, seg.tEnd);
            if (sMin > coveredUntil + 0.03) {
              isFullyCovered = false;
              break;
            }
            coveredUntil = Math.max(coveredUntil, sMax);
          }
          if (isFullyCovered && coveredUntil >= 0.97) {
            redundantParentIds.add(m.id);
            redundantParentSubMap.set(m.id, sorted);
          }
        }
      }
      const dedupedMembers =
        redundantParentIds.size > 0
          ? cleanMembers.filter((m) => !redundantParentIds.has(m.id))
          : cleanMembers;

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

      const promotedNodalLoads: Array<{
        id: string;
        nodeId: string;
        fx: number;
        fy: number;
        mz: number;
        label?: string;
        [key: string]: unknown;
      }> = [];

      const remapMemberLoadRatio = (
        memberId: string,
        posRatio: number
      ): { targetMemberId: string; mappedRatio: number } => {
        const subs = redundantParentSubMap.get(memberId);
        if (!subs || subs.length === 0) {
          return { targetMemberId: memberId, mappedRatio: posRatio };
        }
        const match =
          subs.find(
            (seg) =>
              posRatio >= Math.min(seg.tStart, seg.tEnd) - 0.02 &&
              posRatio <= Math.max(seg.tStart, seg.tEnd) + 0.02
          ) || subs[0];
        const span = match.tEnd - match.tStart;
        const localRatio = Math.abs(span) > 1e-4 ? (posRatio - match.tStart) / span : 0.5;
        return {
          targetMemberId: match.sub.id,
          mappedRatio: Math.max(0, Math.min(1, Number(localRatio.toFixed(6)))),
        };
      };

      const lookupSet = new Map<string, CleanMember>(dedupedMembers.map((m) => [m.id, m]));
      const remapResolvedMember = (resolved: CleanMember | undefined, rawRatio: number) => {
        if (!resolved) return null;
        if (!redundantParentIds.has(resolved.id)) {
          return { member: resolved, ratio: rawRatio };
        }
        const { targetMemberId, mappedRatio } = remapMemberLoadRatio(resolved.id, rawRatio);
        const subMember = lookupSet.get(targetMemberId);
        return subMember ? { member: subMember, ratio: mappedRatio } : null;
      };

      const cleanPointLoads = (Array.isArray(rawParsed.pointLoads) ? rawParsed.pointLoads : [])
        .map((l: Record<string, unknown>, idx: number) => {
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
          const rawPosRatio = Number(l.positionRatio);
          let posRatio = Math.max(0, Math.min(1, Number.isFinite(rawPosRatio) ? rawPosRatio : 0.5));
          if (flippedMemberIds.has(resolved.id)) {
            posRatio = Number((1 - posRatio).toFixed(6));
          }
          const remapped = remapResolvedMember(resolved, posRatio);
          const finalMember = remapped ? remapped.member : resolved;
          posRatio = remapped ? remapped.ratio : posRatio;
          // Promote endpoint loads (ratio <= 0.015 or >= 0.985) directly onto joint nodalLoads
          if (posRatio <= 0.015 || posRatio >= 0.985) {
            const targetNodeId = posRatio <= 0.015 ? finalMember.startNodeId : finalMember.endNodeId;
            const { fx, fy } = resolvePointLoadVector(mag, angleDeg);
            promotedNodalLoads.push({
              id: String(l.id || `nl_pt_${idx + 1}`),
              nodeId: targetNodeId,
              fx: Number(fx.toFixed(4)),
              fy: Number(fy.toFixed(4)),
              mz: 0,
              label: l.label ? String(l.label) : undefined,
            });
            return null;
          }
          return {
            ...l,
            memberId: finalMember.id,
            positionRatio: posRatio,
            magnitude: mag,
            angleDeg,
            direction: finalDir,
          };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      interface CleanDistLoad {
        id?: unknown;
        memberId: string;
        startRatio: number;
        endRatio: number;
        startMag: number;
        endMag: number;
        direction: NonNullable<DistributedLoad['direction']>;
        [key: string]: unknown;
      }

      const cleanDistLoads: CleanDistLoad[] = (
        Array.isArray(rawParsed.distributedLoads) ? rawParsed.distributedLoads : []
      )
        .map((l: Record<string, unknown>): CleanDistLoad | null => {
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
          const rawStartRatio = Number(l.startRatio);
          const rawEndRatio = Number(l.endRatio);
          let startRatio = Math.max(0, Math.min(1, Number.isFinite(rawStartRatio) ? rawStartRatio : 0));
          let endRatio = Math.max(0, Math.min(1, Number.isFinite(rawEndRatio) ? rawEndRatio : 1));
          if (startRatio > endRatio) {
            [startRatio, endRatio] = [endRatio, startRatio];
            [sMag, eMag] = [eMag, sMag];
          }
          if (flippedMemberIds.has(resolved.id)) {
            const flippedStart = Number((1 - endRatio).toFixed(6));
            const flippedEnd = Number((1 - startRatio).toFixed(6));
            startRatio = flippedStart;
            endRatio = flippedEnd;
            [sMag, eMag] = [eMag, sMag];
          }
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
        .filter((l): l is CleanDistLoad => l !== null);

      const cleanMomentLoads = (
        Array.isArray(rawParsed.momentLoads) ? rawParsed.momentLoads : []
      )
        .map((l: Record<string, unknown>) => {
          const resolved = resolveMember(String(l.memberId || ''));
          const mag = Number(l.magnitude) || 0;
          if (!resolved || Math.abs(mag) <= 1e-4) return null;
          const rawPosRatio = Number(l.positionRatio);
          let posRatio = Math.max(0, Math.min(1, Number.isFinite(rawPosRatio) ? rawPosRatio : 0.5));
          if (flippedMemberIds.has(resolved.id)) {
            posRatio = Number((1 - posRatio).toFixed(6));
          }
          const remapped = remapResolvedMember(resolved, posRatio);
          const finalMember = remapped ? remapped.member : resolved;
          posRatio = remapped ? remapped.ratio : posRatio;
          return { ...l, memberId: finalMember.id, positionRatio: posRatio, magnitude: mag };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      // Rewire any distributed loads on a removed redundant parent span onto covered sub-members proportionally
      const remappedDistLoads: CleanDistLoad[] = [];
      for (const dl of cleanDistLoads) {
        const mId = String(dl.memberId || '');
        const subs = redundantParentSubMap.get(mId);
        if (!subs || subs.length === 0) {
          remappedDistLoads.push(dl);
          continue;
        }
        const dlStart = Number(dl.startRatio ?? 0);
        const dlEnd = Number(dl.endRatio ?? 1);
        const dlStartMag = Number(dl.startMag ?? 0);
        const dlEndMag = Number(dl.endMag ?? dlStartMag);
        for (let idx = 0; idx < subs.length; idx += 1) {
          const seg = subs[idx];
          const sMin = Math.min(seg.tStart, seg.tEnd);
          const sMax = Math.max(seg.tStart, seg.tEnd);
          const oStart = Math.max(dlStart, sMin);
          const oEnd = Math.min(dlEnd, sMax);
          if (oEnd - oStart <= 0.01) continue;
          const totalSpan = Math.max(1e-4, dlEnd - dlStart);
          const qAtStart = dlStartMag + ((dlEndMag - dlStartMag) * (oStart - dlStart)) / totalSpan;
          const qAtEnd = dlStartMag + ((dlEndMag - dlStartMag) * (oEnd - dlStart)) / totalSpan;
          const subSpan = seg.tEnd - seg.tStart;
          let r1 = Math.abs(subSpan) > 1e-4 ? (oStart - seg.tStart) / subSpan : 0;
          let r2 = Math.abs(subSpan) > 1e-4 ? (oEnd - seg.tStart) / subSpan : 1;
          let q1 = qAtStart;
          let q2 = qAtEnd;
          if (r1 > r2) {
            [r1, r2] = [r2, r1];
            [q1, q2] = [q2, q1];
          }
          remappedDistLoads.push({
            ...dl,
            id: `${String(dl.id || 'dl')}_s${idx + 1}`,
            memberId: seg.sub.id,
            startRatio: Math.max(0, Math.min(1, Number(r1.toFixed(6)))),
            endRatio: Math.max(0, Math.min(1, Number(r2.toFixed(6)))),
            startMag: Number(q1.toFixed(4)),
            endMag: Number(q2.toFixed(4)),
          });
        }
      }

      // Any truss-tagged member carrying intermediate transverse/moment/distributed loads MUST behave as flexural beam/column
      const flexuralMemberIds = new Set<string>([
        ...cleanPointLoads.map((l) => l.memberId),
        ...remappedDistLoads.map((l) => String(l.memberId)),
        ...cleanMomentLoads.map((l) => l.memberId),
      ]);
      for (const m of dedupedMembers) {
        if (m.memberType === 'truss' && flexuralMemberIds.has(m.id)) {
          const n1 = validNodeMap.get(m.startNodeId);
          const n2 = validNodeMap.get(m.endNodeId);
          const isVertical = n1 && n2 && Math.abs(n2.x - n1.x) < 0.25;
          m.memberType = isVertical ? 'column' : 'beam';
        }
      }

      const rawCleanNodalLoads = (Array.isArray(rawParsed.nodalLoads) ? rawParsed.nodalLoads : [])
        .map((l: Record<string, unknown>) => {
          const resolved = resolveNodeId(String(l.nodeId || ''));
          const fx = Number(l.fx) || 0;
          const fy = Number(l.fy) || 0;
          const mz = Number(l.mz) || 0;
          if (!resolved || Math.hypot(fx, fy, mz) <= 1e-4) return null;
          return { ...l, nodeId: resolved, fx, fy, mz };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      const cleanNodalLoads = [...rawCleanNodalLoads];
      for (const promoted of promotedNodalLoads) {
        const duplicate = cleanNodalLoads.some(
          (nl) =>
            nl.nodeId === promoted.nodeId &&
            Math.hypot(nl.fx - promoted.fx, nl.fy - promoted.fy, nl.mz - promoted.mz) < 0.05
        );
        if (!duplicate) {
          cleanNodalLoads.push(promoted);
        }
      }

      return {
        rawParsed,
        cleanNodes,
        cleanMembers: dedupedMembers,
        cleanPointLoads,
        cleanDistLoads: remappedDistLoads,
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
          positionRatio: Number.isFinite(Number(l.positionRatio)) ? Number(l.positionRatio) : 0.5,
          magnitude: Number(l.magnitude) || 0,
          angleDeg: Number(l.angleDeg ?? 90),
          direction: (l.direction as PointLoad['direction']) || undefined,
          label: l.label ? String(l.label) : undefined,
        })),
        ...clean.cleanDistLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `d${i + 1}`),
          type: 'distributed' as const,
          memberId: String(l.memberId),
          startRatio: Number.isFinite(Number(l.startRatio)) ? Number(l.startRatio) : 0,
          endRatio: Number.isFinite(Number(l.endRatio)) ? Number(l.endRatio) : 1,
          startMag: Number(l.startMag) || 0,
          endMag: Number(l.endMag) || 0,
          direction: (l.direction as DistributedLoad['direction']) || 'down',
          label: l.label ? String(l.label) : undefined,
        })),
        ...clean.cleanMomentLoads.map((l: Record<string, unknown>, i: number) => ({
          id: String(l.id || `ml${i + 1}`),
          type: 'moment' as const,
          memberId: String(l.memberId),
          positionRatio: Number.isFinite(Number(l.positionRatio)) ? Number(l.positionRatio) : 0.5,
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
                  qh <= 2.8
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

      // Cross-check extracted text/title against structured load arrays & supports so mentioned features are never dropped or flipped
      const descText = `${String(clean.rawParsed.title || '')} ${String(clean.rawParsed.extractedProblemText || '')}`.toLowerCase();
      let consistencyPenalty = 0;
      if (/(merata|terdistribusi|kN\/m|kn\/m|udl)/i.test(descText) && clean.cleanDistLoads.length === 0) {
        consistencyPenalty += 180;
        issues.push(
          `CONSISTENCY ERROR: Problem text/title mentions a distributed load ("merata" / "kN/m"), but "distributedLoads" is EMPTY []. Inspect Image 1 (e.g. overhang/cantilever or beam) and populate "distributedLoads" immediately!`
        );
      }
      if (
        /(segitiga|triangular|trapesium|linearly varying)/i.test(descText) &&
        clean.cleanDistLoads.length > 0 &&
        clean.cleanDistLoads.every((d) => Math.abs((Number(d.startMag) || 0) - (Number(d.endMag) || 0)) < 0.05)
      ) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes a triangular/trapezoidal distributed load, but startMag equals endMag! Set exact varying startMag -> endMag (e.g. 0 -> q or q -> 0).`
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
      if (/(jepit|kantilever|cantilever)/i.test(descText) && clean.cleanNodes.every((n) => n.support !== 'fixed')) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem mentions fixed/cantilever ("jepit"), but NO node has support="fixed"!`
        );
      }
      if (
        /(angin|horizontal|mendatar|ke kanan|ke kiri)/i.test(descText) &&
        clean.cleanNodalLoads.every((l) => Math.abs(l.fx) <= 1e-4) &&
        clean.cleanPointLoads.every((l) => l.direction !== 'left' && l.direction !== 'right' && l.direction !== 'angled') &&
        clean.cleanDistLoads.every((l) => l.direction !== 'left' && l.direction !== 'right' && l.direction !== 'local_perp')
      ) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes horizontal/lateral loading ("horizontal"/"angin"/"ke kanan"/"ke kiri"), but no load has horizontal Fx or direction "left"/"right"!`
        );
      }
      if (
        /(ke atas|mengangkat|upward)/i.test(descText) &&
        clean.cleanNodalLoads.every((l) => l.fy <= 1e-4) &&
        clean.cleanPointLoads.every((l) => l.direction !== 'up' && Number(l.angleDeg) !== -90) &&
        clean.cleanDistLoads.every((l) => l.direction !== 'up')
      ) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes an upward load ("ke atas"), but no load has upward fy>0 or direction="up" / angleDeg=-90!`
        );
      }
      if (
        /(miring|sudut|\b\d{1,2}\s*°)/i.test(descText) &&
        clean.cleanNodalLoads.every((l) => Math.abs(l.fx) <= 1e-4) &&
        clean.cleanPointLoads.every((l) => l.direction !== 'angled' && (Math.abs(Math.abs(Number(l.angleDeg)) - 90) < 1 || Number(l.angleDeg) === 0 || Number(l.angleDeg) === 180))
      ) {
        consistencyPenalty += 130;
        issues.push(
          `CONSISTENCY ERROR: Problem mentions an angled/inclined force ("miring"/"sudut"/degrees), yet ALL forces are purely vertical/horizontal! Extract exact angled vector (direction="angled" + angleDeg or both fx and fy components).`
        );
      }
      // Flag likely joint-aligned load accidentally misplaced at intermediate mid-span pointLoads
      if (clean.cleanPointLoads.length > 0) {
        const missingJointLoads = clean.cleanNodes.filter((n) => {
          if (n.support !== 'none') return false;
          const lbl = n.label.trim().toLowerCase();
          if (lbl.length !== 1 || !/^[a-z]$/.test(lbl)) return false;
          const mentionsJointLoad = new RegExp(`(?:titik|simpul|joint|di|pada)\\s+${lbl}\\b[^.;\\n]{0,40}\\bkn\\b`, 'i').test(descText);
          if (!mentionsJointLoad) return false;
          return !clean.cleanNodalLoads.some((nl) => nl.nodeId === n.id);
        });
        if (missingJointLoads.length > 0) {
          consistencyPenalty += 140;
          issues.push(
            `CONSISTENCY ERROR: Problem text states a concentrated force acting directly at joint(s) ${missingJointLoads.map((n) => `${n.label}(${n.id})`).join(', ')}, but nodalLoads has no load there while pointLoads is non-empty. Move any joint-aligned force into nodalLoads!`
          );
        }
      }
      // Flag unequal support elevation risk if all supports share y=0 while non-zero differing column heights are described
      const supportNodes = clean.cleanNodes.filter((n) => n.support !== 'none');
      if (
        stype !== 'truss' &&
        supportNodes.length >= 2 &&
        supportNodes.every((n) => Math.abs(n.y) < 0.05) &&
        /\bkolom\b[^.\n]{0,40}\b(\d+(?:[.,]\d+)?)\s*m\b/i.test(descText)
      ) {
        const colHeights = [...descText.matchAll(/\bkolom\b[^.\n]{0,40}\b(\d+(?:[.,]\d+)?)\s*m\b/gi)]
          .map((m) => Number(m[1].replace(',', '.')))
          .filter((v) => Number.isFinite(v) && v > 0);
        if (colHeights.some((ch) => Math.abs(ch - maxY) > 0.5)) {
          consistencyPenalty += 120;
          issues.push(
            `CONSISTENCY ERROR: Text mentions a column height (${colHeights.join('m, ')}m) different from frame elevation maxY=${maxY}m, yet ALL supports are placed at y=0! Check if one support rests at a higher elevation (e.g. y = ${maxY} - ${colHeights[0]}).`
          );
        }
      }

      const score =
        (solverValid && maxDeflMM <= 250 ? 1000 : 0) +
        (totalExtractedLoads > 0 ? 120 : -300) -
        consistencyPenalty +
        (isolated.length === 0 ? 150 : -isolated.length * 35) +
        (components <= 1 ? 120 : -components * 50) -
        (underConnectedTruss ? 450 : 0) -
        unbracedQuads.length * 40 -
        collinearUnbraced.length * 40 -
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
    const { imageBase64, mimeType, problemText, bypassCache } = await readJsonBody<{
      imageBase64?: string;
      mimeType?: string;
      problemText?: string;
      bypassCache?: boolean;
    }>(req);

    if (!imageBase64 && (!problemText || !problemText.trim())) {
      sendJson(res, 400, { error: 'Unggah gambar/PDF soal atau isi deskripsi soal terlebih dahulu.' });
      return;
    }

    const ALLOWED_MIME_TYPES = new Set([
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
    ]);
    if (imageBase64 && mimeType && !ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
      sendJson(res, 400, { error: 'Format file tidak didukung. Gunakan JPG, PNG, WEBP, GIF, atau PDF.' });
      return;
    }

    const cleanedBase64 =
      imageBase64 && mimeType
        ? imageBase64.includes(',')
          ? imageBase64.split(',')[1]
          : imageBase64
        : '';
    if (cleanedBase64.length > 22_000_000) {
      sendJson(res, 413, { error: 'Ukuran file gambar terlalu besar (maks. ~16 MB setelah enkripsi). Kompres gambar lalu coba lagi.' });
      return;
    }
    const cacheKey = createHash('sha256')
      .update(`${mimeType || ''}|${problemText || ''}|${cleanedBase64}`)
      .digest('hex');

    if (!bypassCache) {
      const cached = getCachedRecognize(cacheKey);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const existingFlight = inFlightRecognize.get(cacheKey);
      if (existingFlight) {
        const sharedResult = await existingFlight;
        sendJson(res, 200, sharedResult);
        return;
      }
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (cleanedBase64 && mimeType) {
      parts.push({
        inlineData: {
          mimeType,
          data: cleanedBase64,
        },
      });
    }

    const hasImage = Boolean(cleanedBase64 && mimeType);
    const instruction = `Senior Structural Engineer OCR: extract the exact 2D structural model (${hasImage ? 'image/PDF' : 'text'}).
RULES:
1. NEVER invent numbers/loads/supports. If missing/blurry, set isReadable=false & explain in clarificationNeeded.
2. "extractedProblemText": fluent Indonesian problem statement detailing nodes, dimensions (m), supports, and every load/moment.
3. Auto-fill "title" (concise Indonesian) & "structureType" strictly one of: "beam", "cantilever", "overhang", "continuous_beam", "frame", "truss".
4. BAY NOTATION "N@Lm": "2@2m"=4m, "3@2m"=6m, "7@2m"=14m ("@" often looks like "0": NEVER output 202m/302m/702m; cross-check vertical stacks against horizontal widths). Trace bottom horizontal dimension extension lines left-to-right (center symmetric V-legs around support X if dimensioned to centerline).
5. NODES & SUPPORT ELEVATIONS: Extract EVERY geometric joint (including unlabeled tower floor intersections! Ensure every bay has all 4 corners). Derive Y from vertical dimension chains: NEVER force all supports to y=0 (e.g., if left slopes to y=8 and right column drops "4m" to roller F, F=(16,4)). Strictly unique IDs ("nA","nT1","nT2","nSup1") & short labels.
6. COMPLETE MEMBERS & CANONICAL ORIENTATION: Output EVERY bar in the diagram (NEVER only the subset asked in part b!). Orient beams/inclined left->right (start.x < end.x) and columns bottom->top (start.y < end.y). Include all chords, horizontals, inter-tower ties, and exact single ("/" or "\\") or X-bracing per bay. Zero degree-0 isolated nodes. Omit optional E/A/I/h unless non-standard.
7. SUPPORTS: "none", "pin" (triangle directly on ground/hatch), "roller"/"roller_x" (circle/wheels on hatch), "fixed". Double-check when fx!=0.
8. LOADS (NEVER emit 0-magnitude loads or phantom support loads):
   - "nodalLoads": Any force arrow pointing directly ON a node or aligned with a span-divider dimension line goes here (NOT mid-span pointLoads). Include top, underside, & lateral arrows + joint moments mz (-CW, +CCW).
   - "pointLoads": ONLY arrows strictly between two nodes (0<positionRatio<1 along start->end). POSITIVE magnitude + direction ("right" 0°, "down" 90°, "left" 180°, "up" -90°, "angled"). NEVER flip ↑ and ↓!
   - "momentLoads": ANY curved kN·m arc on a member; positionRatio 0..1; magnitude NEGATIVE=clockwise, POSITIVE=CCW.
   - "distributedLoads": UDL/triangular/trapezoidal banks; startRatio..endRatio (0..1), POSITIVE startMag & endMag (kN/m), direction: "down" (vertical ↓ on horiz/sloped beam), "up" (↑), "left" (← lateral on column), "right" (→ lateral), or "local_perp".
   - Set memberType="truss" for unloaded axial bars; "beam" or "column" for loaded/flexural/cantilever members.
9. Provide default steel assumptions in Indonesian in "assumptions".
10. EXTRACT ALL EXAM SUB-QUESTIONS & SPECIFICATIONS (CRITICAL):
    - "requestedTasks": Read EVERY numbered/lettered sub-question box in the photo/PDF (e.g., 1..5 or a..e) verbatim in Indonesian! Capture its "number" ("1","2",...), full "question", optional "weightPercent" (e.g. 15 from "(15%)"), "category" ("reaction" | "diagram" | "member_force" | "deflection" | "p_delta" | "load_combo" | "general"), referenced "targetNodes" (e.g. ["A","B","C"]), referenced "targetMembers" (e.g. ["DE","EF","AB","BC","CD"]), and any steel profile mentions ("profileMentions", e.g. ["WF 250.100.6.9","WF 200.100.5.5"]).
    - "materialNotes": List ALL material data lines verbatim (e.g. "Beton K-300 (f'c=30 MPa, E=25 GPa)", "Baja BJ-37 (Fy=240 MPa, E=200 GPa)").
    - "extraNotes": List ALL extra notes / load cases verbatim (e.g. "DL = 15 kN/m", "LL = 5 kN/m", "W = 1,0 kN/m (+X)").
    - "loadCombinationFormula": If a factored load combination formula appears (e.g. "1,2 DL + 1,6 LL + 0,8 W"), copy it verbatim here.`;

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

    const runPipeline = async (): Promise<Record<string, unknown>> => {
      const pipelineDeadlineMs = reqStartMs + (isVercelServerless ? 46_000 : 52_000);
      const { result: response1, modelUsed: modelUsed1 } = await runWithModelFallbackAndRetry(
        (modelName, apiKey) =>
          generateWithActiveTransport({
            model: modelName,
            apiKey,
            contents: { parts },
            config: {
              thinkingConfig: { thinkingLevel: 'LOW' },
              responseMimeType: 'application/json',
              responseSchema: recognitionSchema,
            },
          }),
        !hasImage ? FALLBACK_MODEL : undefined,
        pipelineDeadlineMs
      );

      const parsed1 = JSON.parse((response1.text ?? '{}').trim()) as Record<string, unknown>;
      let finalClean = sanitizeRecognized(parsed1);
      let finalModelUsed = modelUsed1;
      let bestAudit = auditTopology(finalClean);
      const pass1Loads =
        finalClean.cleanNodalLoads.length +
        finalClean.cleanPointLoads.length +
        finalClean.cleanDistLoads.length +
        finalClean.cleanMomentLoads.length;
      console.log(
        `AI OCR Pass-1 (${Date.now() - reqStartMs}ms) loads: nodal=${finalClean.cleanNodalLoads.length}, point=${finalClean.cleanPointLoads.length}, dist=${finalClean.cleanDistLoads.length}, moment=${finalClean.cleanMomentLoads.length}, members=${finalClean.cleanMembers.length}/${finalClean.cleanNodes.length}, score=${bestAudit.score}`
      );

      const isRasterImage = Boolean(hasImage && (!mimeType || mimeType.startsWith('image/')));
      const hasPass1Issues =
        bestAudit.issues.length > 0 ||
        bestAudit.isolatedCount > 0 ||
        bestAudit.components > 1 ||
        !bestAudit.solverValid ||
        pass1Loads === 0;
      const shouldRunPass2 = hasPass1Issues;

      // Run closed-loop side-by-side Visual Diff Verification only when Pass-1 has issues
      for (let pass = 2; pass <= 3 && hasImage; pass += 1) {
        if (pass === 2 && !shouldRunPass2) {
          break;
        }
        const elapsedMs = Date.now() - reqStartMs;
        const severeTopologyBroken =
          bestAudit.isolatedCount > 0 ||
          bestAudit.components > 1 ||
          !bestAudit.solverValid ||
          bestAudit.issues.length > 0;
        const passCutoffMs = pass === 2 && severeTopologyBroken
          ? isVercelServerless ? 38_000 : 44_000
          : pass === 2
            ? isVercelServerless ? 24_000 : 28_000
            : isVercelServerless ? 36_000 : 42_000;
        if (elapsedMs > passCutoffMs) {
          console.warn(`AI OCR skipping Pass-${pass} at ${elapsedMs}ms to stay fast.`);
          break;
        }
        if (pass === 3 && bestAudit.isolatedCount === 0 && bestAudit.components <= 1 && bestAudit.solverValid) {
          break;
        }
      const issueSummary = [
        ...bestAudit.issues,
        ...(bestAudit.xBracedQuads.length > 0
          ? [
              `Double-Diagonal Notice: Bays ${bestAudit.xBracedQuads.slice(0, 6).join('; ')} currently have BOTH diagonals ("/" AND "\\"). Compare carefully against Image 1: keep BOTH only if an X-brace is actually drawn in Image 1, otherwise remove the extra diagonal.`,
            ]
          : []),
      ];

      console.warn(`AI OCR Pass-${pass} visual & physics verification (${issueSummary.length} flags)`);
      const wireframePart = isRasterImage ? buildWireframePreviewPart(finalClean) : null;
      const membersAreCriticallyIncomplete =
        bestAudit.isolatedCount > 0 ||
        bestAudit.components > 1 ||
        (finalClean.cleanNodes.length >= 6 &&
          finalClean.cleanMembers.length < Math.round(finalClean.cleanNodes.length * 1.25));
      const supportsElevationSummary = finalClean.cleanNodes
        .filter((n) => n.support !== 'none')
        .map((n) => `${n.label}(x=${n.x}, y=${n.y}, ${n.support})`)
        .join(', ');

      const repairPrompt = `VISUAL FIDELITY & PHYSICS VERIFICATION PASS #${pass}:
${wireframePart ? 'You are given TWO IMAGES: Image 1 is the user\'s ORIGINAL problem photo. Image 2 is the CAD WIREFRAME RECONSTRUCTION of your previous JSON (coordinate grid in meters, horizontal/vertical bars=black, "\\" diagonals (top-left->bottom-right)=BLUE, "/" diagonals (bottom-left->top-right)=ORANGE, RED circles around any disconnected joint missing bars, green triangles=pin, blue circles=roller, red arrows=concentrated P/nodal loads with values, amber arrows=distributed load Q, purple curved arcs=concentrated moment M).' : ''}
Compare Image 1 vs Image 2 carefully bar-by-bar, joint-by-joint, load-by-load, and moment-by-moment:

${supportsElevationSummary ? `Supports & Elevations currently in Image 2 (CHECK Y ELEVATION OF EVERY SUPPORT against Image 1 vertical dimensions — e.g., if left height is 8 m and right column is 4 m, right support is y=4, NEVER y=0!):\n  ${supportsElevationSummary}\n\n` : ''}${issueSummary.length > 0 ? `Detected engineering/geometry warnings to FIX NOW:\n${issueSummary.map((iss, idx) => `${idx + 1}. ${iss}`).join('\n')}\n` : ''}${bestAudit.horizontalSummary.length > 0 ? `Horizontal floor/tie widths currently in Image 2 (verify tapered top widths vs Image 1 dimensions, e.g. 4m base tapering to 2m top):\n${bestAudit.horizontalSummary.map((h) => `  - ${h}`).join('\n')}\n\n` : ''}${bestAudit.diagSummary.length > 0 ? `Slanted/Diagonal bars currently in Image 2 (verify EVERY ONE connects ADJACENT 1-bay floor levels AND matches Image 1 slope BLUE "\\" vs ORANGE "/"):\n${bestAudit.diagSummary.map((d, idx) => `  ${idx + 1}. ${d}`).join('\n')}\n\n` : ''}CRITICAL CHECKLIST:
1. GAPS, JOINTS & BAY BRACING: Preserve open gaps between towers; connect every RED circle isolated joint; span 1 bay per diagonal without crossing floor bars; match single "/" or "\\" vs double "X" braces.
2. DIMENSIONS & ELEVATIONS: Match Image 1 dimension chains (e.g. 2@2m=4m, 3@2m=6m, 7@2m=14m) and exact support elevations.
3. SUPPORTS & LOADS: Match pin vs roller vs fixed; place joint/divider arrows in "nodalLoads" (NOT mid-span pointLoads); verify ↑ ("up",-90°,fy>0) vs ↓ ("down",90°,fy<0) vs →/←; put curved kN·m arcs in "momentLoads" (-CW, +CCW); include all UDL "distributedLoads" ("down","up","left","right").

Previous nodes (${finalClean.cleanNodes.length}): ${JSON.stringify(
        finalClean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support }))
      )}
${
  !membersAreCriticallyIncomplete
    ? `Previous members (${finalClean.cleanMembers.length}): ${JSON.stringify(
        finalClean.cleanMembers.map((m) => ({ id: m.id, s: m.startNodeId, e: m.endNodeId, t: m.memberType }))
      )}`
    : `(CRITICAL: Previous member list was incomplete at ${finalClean.cleanMembers.length} bars for ${finalClean.cleanNodes.length} nodes! Do NOT output only 5–7 bars from question part b — trace and output ALL 30–60+ bars connecting EVERY SINGLE node and bay across ALL towers of Image 1!)`
}
Previous nodalLoads (${finalClean.cleanNodalLoads.length}): ${JSON.stringify(finalClean.cleanNodalLoads)}
Previous pointLoads (${finalClean.cleanPointLoads.length}): ${JSON.stringify(finalClean.cleanPointLoads)}
Previous distributedLoads (${finalClean.cleanDistLoads.length}): ${JSON.stringify(finalClean.cleanDistLoads)}
Previous momentLoads (${finalClean.cleanMomentLoads.length}): ${JSON.stringify(finalClean.cleanMomentLoads)}

Return the corrected 100% geometrically and load-accurate JSON model matching Image 1.`;

      try {
        const repairParts = wireframePart
          ? [parts[0], wireframePart, { text: repairPrompt }]
          : [parts[0], { text: repairPrompt }];
        const repairThinkingLevel =
          pass === 2 && bestAudit.issues.length === 0 ? 'LOW' : 'MEDIUM';
        const { result: responseNext, modelUsed: modelUsedNext } = await runWithModelFallbackAndRetry(
          (modelName, apiKey) =>
            generateWithActiveTransport({
              model: modelName,
              apiKey,
              contents: { parts: repairParts },
              config: {
                thinkingConfig: { thinkingLevel: repairThinkingLevel },
                responseMimeType: 'application/json',
                responseSchema: recognitionSchema,
              },
            }),
          bestAudit.issues.length > 0 ? undefined : finalModelUsed,
          pipelineDeadlineMs
        );
        const parsedNext = JSON.parse((responseNext.text ?? '{}').trim()) as Record<string, unknown>;
        const cleanNext = sanitizeRecognized(parsedNext);
        const auditNext = auditTopology(cleanNext);
        console.log(
          `AI OCR Pass-${pass} (${Date.now() - reqStartMs}ms) loads: nodal=${cleanNext.cleanNodalLoads.length}, point=${cleanNext.cleanPointLoads.length}, dist=${cleanNext.cleanDistLoads.length}, moment=${cleanNext.cleanMomentLoads.length}, members=${cleanNext.cleanMembers.length}/${cleanNext.cleanNodes.length}, score=${auditNext.score}`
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
              (nextLoadCount >= bestLoadCount ||
                auditNext.issues.length < bestAudit.issues.length ||
                cleanNext.cleanMembers.length > finalClean.cleanMembers.length)))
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

    const isTopologyIncomplete =
      bestAudit.isolatedCount > 0 ||
      bestAudit.components > 1 ||
      (!bestAudit.solverValid && finalClean.cleanNodes.length >= 4 && finalClean.cleanMembers.length < finalClean.cleanNodes.length);

    const responsePayload: Record<string, unknown> = {
      ...finalClean.rawParsed,
      nodes: finalClean.cleanNodes,
      members: finalClean.cleanMembers,
      pointLoads: finalClean.cleanPointLoads,
      distributedLoads: finalClean.cleanDistLoads,
      momentLoads: finalClean.cleanMomentLoads,
      nodalLoads: finalClean.cleanNodalLoads,
      modelUsed: finalModelUsed,
      auditWarnings: bestAudit.issues,
      isTopologyIncomplete,
    };
    const totalFinalLoads =
      finalClean.cleanNodalLoads.length +
      finalClean.cleanPointLoads.length +
      finalClean.cleanDistLoads.length +
      finalClean.cleanMomentLoads.length;
    if (!isTopologyIncomplete && bestAudit.isolatedCount === 0 && bestAudit.components <= 1 && totalFinalLoads > 0) {
      setCachedRecognize(cacheKey, responsePayload);
    }
    return responsePayload;
  };

    const flightPromise = runPipeline();
    if (!bypassCache) {
      inFlightRecognize.set(cacheKey, flightPromise);
    }
    try {
      const responsePayload = await flightPromise;
      sendJson(res, 200, responsePayload);
    } finally {
      inFlightRecognize.delete(cacheKey);
    }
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

    const { result: response } = await runWithModelFallbackAndRetry((modelName, apiKey) =>
      generateWithActiveTransport({
        model: modelName,
        apiKey,
        contents: `${historyText ? `Riwayat percakapan:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa: ${message}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: 'LOW' },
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

    const { result: response } = await runWithModelFallbackAndRetry((modelName, apiKey) =>
      generateWithActiveTransport({
        model: modelName,
        apiKey,
        contents: `Buat analogi visual dunia nyata dan penjelasan konseptual terstruktur untuk persoalan struktur berikut agar mahasiswa teknik sipil langsung memahami mekanisme gaya, reaksi, geser, momen lentur, dan deformasi:\n\nModel:\n${modelSummary}\n\nHasil Solver:\n${solverContext}`,
        config: {
          thinkingConfig: { thinkingLevel: 'LOW' },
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

export async function handleAiPhotoCorrect(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const { feedback, currentModel, imageBase64, mimeType, history } = await readJsonBody<{
      feedback: string;
      currentModel?: {
        title?: string;
        structureType?: string;
        materialName?: string;
        problemText?: string;
        assumptions?: string[];
        nodes?: StructuralNode[];
        members?: StructuralMember[];
        loads?: StructuralLoad[];
      };
      imageBase64?: string;
      mimeType?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    }>(req);

    if (!feedback || !feedback.trim()) {
      sendJson(res, 400, { error: 'Tuliskan bagian yang perlu diperbaiki terlebih dahulu.' });
      return;
    }
    if (!currentModel || !Array.isArray(currentModel.nodes) || !Array.isArray(currentModel.members)) {
      sendJson(res, 400, { error: 'Model struktur saat ini belum tersedia untuk dikoreksi.' });
      return;
    }

    const loads = Array.isArray(currentModel.loads) ? currentModel.loads : [];
    const currentSnapshot = {
      title: currentModel.title || 'Model Struktur',
      structureType: currentModel.structureType || 'beam',
      materialName: currentModel.materialName || 'Baja',
      extractedProblemText: currentModel.problemText || '',
      assumptions: currentModel.assumptions || [],
      nodes: currentModel.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        x: n.x,
        y: n.y,
        support: n.support,
      })),
      members: currentModel.members.map((m) => ({
        id: m.id,
        label: m.label,
        startNodeId: m.startNodeId,
        endNodeId: m.endNodeId,
        E: m.E,
        A: m.A,
        I: m.I,
        h: m.h,
        memberType: m.memberType,
      })),
      pointLoads: loads.filter((l): l is PointLoad => l.type === 'point'),
      distributedLoads: loads.filter((l): l is DistributedLoad => l.type === 'distributed'),
      momentLoads: loads.filter((l) => l.type === 'moment'),
      nodalLoads: loads.filter((l) => l.type === 'nodal'),
    };

    const parts: GeminiPart[] = [];
    const cleanedBase64 =
      imageBase64 && mimeType
        ? imageBase64.includes(',')
          ? imageBase64.split(',')[1]
          : imageBase64
        : '';
    if (cleanedBase64 && mimeType && mimeType.startsWith('image/')) {
      parts.push({
        inlineData: {
          mimeType,
          data: cleanedBase64,
        },
      });
    }

    const recentHistory = (history || [])
      .slice(-4)
      .map((h) => `${h.role === 'user' ? 'Pengguna' : 'Asisten'}: ${h.text}`)
      .join('\n');

    const promptText = `Anda adalah Asisten AI Koreksi Pemodelan Struktur Teknik Sipil.
Pengguna menemukan kesalahan pembacaan pada model JSON hasil OCR/pemodelan saat ini dan meminta perbaikan.
${cleanedBase64 ? 'Foto soal asli disertakan di atas agar Anda dapat mencocokkan kembali detail visualnya jika diperlukan.' : ''}

ATURAN PERBAIKAN KETAT:
1. Terapkan HANYA perubahan yang diminta pengguna (dan konsekuensi geometrisnya yang wajar). Pertahankan simpul, batang, dan beban lain yang sudah benar!
2. Kamus istilah tumpuan (support):
   - "jepit" / "fixed" -> support = "fixed"
   - "sendi" / "engsel" / "pin" -> support = "pin"
   - "rol" / "roll" / "rol vertikal" / "roller" -> support = "roller"
   - "rol horizontal" / "rol samping" / "rol dinding" -> support = "roller_x"
   - "bebas" / "ujung bebas" / "tidak ada tumpuan" -> support = "none"
3. Jika pengguna mengubah panjang suatu bentang (misalnya AB dari 4 m menjadi 6 m), geser koordinat X/Y simpul-simpul terhubung setelahnya secara konsisten agar panjang batang lain tidak ikut rusak.
4. Jika pengguna mengubah/menambah/menghapus beban, pastikan arah dan jenis beban akurat ("pointLoads", "distributedLoads", "momentLoads", "nodalLoads") tanpa beban bernilai 0.
5. Perbarui "structureType" ("beam", "cantilever", "overhang", "continuous_beam", "frame", "truss"), "title", dan "extractedProblemText" agar selaras dengan model terbaru.
6. Isi "correctionSummary" dalam bahasa Indonesia yang ringkas, jelas, dan ramah menjelaskan bagian apa saja yang baru saja diperbaiki.

MODEL SAAT INI (JSON):
${JSON.stringify(currentSnapshot)}

${recentHistory ? `RIWAYAT KOREKSI SEBELUMNYA:\n${recentHistory}\n\n` : ''}PERINTAH KOREKSI PENGGUNA:
"${feedback.trim()}"`;

    parts.push({ text: promptText });

    const correctionSchema = {
      type: SchemaType.OBJECT,
      properties: {
        ...recognitionSchema.properties,
        correctionSummary: { type: SchemaType.STRING },
      },
      required: [...recognitionSchema.required, 'correctionSummary'],
    };

    const { result: response, modelUsed } = await runWithModelFallbackAndRetry((modelName, apiKey) =>
      generateWithActiveTransport({
        model: modelName,
        apiKey,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: 'LOW' },
          responseMimeType: 'application/json',
          responseSchema: correctionSchema,
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const clean = sanitizeRecognized(parsed);
    const audit = auditTopology(clean);
    const isTopologyIncomplete =
      audit.isolatedCount > 0 ||
      audit.components > 1 ||
      (!audit.solverValid && clean.cleanNodes.length >= 4 && clean.cleanMembers.length < clean.cleanNodes.length);

    sendJson(res, 200, {
      ...clean.rawParsed,
      nodes: clean.cleanNodes,
      members: clean.cleanMembers,
      pointLoads: clean.cleanPointLoads,
      distributedLoads: clean.cleanDistLoads,
      momentLoads: clean.cleanMomentLoads,
      nodalLoads: clean.cleanNodalLoads,
      correctionSummary:
        (typeof parsed.correctionSummary === 'string' && parsed.correctionSummary.trim()) ||
        'Model struktur berhasil diperbarui sesuai koreksi Anda.',
      auditWarnings: audit.issues,
      isTopologyIncomplete,
      modelUsed,
    });
  } catch (err: unknown) {
    console.error('AI photo correct error:', err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
}

export async function handleAiAnswerTasks(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const {
      modelTitle,
      materialNotes,
      extraNotes,
      loadCombinationFormula,
      solverDigest,
      deterministicAnswers,
    } = await readJsonBody<{
      modelTitle?: string;
      materialNotes?: string[];
      extraNotes?: string[];
      loadCombinationFormula?: string;
      solverDigest?: string;
      deterministicAnswers?: Array<{
        taskId: string;
        number: string;
        question: string;
        category?: string;
        summaryAnswer?: string;
        metrics?: Array<{ label: string; value: string; unit?: string }>;
        calculationSteps?: string[];
      }>;
    }>(req);

    if (!Array.isArray(deterministicAnswers) || deterministicAnswers.length === 0) {
      sendJson(res, 400, { error: 'Daftar pertanyaan soal belum tersedia untuk dijawab.' });
      return;
    }
    if (deterministicAnswers.length > 20) {
      sendJson(res, 400, { error: 'Jumlah pertanyaan maksimal 20 item per permintaan.' });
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
              assumptions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
            },
            required: ['taskId', 'number', 'summaryAnswer', 'calculationSteps'],
          },
        },
      },
      required: ['answers'],
    };

    const prompt = `Anda adalah Guru Besar Teknik Sipil & Analisis Struktur (SURYASTRUCT AI).
Tugas Anda: tulis jawaban akademik yang lengkap, jelas, sistematis, dan siap dimasukkan ke laporan kuliah (bahasa Indonesia baku) untuk SETIAP pertanyaan soal di bawah ini.

ATURAN AKURASI MUTLAK:
1. GUNAKAN HANYA ANGKA hasil solver komputasi & kalkulator deterministik di bawah ini. DILARANG KERAS mengarang angka baru yang bertentangan dengan hasil solver!
2. Untuk setiap nomor soal:
   - "summaryAnswer": Jawaban langsung & kesimpulan inti (1–2 kalimat padat dengan angka eksak & status aman/tidak).
   - "calculationSteps": 3–6 langkah penyelesaian matematis yang runtut, jelas, dan mudah diikuti mahasiswa (cantumkan rumus, substitusi angka dari solver, dan interpretasi fisik).
   - "assumptions": 1–3 asumsi teknik relevan (contoh: K=1,0, E=200 GPa BJ-37, profil WF yang dipakai, SNI 1726 untuk P-Δ).
3. Pastikan setiap item "taskId" dan "number" dikembalikan persis sama dengan input.

JUDUL SOAL: ${String(modelTitle || 'Analisis Struktur').slice(0, 200)}
${Array.isArray(materialNotes) && materialNotes.length > 0 ? `DATA MATERIAL:\n- ${materialNotes.slice(0, 10).join('\n- ')}\n` : ''}${Array.isArray(extraNotes) && extraNotes.length > 0 ? `KETERANGAN TAMBAHAN:\n- ${extraNotes.slice(0, 10).join('\n- ')}\n` : ''}${loadCombinationFormula ? `KOMBINASI BEBAN: ${String(loadCombinationFormula).slice(0, 120)}\n` : ''}
RINGKASAN HASIL SOLVER FEM (SUMBER KEBENARAN):
${String(solverDigest || '').slice(0, 8000)}

DAFTAR PERTANYAAN & HASIL DETERMINISTIK:
${JSON.stringify(deterministicAnswers)}`;

    const { result: response, modelUsed } = await runWithModelFallbackAndRetry((modelName, apiKey) =>
      generateWithActiveTransport({
        model: modelName,
        apiKey,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: 'LOW' },
          responseMimeType: 'application/json',
          responseSchema: answerSchema,
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      answers?: Array<{
        taskId: string;
        number: string;
        summaryAnswer: string;
        calculationSteps: string[];
        assumptions?: string[];
      }>;
    };

    sendJson(res, 200, {
      answers: Array.isArray(parsed.answers) ? parsed.answers : [],
      modelUsed,
    });
  } catch (err: unknown) {
    console.error('AI answer tasks error:', err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
}

