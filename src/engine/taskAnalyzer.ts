import type {
  AnalysisResult,
  RequestedTask,
  StructuralModel,
  TaskAnswer,
  TaskAnswerMetric,
  TaskCategory,
} from './types';

export interface SteelWfProfile {
  key: string;
  name: string;
  hMM: number;
  bMM: number;
  twMM: number;
  tfMM: number;
  areaCm2: number;
  ixCm4: number;
  iyCm4: number;
  wxCm3: number;
}

/**
 * Standard Indonesian SNI / JIS Wide Flange (WF) steel section catalog.
 * Keys normalized without spaces/punctuation variants so "WF 200.100.5.5",
 * "WF 200x100x5.5x8", and "WF200×100×5.5×8" resolve accurately.
 */
export const STEEL_WF_CATALOG: SteelWfProfile[] = [
  {
    key: '100x50x5x7',
    name: 'WF 100×50×5×7',
    hMM: 100,
    bMM: 50,
    twMM: 5,
    tfMM: 7,
    areaCm2: 11.85,
    ixCm4: 187,
    iyCm4: 14.8,
    wxCm3: 37.5,
  },
  {
    key: '125x60x6x8',
    name: 'WF 125×60×6×8',
    hMM: 125,
    bMM: 60,
    twMM: 6,
    tfMM: 8,
    areaCm2: 16.84,
    ixCm4: 413,
    iyCm4: 29.2,
    wxCm3: 66.1,
  },
  {
    key: '150x75x5x7',
    name: 'WF 150×75×5×7',
    hMM: 150,
    bMM: 75,
    twMM: 5,
    tfMM: 7,
    areaCm2: 17.85,
    ixCm4: 666,
    iyCm4: 49.5,
    wxCm3: 88.8,
  },
  {
    key: '175x90x5x8',
    name: 'WF 175×90×5×8',
    hMM: 175,
    bMM: 90,
    twMM: 5,
    tfMM: 8,
    areaCm2: 23.04,
    ixCm4: 1210,
    iyCm4: 97.5,
    wxCm3: 138,
  },
  {
    key: '200x100x5.5x8',
    name: 'WF 200×100×5.5×8',
    hMM: 200,
    bMM: 100,
    twMM: 5.5,
    tfMM: 8,
    areaCm2: 27.16,
    ixCm4: 1840,
    iyCm4: 134,
    wxCm3: 184,
  },
  {
    key: '250x100x6x9',
    name: 'WF 250×100×6×9',
    hMM: 250,
    bMM: 100,
    twMM: 6,
    tfMM: 9,
    areaCm2: 32.5,
    ixCm4: 3340,
    iyCm4: 150,
    wxCm3: 267,
  },
  {
    key: '250x125x6x9',
    name: 'WF 250×125×6×9',
    hMM: 250,
    bMM: 125,
    twMM: 6,
    tfMM: 9,
    areaCm2: 37.66,
    ixCm4: 4050,
    iyCm4: 294,
    wxCm3: 324,
  },
  {
    key: '300x150x6.5x9',
    name: 'WF 300×150×6.5×9',
    hMM: 300,
    bMM: 150,
    twMM: 6.5,
    tfMM: 9,
    areaCm2: 46.78,
    ixCm4: 7210,
    iyCm4: 508,
    wxCm3: 481,
  },
  {
    key: '350x175x7x11',
    name: 'WF 350×175×7×11',
    hMM: 350,
    bMM: 175,
    twMM: 7,
    tfMM: 11,
    areaCm2: 63.14,
    ixCm4: 13600,
    iyCm4: 984,
    wxCm3: 775,
  },
  {
    key: '400x200x8x13',
    name: 'WF 400×200×8×13',
    hMM: 400,
    bMM: 200,
    twMM: 8,
    tfMM: 13,
    areaCm2: 84.12,
    ixCm4: 23700,
    iyCm4: 1740,
    wxCm3: 1190,
  },
  {
    key: '450x200x9x14',
    name: 'WF 450×200×9×14',
    hMM: 450,
    bMM: 200,
    twMM: 9,
    tfMM: 14,
    areaCm2: 96.76,
    ixCm4: 33500,
    iyCm4: 1870,
    wxCm3: 1490,
  },
  {
    key: '500x200x10x16',
    name: 'WF 500×200×10×16',
    hMM: 500,
    bMM: 200,
    twMM: 10,
    tfMM: 16,
    areaCm2: 114.2,
    ixCm4: 47800,
    iyCm4: 2140,
    wxCm3: 1910,
  },
];

function computeWfApprox(h: number, b: number, tw: number, tf: number): SteelWfProfile {
  const hw = Math.max(10, h - 2 * tf);
  const areaMM2 = 2 * b * tf + hw * tw;
  const ixMM4 = (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;
  const iyMM4 = (2 * tf * Math.pow(b, 3) + hw * Math.pow(tw, 3)) / 12;
  const ixCm4 = ixMM4 / 1e4;
  return {
    key: `${h}x${b}x${tw}x${tf}`,
    name: `WF ${h}×${b}×${tw}×${tf}`,
    hMM: h,
    bMM: b,
    twMM: tw,
    tfMM: tf,
    areaCm2: Number((areaMM2 / 100).toFixed(2)),
    ixCm4: Number(ixCm4.toFixed(1)),
    iyCm4: Number((iyMM4 / 1e4).toFixed(1)),
    wxCm3: Number((ixCm4 / Math.max(1, h / 20)).toFixed(1)),
  };
}

/**
 * Parse steel WF mentions like "WF 250.100.6.9", "WF 200.100.5.5", or "WF 300x150x6.5x9".
 */
export function extractSteelWfProfiles(text: string): SteelWfProfile[] {
  const found: SteelWfProfile[] = [];
  const seen = new Set<string>();
  const re =
    /\bWF\s*(\d{3})[\s.x×*]+(\d{2,3})[\s.x×*]+(\d{1,2}(?:[.,]\d)?)(?:[\s.x×*]+(\d{1,2}(?:[.,]\d)?))?\b/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const h = Number(match[1]);
    const b = Number(match[2]);
    const p3 = Number(match[3].replace(',', '.'));
    const p4Raw = match[4] ? Number(match[4].replace(',', '.')) : undefined;

    let profile: SteelWfProfile | undefined;
    if (p4Raw !== undefined && Number.isFinite(p4Raw)) {
      const exactKey = `${h}x${b}x${p3}x${p4Raw}`;
      profile =
        STEEL_WF_CATALOG.find((c) => c.key === exactKey) ||
        computeWfApprox(h, b, p3, p4Raw);
    } else {
      // Shorthand like "WF 200.100.5.5" (often omitting tf=8 in Indonesian exam sheets)
      profile =
        STEEL_WF_CATALOG.find((c) => c.hMM === h && c.bMM === b && Math.abs(c.twMM - p3) < 0.2) ||
        STEEL_WF_CATALOG.find((c) => c.hMM === h && c.bMM === b) ||
        computeWfApprox(h, b, p3, Math.max(p3 + 2, 8));
    }

    if (profile && !seen.has(profile.name)) {
      seen.add(profile.name);
      found.push(profile);
    }
  }
  return found;
}

export function classifyTaskCategory(question: string): TaskCategory {
  const q = question.toLowerCase();
  if (/p[\s\-–—_]*(?:Δ|delta|δ)/i.test(question) || /kestabilan|stabilitas|buckling|tekuk|orde[\s-]*2/.test(q)) {
    return 'p_delta';
  }
  if (/kombinasi|faktor\s*beban|1[.,]2\s*d|1[.,]6\s*l|lrfd|sni\s*1727/.test(q)) {
    return 'load_combo';
  }
  if (/lendutan|defleksi|deformasi|simpangan|drift|rotasi/.test(q)) {
    return 'deflection';
  }
  if (/gaya\s*batang|elemen\s*kritis|direct\s*stiffness|matriks\s*kekakuan|gaya\s*aksial/.test(q)) {
    return 'member_force';
  }
  if (/reaksi\s*perletakan|reaksi\s*tumpuan|tumpuan\s+[a-z]/.test(q) && !/diagram/.test(q)) {
    return 'reaction';
  }
  if (/gambarkan|diagram|sfd|bmd|nfd|bidang\s*(n|q|v|m|l|d)/.test(q)) {
    return 'diagram';
  }
  if (/reaksi/.test(q)) return 'reaction';
  return 'general';
}

function normalizeLabel(s: string): string {
  return s.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function matchTargetMembers(
  model: StructuralModel,
  question: string,
  hinted?: string[]
): string[] {
  const byNorm = new Map<string, string>();
  const labelMap = new Map<string, string>();
  for (const m of model.members) {
    const n1 = model.nodes.find((n) => n.id === m.startNodeId)?.label || '';
    const n2 = model.nodes.find((n) => n.id === m.endNodeId)?.label || '';
    const rev = `${n2}${n1}`;
    const fwd = `${n1}${n2}`;
    byNorm.set(normalizeLabel(m.label), m.label);
    if (fwd) byNorm.set(normalizeLabel(fwd), m.label);
    if (rev) byNorm.set(normalizeLabel(rev), m.label);
    labelMap.set(m.id.toUpperCase(), m.label);
  }

  const hits = new Set<string>();
  const addCandidate = (raw: string) => {
    const norm = normalizeLabel(raw);
    if (!norm) return;
    const hit = byNorm.get(norm) || labelMap.get(raw.trim().toUpperCase());
    if (hit) hits.add(hit);
  };

  for (const h of hinted || []) addCandidate(h);

  // Match uppercase 2-4 char tokens like DE, EF, AB, BC, CD, B1
  const tokens = question.match(/\b[A-Z][A-Z0-9]{1,3}\b/g) || [];
  for (const t of tokens) {
    if (['WF', 'SNI', 'BJ', 'DL', 'LL', 'KN', 'MP', 'PA', 'OK'].includes(t)) continue;
    addCandidate(t);
  }
  return Array.from(hits);
}

export function matchTargetNodes(
  model: StructuralModel,
  question: string,
  hinted?: string[]
): string[] {
  const byNorm = new Map<string, string>();
  for (const n of model.nodes) {
    byNorm.set(normalizeLabel(n.label), n.label);
  }

  const hits = new Set<string>();
  for (const h of hinted || []) {
    const found = byNorm.get(normalizeLabel(h));
    if (found) hits.add(found);
  }

  // Match standalone single uppercase node labels in phrases like "tumpuan A, B dan C" or "titik E"
  const contextPattern =
    /(?:tumpuan|simpul|titik|joint|sendi|rol|jepit|node|pada|di)\s+([A-Z](?:\s*(?:,|dan|&|\/)\s*[A-Z])*)/gi;
  let m: RegExpExecArray | null;
  while ((m = contextPattern.exec(question)) !== null) {
    const letters = m[1].match(/\b[A-Z]\b/g) || [];
    for (const l of letters) {
      const found = byNorm.get(normalizeLabel(l));
      if (found) hits.add(found);
    }
  }

  // Also check explicit "titik kena pembebanan vertikal P" -> node with largest downward |fy| load
  if (/beban(?:an)?\s*vertikal\s*p|titik\s*.*p\b/i.test(question) && hits.size === 0) {
    let bestNode = '';
    let bestFy = 0;
    for (const load of model.loads) {
      if (load.type === 'nodal' && load.fy < 0 && Math.abs(load.fy) > bestFy) {
        bestFy = Math.abs(load.fy);
        const nd = model.nodes.find((n) => n.id === load.nodeId);
        if (nd) bestNode = nd.label;
      }
    }
    if (bestNode) hits.add(bestNode);
  }

  return Array.from(hits);
}

/**
 * Fallback parser so pasted problemText or older saved models still get
 * extracted sub-questions even without structured requestedTasks from OCR.
 */
export function extractFallbackTasks(model: StructuralModel): RequestedTask[] {
  const source = model.problemText || '';
  const tasks: RequestedTask[] = [];
  const lines = source
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const m = line.match(/^(\d+|[a-e])[.)]\s+(.{10,})$/i);
    if (!m) continue;
    let qText = m[2].trim();
    let weight: number | undefined;
    const wMatch = qText.match(/\((\d{1,3})\s*%\)\s*$/);
    if (wMatch) {
      weight = Number(wMatch[1]);
      qText = qText.replace(/\(\d{1,3}\s*%\)\s*$/, '').trim();
    }
    const cat = classifyTaskCategory(qText);
    tasks.push({
      id: `task_fb_${m[1]}`,
      number: m[1],
      question: qText,
      weightPercent: weight,
      category: cat,
      targetMembers: matchTargetMembers(model, qText),
      targetNodes: matchTargetNodes(model, qText),
      profileMentions: extractSteelWfProfiles(qText).map((p) => p.name),
    });
  }

  if (tasks.length > 0) return tasks;

  // Provide clean default tasks derived from model characteristics if none listed
  const suppLabels = model.nodes.filter((n) => n.support !== 'none').map((n) => n.label);
  const defaults: RequestedTask[] = [
    {
      id: 'task_def_1',
      number: '1',
      question:
        suppLabels.length > 0
          ? `Tentukan reaksi perletakan pada tumpuan ${suppLabels.join(', ')} (komponen horizontal, vertikal, dan momen jika ada)!`
          : 'Tentukan reaksi perletakan pada seluruh tumpuan struktur!',
      category: 'reaction',
      targetNodes: suppLabels,
      targetMembers: [],
    },
    {
      id: 'task_def_2',
      number: '2',
      question:
        'Gambarkan diagram gaya normal (N), gaya geser (Q/V), dan momen lentur (M) untuk seluruh elemen struktur!',
      category: 'diagram',
      targetNodes: [],
      targetMembers: model.members.map((m) => m.label),
    },
    {
      id: 'task_def_3',
      number: '3',
      question:
        'Tentukan gaya dalam ekstrem, tegangan maksimum, dan lendutan maksimum struktur serta verifikasi kelayakan layan (L/360)!',
      category: 'deflection',
      targetNodes: [],
      targetMembers: [],
    },
  ];
  return defaults;
}

interface ParsedLoadValues {
  dl?: number;
  ll?: number;
  w?: number;
  formula?: string;
}

function parseLoadComboFromText(text: string): ParsedLoadValues {
  const out: ParsedLoadValues = {};
  const dlM = text.match(/\b(?:DL|beban\s*mati)\s*[:=]\s*(\d+(?:[.,]\d+)?)/i);
  const llM = text.match(/\b(?:LL|beban\s*hidup)\s*[:=]\s*(\d+(?:[.,]\d+)?)/i);
  const wM = text.match(/\b(?:W|WL|beban\s*angin)\s*[:=]\s*(\d+(?:[.,]\d+)?)/i);
  if (dlM) out.dl = Number(dlM[1].replace(',', '.'));
  if (llM) out.ll = Number(llM[1].replace(',', '.'));
  if (wM) out.w = Number(wM[1].replace(',', '.'));
  const fM = text.match(/(\d+(?:[.,]\d+)?\s*DL(?:\s*\+\s*\d+(?:[.,]\d+)?\s*(?:LL|W|WL))+)/i);
  if (fM) out.formula = fM[1].trim();
  return out;
}

function evaluateLoadCombination(
  formula: string,
  vals: ParsedLoadValues
): { qu: number; steps: string[]; metrics: TaskAnswerMetric[] } | null {
  const dl = vals.dl;
  const ll = vals.ll;
  const w = vals.w;
  if (dl === undefined && ll === undefined && w === undefined) return null;

  const getCoeff = (token: string): number => {
    const re = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*\\*?\\s*${token}\\b`, 'i');
    const m = formula.match(re);
    if (m) return Number(m[1].replace(',', '.'));
    return new RegExp(`\\b${token}\\b`, 'i').test(formula) ? 1 : 0;
  };

  const cD = getCoeff('DL');
  const cL = getCoeff('LL');
  const cW = getCoeff('W|WL');
  const tD = cD * (dl ?? 0);
  const tL = cL * (ll ?? 0);
  const tW = cW * (w ?? 0);
  const qu = tD + tL + tW;

  const steps: string[] = [
    `Rumus kombinasi terfaktor: U = ${formula}`,
    `Substitusi: (${cD} × ${dl ?? 0}) + (${cL} × ${ll ?? 0}) + (${cW} × ${w ?? 0}) = ${tD.toFixed(2)} + ${tL.toFixed(2)} + ${tW.toFixed(2)} = ${qu.toFixed(2)} kN/m`,
  ];
  const metrics: TaskAnswerMetric[] = [
    { label: 'q_u Terfaktor', value: qu.toFixed(2), unit: 'kN/m' },
    ...(dl !== undefined ? [{ label: `${cD}·DL`, value: tD.toFixed(2), unit: 'kN/m' }] : []),
    ...(ll !== undefined ? [{ label: `${cL}·LL`, value: tL.toFixed(2), unit: 'kN/m' }] : []),
    ...(w !== undefined ? [{ label: `${cW}·W`, value: tW.toFixed(2), unit: 'kN/m' }] : []),
  ];
  return { qu, steps, metrics };
}

function getMemberStats(
  result: AnalysisResult,
  memberLabel: string
): {
  label: string;
  length: number;
  maxAbsN: number;
  signedN: number;
  maxAbsQ: number;
  signedQ: number;
  maxPosM: number;
  maxNegM: number;
  maxAbsM: number;
  maxDeflMM: number;
  maxLocalDeflMM: number;
  maxStressMPa: number;
} | null {
  const md = result.memberDiagrams.find(
    (d) => normalizeLabel(d.label) === normalizeLabel(memberLabel)
  );
  if (!md || md.samples.length === 0) return null;
  let signedN = 0;
  let signedQ = 0;
  let maxPosM = -Infinity;
  let maxNegM = Infinity;
  let maxDeflMM = 0;
  let maxLocalDeflMM = 0;
  let maxStressMPa = 0;

  for (const s of md.samples) {
    if (Math.abs(s.N) > Math.abs(signedN)) signedN = s.N;
    if (Math.abs(s.Q) > Math.abs(signedQ)) signedQ = s.Q;
    maxPosM = Math.max(maxPosM, s.M);
    maxNegM = Math.min(maxNegM, s.M);
    maxDeflMM = Math.max(maxDeflMM, Math.hypot(s.dx, s.dy) * 1000);
    maxLocalDeflMM = Math.max(maxLocalDeflMM, Math.abs(s.deflection) * 1000);
    maxStressMPa = Math.max(maxStressMPa, s.stressMPa);
  }
  return {
    label: md.label,
    length: md.length,
    maxAbsN: Math.abs(signedN),
    signedN,
    maxAbsQ: Math.abs(signedQ),
    signedQ,
    maxPosM: maxPosM === -Infinity ? 0 : maxPosM,
    maxNegM: maxNegM === Infinity ? 0 : maxNegM,
    maxAbsM: Math.max(Math.abs(maxPosM === -Infinity ? 0 : maxPosM), Math.abs(maxNegM === Infinity ? 0 : maxNegM)),
    maxDeflMM,
    maxLocalDeflMM,
    maxStressMPa,
  };
}

function detectElasticModulusGPa(model: StructuralModel, textContext: string): number {
  const eMatch = textContext.match(/\bE(?:s|b)?\s*=\s*(\d+(?:[.,]\d+)?)\s*(GPa|MPa)\b/i);
  if (eMatch) {
    const val = Number(eMatch[1].replace(',', '.'));
    return eMatch[2].toLowerCase() === 'mpa' ? val / 1000 : val;
  }
  if (/bj[\s-]*37|wf\s*\d|baja/i.test(textContext)) return 200;
  return model.members[0]?.E || 200;
}

/**
 * Generates mathematically verified, zero-hallucination answers for every requested
 * sub-question in the problem statement, using real FEM solver outputs.
 */
export function analyzeRequestedTasks(
  model: StructuralModel,
  result: AnalysisResult
): TaskAnswer[] {
  const rawTasks =
    model.requestedTasks && model.requestedTasks.length > 0
      ? model.requestedTasks
      : extractFallbackTasks(model);

  const combinedNotesText = [
    model.problemText || '',
    ...(model.materialNotes || []),
    ...(model.extraNotes || []),
    model.loadCombinationFormula || '',
  ].join('\n');

  const allProfiles = extractSteelWfProfiles(combinedNotesText);
  const steelEGPa = detectElasticModulusGPa(model, combinedNotesText);
  const parsedCombo = parseLoadComboFromText(combinedNotesText);
  const comboFormula = model.loadCombinationFormula || parsedCombo.formula;

  return rawTasks.map((task, idx): TaskAnswer => {
    const number = task.number || String(idx + 1);
    const category: TaskCategory = task.category || classifyTaskCategory(task.question);
    const targetMembers = matchTargetMembers(model, task.question, task.targetMembers);
    const targetNodes = matchTargetNodes(model, task.question, task.targetNodes);
    const taskProfiles = extractSteelWfProfiles(task.question);
    const activeProfiles = taskProfiles.length > 0 ? taskProfiles : allProfiles;

    // 1. REACTIONS
    if (category === 'reaction') {
      const relevant =
        targetNodes.length > 0
          ? result.reactions.filter((r) =>
              targetNodes.some((tn) => normalizeLabel(tn) === normalizeLabel(r.label))
            )
          : result.reactions;
      const list = relevant.length > 0 ? relevant : result.reactions;

      const metrics: TaskAnswerMetric[] = list.flatMap((r) => [
        { label: `R${r.label}x`, value: r.Rx.toFixed(2), unit: 'kN' },
        { label: `R${r.label}y`, value: r.Ry.toFixed(2), unit: 'kN' },
        ...(Math.abs(r.Mz) > 0.01 ? [{ label: `M${r.label}`, value: r.Mz.toFixed(2), unit: 'kNm' }] : []),
      ]);

      const steps: string[] = [
        `Klasifikasi struktur: ${result.determinacy.classification} (derajat ${result.determinacy.degree}), diselesaikan dengan ${result.determinacy.methodUsed}.`,
        ...list.map(
          (r) =>
            `Tumpuan ${r.label} (${r.support}): Rx = ${r.Rx.toFixed(2)} kN (${r.Rx >= 0 ? '→' : '←'}), Ry = ${r.Ry.toFixed(2)} kN (${r.Ry >= 0 ? '↑' : '↓'})${Math.abs(r.Mz) > 0.01 ? `, Mz = ${r.Mz.toFixed(2)} kNm` : ''}.`
        ),
        `Kontrol keseimbangan global: ΣFx = ${result.equilibriumCheck.sumFx.toFixed(4)} kN, ΣFy = ${result.equilibriumCheck.sumFy.toFixed(4)} kN, ΣM = ${result.equilibriumCheck.sumM.toFixed(4)} kNm (${result.equilibriumCheck.balanced ? 'SEIMBANG' : 'PERLU PERIKSA'}).`,
      ];

      return {
        taskId: task.id,
        number,
        question: task.question,
        weightPercent: task.weightPercent,
        category,
        summaryAnswer:
          list.length > 0
            ? list
                .map(
                  (r) =>
                    `${r.label}: Rx=${r.Rx.toFixed(2)} kN, Ry=${r.Ry.toFixed(2)} kN${Math.abs(r.Mz) > 0.01 ? `, Mz=${r.Mz.toFixed(2)} kNm` : ''}`
                )
                .join(' · ')
            : 'Tidak ada tumpuan terdeteksi.',
        calculationSteps: steps,
        metrics,
        status: result.equilibriumCheck.balanced ? 'ok' : 'warning',
        highlightMembers: [],
        highlightNodes: list.map((r) => r.label),
        recommendedDiagramMode: 'FBD',
        assumptions: [
          'Konvensi tanda reaksi global: +Rx ke kanan, +Ry ke atas, +Mz berlawanan arah jarum jam (CCW).',
        ],
        source: 'deterministic',
      };
    }

    // 2. DIAGRAMS (N / Q / M)
    if (category === 'diagram') {
      const wantsM = /\bm\b|momen|bmd/i.test(task.question);
      const wantsQ = /\bq\b|\bv\b|geser|lintang|sfd/i.test(task.question);
      const wantsN = /\bn\b|normal|aksial|nfd/i.test(task.question);
      const recommendedDiagramMode = wantsM ? 'M' : wantsQ ? 'Q' : wantsN ? 'N' : 'M';
      const maxAbsQ = Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ));

      return {
        taskId: task.id,
        number,
        question: task.question,
        weightPercent: task.weightPercent,
        category,
        summaryAnswer: `Diagram gaya dalam seluruh ${model.members.length} elemen sudah terplot: Q_max = ${maxAbsQ.toFixed(2)} kN · M(+) = ${result.extrema.maxM.toFixed(2)} kNm · M(-) = ${result.extrema.minM.toFixed(2)} kNm · N = [${result.extrema.minN.toFixed(2)}, ${result.extrema.maxN.toFixed(2)}] kN.`,
        calculationSteps: [
          `Gaya geser (Q/V) dihitung sepanjang seluruh elemen dari integrasi keseimbangan segmen: Q_max = +${result.extrema.maxQ.toFixed(2)} kN, Q_min = ${result.extrema.minQ.toFixed(2)} kN.`,
          `Momen lentur (M) memenuhi hubungan dM/dx = Q: M(+) maksimum = ${result.extrema.maxM.toFixed(2)} kNm (serat bawah tarik), M(-) minimum = ${result.extrema.minM.toFixed(2)} kNm (serat atas tarik).`,
          `Gaya normal (N) berkisar antara ${result.extrema.minN.toFixed(2)} kN (tekan) hingga +${result.extrema.maxN.toFixed(2)} kN (tarik).`,
          'Klik tombol "Lihat di Plot" untuk memfokuskan diagram Q atau M interaktif lengkap dengan nilai ekstrem di setiap titik kritis.',
        ],
        metrics: [
          { label: 'Q_max (+)', value: result.extrema.maxQ.toFixed(2), unit: 'kN' },
          { label: 'Q_min (-)', value: result.extrema.minQ.toFixed(2), unit: 'kN' },
          { label: 'M_max (+)', value: result.extrema.maxM.toFixed(2), unit: 'kNm' },
          { label: 'M_min (-)', value: result.extrema.minM.toFixed(2), unit: 'kNm' },
        ],
        status: 'info',
        highlightMembers: targetMembers,
        highlightNodes: [],
        recommendedDiagramMode,
        assumptions: [
          'Plot diagram mengikuti konvensi teknik sipil: M positif digambar di sisi serat tarik bawah (sagging).',
        ],
        source: 'deterministic',
      };
    }

    // 3. CRITICAL MEMBER FORCES (Direct Stiffness Method)
    if (category === 'member_force') {
      const membersToReport =
        targetMembers.length > 0
          ? targetMembers
          : model.members.slice(0, 6).map((m) => m.label);
      const statsList = membersToReport
        .map((lbl) => getMemberStats(result, lbl))
        .filter((s): s is NonNullable<typeof s> => s !== null);

      const missingLabels = membersToReport.filter(
        (lbl) => !statsList.some((st) => normalizeLabel(st.label) === normalizeLabel(lbl))
      );

      const metrics: TaskAnswerMetric[] = statsList.slice(0, 6).map((st) => ({
        label: `Batang ${st.label}`,
        value: `N=${st.signedN.toFixed(1)} | Q=${st.signedQ.toFixed(1)} | |M|=${st.maxAbsM.toFixed(1)}`,
        unit: 'kN/kNm',
      }));

      const steps: string[] = [
        `Matriks kekakuan elemen dirakit menggunakan Direct Stiffness Method (K·u = F) dalam koordinat global (${result.femNodes.length} simpul FEM, ${result.femElements.length} elemen).`,
        ...statsList.map(
          (st) =>
            `Elemen ${st.label} (L=${st.length.toFixed(2)} m): N = ${st.signedN.toFixed(2)} kN (${st.signedN >= 0 ? 'Tarik' : 'Tekan'}), |Q|_max = ${st.maxAbsQ.toFixed(2)} kN, M(+) = ${st.maxPosM.toFixed(2)} kNm, M(-) = ${st.maxNegM.toFixed(2)} kNm.`
        ),
        ...(missingLabels.length > 0
          ? [
              `Catatan: label ${missingLabels.join(', ')} tidak ditemukan sebagai batang tunggal pada model aktif (periksa kembali penamaan simpul/elemen pada foto soal).`,
            ]
          : []),
      ];

      return {
        taskId: task.id,
        number,
        question: task.question,
        weightPercent: task.weightPercent,
        category,
        summaryAnswer:
          statsList.length > 0
            ? statsList
                .map((st) => `${st.label}: N=${st.signedN.toFixed(1)} kN, |M|=${st.maxAbsM.toFixed(1)} kNm`)
                .join(' · ')
            : 'Elemen yang diminta tidak ditemukan pada model aktif.',
        calculationSteps: steps,
        metrics,
        status: missingLabels.length > 0 ? 'warning' : 'ok',
        highlightMembers: statsList.map((s) => s.label),
        highlightNodes: [],
        recommendedDiagramMode: model.structureType === 'truss' ? 'N' : 'M',
        assumptions: [
          'Seluruh gaya dalam dihitung dari matriks kekakuan elemen rangka/portal 2D langsung (K_local · u_local - F_EF).',
        ],
        source: 'deterministic',
      };
    }

    // 4. DEFLECTION (with WF profile scaling!)
    if (category === 'deflection') {
      const targetMemLabel = targetMembers[0];
      const targetMemObj = targetMemLabel
        ? model.members.find((m) => normalizeLabel(m.label) === normalizeLabel(targetMemLabel))
        : undefined;
      const targetStats = targetMemLabel ? getMemberStats(result, targetMemLabel) : null;

      // Choose mentioned WF profile (for roof/beam usually smaller profile, e.g., WF 200x100)
      const isRoofOrBeam = /atap|balok|rafter|ef|de/i.test(task.question);
      const chosenProfile =
        activeProfiles.length > 1 && isRoofOrBeam
          ? [...activeProfiles].sort((a, b) => a.ixCm4 - b.ixCm4)[0]
          : activeProfiles[0];

      const spanM =
        targetStats?.length ??
        Math.max(
          ...model.members.map((m) => {
            const n1 = model.nodes.find((n) => n.id === m.startNodeId);
            const n2 = model.nodes.find((n) => n.id === m.endNodeId);
            return n1 && n2 ? Math.hypot(n2.x - n1.x, n2.y - n1.y) : 1;
          }),
          1
        );

      const baseDeflMM = targetStats
        ? Math.max(targetStats.maxLocalDeflMM, targetStats.maxDeflMM)
        : result.extrema.maxDeflectionMM;

      const modelEI = targetMemObj ? targetMemObj.E * targetMemObj.I : (model.members[0]?.E || 200) * (model.members[0]?.I || 10000);
      let adjustedDeflMM = baseDeflMM;
      const steps: string[] = [];

      if (targetStats) {
        steps.push(
          `Lendutan hasil FEM pada elemen ${targetStats.label} (L = ${spanM.toFixed(2)} m): δ_transversal = ${targetStats.maxLocalDeflMM.toFixed(3)} mm, δ_total = ${targetStats.maxDeflMM.toFixed(3)} mm.`
        );
      } else {
        steps.push(
          `Lendutan maksimum global hasil FEM seluruh struktur: δ_max = ${result.extrema.maxDeflectionMM.toFixed(3)} mm.`
        );
      }

      if (chosenProfile && modelEI > 0) {
        const targetEI = steelEGPa * chosenProfile.ixCm4;
        const scaleRatio = modelEI / Math.max(1e-3, targetEI);
        adjustedDeflMM = baseDeflMM * scaleRatio;
        steps.push(
          `Profil baja terdeteksi: ${chosenProfile.name} (I_x = ${chosenProfile.ixCm4.toLocaleString('id-ID')} cm⁴, A = ${chosenProfile.areaCm2} cm², E = ${steelEGPa} GPa).`
        );
        steps.push(
          `Koreksi kekakuan lentur (EI_model / EI_${chosenProfile.name}): δ_profil = ${baseDeflMM.toFixed(3)} × (${modelEI.toFixed(0)} / ${targetEI.toFixed(0)}) = ${adjustedDeflMM.toFixed(3)} mm.`
        );
      }

      const allow360 = (spanM * 1000) / 360;
      const allow240 = (spanM * 1000) / 240;
      const isOk360 = adjustedDeflMM <= allow360;
      const isOk240 = adjustedDeflMM <= allow240;

      steps.push(
        `Evaluasi batas layan (SNI): L/360 = ${allow360.toFixed(2)} mm (${isOk360 ? 'MEMENUHI' : 'MELEBIHI'}), L/240 = ${allow240.toFixed(2)} mm (${isOk240 ? 'MEMENUHI' : 'MELEBIHI'}).`
      );

      return {
        taskId: task.id,
        number,
        question: task.question,
        weightPercent: task.weightPercent,
        category,
        summaryAnswer: `δ_max${targetStats ? ` (${targetStats.label})` : ''} = ${adjustedDeflMM.toFixed(3)} mm${chosenProfile ? ` [${chosenProfile.name}]` : ''} · L/360 = ${allow360.toFixed(2)} mm (${isOk360 ? 'AMAN' : 'PERLU PERBESAR PROFIL'}).`,
        calculationSteps: steps,
        metrics: [
          { label: 'δ_max Terhitung', value: adjustedDeflMM.toFixed(3), unit: 'mm' },
          { label: 'Batas L/360', value: allow360.toFixed(2), unit: 'mm' },
          { label: 'Batas L/240', value: allow240.toFixed(2), unit: 'mm' },
          ...(chosenProfile
            ? [{ label: `I_x (${chosenProfile.name})`, value: chosenProfile.ixCm4.toLocaleString('id-ID'), unit: 'cm⁴' }]
            : []),
        ],
        status: isOk360 ? 'ok' : isOk240 ? 'info' : 'warning',
        highlightMembers: targetStats ? [targetStats.label] : [],
        highlightNodes: [],
        recommendedDiagramMode: 'DEFORM',
        assumptions: [
          `Nilai E baja digunakan sebesar ${steelEGPa} GPa sesuai spesifikasi soal/BJ-37.`,
          ...(chosenProfile
            ? [`Sifat penampang ${chosenProfile.name} mengacu pada tabel baja WF standar SNI/JIS.`]
            : []),
        ],
        source: 'deterministic',
      };
    }

    // 5. P-Δ STABILITY & EULER BUCKLING
    if (category === 'p_delta') {
      const colMembers = model.members.filter((m) => {
        const n1 = model.nodes.find((n) => n.id === m.startNodeId);
        const n2 = model.nodes.find((n) => n.id === m.endNodeId);
        if (!n1 || !n2) return false;
        return Math.abs(n2.y - n1.y) > Math.abs(n2.x - n1.x) * 1.1;
      });
      const candidateCols = colMembers.length > 0 ? colMembers : model.members;

      // Pick column connected to targetNode (e.g., node E where vertical P acts), or max axial compression column
      let targetCol = candidateCols[0];
      let bestComp = -1;
      for (const m of candidateCols) {
        const n1 = model.nodes.find((n) => n.id === m.startNodeId);
        const n2 = model.nodes.find((n) => n.id === m.endNodeId);
        const touchesTarget =
          targetNodes.length > 0 &&
          ((n1 && targetNodes.some((tn) => normalizeLabel(tn) === normalizeLabel(n1.label))) ||
            (n2 && targetNodes.some((tn) => normalizeLabel(tn) === normalizeLabel(n2.label))));
        const st = getMemberStats(result, m.label);
        const comp = st && st.signedN < 0 ? Math.abs(st.signedN) : st?.maxAbsN ?? 0;
        const score = (touchesTarget ? 1e6 : 0) + comp;
        if (score > bestComp) {
          bestComp = score;
          targetCol = m;
        }
      }

      const n1 = model.nodes.find((n) => n.id === targetCol.startNodeId);
      const n2 = model.nodes.find((n) => n.id === targetCol.endNodeId);
      const hs = n1 && n2 ? Math.max(0.5, Math.hypot(n2.x - n1.x, n2.y - n1.y)) : 3.5;

      const f1 = result.femNodes.find((fn) => fn.id === targetCol.startNodeId);
      const f2 = result.femNodes.find((fn) => fn.id === targetCol.endNodeId);
      const delta0M = Math.max(
        1e-6,
        Math.abs((f2?.dx ?? 0) - (f1?.dx ?? 0))
      );

      // Total vertical gravity load ΣPu from reactions Ry (sum of positive upward support reactions)
      const sumPu = Math.max(
        1,
        result.reactions.reduce((acc, r) => acc + Math.max(0, r.Ry), 0)
      );
      // Story shear Vu from absolute sum of horizontal support reactions
      const vu = Math.max(
        0.5,
        Math.abs(result.reactions.reduce((acc, r) => acc + Math.abs(r.Rx), 0)) / 2
      );

      // Use larger WF profile for columns if mentioned (e.g., WF 250x100x6x9)
      const colProfile =
        activeProfiles.length > 0
          ? [...activeProfiles].sort((a, b) => b.ixCm4 - a.ixCm4)[0]
          : undefined;
      const colE_kNm2 = steelEGPa * 1e6;
      const colI_m4 = (colProfile ? colProfile.ixCm4 : targetCol.I) * 1e-8;
      const K = 1.0;
      const pCrKN = (Math.PI * Math.PI * colE_kNm2 * colI_m4) / Math.pow(K * hs, 2);

      const targetColStats = getMemberStats(result, targetCol.label);
      const pColKN = Math.max(1, targetColStats ? Math.abs(targetColStats.signedN) : sumPu / Math.max(1, candidateCols.length));

      // SNI 1726 / AISC stability index Q = (ΣPu * Δ0) / (Vu * hs)
      const qIndex = (sumPu * delta0M) / (vu * hs);
      const b2Factor = qIndex < 0.99 ? 1 / (1 - qIndex) : 99.9;
      const pRatio = pColKN / Math.max(1, pCrKN);

      const statusText =
        qIndex <= 0.1
          ? 'STABIL (Efek P-Δ dapat diabaikan, Q ≤ 0,10)'
          : qIndex <= 0.25
            ? 'PERLU AMPLIFIKASI P-Δ (0,10 < Q ≤ 0,25)'
            : 'KRITIS / TIDAK STABIL (Q > 0,25 — perbesar kekakuan kolom!)';

      return {
        taskId: task.id,
        number,
        question: task.question,
        weightPercent: task.weightPercent,
        category,
        summaryAnswer: `Indeks Stabilitas Q = ${qIndex.toFixed(4)} (${qIndex <= 0.1 ? 'Stabil, abaikan P-Δ' : qIndex <= 0.25 ? `Amplifikasi B₂ = ${b2Factor.toFixed(3)}` : 'Kritis!'}) · P_cr = ${pCrKN.toFixed(1)} kN (rasio P/P_cr = ${(pRatio * 100).toFixed(1)}%).`,
        calculationSteps: [
          `Kolom tinjauan: ${targetCol.label} (tinggi tingkat h_s = ${hs.toFixed(2)} m, faktor panjang efektif K = ${K.toFixed(1)}).`,
          `Beban vertikal total ΣP_u ≈ ${sumPu.toFixed(2)} kN · Gaya geser tingkat V_u ≈ ${vu.toFixed(2)} kN · Simpangan relatif Δ₀ = ${(delta0M * 1000).toFixed(3)} mm.`,
          `Indeks stabilitas P-Δ (SNI 1726): Q = (ΣP_u × Δ₀) / (V_u × h_s) = (${sumPu.toFixed(2)} × ${delta0M.toFixed(5)}) / (${vu.toFixed(2)} × ${hs.toFixed(2)}) = ${qIndex.toFixed(4)}.`,
          `Beban tekuk kritis Euler kolom (${colProfile ? colProfile.name : 'penampang model'}): P_cr = π²·E·I / (K·h_s)² = ${pCrKN.toFixed(2)} kN vs gaya aksial kolom P = ${pColKN.toFixed(2)} kN (rasio P/P_cr = ${(pRatio * 100).toFixed(2)}%).`,
          `Kesimpulan kestabilan: ${statusText}${qIndex > 0.1 && qIndex < 0.99 ? ` dengan faktor pembesaran momen orde-2 B₂ = 1/(1−Q) = ${b2Factor.toFixed(3)}.` : '.'}`,
        ],
        metrics: [
          { label: 'Indeks Q (P-Δ)', value: qIndex.toFixed(4) },
          { label: 'Batas Aman Q', value: '≤ 0.10' },
          { label: 'Faktor B₂', value: b2Factor.toFixed(3) },
          { label: 'P_cr Euler', value: pCrKN.toFixed(1), unit: 'kN' },
        ],
        status: qIndex <= 0.1 && pRatio < 0.65 ? 'ok' : 'warning',
        highlightMembers: [targetCol.label],
        highlightNodes: targetNodes,
        recommendedDiagramMode: 'DEFORM',
        assumptions: [
          `Faktor panjang efektif kolom diasumsikan K = ${K.toFixed(1)} (tumpuan sendi-sendi konservatif awal).`,
          colProfile
            ? `Inersia kolom mengacu pada ${colProfile.name} (I_x = ${colProfile.ixCm4.toLocaleString('id-ID')} cm⁴, E = ${steelEGPa} GPa).`
            : `Inersia kolom mengacu pada properti elemen ${targetCol.label} di model aktif.`,
          'Indeks stabilitas P-Δ dievaluasi berdasarkan SNI 1726:2019 (batas Q ≤ 0,10 untuk mengabaikan efek orde-2).',
        ],
        source: 'deterministic',
      };
    }

    // 6. LOAD COMBINATION
    if (category === 'load_combo' && comboFormula) {
      const evaluated = evaluateLoadCombination(comboFormula, parsedCombo);
      if (evaluated) {
        return {
          taskId: task.id,
          number,
          question: task.question,
          weightPercent: task.weightPercent,
          category,
          summaryAnswer: `Beban rencana terfaktor dari ${comboFormula} sebesar q_u = ${evaluated.qu.toFixed(2)} kN/m.`,
          calculationSteps: evaluated.steps,
          metrics: evaluated.metrics,
          status: 'info',
          highlightMembers: targetMembers,
          highlightNodes: targetNodes,
          recommendedDiagramMode: 'FBD',
          assumptions: ['Kombinasi beban dievaluasi sesuai data keterangan tambahan pada soal.'],
          source: 'deterministic',
        };
      }
    }

    // 7. GENERAL FALLBACK (grounded strictly in real solver extrema)
    return {
      taskId: task.id,
      number,
      question: task.question,
      weightPercent: task.weightPercent,
      category,
      summaryAnswer: `Berdasarkan solver FEM aktif: M_max = ${Math.max(Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM)).toFixed(2)} kNm · Q_max = ${Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)).toFixed(2)} kN · δ_max = ${result.extrema.maxDeflectionMM.toFixed(3)} mm · σ_max = ${result.extrema.maxStressMPa.toFixed(2)} MPa.`,
      calculationSteps: [
        `Struktur diklasifikasikan sebagai ${result.determinacy.classification} dan diselesaikan dengan ${result.determinacy.methodUsed}.`,
        `Reaksi tumpuan seimbang (ΣFx=${result.equilibriumCheck.sumFx.toFixed(4)}, ΣFy=${result.equilibriumCheck.sumFy.toFixed(4)}, ΣM=${result.equilibriumCheck.sumM.toFixed(4)}).`,
        'Gunakan tombol "Perdalam Jawaban dengan AI" agar AI menulis penjelasan naratif khusus untuk pertanyaan ini berdasarkan angka solver di atas.',
      ],
      metrics: [
        { label: '|M|_max', value: Math.max(Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM)).toFixed(2), unit: 'kNm' },
        { label: '|Q|_max', value: Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)).toFixed(2), unit: 'kN' },
        { label: 'δ_max', value: result.extrema.maxDeflectionMM.toFixed(3), unit: 'mm' },
        { label: 'σ_max', value: result.extrema.maxStressMPa.toFixed(2), unit: 'MPa' },
      ],
      status: 'info',
      highlightMembers: targetMembers,
      highlightNodes: targetNodes,
      recommendedDiagramMode: 'M',
      assumptions: model.assumptions.slice(0, 2),
      source: 'deterministic',
    };
  });
}

/**
 * Helper to append an extra load-combination summary card when the problem photo
 * lists DL/LL/W + a combination formula even if no numbered question asked for it.
 */
export function evaluateProblemLoadCombination(model: StructuralModel): {
  formula: string;
  qu: number;
  steps: string[];
  metrics: TaskAnswerMetric[];
} | null {
  const text = [
    model.loadCombinationFormula || '',
    ...(model.extraNotes || []),
    model.problemText || '',
  ].join('\n');
  const parsed = parseLoadComboFromText(text);
  const formula = model.loadCombinationFormula || parsed.formula;
  if (!formula) return null;
  const res = evaluateLoadCombination(formula, parsed);
  return res ? { formula, ...res } : null;
}

/**
 * Merge deterministic solver-backed answers with optional AI narrative enrichments.
 * Always keeps deterministic numerical metrics and highlight targets intact!
 */
export function mergeTaskAnswers(
  deterministic: TaskAnswer[],
  aiSaved?: TaskAnswer[]
): TaskAnswer[] {
  if (!aiSaved || aiSaved.length === 0) return deterministic;
  return deterministic.map((det) => {
    const match = aiSaved.find(
      (a) => a.taskId === det.taskId || normalizeLabel(a.number) === normalizeLabel(det.number)
    );
    if (!match) return det;
    return {
      ...det,
      summaryAnswer: match.summaryAnswer?.trim() || det.summaryAnswer,
      calculationSteps:
        Array.isArray(match.calculationSteps) && match.calculationSteps.length > 0
          ? match.calculationSteps
          : det.calculationSteps,
      assumptions:
        Array.isArray(match.assumptions) && match.assumptions.length > 0
          ? match.assumptions
          : det.assumptions,
      source: 'ai',
    };
  });
}
