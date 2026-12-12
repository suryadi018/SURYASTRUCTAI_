import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { solveStructure } from './src/engine/solver.ts';
import { renderWireframePngBase64 } from './src/utils/wireframePng.ts';
import type {
  StructuralLoad,
  StructuralMember,
  StructuralModel,
  StructuralNode,
  StructureType,
  SupportType,
} from './src/engine/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '25mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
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

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
let primaryCooldownUntil = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseGeminiError(err: unknown): { code: number; message: string; retryable: boolean } {
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  let code = 500;
  let innerMessage = rawMsg;

  const maybeStatus = (err as { status?: number; code?: number })?.status ??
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
    lower.includes('api key')
  ) {
    return {
      code: code === 403 ? 403 : 400,
      retryable: false,
      message:
        'Akses Gemini API ditolak atau kunci API belum valid. Periksa pengaturan kunci API pada panel Settings > Secrets.',
    };
  }
  if (lower.includes('etimedout') || lower.includes('econnreset') || lower.includes('fetch failed') || lower.includes('timeout')) {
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
  const primaryActive = Date.now() >= primaryCooldownUntil && preferredModel !== FALLBACK_MODEL;
  const plan: Array<{ model: string; waitBeforeMs: number }> = primaryActive
    ? [
        { model: PRIMARY_MODEL, waitBeforeMs: 0 },
        { model: PRIMARY_MODEL, waitBeforeMs: 600 },
        { model: FALLBACK_MODEL, waitBeforeMs: 400 },
        { model: FALLBACK_MODEL, waitBeforeMs: 1500 },
        { model: FALLBACK_MODEL, waitBeforeMs: 3000 },
      ]
    : [
        { model: FALLBACK_MODEL, waitBeforeMs: 0 },
        { model: FALLBACK_MODEL, waitBeforeMs: 1000 },
        { model: FALLBACK_MODEL, waitBeforeMs: 2500 },
      ];

  let lastErr: unknown;
  for (const step of plan) {
    if (step.waitBeforeMs > 0) {
      await sleep(step.waitBeforeMs);
    }
    try {
      const result = await operation(step.model);
      return { result, modelUsed: step.model };
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      if (step.model === PRIMARY_MODEL && parsed.retryable) {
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

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
});

app.post('/api/ai/recognize', async (req, res) => {
  try {
    const { imageBase64, mimeType, problemText } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      problemText?: string;
    };

    if (!imageBase64 && (!problemText || !problemText.trim())) {
      res.status(400).json({ error: 'Unggah gambar/PDF soal atau isi deskripsi soal terlebih dahulu.' });
      return;
    }

    const ai = getGeminiClient();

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
9. TRUSS & MEMBER LOADS (NEVER EMIT 0 kN DUMMY LOADS!):
   - Set "memberType": "truss" on all truss bars. Put joint loads (horizontal wind forces e.g. +10 kN rightward -> fx=+10, vertical joint forces e.g. 30 kN downward -> fy=-30) into "nodalLoads".
   - Point loads along a beam/frame member: positionRatio is 0.0 to 1.0 from startNode to endNode, angleDeg=90 means downward vertical load, angleDeg=0 means rightward horizontal load.
   - Distributed loads: startRatio and endRatio are 0.0 to 1.0 along the member, startMag and endMag in kN/m (+ downward).
   - STRICT RULE: NEVER emit any load with 0 magnitude (do NOT add dummy pointLoads with magnitude=0 or nodalLoads with fx=0 and fy=0). Count the EXACT number of drawn load arrows carefully, and do NOT place external horizontal loads at y=0 ground support joints unless a load arrow explicitly points directly at the support symbol itself!
10. Provide reasonable structural steel/concrete E (GPa), A (cm^2), I (cm^4), h (mm) if not specified, and state that assumption in Indonesian in "assumptions".`;

    const recognitionSchema = {
      type: Type.OBJECT,
      properties: {
        isReadable: { type: Type.BOOLEAN },
        clarificationNeeded: { type: Type.STRING },
        title: { type: Type.STRING },
        structureType: { type: Type.STRING },
        materialName: { type: Type.STRING },
        extractedProblemText: { type: Type.STRING },
        assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
        nodes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              label: { type: Type.STRING },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              support: { type: Type.STRING },
            },
            required: ['id', 'label', 'x', 'y', 'support'],
          },
        },
        members: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              label: { type: Type.STRING },
              startNodeId: { type: Type.STRING },
              endNodeId: { type: Type.STRING },
              E: { type: Type.NUMBER },
              A: { type: Type.NUMBER },
              I: { type: Type.NUMBER },
              h: { type: Type.NUMBER },
              memberType: { type: Type.STRING },
            },
            required: ['id', 'label', 'startNodeId', 'endNodeId', 'E', 'A', 'I', 'h', 'memberType'],
          },
        },
        pointLoads: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              memberId: { type: Type.STRING },
              positionRatio: { type: Type.NUMBER },
              magnitude: { type: Type.NUMBER },
              angleDeg: { type: Type.NUMBER },
              label: { type: Type.STRING },
            },
            required: ['id', 'memberId', 'positionRatio', 'magnitude', 'angleDeg'],
          },
        },
        distributedLoads: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              memberId: { type: Type.STRING },
              startRatio: { type: Type.NUMBER },
              endRatio: { type: Type.NUMBER },
              startMag: { type: Type.NUMBER },
              endMag: { type: Type.NUMBER },
              label: { type: Type.STRING },
            },
            required: ['id', 'memberId', 'startRatio', 'endRatio', 'startMag', 'endMag'],
          },
        },
        momentLoads: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              memberId: { type: Type.STRING },
              positionRatio: { type: Type.NUMBER },
              magnitude: { type: Type.NUMBER },
              label: { type: Type.STRING },
            },
            required: ['id', 'memberId', 'positionRatio', 'magnitude'],
          },
        },
        nodalLoads: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              nodeId: { type: Type.STRING },
              fx: { type: Type.NUMBER },
              fy: { type: Type.NUMBER },
              mz: { type: Type.NUMBER },
              label: { type: Type.STRING },
            },
            required: ['id', 'nodeId', 'fx', 'fy', 'mz'],
          },
        },
      },
      required: ['isReadable', 'title', 'structureType', 'extractedProblemText', 'nodes', 'members'],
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

      const validMemberIds = new Set<string>(cleanMembers.map((m) => m.id));
      const cleanPointLoads = (Array.isArray(rawParsed.pointLoads) ? rawParsed.pointLoads : []).filter(
        (l: { memberId?: string; magnitude?: number }) =>
          validMemberIds.has(String(l.memberId || '')) && Math.abs(Number(l.magnitude) || 0) > 1e-4
      );
      const cleanDistLoads = (
        Array.isArray(rawParsed.distributedLoads) ? rawParsed.distributedLoads : []
      ).filter(
        (l: { memberId?: string; startMag?: number; endMag?: number }) =>
          validMemberIds.has(String(l.memberId || '')) &&
          (Math.abs(Number(l.startMag) || 0) > 1e-4 || Math.abs(Number(l.endMag) || 0) > 1e-4)
      );
      const cleanMomentLoads = (
        Array.isArray(rawParsed.momentLoads) ? rawParsed.momentLoads : []
      ).filter(
        (l: { memberId?: string; magnitude?: number }) =>
          validMemberIds.has(String(l.memberId || '')) && Math.abs(Number(l.magnitude) || 0) > 1e-4
      );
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
                if (qw > 0.25 && qh > 0.25 && qw <= Math.max(4.5, spanX * 0.56) && qh <= Math.max(3.5, spanY * 0.35)) {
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
              const diag = isDiag1 ? `${m1.id}(${a1.label}[${a1.x},${a1.y}]->${a2.label}[${a2.x},${a2.y}])` : `${m2.id}(${b1.label}[${b1.x},${b1.y}]->${b2.label}[${b2.x},${b2.y}])`;
              const horiz = isHoriz1 ? `${m1.id}(${a1.label}->${a2.label} @ y=${a1.y})` : `${m2.id}(${b1.label}->${b2.label} @ y=${b1.y})`;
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
          const slope = (right.x - left.x) * (right.y - left.y) < 0 ? '\\ BLUE (TL->BR)' : '/ ORANGE (BL->TR)';
          return {
            minY: Math.min(n1.y, n2.y),
            midX: (n1.x + n2.x) / 2,
            text: `${m.id} (${left.label}[${left.x},${left.y}]->${right.label}[${right.x},${right.y}]): ${slope}`,
          };
        })
        .filter((d): d is NonNullable<typeof d> => d !== null)
        .sort((a, b) => a.midX - b.midX || a.minY - b.minY)
        .map((d) => d.text);

      const score =
        (solverValid && maxDeflMM <= 250 ? 1000 : 0) +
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
      const wfLoads = [
        ...clean.cleanNodalLoads.map((l) => {
          const nd = nodeMap.get(l.nodeId);
          return nd ? { kind: 'nodal' as const, x: nd.x, y: nd.y, fx: l.fx, fy: l.fy } : null;
        }),
        ...clean.cleanPointLoads.map((l: Record<string, unknown>) => {
          const m = memberMap.get(String(l.memberId || ''));
          const n1 = m ? nodeMap.get(m.startNodeId) : undefined;
          const n2 = m ? nodeMap.get(m.endNodeId) : undefined;
          if (!n1 || !n2) return null;
          const r = Number(l.positionRatio) || 0.5;
          const mag = Number(l.magnitude) || 0;
          const rad = ((Number(l.angleDeg ?? 90) * Math.PI) / 180);
          return {
            kind: 'point' as const,
            x: n1.x + r * (n2.x - n1.x),
            y: n1.y + r * (n2.y - n1.y),
            fx: Math.cos(rad) * mag,
            fy: -Math.sin(rad) * mag,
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
      ai.models.generateContent({
        model: modelName,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: 'application/json',
          responseSchema: recognitionSchema,
        },
      })
    );

    const parsed1 = JSON.parse((response1.text ?? '{}').trim()) as Record<string, unknown>;
    let finalClean = sanitizeRecognized(parsed1);
    let finalModelUsed = modelUsed1;
    let bestAudit = auditTopology(finalClean);

    const isRasterImage = Boolean(hasImage && (!mimeType || mimeType.startsWith('image/')));
    // Run closed-loop side-by-side Visual Diff Verification (Pass 2 always when raster image uploaded, Pass 3 if audit issues remain)
    for (let pass = 2; pass <= 3 && hasImage; pass += 1) {
      if (pass === 3 && bestAudit.issues.length === 0 && bestAudit.xBracedCount === 0) break;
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
${wireframePart ? 'You are given TWO IMAGES: Image 1 is the user\'s ORIGINAL problem photo. Image 2 is the CAD WIREFRAME RECONSTRUCTION of your previous JSON (coordinate grid in meters, horizontal/vertical bars=black, "\\" diagonals (top-left->bottom-right)=BLUE, "/" diagonals (bottom-left->top-right)=ORANGE, green triangles=pin, blue circles=roller, red arrows=loads).' : ''}
Compare Image 1 vs Image 2 carefully bar-by-bar, joint-by-joint, and bay-by-bay:

${issueSummary.length > 0 ? `Detected engineering/geometry warnings to check:\n${issueSummary.map((iss, idx) => `${idx + 1}. ${iss}`).join('\n')}\n` : ''}${bestAudit.horizontalSummary.length > 0 ? `Horizontal floor/tie widths currently in Image 2 (verify tapered top widths vs Image 1 dimensions, e.g. 4m base tapering to 2m top):\n${bestAudit.horizontalSummary.map((h) => `  - ${h}`).join('\n')}\n\n` : ''}${bestAudit.diagSummary.length > 0 ? `Slanted/Diagonal bars currently in Image 2 (verify EVERY ONE connects ADJACENT 1-bay floor levels AND matches Image 1 slope BLUE "\\" vs ORANGE "/"):\n${bestAudit.diagSummary.map((d, idx) => `  ${idx + 1}. ${d}`).join('\n')}\n\n` : ''}CRITICAL VISUAL & GEOMETRIC CHECKLIST (FIX EVERY MISMATCH!):
1. GAPS & MULTI-TOWER SPACING: If Image 1 shows an open clear horizontal gap between two towers/bays bridged only at specific tie levels (e.g. gap bridged only at certain floors), verify Image 2 shows that exact gap! NEVER merge distinct vertical columns together at the same X coordinate!
2. SINGLE DIAGONAL ORIENTATION & NO PHANTOM X-BRACES: Compare EVERY bay inside Image 1 vs Image 2:
   - EVERY bay diagonal MUST span ONLY 1 single bay (adjacent floor levels y_k -> y_{k+1}), NEVER jumping across an intermediate horizontal bar!
   - If Image 2 shows BOTH a BLUE "\\" and an ORANGE "/" crossing inside a single bay where Image 1 ONLY has ONE black diagonal line, DELETE the phantom extra diagonal member immediately!
   - Check EVERY bay's diagonal direction ("\\" BLUE top-left->bottom-right vs "/" ORANGE bottom-left->top-right) against Image 1 — if ANY bay's diagonal slopes the opposite way (e.g. "/" instead of "\\"), replace its endpoints with the other diagonal pair!
   - If Image 2 is missing a diagonal visible in Image 1, ADD it!
3. EXACT DIMENSION & CHORD GEOMETRY: Verify X and Y coordinates strictly match the dimension lines in Image 1:
   - Check horizontal widths at top/intermediate levels! If Image 1 shows a tapered outer face (e.g. 4m wide at bottom tapering linearly across 3 stories to 2m at top), move those intermediate/top joints to their exact tapered X coordinates (x = 0.67, 1.33, 2.0) so the slanted outer chord matches Image 1!
   - Check support V-legs & centerlines (e.g. a roller centered under a symmetric 2m V-leg sits at the midpoint between left and right vertical chords!).
4. SUPPORTS & NON-ZERO LOADS: Verify green pins vs blue rollers match Image 1, remove any phantom lateral arrow at y=0 supports unless drawn there, and NEVER emit 0 kN dummy loads.

Previous nodes (${finalClean.cleanNodes.length}): ${JSON.stringify(
        finalClean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support }))
      )}
${
  finalClean.cleanMembers.length >= Math.round(finalClean.cleanNodes.length * 1.25)
    ? `Previous members (${finalClean.cleanMembers.length}): ${JSON.stringify(
        finalClean.cleanMembers.map((m) => ({ id: m.id, s: m.startNodeId, e: m.endNodeId }))
      )}`
    : `(Previous member list was critically incomplete at ${finalClean.cleanMembers.length} bars — trace EVERY single bar fresh across ALL bays of Image 1!)`
}

Return the 100% geometrically accurate, corrected JSON model matching Image 1.

${instruction}`;

      try {
        const repairParts = wireframePart
          ? [parts[0], wireframePart, { text: repairPrompt }]
          : [parts[0], { text: repairPrompt }];
        const { result: responseNext, modelUsed: modelUsedNext } = await runWithModelFallbackAndRetry(
          (modelName) =>
            ai.models.generateContent({
              model: modelName,
              contents: { parts: repairParts },
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
                responseMimeType: 'application/json',
                responseSchema: recognitionSchema,
              },
            }),
          bestAudit.issues.length > 0 ? undefined : finalModelUsed
        );
        const parsedNext = JSON.parse((responseNext.text ?? '{}').trim()) as Record<string, unknown>;
        const cleanNext = sanitizeRecognized(parsedNext);
        const auditNext = auditTopology(cleanNext);
        if (
          cleanNext.cleanNodes.length >= 2 &&
          cleanNext.cleanMembers.length >= 1 &&
          (auditNext.score > bestAudit.score ||
            (auditNext.score === bestAudit.score && auditNext.issues.length <= bestAudit.issues.length))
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

    res.json({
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
    res.status(parsedErr.code).json({
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
});

app.post('/api/ai/chat', async (req, res) => {
  try {
    const { message, history, modelSummary, solverContext } = req.body as {
      message: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      modelSummary: string;
      solverContext: string;
    };

    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const ai = getGeminiClient();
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
      ai.models.generateContent({
        model: modelName,
        contents: `${historyText ? `Riwayat percakapan:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa: ${message}`,
        config: {
          systemInstruction,
        },
      })
    );

    res.json({ reply: response.text || 'Maaf, tidak ada respons yang dihasilkan.' });
  } catch (err: unknown) {
    console.error('AI chat error:', err);
    const parsedErr = parseGeminiError(err);
    res.status(parsedErr.code).json({
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
});

app.post('/api/ai/tutor-analogy', async (req, res) => {
  try {
    const { modelSummary, solverContext } = req.body as {
      modelSummary: string;
      solverContext: string;
    };

    const ai = getGeminiClient();
    const { result: response } = await runWithModelFallbackAndRetry((modelName) =>
      ai.models.generateContent({
        model: modelName,
        contents: `Buat analogi visual dunia nyata dan penjelasan konseptual terstruktur untuk persoalan struktur berikut agar mahasiswa teknik sipil langsung memahami mekanisme gaya, reaksi, geser, momen lentur, dan deformasi:\n\nModel:\n${modelSummary}\n\nHasil Solver:\n${solverContext}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              analogyTitle: { type: Type.STRING },
              realWorldExample: { type: Type.STRING },
              whyReactionsOccur: { type: Type.STRING },
              whyShearChanges: { type: Type.STRING },
              whyMomentPeaks: { type: Type.STRING },
              loadShearMomentRelation: { type: Type.STRING },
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

    res.json(JSON.parse((response.text ?? '{}').trim()));
  } catch (err: unknown) {
    console.error('AI tutor analogy error:', err);
    const parsedErr = parseGeminiError(err);
    res.status(parsedErr.code).json({
      error: parsedErr.message,
      retryable: parsedErr.retryable,
    });
  }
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
