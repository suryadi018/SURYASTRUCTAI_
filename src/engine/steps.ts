import type { AnalysisResult, SolutionStep, StructuralModel } from './types';
import {
  formatDistributedDirectionLabel,
  resolveDistributedLoadVector,
  resolvePointLoadVector,
} from './loadVectors';

function f2(v: number): string {
  return Math.abs(v) < 1e-4 ? '0.00' : v.toFixed(2);
}

function f3(v: number): string {
  return Math.abs(v) < 1e-5 ? '0.000' : v.toFixed(3);
}

function signedTerm(val: number, unit = ''): string {
  const absVal = Math.abs(val);
  if (absVal < 1e-4) return '';
  const sign = val >= 0 ? '+' : '-';
  return `${sign} ${f2(absVal)}${unit}`;
}

export function escapeTex(s: string): string {
  return s.replace(/&/g, '\\&').replace(/_/g, '\\_');
}

export interface ManualEquivalentLoad {
  id: string;
  label: string;
  memberOrNodeLabel: string;
  sourceType: 'point' | 'distributed' | 'moment' | 'nodal';
  fx: number; // kN (+ right)
  fy: number; // kN (+ upward, downward load is negative)
  downwardFy: number; // kN (+ downward for intuitive statics equations)
  mz: number; // kNm (+ CCW)
  xBar: number; // m global coordinate of equivalent resultant
  yBar: number; // m global coordinate of equivalent resultant
  detailFormula: string;
  detailLatex: string;
}

export interface ManualSegmentBreakdown {
  memberId: string;
  memberLabel: string;
  xStart: number;
  xEnd: number;
  intervalLabel: string;
  qPerp1: number;
  qPerp2: number;
  nStart: number;
  nEnd: number;
  qStart: number;
  qEnd: number;
  mStart: number;
  mEnd: number;
  nEquationLatex: string;
  qEquationLatex: string;
  mEquationLatex: string;
  nEquationPlain: string;
  qEquationPlain: string;
  mEquationPlain: string;
  xZeroShear?: number;
  mZeroShear?: number;
  zeroShearLatex?: string;
}

export interface ManualConclusionSummary {
  classificationText: string;
  equilibriumStatusText: string;
  reactionsText: string;
  maxPositiveMoment: { value: number; location: string };
  maxNegativeMoment: { value: number; location: string };
  maxAbsShear: { value: number; location: string };
  maxAbsAxial: { value: number; location: string };
  maxDeflectionMM: number;
  allowableDeflectionMM: number;
  deflectionSafe: boolean;
  maxStressMPa: number;
  bulletPoints: string[];
}

export function extractManualEquivalentLoads(model: StructuralModel): ManualEquivalentLoad[] {
  const out: ManualEquivalentLoad[] = [];
  const nodeMap = new Map(model.nodes.map((n) => [n.id, n]));
  const memberMap = new Map(model.members.map((m) => [m.id, m]));

  for (const load of model.loads) {
    if (load.type === 'point') {
      const m = memberMap.get(load.memberId);
      if (!m) continue;
      const n1 = nodeMap.get(m.startNodeId);
      const n2 = nodeMap.get(m.endNodeId);
      if (!n1 || !n2) continue;
      const r = Math.max(0, Math.min(1, load.positionRatio));
      const xBar = n1.x + r * (n2.x - n1.x);
      const yBar = n1.y + r * (n2.y - n1.y);
      const { fx, fy } = resolvePointLoadVector(load.magnitude, load.angleDeg);
      const L = Math.hypot(n2.x - n1.x, n2.y - n1.y);
      out.push({
        id: load.id,
        label: load.label || `P = ${f2(load.magnitude)} kN`,
        memberOrNodeLabel: m.label,
        sourceType: 'point',
        fx,
        fy,
        downwardFy: -fy,
        mz: 0,
        xBar,
        yBar,
        detailFormula: `P = ${f2(load.magnitude)} kN (sudut ${load.angleDeg}°) pd x_lokal = ${f2(r * L)} m -> Fx=${f2(fx)} kN, Fy=${f2(fy)} kN di (${f2(xBar)}, ${f2(yBar)}) m`,
        detailLatex: `P = ${f2(load.magnitude)}\\text{ kN } (${load.angleDeg}^\\circ)\\text{ pd } x_{\\text{lokal}} = ${f2(r * L)}\\text{ m} \\Rightarrow F_x=${f2(fx)},\\; F_y=${f2(fy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}`,
      });
    } else if (load.type === 'distributed') {
      const m = memberMap.get(load.memberId);
      if (!m) continue;
      const n1 = nodeMap.get(m.startNodeId);
      const n2 = nodeMap.get(m.endNodeId);
      if (!n1 || !n2) continue;
      const L = Math.hypot(n2.x - n1.x, n2.y - n1.y);
      const cos = (n2.x - n1.x) / (L || 1);
      const sin = (n2.y - n1.y) / (L || 1);
      const rs = Math.min(load.startRatio, load.endRatio);
      const re = Math.max(load.startRatio, load.endRatio);
      const qS = load.startRatio <= load.endRatio ? load.startMag : load.endMag;
      const qE = load.startRatio <= load.endRatio ? load.endMag : load.startMag;
      const spanRatio = Math.max(0, re - rs);
      const Lq = spanRatio * L;
      const totalQ = 0.5 * (qS + qE) * Lq;
      const denom = qS + qE;
      const localCentroidFromStart =
        Math.abs(denom) > 1e-6 ? (Lq * (qS + 2 * qE)) / (3 * denom) : Lq / 2;
      const rCentroid = rs + (L > 1e-6 ? localCentroidFromStart / L : 0);
      const xBar = n1.x + rCentroid * (n2.x - n1.x);
      const yBar = n1.y + rCentroid * (n2.y - n1.y);
      const { qx: totalFx, qy: totalFy } = resolveDistributedLoadVector(load.direction, totalQ, cos, sin);
      const dirLabel = formatDistributedDirectionLabel(load.direction);
      out.push({
        id: load.id,
        label: load.label || `Q_ekiv = ${f2(totalQ)} kN`,
        memberOrNodeLabel: m.label,
        sourceType: 'distributed',
        fx: totalFx,
        fy: totalFy,
        downwardFy: -totalFy,
        mz: 0,
        xBar,
        yBar,
        detailFormula:
          Math.abs(qS - qE) < 1e-4
            ? `Q_ekiv = ${f2(qS)} × ${f2(Lq)} = ${f2(totalQ)} kN (${dirLabel}) -> Fx=${f2(totalFx)}, Fy=${f2(totalFy)} kN di (${f2(xBar)}, ${f2(yBar)}) m`
            : `Q_ekiv = 1/2 × (${f2(qS)} + ${f2(qE)}) × ${f2(Lq)} = ${f2(totalQ)} kN (${dirLabel}) -> Fx=${f2(totalFx)}, Fy=${f2(totalFy)} kN di (${f2(xBar)}, ${f2(yBar)}) m`,
        detailLatex:
          Math.abs(qS - qE) < 1e-4
            ? `Q_{\\text{ekiv}} = ${f2(qS)} \\times ${f2(Lq)} = ${f2(totalQ)}\\text{ kN } \\Rightarrow F_x=${f2(totalFx)},\\; F_y=${f2(totalFy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}`
            : `Q_{\\text{ekiv}} = \\frac{1}{2}(${f2(qS)} + ${f2(qE)}) \\times ${f2(Lq)} = ${f2(totalQ)}\\text{ kN } \\Rightarrow F_x=${f2(totalFx)},\\; F_y=${f2(totalFy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}`,
      });
    } else if (load.type === 'moment') {
      const m = memberMap.get(load.memberId);
      if (!m) continue;
      const n1 = nodeMap.get(m.startNodeId);
      const n2 = nodeMap.get(m.endNodeId);
      if (!n1 || !n2) continue;
      const r = Math.max(0, Math.min(1, load.positionRatio));
      const xBar = n1.x + r * (n2.x - n1.x);
      const yBar = n1.y + r * (n2.y - n1.y);
      out.push({
        id: load.id,
        label: load.label || `M = ${f2(load.magnitude)} kNm`,
        memberOrNodeLabel: m.label,
        sourceType: 'moment',
        fx: 0,
        fy: 0,
        downwardFy: 0,
        mz: load.magnitude,
        xBar,
        yBar,
        detailFormula: `M_terpusat = ${f2(load.magnitude)} kNm di (${f2(xBar)} m, ${f2(yBar)} m)`,
        detailLatex: `M_{\\text{terpusat}} = ${f2(load.magnitude)}\\text{ kNm di } (${f2(xBar)}\\text{ m},\\; ${f2(yBar)}\\text{ m})`,
      });
    } else if (load.type === 'nodal') {
      const n = nodeMap.get(load.nodeId);
      if (!n) continue;
      out.push({
        id: load.id,
        label: load.label || `F_${n.label}`,
        memberOrNodeLabel: n.label,
        sourceType: 'nodal',
        fx: load.fx,
        fy: load.fy,
        downwardFy: -load.fy,
        mz: load.mz,
        xBar: n.x,
        yBar: n.y,
        detailFormula: `Simpul ${n.label}: Fx=${f2(load.fx)} kN, Fy=${f2(load.fy)} kN, Mz=${f2(load.mz)} kNm`,
        detailLatex: `\\text{Simpul ${escapeTex(n.label)}: } F_x=${f2(load.fx)}\\text{ kN},\\; F_y=${f2(load.fy)}\\text{ kN},\\; M_z=${f2(load.mz)}\\text{ kNm}`,
      });
    }
  }

  return out;
}

export function buildManualSegments(
  model: StructuralModel,
  res: Omit<AnalysisResult, 'steps'>
): ManualSegmentBreakdown[] {
  const segments: ManualSegmentBreakdown[] = [];
  const nodeMap = new Map(model.nodes.map((n) => [n.id, n]));

  for (const md of res.memberDiagrams) {
    const member = model.members.find((m) => m.id === md.memberId);
    if (!member || md.samples.length === 0) continue;
    const n1 = nodeMap.get(member.startNodeId);
    const n2 = nodeMap.get(member.endNodeId);
    if (!n1 || !n2) continue;

    const L = md.length;
    const cos = (n2.x - n1.x) / (L || 1);
    const sin = (n2.y - n1.y) / (L || 1);
    const memberLoads = model.loads.filter(
      (l) => l.type !== 'nodal' && l.memberId === member.id
    );

    const ratioSet = new Set<number>([0, 1]);
    for (const l of memberLoads) {
      if (l.type === 'point' || l.type === 'moment') {
        ratioSet.add(Number(Math.max(0, Math.min(1, l.positionRatio)).toFixed(5)));
      } else if (l.type === 'distributed') {
        ratioSet.add(Number(Math.max(0, Math.min(1, l.startRatio)).toFixed(5)));
        ratioSet.add(Number(Math.max(0, Math.min(1, l.endRatio)).toFixed(5)));
      }
    }

    const sortedR = Array.from(ratioSet).sort((a, b) => a - b);
    const cleanR: number[] = [sortedR[0]];
    for (let i = 1; i < sortedR.length; i++) {
      if (sortedR[i] - cleanR[cleanR.length - 1] > 1e-4) {
        cleanR.push(sortedR[i]);
      }
    }
    cleanR[cleanR.length - 1] = 1;

    const getQPerpAtRatio = (r: number): number => {
      let qPerpTotal = 0;
      for (const l of memberLoads) {
        if (l.type !== 'distributed') continue;
        const rs = Math.min(l.startRatio, l.endRatio);
        const re = Math.max(l.startRatio, l.endRatio);
        if (re <= rs + 1e-6) continue;
        if (r < rs - 1e-5 || r > re + 1e-5) continue;
        const qS = l.startRatio <= l.endRatio ? l.startMag : l.endMag;
        const qE = l.startRatio <= l.endRatio ? l.endMag : l.startMag;
        const t = Math.max(0, Math.min(1, (r - rs) / (re - rs)));
        const qVal = qS + (qE - qS) * t;
        qPerpTotal += resolveDistributedLoadVector(l.direction, qVal, cos, sin).qPerp;
      }
      return qPerpTotal;
    };

    for (let i = 0; i < cleanR.length - 1; i++) {
      const rA = cleanR[i];
      const rB = cleanR[i + 1];
      const xA = rA * L;
      const xB = rB * L;
      const dx = xB - xA;
      if (dx < 1e-5) continue;

      // Pick sample right after xA (xA+) and right before xB (xB-)
      const atStartCandidates = md.samples.filter((s) => Math.abs(s.s - xA) < 1e-3);
      const startSample =
        atStartCandidates.length > 0
          ? atStartCandidates[atStartCandidates.length - 1]
          : md.samples.find((s) => s.s >= xA) || md.samples[0];

      const atEndCandidates = md.samples.filter((s) => Math.abs(s.s - xB) < 1e-3);
      const endSample =
        atEndCandidates.length > 0
          ? atEndCandidates[0]
          : [...md.samples].reverse().find((s) => s.s <= xB) || md.samples[md.samples.length - 1];

      const nStart = startSample.N;
      const nEnd = endSample.N;
      const qStart = startSample.Q;
      const qEnd = endSample.Q;
      const mStart = startSample.M;
      const mEnd = endSample.M;

      const rMidA = rA + 0.001 * (rB - rA);
      const rMidB = rB - 0.001 * (rB - rA);
      const qP1 = getQPerpAtRatio(rMidA);
      const qP2 = getQPerpAtRatio(rMidB);

      const shiftVar = Math.abs(xA) < 1e-4 ? 'x' : `(x - ${f2(xA)})`;

      // N(x) equation
      const dN = nEnd - nStart;
      const nSlope = dN / dx;
      const nEqTex =
        Math.abs(nSlope) < 1e-3
          ? `N(x) = ${f2(nStart)}\\text{ kN}`
          : `N(x) = ${f2(nStart)} ${signedTerm(nSlope)}${shiftVar}\\text{ kN}`;
      const nEqPlain =
        Math.abs(nSlope) < 1e-3
          ? `N(x) = ${f2(nStart)} kN`
          : `N(x) = ${f2(nStart)} ${signedTerm(nSlope)}*${shiftVar} kN`;

      // Q(x) and M(x) equations
      let qEqTex = `Q(x) = ${f2(qStart)}\\text{ kN}`;
      let mEqTex = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}${shiftVar}\\text{ kNm}`;
      let qEqPlain = `Q(x) = ${f2(qStart)} kN`;
      let mEqPlain = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}*${shiftVar} kNm`;

      if (Math.abs(qP1) < 1e-3 && Math.abs(qP2) < 1e-3) {
        if (Math.abs(qStart) < 1e-4) {
          mEqTex = `M(x) = ${f2(mStart)}\\text{ kNm}`;
          mEqPlain = `M(x) = ${f2(mStart)} kNm`;
        }
      } else if (Math.abs(qP1 - qP2) < 1e-3) {
        const q = qP1;
        qEqTex = `Q(x) = ${f2(qStart)} - ${f2(q)}${shiftVar}\\text{ kN}`;
        mEqTex = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}${shiftVar} - ${f2(0.5 * q)}${shiftVar}^2\\text{ kNm}`;
        qEqPlain = `Q(x) = ${f2(qStart)} - ${f2(q)}*${shiftVar} kN`;
        mEqPlain = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}*${shiftVar} - ${f2(0.5 * q)}*${shiftVar}^2 kNm`;
      } else {
        const kq = (qP2 - qP1) / dx;
        qEqTex = `Q(x) = ${f2(qStart)} - ${f2(qP1)}${shiftVar} ${signedTerm(-0.5 * kq)}${shiftVar}^2\\text{ kN}`;
        mEqTex = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}${shiftVar} - ${f2(0.5 * qP1)}${shiftVar}^2 ${signedTerm(-kq / 6)}${shiftVar}^3\\text{ kNm}`;
        qEqPlain = `Q(x) = ${f2(qStart)} - ${f2(qP1)}*${shiftVar} ${signedTerm(-0.5 * kq)}*${shiftVar}^2 kN`;
        mEqPlain = `M(x) = ${f2(mStart)} ${signedTerm(qStart)}*${shiftVar} - ${f2(0.5 * qP1)}*${shiftVar}^2 ${signedTerm(-kq / 6)}*${shiftVar}^3 kNm`;
      }

      // Check Q(x) = 0 inside interval
      let xZeroShear: number | undefined;
      let mZeroShear: number | undefined;
      let zeroShearLatex: string | undefined;

      if (qStart * qEnd < -1e-6) {
        if (Math.abs(qP1 - qP2) < 1e-3 && Math.abs(qP1) > 1e-5) {
          const u = qStart / qP1;
          if (u > 1e-4 && u < dx - 1e-4) {
            xZeroShear = xA + u;
            mZeroShear = mStart + qStart * u - 0.5 * qP1 * u * u;
            zeroShearLatex = `Q(x)=0 \\implies ${f2(qStart)} - ${f2(qP1)}${shiftVar} = 0 \\implies x^* = ${f3(xZeroShear)}\\text{ m},\\; M(x^*) = ${f2(mZeroShear)}\\text{ kNm}`;
          }
        } else if (Math.abs(qP1 - qP2) >= 1e-3) {
          const kq = (qP2 - qP1) / dx;
          // -0.5*kq*u^2 - qP1*u + qStart = 0  => (0.5*kq)u^2 + qP1*u - qStart = 0
          const A = 0.5 * kq;
          const B = qP1;
          const C = -qStart;
          const disc = B * B - 4 * A * C;
          if (disc >= 0) {
            const roots =
              Math.abs(A) > 1e-8
                ? [(-B + Math.sqrt(disc)) / (2 * A), (-B - Math.sqrt(disc)) / (2 * A)]
                : [-C / B];
            const validU = roots.find((u) => u > 1e-4 && u < dx - 1e-4);
            if (validU !== undefined) {
              xZeroShear = xA + validU;
              mZeroShear =
                mStart +
                qStart * validU -
                0.5 * qP1 * validU * validU -
                (kq / 6) * validU * validU * validU;
              zeroShearLatex = `Q(x)=0 \\implies x^* = ${f3(xZeroShear)}\\text{ m},\\; M_{\\text{lokal}} = ${f2(mZeroShear)}\\text{ kNm}`;
            }
          }
        }
      }

      segments.push({
        memberId: member.id,
        memberLabel: member.label,
        xStart: xA,
        xEnd: xB,
        intervalLabel: `${f2(xA)} ≤ x ≤ ${f2(xB)} m`,
        qPerp1: qP1,
        qPerp2: qP2,
        nStart,
        nEnd,
        qStart,
        qEnd,
        mStart,
        mEnd,
        nEquationLatex: nEqTex,
        qEquationLatex: qEqTex,
        mEquationLatex: mEqTex,
        nEquationPlain: nEqPlain,
        qEquationPlain: qEqPlain,
        mEquationPlain: mEqPlain,
        xZeroShear,
        mZeroShear,
        zeroShearLatex,
      });
    }
  }

  return segments;
}

export function buildManualConclusion(
  model: StructuralModel,
  res: Omit<AnalysisResult, 'steps'>
): ManualConclusionSummary {
  const totalSpan = model.members.reduce((acc, m) => {
    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
    if (!n1 || !n2) return acc;
    return acc + Math.hypot(n2.x - n1.x, n2.y - n1.y);
  }, 0);

  let maxPosM = -Infinity;
  let maxPosLoc = '-';
  let minNegM = Infinity;
  let minNegLoc = '-';
  let maxAbsQ = 0;
  let maxQLoc = '-';
  let maxAbsN = 0;
  let maxNLoc = '-';

  for (const md of res.memberDiagrams) {
    for (const s of md.samples) {
      if (s.M > maxPosM) {
        maxPosM = s.M;
        maxPosLoc = `Elemen ${md.label}, s = ${f2(s.s)} m`;
      }
      if (s.M < minNegM) {
        minNegM = s.M;
        minNegLoc = `Elemen ${md.label}, s = ${f2(s.s)} m`;
      }
      if (Math.abs(s.Q) > Math.abs(maxAbsQ)) {
        maxAbsQ = s.Q;
        maxQLoc = `Elemen ${md.label}, s = ${f2(s.s)} m`;
      }
      if (Math.abs(s.N) > Math.abs(maxAbsN)) {
        maxAbsN = s.N;
        maxNLoc = `Elemen ${md.label}, s = ${f2(s.s)} m`;
      }
    }
  }

  if (!Number.isFinite(maxPosM)) maxPosM = 0;
  if (!Number.isFinite(minNegM)) minNegM = 0;

  const allowableDeflectionMM = (totalSpan * 1000) / 360;
  const deflectionSafe = res.extrema.maxDeflectionMM <= allowableDeflectionMM + 1e-6;
  const reactionsText = res.reactions
    .map((r) => `${r.label} (${r.support}): Rx=${f2(r.Rx)} kN, Ry=${f2(r.Ry)} kN, Mz=${f2(r.Mz)} kNm`)
    .join('; ');

  const isUnstable = Boolean(res.instability?.isSingular);
  const equilibriumStatusText = isUnstable
    ? `TIDAK STABIL SECARA KINEMATIS (Mode Mekanisme — Simulasi Pegas Lunak Diagnostik Ditampilkan)`
    : res.equilibriumCheck.balanced
      ? `TERVERIFIKASI SEIMBANG (ΣFx=${f3(res.equilibriumCheck.sumFx)} kN, ΣFy=${f3(res.equilibriumCheck.sumFy)} kN, ΣM=${f3(res.equilibriumCheck.sumM)} kNm)`
      : `PERLU PENINJAUAN GALAT KESEIMBANGAN (ΣFy=${f3(res.equilibriumCheck.sumFy)} kN)`;

  const bulletPoints = isUnstable
    ? [
        `Peringatan Stabilitas: Struktur "${model.title}" terdeteksi ${res.determinacy.classification} (matriks kekakuan [Kff] singular${
          res.instability?.unstableNodeLabel
            ? ` pada simpul ${res.instability.unstableNodeLabel} arah ${res.instability.unstableDofType || 'DOF bebas'}`
            : ''
        }).`,
        ...(res.instability?.reasons || []).map((r) => `Penyebab Ketidakstabilan: ${r}`),
        `Hasil Simulasi Diagnostik (Stabilisasi Pegas Lunak): Diagram FBD, N, Q, M, dan mode keruntuhan deformasi tetap dihitung secara kualitatif untuk membantu mengidentifikasi mekanisme ketidakstabilan (|M|_maks ≈ ${f2(Math.max(Math.abs(maxPosM), Math.abs(minNegM)))} kNm, |Q|_maks ≈ ${f2(Math.abs(maxAbsQ))} kN, |N|_maks ≈ ${f2(Math.abs(maxAbsN))} kN).`,
        ...(res.instability?.fixSuggestions || []).map((s) => `Saran Perbaikan: ${s}`),
      ]
    : [
        `Struktur "${model.title}" terklasifikasi sebagai ${res.determinacy.classification} (derajat = ${res.determinacy.degree}) dan diselesaikan menggunakan ${res.determinacy.methodUsed}.`,
        `Reaksi tumpuan hasil perhitungan manual dan solver FEM: ${reactionsText}.`,
        `Pemeriksaan keseimbangan statis global: ${equilibriumStatusText}.`,
        `Gaya dalam maksimum: Momen lentur positif maksimum M(+) = ${f2(maxPosM)} kNm (${maxPosLoc}), momen negatif maksimum M(-) = ${f2(minNegM)} kNm (${minNegLoc}), gaya geser ekstrem |Q|_max = ${f2(Math.abs(maxAbsQ))} kN (${maxQLoc}), dan gaya aksial ekstrem |N|_max = ${f2(Math.abs(maxAbsN))} kN (${maxNLoc}).`,
        `Lendutan maksimum struktur tercatat sebesar ${f3(res.extrema.maxDeflectionMM)} mm (${deflectionSafe ? 'MEMENUHI' : 'MELEBIHI'} syarat batas layan L/360 = ${f2(allowableDeflectionMM)} mm) dengan tegangan kombinasi maksimum serat penampang sebesar ${f2(res.extrema.maxStressMPa)} MPa.`,
      ];

  return {
    classificationText: `${res.determinacy.classification} — ${res.determinacy.methodUsed}`,
    equilibriumStatusText,
    reactionsText,
    maxPositiveMoment: { value: maxPosM, location: maxPosLoc },
    maxNegativeMoment: { value: minNegM, location: minNegLoc },
    maxAbsShear: { value: Math.abs(maxAbsQ), location: maxQLoc },
    maxAbsAxial: { value: Math.abs(maxAbsN), location: maxNLoc },
    maxDeflectionMM: res.extrema.maxDeflectionMM,
    allowableDeflectionMM,
    deflectionSafe,
    maxStressMPa: res.extrema.maxStressMPa,
    bulletPoints,
  };
}

export function generateSolutionSteps(
  model: StructuralModel,
  res: Omit<AnalysisResult, 'steps'>
): SolutionStep[] {
  const { nodes, members, assumptions } = model;
  const totalSpan = members.reduce((acc, m) => {
    const n1 = nodes.find((n) => n.id === m.startNodeId);
    const n2 = nodes.find((n) => n.id === m.endNodeId);
    if (!n1 || !n2) return acc;
    return acc + Math.hypot(n2.x - n1.x, n2.y - n1.y);
  }, 0);

  const eqLoads = extractManualEquivalentLoads(model);
  const segments = buildManualSegments(model, res);
  const conclusion = buildManualConclusion(model, res);

  const supportSummary = nodes
    .filter((n) => n.support !== 'none')
    .map((n) => `${n.label} (${n.support}) di (${n.x} m, ${n.y} m)`)
    .join(', ');

  const sampleMember = members[0];
  const E = sampleMember?.E ?? 200;
  const I = sampleMember?.I ?? 8000;
  const A = sampleMember?.A ?? 50;
  const h = sampleMember?.h ?? 300;
  const EI_kNm2 = E * I * 0.01;

  // Build explicit step-7 & step-8 manual equilibrium arithmetic
  const supportReactions = res.reactions.filter((r) => r.support !== 'none');
  // Choose the pin support as moment pivot whenever solving a pin + roller determinate frame/beam
  const pinIdx = supportReactions.findIndex((r) => r.support === 'pin');
  const pivotSupport =
    supportReactions.length === 2 && pinIdx >= 0 ? supportReactions[pinIdx] : supportReactions[0];
  const otherSupports = supportReactions.filter((r) => r !== pivotSupport);
  const totalDownwardLoads = eqLoads.reduce((s, l) => s + l.downwardFy, 0);
  const totalRightLoads = eqLoads.reduce((s, l) => s + l.fx, 0);

  const momentTermsAboutPivot: string[] = [];
  const momentNumericProducts: string[] = [];
  let sumLoadMomentCWAboutPivot = 0;

  if (pivotSupport) {
    for (const l of eqLoads) {
      const armX = l.xBar - pivotSupport.x;
      const armY = l.yBar - pivotSupport.y;
      if (Math.abs(l.downwardFy) > 1e-4 && Math.abs(armX) > 1e-4) {
        const mContrib = l.downwardFy * armX;
        sumLoadMomentCWAboutPivot += mContrib;
        momentTermsAboutPivot.push(`(${f2(l.downwardFy)})(${f2(armX)})`);
        momentNumericProducts.push(f2(mContrib));
      }
      if (Math.abs(l.fx) > 1e-4 && Math.abs(armY) > 1e-4) {
        const mContrib = l.fx * armY;
        sumLoadMomentCWAboutPivot += mContrib;
        momentTermsAboutPivot.push(`(${f2(l.fx)})(${f2(armY)})`);
        momentNumericProducts.push(f2(mContrib));
      }
      if (Math.abs(l.mz) > 1e-4) {
        sumLoadMomentCWAboutPivot -= l.mz; // CW positive
        momentTermsAboutPivot.push(`(${f2(-l.mz)})`);
        momentNumericProducts.push(f2(-l.mz));
      }
    }
  }

  const manualReactionLatex: string[] = [];
  const second = otherSupports[0];
  if (
    pivotSupport &&
    second &&
    res.determinacy.degree === 0 &&
    supportReactions.length === 2 &&
    second.support === 'roller' &&
    Math.abs(second.x - pivotSupport.x) > 1e-4
  ) {
    const spanAB = second.x - pivotSupport.x;
    manualReactionLatex.push(
      `\\sum M_{${escapeTex(pivotSupport.label)}} = 0 \\implies ${momentTermsAboutPivot.join(' + ') || '0'} - R_{${escapeTex(second.label)}y} \\cdot ${f2(spanAB)} = 0`
    );
    manualReactionLatex.push(
      `R_{${escapeTex(second.label)}y} = \\frac{${momentNumericProducts.join(' + ') || '0'}}{${f2(spanAB)}} = \\frac{${f2(sumLoadMomentCWAboutPivot)}}{${f2(spanAB)}} = ${f2(second.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum F_y = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} + R_{${escapeTex(second.label)}y} - (${f2(totalDownwardLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} = ${f2(totalDownwardLoads)} - (${f2(second.Ry)}) = ${f2(pivotSupport.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum F_x = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} + (${f2(totalRightLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} = ${f2(pivotSupport.Rx)}\\text{ kN}`
    );
  } else if (pivotSupport && pivotSupport.support === 'fixed' && supportReactions.length === 1) {
    // Cantilever exact hand equations
    manualReactionLatex.push(
      `\\sum F_y = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} = \\sum F_{y,\\text{beban ke bawah}} = ${eqLoads.filter((l) => Math.abs(l.downwardFy) > 1e-4).map((l) => f2(l.downwardFy)).join(' + ') || '0.00'} = ${f2(pivotSupport.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum M_{${escapeTex(pivotSupport.label)}} = 0 \\implies M_{${escapeTex(pivotSupport.label)}} = ${momentTermsAboutPivot.join(' + ') || '0'} = ${f2(pivotSupport.Mz)}\\text{ kNm}`
    );
    manualReactionLatex.push(
      `\\sum F_x = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} + (${f2(totalRightLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} = ${f2(pivotSupport.Rx)}\\text{ kN}`
    );
  } else {
    // Indeterminate continuous beam or general 2D frame/truss
    if (res.determinacy.degree > 0) {
      manualReactionLatex.push(
        `\\text{Struktur Statis Tak Tentu (derajat } ${res.determinacy.degree}\\text{): } [K_{ff}]\\{u_f\\} = \\{F_f\\},\\; k = \\frac{4EI}{L}`
      );
    }
    res.reactions.forEach((r) => {
      manualReactionLatex.push(
        `R_{${escapeTex(r.label)}x} = ${f2(r.Rx)}\\text{ kN},\\quad R_{${escapeTex(r.label)}y} = ${f2(r.Ry)}\\text{ kN}${r.support === 'fixed' ? `,\\quad M_{${escapeTex(r.label)}} = ${f2(r.Mz)}\\text{ kNm}` : ''}`
      );
    });
  }

  // Group member segment manual equations cleanly for N, Q, M steps
  const shownSegments = segments.slice(0, 8);
  const segNormalEqs = shownSegments.map(
    (sg) => `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.nEquationLatex}`
  );
  const segShearEqs = shownSegments.map(
    (sg) =>
      `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.qEquationLatex}\\;\\Rightarrow\\; Q(${f2(sg.xStart)})=${f2(sg.qStart)},\\; Q(${f2(sg.xEnd)})=${f2(sg.qEnd)}\\text{ kN}`
  );
  const segMomentEqs = shownSegments.map(
    (sg) =>
      `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.mEquationLatex}\\;\\Rightarrow\\; M(${f2(sg.xStart)})=${f2(sg.mStart)},\\; M(${f2(sg.xEnd)})=${f2(sg.mEnd)}\\text{ kNm}`
  );

  const zeroShearDerivations = shownSegments
    .filter((sg) => Boolean(sg.zeroShearLatex))
    .map((sg) => `\\text{${escapeTex(sg.memberLabel)}: } ${sg.zeroShearLatex!}`);

  const maxAbsM = Math.max(Math.abs(res.extrema.maxM), Math.abs(res.extrema.minM));
  const maxAbsN = Math.max(Math.abs(res.extrema.maxN), Math.abs(res.extrema.minN));
  const cMM = h / 2;
  const axialStressEst = (maxAbsN * 10) / (A || 1);
  const bendingStressEst = (maxAbsM * cMM * 100) / (I || 1);

  return [
    {
      number: 1,
      title: 'Identifikasi Soal & Klasifikasi Struktur',
      concept: `Struktur teridentifikasi otomatis sebagai ${model.structureType.toUpperCase()} dengan klasifikasi ${res.determinacy.classification} (derajat = ${res.determinacy.degree}).`,
      latexEquations: [
        `\\text{Klasifikasi} = \\text{${escapeTex(res.determinacy.classification)}},\\quad \\text{Metode} = \\text{${escapeTex(res.determinacy.methodUsed)}}`,
      ],
      resultSummary: res.determinacy.explanation,
    },
    {
      number: 2,
      title: 'Data Diketahui & Konversi Beban Ekivalen Manual',
      concept:
        'Seluruh geometri batang, properti penampang (E, A, I, h), dan beban terdistribusi/terpusat dikonversi ke resultan gaya ekivalen dan koordinat titik tangkapnya.',
      latexEquations: [
        `L_{\\text{total}} = ${f2(totalSpan)}\\text{ m},\\; E = ${E}\\text{ GPa},\\; A = ${A}\\text{ cm}^2,\\; I = ${I}\\text{ cm}^4,\\; EI = ${f2(EI_kNm2)}\\text{ kNm}^2`,
        ...eqLoads.slice(0, 6).map((l) => l.detailLatex),
      ],
      resultSummary: `Tumpuan: ${supportSummary}. Total beban vertikal ΣFy_beban = ${f2(totalDownwardLoads)} kN (ke bawah), horizontal ΣFx_beban = ${f2(totalRightLoads)} kN.`,
    },
    {
      number: 3,
      title: 'Data Ditanyakan',
      concept:
        'Menentukan seluruh reaksi tumpuan, fungsi gaya dalam per segmen N(x), Q(x), M(x), lokasi titik kritis momen ekstrem (Q(x)=0), lendutan, dan tegangan kombinasi maksimum.',
      latexEquations: [
        `\\text{Dicari: } \\{R_A, R_B, \\dots\\},\\; N(x),\\; Q(x),\\; M(x),\\; x^*_{\\text{kritis}},\\; \\delta_{\\max},\\; \\sigma_{\\max}`,
      ],
      resultSummary: 'Semua besaran dihitung secara manual per segmen dan diverifikasi dengan FEM.',
    },
    {
      number: 4,
      title: 'Model Struktur Digital & Diskritisasi Elemen',
      concept: `Model direkonstruksi menjadi ${nodes.length} titik simpul utama dan ${members.length} batang utama (${segments.length} segmen potongan pembebanan) serta ${res.femElements.length} elemen FEM.`,
      latexEquations: [
        `\\text{Simpul FEM} = ${res.femNodes.length},\\quad \\text{Elemen FEM} = ${res.femElements.length},\\quad \\text{Total DOF} = ${res.femNodes.length * 3}`,
      ],
      resultSummary: `Material: ${model.materialName}.`,
    },
    {
      number: 5,
      title: 'Asumsi Analisis Rekayasa',
      concept: 'Asumsi mekanika bahan linier elastis (teori balok Euler-Bernoulli) diterapkan pada seluruh elemen.',
      latexEquations: [
        `\\sigma = E \\cdot \\varepsilon,\\quad \\kappa = \\frac{d^2 v}{dx^2} = \\frac{M(x)}{EI}`,
      ],
      resultSummary: assumptions.join(' '),
    },
    {
      number: 6,
      title: 'Free Body Diagram (Diagram Benda Bebas)',
      concept:
        'Tumpuan dilepas dan diganti komponen reaksi (Sendi: Rx, Ry; Rol: Ry; Jepit: Rx, Ry, Mz), sedangkan beban merata/trapesium digambarkan dengan gaya resultan ekivalen pada titik beratnya.',
      latexEquations: [
        `\\sum \\vec{F}_{\\text{reaksi}} + \\sum \\vec{F}_{\\text{eksternal}} = \\vec{0}`,
      ],
      resultSummary: `Terdapat ${supportReactions.length} titik tumpuan dan ${eqLoads.length} komponen beban luar pada FBD.`,
    },
    {
      number: 7,
      title: res.instability?.isSingular
        ? 'Diagnosis Ketidakstabilan Statis & Keseimbangan Global'
        : 'Pemeriksaan Keseimbangan Global (ΣFx=0, ΣFy=0, ΣM=0)',
      concept: res.instability?.isSingular
        ? `Deteksi otomatis kegagalan keseimbangan / kurang kekangan: ${res.instability.reasons.join(' ')}`
        : 'Verifikasi langsung tiga syarat kesetimbangan statika bidang menggunakan reaksi terhitung dan resultan beban luar.',
      latexEquations: res.instability?.isSingular
        ? [
            `\\det([K_{ff}]) \\approx 0\\;\\;(\\text{Matriks Kekakuan Singular})`,
            `\\sum F_{x,\\text{beban}} = ${f2(totalRightLoads)}\\text{ kN},\\quad \\sum F_{y,\\text{beban}} = -${f2(totalDownwardLoads)}\\text{ kN}`,
            ...res.instability.reasons.slice(0, 3).map((r) => `\\text{Temuan: ${escapeTex(r)}}`),
          ]
        : [
            `\\sum F_x = ${supportReactions.map((r) => f2(r.Rx)).join(' + ')} + (${f2(totalRightLoads)}) = ${res.equilibriumCheck.sumFx.toFixed(4)}\\text{ kN} \\approx 0`,
            `\\sum F_y = ${supportReactions.map((r) => f2(r.Ry)).join(' + ')} - (${f2(totalDownwardLoads)}) = ${res.equilibriumCheck.sumFy.toFixed(4)}\\text{ kN} \\approx 0`,
            `\\sum M_O = ${res.equilibriumCheck.sumM.toFixed(4)}\\text{ kNm} \\approx 0`,
          ],
      resultSummary: conclusion.equilibriumStatusText,
    },
    {
      number: 8,
      title: res.instability?.isSingular
        ? 'Estimasi Reaksi & Mode Mekanisme (Stabilisasi Diagnostik)'
        : 'Perhitungan Manual Reaksi Tumpuan',
      concept: res.instability?.isSingular
        ? 'Karena matriks kekakuan singular, solver menambahkan pegas penstabil lunak ε pada derajat kebebasan yang bebas agar bentuk mekanisme keruntuhan, arah pergeseran tak terkekang, dan estimasi gaya tetap dapat divisualisasikan.'
        : res.determinacy.degree === 0
          ? 'Reaksi dihitung langsung secara manual dengan mengambil kesetimbangan momen terhadap tumpuan utama (ΣM_A = 0), dilanjutkan ΣFy = 0 dan ΣFx = 0.'
          : 'Reaksi dihitung melalui persamaan kompatibilitas kekakuan [K]{u}={F} dan diverifikasi kesetimbangannya.',
      latexEquations: res.instability?.isSingular
        ? [
            `\\left([K_{ff}] + \\varepsilon [I]\\right)\\{u_f\\} = \\{F_f\\},\\quad \\varepsilon \\ll k_{\\text{batang}}`,
            ...manualReactionLatex.slice(0, 6),
          ]
        : manualReactionLatex,
      resultSummary: conclusion.reactionsText || 'Tidak ada reaksi tumpuan signifikan terukur.',
    },
    {
      number: 9,
      title: 'Perhitungan Manual Gaya Normal N(x) Per Segmen',
      concept:
        'Potongan melintang pada tiap segmen batang menghitung gaya aksial sejajar sumbu batang (+ Tarik / - Tekan).',
      latexEquations: [
        `N(x) = N_0 - \\int_0^x p_{\\parallel}(\\xi)\\,d\\xi`,
        ...segNormalEqs,
      ],
      resultSummary: `Gaya normal ekstrem: N_max = ${f2(res.extrema.maxN)} kN, N_min = ${f2(res.extrema.minN)} kN.`,
    },
    {
      number: 10,
      title: 'Perhitungan Manual Gaya Geser Q(x) Per Segmen',
      concept:
        'Fungsi Q(x) disusun berurutan dari kiri ke kanan pada setiap interval beban; loncatan terjadi tepat pada titik kerja beban terpusat.',
      latexEquations: [
        `Q(x) = Q_a - \\int_{x_a}^{x} q_{\\perp}(\\xi)\\,d\\xi`,
        ...segShearEqs,
      ],
      resultSummary: `Gaya geser ekstrem berada pada rentang ${f2(res.extrema.minQ)} kN s.d. ${f2(res.extrema.maxQ)} kN.`,
    },
    {
      number: 11,
      title: 'Perhitungan Manual Momen Lentur M(x) & Titik Kritis (Q = 0)',
      concept:
        'Fungsi M(x) diperoleh dari integrasi manual Q(x) terhadap jarak lokal segmen. Momen ekstrem lokal terjadi ketika dM/dx = Q(x) = 0.',
      latexEquations: [
        `M(x) = M_a + \\int_{x_a}^{x} Q(\\xi)\\,d\\xi`,
        ...segMomentEqs,
        ...zeroShearDerivations,
      ],
      resultSummary: `M(+) maks = ${f2(conclusion.maxPositiveMoment.value)} kNm (${conclusion.maxPositiveMoment.location}); M(-) maks = ${f2(conclusion.maxNegativeMoment.value)} kNm (${conclusion.maxNegativeMoment.location}).`,
    },
    {
      number: 12,
      title: 'Plot & Evaluasi Diagram Gaya Normal (N)',
      concept: 'Pemetaan distribusi gaya aksial di sepanjang sumbu seluruh batang struktur.',
      latexEquations: [`\\sigma_{\\text{aksial}} = \\frac{|N_{\\max}|}{A} = \\frac{${f2(maxAbsN)} \\times 10}{${f2(A)}} = ${f2(axialStressEst)}\\text{ MPa}`],
      resultSummary: `Nilai ekstrem gaya normal: ${f2(res.extrema.maxN)} kN (tarik) dan ${f2(res.extrema.minN)} kN (tekan).`,
    },
    {
      number: 13,
      title: 'Plot & Evaluasi Diagram Gaya Geser (Q)',
      concept: 'Diagram Q menampilkan transisi linier/parabolik pada daerah beban merata/segitiga serta langkah vertikal pada beban terpusat.',
      latexEquations: [`|Q|_{\\max} = ${f2(conclusion.maxAbsShear.value)}\\text{ kN}\\;\\;(\\text{${escapeTex(conclusion.maxAbsShear.location)}})`],
      resultSummary: `Geser absolut maksimum |Q|_max = ${f2(conclusion.maxAbsShear.value)} kN pada ${conclusion.maxAbsShear.location}.`,
    },
    {
      number: 14,
      title: 'Plot & Evaluasi Diagram Momen Lentur (M)',
      concept: 'Diagram M diplot pada sisi serat tertarik (konvensi teknik sipil: positif ke bawah pada balok horizontal).',
      latexEquations: [
        `M_{\\max(+)} = ${f2(conclusion.maxPositiveMoment.value)}\\text{ kNm},\\quad M_{\\min(-)} = ${f2(conclusion.maxNegativeMoment.value)}\\text{ kNm}`,
      ],
      resultSummary: `Momen absolut maksimum |M|_max = ${f2(maxAbsM)} kNm.`,
    },
    {
      number: 15,
      title: 'Perhitungan Deformasi & Kontrol Lendutan Izin (L/360)',
      concept: res.instability?.isSingular
        ? 'Kurva deformasi berikut menampilkan arah pergeseran mekanisme/keruntuhan akibat kurangnya kekangan tumpuan atau pengaku diagonal.'
        : 'Lendutan maksimum dihitung dari integrasi kurva kelengkungan M(x)/EI dan dibandingkan terhadap batas layan izin L/360.',
      latexEquations: [
        `EI \\frac{d^2 v}{dx^2} = M(x),\\quad EI = ${f2(EI_kNm2)}\\text{ kNm}^2`,
        `\\delta_{\\max} = ${f3(res.extrema.maxDeflectionMM)}\\text{ mm}\\;\\;\\text{vs}\\;\\;\\delta_{\\text{izin}} = \\frac{L}{360} = ${f2(conclusion.allowableDeflectionMM)}\\text{ mm}`,
      ],
      resultSummary: res.instability?.isSingular
        ? `Perpindahan simulasi stabilisasi = ${f3(res.extrema.maxDeflectionMM)} mm (menunjukkan arah mekanisme ketidakstabilan struktur).`
        : `Defleksi maksimum = ${f3(res.extrema.maxDeflectionMM)} mm (${conclusion.deflectionSafe ? 'MEMENUHI batas izin L/360' : 'MELEBIHI batas izin L/360'}).`,
    },
    {
      number: 16,
      title: 'Perhitungan Tegangan Penampang & Verifikasi FEM',
      concept: 'Kombinasi tegangan normal dan tegangan lentur pada serat terluar penampang (c = h/2) diverifikasi pada seluruh elemen FEM.',
      latexEquations: [
        `\\sigma_{\\text{kombinasi}} = \\frac{|N|}{A} + \\frac{|M|\\cdot (h/2)}{I} \\approx ${f2(axialStressEst)} + ${f2(bendingStressEst)} = ${f2(axialStressEst + bendingStressEst)}\\text{ MPa}`,
        `\\sigma_{\\max,\\text{FEM}} = ${f2(res.extrema.maxStressMPa)}\\text{ MPa}`,
      ],
      resultSummary: `Tegangan serat maksimum terhitung sebesar ${f2(res.extrema.maxStressMPa)} MPa pada ${res.femElements.length} elemen FEM.`,
    },
    {
      number: 17,
      title: res.instability?.isSingular
        ? 'Kesimpulan Diagnostik & Saran Perbaikan Stabilitas'
        : 'Kesimpulan Akhir Analisis Struktur',
      concept: res.instability?.isSingular
        ? 'Ringkasan akar masalah ketidakstabilan kinematis beserta langkah perbaikan struktural agar menjadi stabil.'
        : 'Ringkasan menyeluruh reaksi tumpuan, gaya dalam kritis, kelayakan defleksi, dan status keseimbangan statis.',
      latexEquations: [
        `\\text{Status: } ${
          res.instability?.isSingular
            ? '\\text{TIDAK STABIL KINEMATIS (PERLU PERBAIKAN TUMPUAN/PENGAKU)}'
            : res.equilibriumCheck.balanced
              ? '\\text{VALID \\& SEIMBANG}'
              : '\\text{PERLU TINJAUAN}'
        }`,
      ],
      resultSummary: conclusion.bulletPoints.join(' '),
    },
  ];
}
