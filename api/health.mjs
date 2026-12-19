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
var RECOGNIZE_CACHE_TTL_MS = 20 * 6e4;
function handleHealth(_req, res) {
  const keys = getConfiguredGeminiKeys();
  sendJson(res, 200, { ok: true, hasGeminiKey: keys.length > 0, keyPoolSize: keys.length });
}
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
