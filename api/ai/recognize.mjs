// server/aiHandlers.ts
import { createHash } from "node:crypto";

// src/engine/loadVectors.ts
function getDistributedUnitVector(direction, memberCos, memberSin) {
  switch (direction) {
    case "up":
      return { ux: 0, uy: 1 };
    case "left":
      return { ux: -1, uy: 0 };
    case "right":
      return { ux: 1, uy: 0 };
    case "local_perp":
      return { ux: memberSin, uy: -memberCos };
    case "down":
    default:
      return { ux: 0, uy: -1 };
  }
}
function resolveDistributedLoadVector(direction, mag, memberCos, memberSin) {
  const { ux, uy } = getDistributedUnitVector(direction, memberCos, memberSin);
  const qx = mag * ux;
  const qy = mag * uy;
  const qAxial = qx * memberCos + qy * memberSin;
  const qPerp = qx * memberSin - qy * memberCos;
  return { qx, qy, qAxial, qPerp, ux, uy };
}
function getDistributedArrowVector(direction, qVal, memberCos, memberSin) {
  const { ux, uy } = getDistributedUnitVector(direction, memberCos, memberSin);
  const sgn = qVal < 0 ? -1 : 1;
  return { dirX: ux * sgn, dirY: uy * sgn };
}
function resolvePointLoadVector(magnitude, angleDeg) {
  const rad = angleDeg * Math.PI / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const fx = magnitude * cosA;
  const fy = -magnitude * sinA;
  const sgn = magnitude < 0 ? -1 : 1;
  return {
    fx,
    fy,
    ux: cosA * sgn,
    uy: -sinA * sgn
  };
}
function angleDegFromDirection(direction) {
  switch (direction) {
    case "right":
      return 0;
    case "down":
      return 90;
    case "left":
      return 180;
    case "up":
      return -90;
    default:
      return null;
  }
}
function formatDistributedDirectionLabel(direction) {
  switch (direction) {
    case "up":
      return "\u2191 Ke Atas (+Y)";
    case "left":
      return "\u2190 Ke Kiri (-X)";
    case "right":
      return "\u2192 Ke Kanan (+X)";
    case "local_perp":
      return "\u22A5 Tegak Lurus Batang";
    case "down":
    default:
      return "\u2193 Ke Bawah (-Y)";
  }
}

// src/engine/steps.ts
function f2(v) {
  return Math.abs(v) < 1e-4 ? "0.00" : v.toFixed(2);
}
function f3(v) {
  return Math.abs(v) < 1e-5 ? "0.000" : v.toFixed(3);
}
function signedTerm(val, unit = "") {
  const absVal = Math.abs(val);
  if (absVal < 1e-4) return "";
  const sign = val >= 0 ? "+" : "-";
  return `${sign} ${f2(absVal)}${unit}`;
}
function escapeTex(s) {
  return s.replace(/&/g, "\\&").replace(/_/g, "\\_");
}
function extractManualEquivalentLoads(model) {
  const out = [];
  const nodeMap = new Map(model.nodes.map((n) => [n.id, n]));
  const memberMap = new Map(model.members.map((m) => [m.id, m]));
  for (const load of model.loads) {
    if (load.type === "point") {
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
        sourceType: "point",
        fx,
        fy,
        downwardFy: -fy,
        mz: 0,
        xBar,
        yBar,
        detailFormula: `P = ${f2(load.magnitude)} kN (sudut ${load.angleDeg}\xB0) pd x_lokal = ${f2(r * L)} m -> Fx=${f2(fx)} kN, Fy=${f2(fy)} kN di (${f2(xBar)}, ${f2(yBar)}) m`,
        detailLatex: `P = ${f2(load.magnitude)}\\text{ kN } (${load.angleDeg}^\\circ)\\text{ pd } x_{\\text{lokal}} = ${f2(r * L)}\\text{ m} \\Rightarrow F_x=${f2(fx)},\\; F_y=${f2(fy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}`
      });
    } else if (load.type === "distributed") {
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
      const localCentroidFromStart = Math.abs(denom) > 1e-6 ? Lq * (qS + 2 * qE) / (3 * denom) : Lq / 2;
      const rCentroid = rs + (L > 1e-6 ? localCentroidFromStart / L : 0);
      const xBar = n1.x + rCentroid * (n2.x - n1.x);
      const yBar = n1.y + rCentroid * (n2.y - n1.y);
      const { qx: totalFx, qy: totalFy } = resolveDistributedLoadVector(load.direction, totalQ, cos, sin);
      const dirLabel = formatDistributedDirectionLabel(load.direction);
      out.push({
        id: load.id,
        label: load.label || `Q_ekiv = ${f2(totalQ)} kN`,
        memberOrNodeLabel: m.label,
        sourceType: "distributed",
        fx: totalFx,
        fy: totalFy,
        downwardFy: -totalFy,
        mz: 0,
        xBar,
        yBar,
        detailFormula: Math.abs(qS - qE) < 1e-4 ? `Q_ekiv = ${f2(qS)} \xD7 ${f2(Lq)} = ${f2(totalQ)} kN (${dirLabel}) -> Fx=${f2(totalFx)}, Fy=${f2(totalFy)} kN di (${f2(xBar)}, ${f2(yBar)}) m` : `Q_ekiv = 1/2 \xD7 (${f2(qS)} + ${f2(qE)}) \xD7 ${f2(Lq)} = ${f2(totalQ)} kN (${dirLabel}) -> Fx=${f2(totalFx)}, Fy=${f2(totalFy)} kN di (${f2(xBar)}, ${f2(yBar)}) m`,
        detailLatex: Math.abs(qS - qE) < 1e-4 ? `Q_{\\text{ekiv}} = ${f2(qS)} \\times ${f2(Lq)} = ${f2(totalQ)}\\text{ kN } \\Rightarrow F_x=${f2(totalFx)},\\; F_y=${f2(totalFy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}` : `Q_{\\text{ekiv}} = \\frac{1}{2}(${f2(qS)} + ${f2(qE)}) \\times ${f2(Lq)} = ${f2(totalQ)}\\text{ kN } \\Rightarrow F_x=${f2(totalFx)},\\; F_y=${f2(totalFy)}\\text{ kN di } (${f2(xBar)},\\; ${f2(yBar)})\\text{ m}`
      });
    } else if (load.type === "moment") {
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
        sourceType: "moment",
        fx: 0,
        fy: 0,
        downwardFy: 0,
        mz: load.magnitude,
        xBar,
        yBar,
        detailFormula: `M_terpusat = ${f2(load.magnitude)} kNm di (${f2(xBar)} m, ${f2(yBar)} m)`,
        detailLatex: `M_{\\text{terpusat}} = ${f2(load.magnitude)}\\text{ kNm di } (${f2(xBar)}\\text{ m},\\; ${f2(yBar)}\\text{ m})`
      });
    } else if (load.type === "nodal") {
      const n = nodeMap.get(load.nodeId);
      if (!n) continue;
      out.push({
        id: load.id,
        label: load.label || `F_${n.label}`,
        memberOrNodeLabel: n.label,
        sourceType: "nodal",
        fx: load.fx,
        fy: load.fy,
        downwardFy: -load.fy,
        mz: load.mz,
        xBar: n.x,
        yBar: n.y,
        detailFormula: `Simpul ${n.label}: Fx=${f2(load.fx)} kN, Fy=${f2(load.fy)} kN, Mz=${f2(load.mz)} kNm`,
        detailLatex: `\\text{Simpul ${escapeTex(n.label)}: } F_x=${f2(load.fx)}\\text{ kN},\\; F_y=${f2(load.fy)}\\text{ kN},\\; M_z=${f2(load.mz)}\\text{ kNm}`
      });
    }
  }
  return out;
}
function buildManualSegments(model, res) {
  const segments = [];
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
      (l) => l.type !== "nodal" && l.memberId === member.id
    );
    const ratioSet = /* @__PURE__ */ new Set([0, 1]);
    for (const l of memberLoads) {
      if (l.type === "point" || l.type === "moment") {
        ratioSet.add(Number(Math.max(0, Math.min(1, l.positionRatio)).toFixed(5)));
      } else if (l.type === "distributed") {
        ratioSet.add(Number(Math.max(0, Math.min(1, l.startRatio)).toFixed(5)));
        ratioSet.add(Number(Math.max(0, Math.min(1, l.endRatio)).toFixed(5)));
      }
    }
    const sortedR = Array.from(ratioSet).sort((a, b) => a - b);
    const cleanR = [sortedR[0]];
    for (let i = 1; i < sortedR.length; i++) {
      if (sortedR[i] - cleanR[cleanR.length - 1] > 1e-4) {
        cleanR.push(sortedR[i]);
      }
    }
    cleanR[cleanR.length - 1] = 1;
    const getQPerpAtRatio = (r) => {
      let qPerpTotal = 0;
      for (const l of memberLoads) {
        if (l.type !== "distributed") continue;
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
      const atStartCandidates = md.samples.filter((s) => Math.abs(s.s - xA) < 1e-3);
      const startSample = atStartCandidates.length > 0 ? atStartCandidates[atStartCandidates.length - 1] : md.samples.find((s) => s.s >= xA) || md.samples[0];
      const atEndCandidates = md.samples.filter((s) => Math.abs(s.s - xB) < 1e-3);
      const endSample = atEndCandidates.length > 0 ? atEndCandidates[0] : [...md.samples].reverse().find((s) => s.s <= xB) || md.samples[md.samples.length - 1];
      const nStart = startSample.N;
      const nEnd = endSample.N;
      const qStart = startSample.Q;
      const qEnd = endSample.Q;
      const mStart = startSample.M;
      const mEnd = endSample.M;
      const rMidA = rA + 1e-3 * (rB - rA);
      const rMidB = rB - 1e-3 * (rB - rA);
      const qP1 = getQPerpAtRatio(rMidA);
      const qP2 = getQPerpAtRatio(rMidB);
      const shiftVar = Math.abs(xA) < 1e-4 ? "x" : `(x - ${f2(xA)})`;
      const dN = nEnd - nStart;
      const nSlope = dN / dx;
      const nEqTex = Math.abs(nSlope) < 1e-3 ? `N(x) = ${f2(nStart)}\\text{ kN}` : `N(x) = ${f2(nStart)} ${signedTerm(nSlope)}${shiftVar}\\text{ kN}`;
      const nEqPlain = Math.abs(nSlope) < 1e-3 ? `N(x) = ${f2(nStart)} kN` : `N(x) = ${f2(nStart)} ${signedTerm(nSlope)}*${shiftVar} kN`;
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
      let xZeroShear;
      let mZeroShear;
      let zeroShearLatex;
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
          const A = 0.5 * kq;
          const B = qP1;
          const C = -qStart;
          const disc = B * B - 4 * A * C;
          if (disc >= 0) {
            const roots = Math.abs(A) > 1e-8 ? [(-B + Math.sqrt(disc)) / (2 * A), (-B - Math.sqrt(disc)) / (2 * A)] : [-C / B];
            const validU = roots.find((u) => u > 1e-4 && u < dx - 1e-4);
            if (validU !== void 0) {
              xZeroShear = xA + validU;
              mZeroShear = mStart + qStart * validU - 0.5 * qP1 * validU * validU - kq / 6 * validU * validU * validU;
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
        intervalLabel: `${f2(xA)} \u2264 x \u2264 ${f2(xB)} m`,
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
        zeroShearLatex
      });
    }
  }
  return segments;
}
function buildManualConclusion(model, res) {
  const totalSpan = model.members.reduce((acc, m) => {
    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
    if (!n1 || !n2) return acc;
    return acc + Math.hypot(n2.x - n1.x, n2.y - n1.y);
  }, 0);
  let maxPosM = -Infinity;
  let maxPosLoc = "-";
  let minNegM = Infinity;
  let minNegLoc = "-";
  let maxAbsQ = 0;
  let maxQLoc = "-";
  let maxAbsN = 0;
  let maxNLoc = "-";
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
  const allowableDeflectionMM = totalSpan * 1e3 / 360;
  const deflectionSafe = res.extrema.maxDeflectionMM <= allowableDeflectionMM + 1e-6;
  const reactionsText = res.reactions.map((r) => `${r.label} (${r.support}): Rx=${f2(r.Rx)} kN, Ry=${f2(r.Ry)} kN, Mz=${f2(r.Mz)} kNm`).join("; ");
  const isUnstable = Boolean(res.instability?.isSingular);
  const equilibriumStatusText = isUnstable ? `TIDAK STABIL SECARA KINEMATIS (Mode Mekanisme \u2014 Simulasi Pegas Lunak Diagnostik Ditampilkan)` : res.equilibriumCheck.balanced ? `TERVERIFIKASI SEIMBANG (\u03A3Fx=${f3(res.equilibriumCheck.sumFx)} kN, \u03A3Fy=${f3(res.equilibriumCheck.sumFy)} kN, \u03A3M=${f3(res.equilibriumCheck.sumM)} kNm)` : `PERLU PENINJAUAN GALAT KESEIMBANGAN (\u03A3Fy=${f3(res.equilibriumCheck.sumFy)} kN)`;
  const bulletPoints = isUnstable ? [
    `Peringatan Stabilitas: Struktur "${model.title}" terdeteksi ${res.determinacy.classification} (matriks kekakuan [Kff] singular${res.instability?.unstableNodeLabel ? ` pada simpul ${res.instability.unstableNodeLabel} arah ${res.instability.unstableDofType || "DOF bebas"}` : ""}).`,
    ...(res.instability?.reasons || []).map((r) => `Penyebab Ketidakstabilan: ${r}`),
    `Hasil Simulasi Diagnostik (Stabilisasi Pegas Lunak): Diagram FBD, N, Q, M, dan mode keruntuhan deformasi tetap dihitung secara kualitatif untuk membantu mengidentifikasi mekanisme ketidakstabilan (|M|_maks \u2248 ${f2(Math.max(Math.abs(maxPosM), Math.abs(minNegM)))} kNm, |Q|_maks \u2248 ${f2(Math.abs(maxAbsQ))} kN, |N|_maks \u2248 ${f2(Math.abs(maxAbsN))} kN).`,
    ...(res.instability?.fixSuggestions || []).map((s) => `Saran Perbaikan: ${s}`)
  ] : [
    `Struktur "${model.title}" terklasifikasi sebagai ${res.determinacy.classification} (derajat = ${res.determinacy.degree}) dan diselesaikan menggunakan ${res.determinacy.methodUsed}.`,
    `Reaksi tumpuan hasil perhitungan manual dan solver FEM: ${reactionsText}.`,
    `Pemeriksaan keseimbangan statis global: ${equilibriumStatusText}.`,
    `Gaya dalam maksimum: Momen lentur positif maksimum M(+) = ${f2(maxPosM)} kNm (${maxPosLoc}), momen negatif maksimum M(-) = ${f2(minNegM)} kNm (${minNegLoc}), gaya geser ekstrem |Q|_max = ${f2(Math.abs(maxAbsQ))} kN (${maxQLoc}), dan gaya aksial ekstrem |N|_max = ${f2(Math.abs(maxAbsN))} kN (${maxNLoc}).`,
    `Lendutan maksimum struktur tercatat sebesar ${f3(res.extrema.maxDeflectionMM)} mm (${deflectionSafe ? "MEMENUHI" : "MELEBIHI"} syarat batas layan L/360 = ${f2(allowableDeflectionMM)} mm) dengan tegangan kombinasi maksimum serat penampang sebesar ${f2(res.extrema.maxStressMPa)} MPa.`
  ];
  return {
    classificationText: `${res.determinacy.classification} \u2014 ${res.determinacy.methodUsed}`,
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
    bulletPoints
  };
}
function generateSolutionSteps(model, res) {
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
  const supportSummary = nodes.filter((n) => n.support !== "none").map((n) => `${n.label} (${n.support}) di (${n.x} m, ${n.y} m)`).join(", ");
  const sampleMember = members[0];
  const E = sampleMember?.E ?? 200;
  const I = sampleMember?.I ?? 8e3;
  const A = sampleMember?.A ?? 50;
  const h = sampleMember?.h ?? 300;
  const EI_kNm2 = E * I * 0.01;
  const supportReactions = res.reactions.filter((r) => r.support !== "none");
  const pinIdx = supportReactions.findIndex((r) => r.support === "pin");
  const pivotSupport = supportReactions.length === 2 && pinIdx >= 0 ? supportReactions[pinIdx] : supportReactions[0];
  const otherSupports = supportReactions.filter((r) => r !== pivotSupport);
  const totalDownwardLoads = eqLoads.reduce((s, l) => s + l.downwardFy, 0);
  const totalRightLoads = eqLoads.reduce((s, l) => s + l.fx, 0);
  const momentTermsAboutPivot = [];
  const momentNumericProducts = [];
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
        sumLoadMomentCWAboutPivot -= l.mz;
        momentTermsAboutPivot.push(`(${f2(-l.mz)})`);
        momentNumericProducts.push(f2(-l.mz));
      }
    }
  }
  const manualReactionLatex = [];
  const second = otherSupports[0];
  if (pivotSupport && second && res.determinacy.degree === 0 && supportReactions.length === 2 && second.support === "roller" && Math.abs(second.x - pivotSupport.x) > 1e-4) {
    const spanAB = second.x - pivotSupport.x;
    manualReactionLatex.push(
      `\\sum M_{${escapeTex(pivotSupport.label)}} = 0 \\implies ${momentTermsAboutPivot.join(" + ") || "0"} - R_{${escapeTex(second.label)}y} \\cdot ${f2(spanAB)} = 0`
    );
    manualReactionLatex.push(
      `R_{${escapeTex(second.label)}y} = \\frac{${momentNumericProducts.join(" + ") || "0"}}{${f2(spanAB)}} = \\frac{${f2(sumLoadMomentCWAboutPivot)}}{${f2(spanAB)}} = ${f2(second.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum F_y = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} + R_{${escapeTex(second.label)}y} - (${f2(totalDownwardLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} = ${f2(totalDownwardLoads)} - (${f2(second.Ry)}) = ${f2(pivotSupport.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum F_x = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} + (${f2(totalRightLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} = ${f2(pivotSupport.Rx)}\\text{ kN}`
    );
  } else if (pivotSupport && pivotSupport.support === "fixed" && supportReactions.length === 1) {
    manualReactionLatex.push(
      `\\sum F_y = 0 \\implies R_{${escapeTex(pivotSupport.label)}y} = \\sum F_{y,\\text{beban ke bawah}} = ${eqLoads.filter((l) => Math.abs(l.downwardFy) > 1e-4).map((l) => f2(l.downwardFy)).join(" + ") || "0.00"} = ${f2(pivotSupport.Ry)}\\text{ kN}`
    );
    manualReactionLatex.push(
      `\\sum M_{${escapeTex(pivotSupport.label)}} = 0 \\implies M_{${escapeTex(pivotSupport.label)}} = ${momentTermsAboutPivot.join(" + ") || "0"} = ${f2(pivotSupport.Mz)}\\text{ kNm}`
    );
    manualReactionLatex.push(
      `\\sum F_x = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} + (${f2(totalRightLoads)}) = 0 \\implies R_{${escapeTex(pivotSupport.label)}x} = ${f2(pivotSupport.Rx)}\\text{ kN}`
    );
  } else {
    if (res.determinacy.degree > 0) {
      manualReactionLatex.push(
        `\\text{Struktur Statis Tak Tentu (derajat } ${res.determinacy.degree}\\text{): } [K_{ff}]\\{u_f\\} = \\{F_f\\},\\; k = \\frac{4EI}{L}`
      );
    }
    res.reactions.forEach((r) => {
      manualReactionLatex.push(
        `R_{${escapeTex(r.label)}x} = ${f2(r.Rx)}\\text{ kN},\\quad R_{${escapeTex(r.label)}y} = ${f2(r.Ry)}\\text{ kN}${r.support === "fixed" ? `,\\quad M_{${escapeTex(r.label)}} = ${f2(r.Mz)}\\text{ kNm}` : ""}`
      );
    });
  }
  const shownSegments = segments.slice(0, 8);
  const segNormalEqs = shownSegments.map(
    (sg) => `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.nEquationLatex}`
  );
  const segShearEqs = shownSegments.map(
    (sg) => `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.qEquationLatex}\\;\\Rightarrow\\; Q(${f2(sg.xStart)})=${f2(sg.qStart)},\\; Q(${f2(sg.xEnd)})=${f2(sg.qEnd)}\\text{ kN}`
  );
  const segMomentEqs = shownSegments.map(
    (sg) => `\\text{${escapeTex(sg.memberLabel)} } [${f2(sg.xStart)}, ${f2(sg.xEnd)}\\text{ m}]:\\; ${sg.mEquationLatex}\\;\\Rightarrow\\; M(${f2(sg.xStart)})=${f2(sg.mStart)},\\; M(${f2(sg.xEnd)})=${f2(sg.mEnd)}\\text{ kNm}`
  );
  const zeroShearDerivations = shownSegments.filter((sg) => Boolean(sg.zeroShearLatex)).map((sg) => `\\text{${escapeTex(sg.memberLabel)}: } ${sg.zeroShearLatex}`);
  const maxAbsM = Math.max(Math.abs(res.extrema.maxM), Math.abs(res.extrema.minM));
  const maxAbsN = Math.max(Math.abs(res.extrema.maxN), Math.abs(res.extrema.minN));
  const cMM = h / 2;
  const axialStressEst = maxAbsN * 10 / (A || 1);
  const bendingStressEst = maxAbsM * cMM * 100 / (I || 1);
  return [
    {
      number: 1,
      title: "Identifikasi Soal & Klasifikasi Struktur",
      concept: `Struktur teridentifikasi otomatis sebagai ${model.structureType.toUpperCase()} dengan klasifikasi ${res.determinacy.classification} (derajat = ${res.determinacy.degree}).`,
      latexEquations: [
        `\\text{Klasifikasi} = \\text{${escapeTex(res.determinacy.classification)}},\\quad \\text{Metode} = \\text{${escapeTex(res.determinacy.methodUsed)}}`
      ],
      resultSummary: res.determinacy.explanation
    },
    {
      number: 2,
      title: "Data Diketahui & Konversi Beban Ekivalen Manual",
      concept: "Seluruh geometri batang, properti penampang (E, A, I, h), dan beban terdistribusi/terpusat dikonversi ke resultan gaya ekivalen dan koordinat titik tangkapnya.",
      latexEquations: [
        `L_{\\text{total}} = ${f2(totalSpan)}\\text{ m},\\; E = ${E}\\text{ GPa},\\; A = ${A}\\text{ cm}^2,\\; I = ${I}\\text{ cm}^4,\\; EI = ${f2(EI_kNm2)}\\text{ kNm}^2`,
        ...eqLoads.slice(0, 6).map((l) => l.detailLatex)
      ],
      resultSummary: `Tumpuan: ${supportSummary}. Total beban vertikal \u03A3Fy_beban = ${f2(totalDownwardLoads)} kN (ke bawah), horizontal \u03A3Fx_beban = ${f2(totalRightLoads)} kN.`
    },
    {
      number: 3,
      title: "Data Ditanyakan",
      concept: "Menentukan seluruh reaksi tumpuan, fungsi gaya dalam per segmen N(x), Q(x), M(x), lokasi titik kritis momen ekstrem (Q(x)=0), lendutan, dan tegangan kombinasi maksimum.",
      latexEquations: [
        `\\text{Dicari: } \\{R_A, R_B, \\dots\\},\\; N(x),\\; Q(x),\\; M(x),\\; x^*_{\\text{kritis}},\\; \\delta_{\\max},\\; \\sigma_{\\max}`
      ],
      resultSummary: "Semua besaran dihitung secara manual per segmen dan diverifikasi dengan FEM."
    },
    {
      number: 4,
      title: "Model Struktur Digital & Diskritisasi Elemen",
      concept: `Model direkonstruksi menjadi ${nodes.length} titik simpul utama dan ${members.length} batang utama (${segments.length} segmen potongan pembebanan) serta ${res.femElements.length} elemen FEM.`,
      latexEquations: [
        `\\text{Simpul FEM} = ${res.femNodes.length},\\quad \\text{Elemen FEM} = ${res.femElements.length},\\quad \\text{Total DOF} = ${res.femNodes.length * 3}`
      ],
      resultSummary: `Material: ${model.materialName}.`
    },
    {
      number: 5,
      title: "Asumsi Analisis Rekayasa",
      concept: "Asumsi mekanika bahan linier elastis (teori balok Euler-Bernoulli) diterapkan pada seluruh elemen.",
      latexEquations: [
        `\\sigma = E \\cdot \\varepsilon,\\quad \\kappa = \\frac{d^2 v}{dx^2} = \\frac{M(x)}{EI}`
      ],
      resultSummary: assumptions.join(" ")
    },
    {
      number: 6,
      title: "Free Body Diagram (Diagram Benda Bebas)",
      concept: "Tumpuan dilepas dan diganti komponen reaksi (Sendi: Rx, Ry; Rol: Ry; Jepit: Rx, Ry, Mz), sedangkan beban merata/trapesium digambarkan dengan gaya resultan ekivalen pada titik beratnya.",
      latexEquations: [
        `\\sum \\vec{F}_{\\text{reaksi}} + \\sum \\vec{F}_{\\text{eksternal}} = \\vec{0}`
      ],
      resultSummary: `Terdapat ${supportReactions.length} titik tumpuan dan ${eqLoads.length} komponen beban luar pada FBD.`
    },
    {
      number: 7,
      title: res.instability?.isSingular ? "Diagnosis Ketidakstabilan Statis & Keseimbangan Global" : "Pemeriksaan Keseimbangan Global (\u03A3Fx=0, \u03A3Fy=0, \u03A3M=0)",
      concept: res.instability?.isSingular ? `Deteksi otomatis kegagalan keseimbangan / kurang kekangan: ${res.instability.reasons.join(" ")}` : "Verifikasi langsung tiga syarat kesetimbangan statika bidang menggunakan reaksi terhitung dan resultan beban luar.",
      latexEquations: res.instability?.isSingular ? [
        `\\det([K_{ff}]) \\approx 0\\;\\;(\\text{Matriks Kekakuan Singular})`,
        `\\sum F_{x,\\text{beban}} = ${f2(totalRightLoads)}\\text{ kN},\\quad \\sum F_{y,\\text{beban}} = -${f2(totalDownwardLoads)}\\text{ kN}`,
        ...res.instability.reasons.slice(0, 3).map((r) => `\\text{Temuan: ${escapeTex(r)}}`)
      ] : [
        `\\sum F_x = ${supportReactions.map((r) => f2(r.Rx)).join(" + ")} + (${f2(totalRightLoads)}) = ${res.equilibriumCheck.sumFx.toFixed(4)}\\text{ kN} \\approx 0`,
        `\\sum F_y = ${supportReactions.map((r) => f2(r.Ry)).join(" + ")} - (${f2(totalDownwardLoads)}) = ${res.equilibriumCheck.sumFy.toFixed(4)}\\text{ kN} \\approx 0`,
        `\\sum M_O = ${res.equilibriumCheck.sumM.toFixed(4)}\\text{ kNm} \\approx 0`
      ],
      resultSummary: conclusion.equilibriumStatusText
    },
    {
      number: 8,
      title: res.instability?.isSingular ? "Estimasi Reaksi & Mode Mekanisme (Stabilisasi Diagnostik)" : "Perhitungan Manual Reaksi Tumpuan",
      concept: res.instability?.isSingular ? "Karena matriks kekakuan singular, solver menambahkan pegas penstabil lunak \u03B5 pada derajat kebebasan yang bebas agar bentuk mekanisme keruntuhan, arah pergeseran tak terkekang, dan estimasi gaya tetap dapat divisualisasikan." : res.determinacy.degree === 0 ? "Reaksi dihitung langsung secara manual dengan mengambil kesetimbangan momen terhadap tumpuan utama (\u03A3M_A = 0), dilanjutkan \u03A3Fy = 0 dan \u03A3Fx = 0." : "Reaksi dihitung melalui persamaan kompatibilitas kekakuan [K]{u}={F} dan diverifikasi kesetimbangannya.",
      latexEquations: res.instability?.isSingular ? [
        `\\left([K_{ff}] + \\varepsilon [I]\\right)\\{u_f\\} = \\{F_f\\},\\quad \\varepsilon \\ll k_{\\text{batang}}`,
        ...manualReactionLatex.slice(0, 6)
      ] : manualReactionLatex,
      resultSummary: conclusion.reactionsText || "Tidak ada reaksi tumpuan signifikan terukur."
    },
    {
      number: 9,
      title: "Perhitungan Manual Gaya Normal N(x) Per Segmen",
      concept: "Potongan melintang pada tiap segmen batang menghitung gaya aksial sejajar sumbu batang (+ Tarik / - Tekan).",
      latexEquations: [
        `N(x) = N_0 - \\int_0^x p_{\\parallel}(\\xi)\\,d\\xi`,
        ...segNormalEqs
      ],
      resultSummary: `Gaya normal ekstrem: N_max = ${f2(res.extrema.maxN)} kN, N_min = ${f2(res.extrema.minN)} kN.`
    },
    {
      number: 10,
      title: "Perhitungan Manual Gaya Geser Q(x) Per Segmen",
      concept: "Fungsi Q(x) disusun berurutan dari kiri ke kanan pada setiap interval beban; loncatan terjadi tepat pada titik kerja beban terpusat.",
      latexEquations: [
        `Q(x) = Q_a - \\int_{x_a}^{x} q_{\\perp}(\\xi)\\,d\\xi`,
        ...segShearEqs
      ],
      resultSummary: `Gaya geser ekstrem berada pada rentang ${f2(res.extrema.minQ)} kN s.d. ${f2(res.extrema.maxQ)} kN.`
    },
    {
      number: 11,
      title: "Perhitungan Manual Momen Lentur M(x) & Titik Kritis (Q = 0)",
      concept: "Fungsi M(x) diperoleh dari integrasi manual Q(x) terhadap jarak lokal segmen. Momen ekstrem lokal terjadi ketika dM/dx = Q(x) = 0.",
      latexEquations: [
        `M(x) = M_a + \\int_{x_a}^{x} Q(\\xi)\\,d\\xi`,
        ...segMomentEqs,
        ...zeroShearDerivations
      ],
      resultSummary: `M(+) maks = ${f2(conclusion.maxPositiveMoment.value)} kNm (${conclusion.maxPositiveMoment.location}); M(-) maks = ${f2(conclusion.maxNegativeMoment.value)} kNm (${conclusion.maxNegativeMoment.location}).`
    },
    {
      number: 12,
      title: "Plot & Evaluasi Diagram Gaya Normal (N)",
      concept: "Pemetaan distribusi gaya aksial di sepanjang sumbu seluruh batang struktur.",
      latexEquations: [`\\sigma_{\\text{aksial}} = \\frac{|N_{\\max}|}{A} = \\frac{${f2(maxAbsN)} \\times 10}{${f2(A)}} = ${f2(axialStressEst)}\\text{ MPa}`],
      resultSummary: `Nilai ekstrem gaya normal: ${f2(res.extrema.maxN)} kN (tarik) dan ${f2(res.extrema.minN)} kN (tekan).`
    },
    {
      number: 13,
      title: "Plot & Evaluasi Diagram Gaya Geser (Q)",
      concept: "Diagram Q menampilkan transisi linier/parabolik pada daerah beban merata/segitiga serta langkah vertikal pada beban terpusat.",
      latexEquations: [`|Q|_{\\max} = ${f2(conclusion.maxAbsShear.value)}\\text{ kN}\\;\\;(\\text{${escapeTex(conclusion.maxAbsShear.location)}})`],
      resultSummary: `Geser absolut maksimum |Q|_max = ${f2(conclusion.maxAbsShear.value)} kN pada ${conclusion.maxAbsShear.location}.`
    },
    {
      number: 14,
      title: "Plot & Evaluasi Diagram Momen Lentur (M)",
      concept: "Diagram M diplot pada sisi serat tertarik (konvensi teknik sipil: positif ke bawah pada balok horizontal).",
      latexEquations: [
        `M_{\\max(+)} = ${f2(conclusion.maxPositiveMoment.value)}\\text{ kNm},\\quad M_{\\min(-)} = ${f2(conclusion.maxNegativeMoment.value)}\\text{ kNm}`
      ],
      resultSummary: `Momen absolut maksimum |M|_max = ${f2(maxAbsM)} kNm.`
    },
    {
      number: 15,
      title: "Perhitungan Deformasi & Kontrol Lendutan Izin (L/360)",
      concept: res.instability?.isSingular ? "Kurva deformasi berikut menampilkan arah pergeseran mekanisme/keruntuhan akibat kurangnya kekangan tumpuan atau pengaku diagonal." : "Lendutan maksimum dihitung dari integrasi kurva kelengkungan M(x)/EI dan dibandingkan terhadap batas layan izin L/360.",
      latexEquations: [
        `EI \\frac{d^2 v}{dx^2} = M(x),\\quad EI = ${f2(EI_kNm2)}\\text{ kNm}^2`,
        `\\delta_{\\max} = ${f3(res.extrema.maxDeflectionMM)}\\text{ mm}\\;\\;\\text{vs}\\;\\;\\delta_{\\text{izin}} = \\frac{L}{360} = ${f2(conclusion.allowableDeflectionMM)}\\text{ mm}`
      ],
      resultSummary: res.instability?.isSingular ? `Perpindahan simulasi stabilisasi = ${f3(res.extrema.maxDeflectionMM)} mm (menunjukkan arah mekanisme ketidakstabilan struktur).` : `Defleksi maksimum = ${f3(res.extrema.maxDeflectionMM)} mm (${conclusion.deflectionSafe ? "MEMENUHI batas izin L/360" : "MELEBIHI batas izin L/360"}).`
    },
    {
      number: 16,
      title: "Perhitungan Tegangan Penampang & Verifikasi FEM",
      concept: "Kombinasi tegangan normal dan tegangan lentur pada serat terluar penampang (c = h/2) diverifikasi pada seluruh elemen FEM.",
      latexEquations: [
        `\\sigma_{\\text{kombinasi}} = \\frac{|N|}{A} + \\frac{|M|\\cdot (h/2)}{I} \\approx ${f2(axialStressEst)} + ${f2(bendingStressEst)} = ${f2(axialStressEst + bendingStressEst)}\\text{ MPa}`,
        `\\sigma_{\\max,\\text{FEM}} = ${f2(res.extrema.maxStressMPa)}\\text{ MPa}`
      ],
      resultSummary: `Tegangan serat maksimum terhitung sebesar ${f2(res.extrema.maxStressMPa)} MPa pada ${res.femElements.length} elemen FEM.`
    },
    {
      number: 17,
      title: res.instability?.isSingular ? "Kesimpulan Diagnostik & Saran Perbaikan Stabilitas" : "Kesimpulan Akhir Analisis Struktur",
      concept: res.instability?.isSingular ? "Ringkasan akar masalah ketidakstabilan kinematis beserta langkah perbaikan struktural agar menjadi stabil." : "Ringkasan menyeluruh reaksi tumpuan, gaya dalam kritis, kelayakan defleksi, dan status keseimbangan statis.",
      latexEquations: [
        `\\text{Status: } ${res.instability?.isSingular ? "\\text{TIDAK STABIL KINEMATIS (PERLU PERBAIKAN TUMPUAN/PENGAKU)}" : res.equilibriumCheck.balanced ? "\\text{VALID \\& SEIMBANG}" : "\\text{PERLU TINJAUAN}"}`
      ],
      resultSummary: conclusion.bulletPoints.join(" ")
    }
  ];
}

// src/engine/solver.ts
function createZeroMatrix(rows, cols) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}
function matMul(A, B) {
  const r = A.length;
  const c = B[0].length;
  const inner = B.length;
  const out = createZeroMatrix(r, c);
  for (let i = 0; i < r; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = A[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < c; j++) {
        out[i][j] += aik * B[k][j];
      }
    }
  }
  return out;
}
function transpose(A) {
  const r = A.length;
  const c = A[0].length;
  const out = createZeroMatrix(c, r);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      out[j][i] = A[i][j];
    }
  }
  return out;
}
function matVecMul(A, v) {
  return A.map((row) => row.reduce((sum, val, j) => sum + val * v[j], 0));
}
function solveLinearSystem(A, b) {
  const n = b.length;
  if (n === 0) return { ok: true, x: [], minPivotRatio: 1 };
  const M = A.map((row, i) => [...row, b[i]]);
  let maxDiag = 0;
  for (let i = 0; i < n; i++) {
    maxDiag = Math.max(maxDiag, Math.abs(M[i][i]));
  }
  if (maxDiag < 1e-12) {
    return { ok: false, x: new Array(n).fill(0), minPivotRatio: 0, failedCol: 0 };
  }
  let minPivotRatio = 1;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > pivotAbs) {
        pivotAbs = val;
        pivotRow = row;
      }
    }
    const ratio = pivotAbs / maxDiag;
    if (ratio < minPivotRatio) minPivotRatio = ratio;
    if (pivotAbs < 1e-9 || ratio < 1e-11) {
      return { ok: false, x: new Array(n).fill(0), minPivotRatio: ratio, failedCol: col };
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivotVal = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivotVal;
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= M[i][j] * x[j];
    }
    x[i] = sum / M[i][i];
    if (!Number.isFinite(x[i])) {
      return { ok: false, x: new Array(n).fill(0), minPivotRatio: 0, failedCol: i };
    }
  }
  return { ok: true, x, minPivotRatio };
}
function diagnoseInstability(model, internalNodes, internalElements, freeDofs, failedCol) {
  const reasons = [];
  const fixSuggestions = [];
  const unrestrainedAxes = [];
  const supportedNodes = model.nodes.filter((n) => n.support !== "none");
  const hasUx = supportedNodes.some(
    (n) => n.support === "pin" || n.support === "roller_x" || n.support === "fixed"
  );
  const hasUy = supportedNodes.some(
    (n) => n.support === "pin" || n.support === "roller" || n.support === "fixed"
  );
  const hasFixed = supportedNodes.some((n) => n.support === "fixed");
  const uyXCoords = new Set(
    supportedNodes.filter((n) => n.support === "pin" || n.support === "roller" || n.support === "fixed").map((n) => n.x.toFixed(3))
  );
  const uxYCoords = new Set(
    supportedNodes.filter((n) => n.support === "pin" || n.support === "roller_x" || n.support === "fixed").map((n) => n.y.toFixed(3))
  );
  if (!hasUx) {
    unrestrainedAxes.push("Fx");
    reasons.push(
      "Tidak ada tumpuan yang menahan pergeseran horizontal arah X (\u03A3Fx): semua tumpuan terdeteksi hanya sebagai rol vertikal atau bebas."
    );
    fixSuggestions.push(
      "Ubah minimal satu tumpuan rol (misalnya tumpuan kiri atau kanan) menjadi tumpuan SENDI (Pin) atau JEPIT (Fixed) agar arah X tertahan."
    );
  }
  if (!hasUy) {
    unrestrainedAxes.push("Fy");
    reasons.push(
      "Tidak ada tumpuan yang menahan arah vertikal Y (\u03A3Fy), sehingga struktur bebas jatuh/bergerak vertikal."
    );
    fixSuggestions.push("Tambahkan minimal satu tumpuan vertikal (Sendi atau Rol vertikal).");
  }
  if (!hasFixed && uyXCoords.size < 2 && uxYCoords.size < 2) {
    unrestrainedAxes.push("Mz");
    reasons.push(
      "Seluruh reaksi tumpuan sejajar atau bekerja pada satu titik/garis yang sama (konkuren), sehingga tidak dapat menahan momen guling (\u03A3Mz)."
    );
    fixSuggestions.push(
      "Tambahkan tumpuan pada koordinat X yang berbeda (minimal bentang terpisah) atau ubah tumpuan menjadi Jepit (Fixed)."
    );
  }
  const adj = /* @__PURE__ */ new Map();
  for (let i = 0; i < internalNodes.length; i++) adj.set(i, []);
  for (const el of internalElements) {
    adj.get(el.startIdx)?.push(el.endIdx);
    adj.get(el.endIdx)?.push(el.startIdx);
  }
  const visited = /* @__PURE__ */ new Set();
  let disconnectedComponents = 0;
  for (let i = 0; i < internalNodes.length; i++) {
    if (visited.has(i)) continue;
    disconnectedComponents += 1;
    const queue = [i];
    visited.add(i);
    const compLabels = [];
    let compHasSupport = false;
    while (queue.length > 0) {
      const cur = queue.shift();
      const nd = internalNodes[cur];
      if (nd.isOriginal) compLabels.push(nd.label);
      if (nd.support !== "none") compHasSupport = true;
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (!compHasSupport && compLabels.length > 0) {
      reasons.push(
        `Simpul / sub-bagian (${compLabels.slice(0, 6).join(", ")}) terpisah dan tidak terhubung ke tumpuan mana pun.`
      );
      fixSuggestions.push(
        `Hubungkan simpul ${compLabels[0]} dengan elemen batang pengikat atau berikan tumpuan pada sub-struktur tersebut.`
      );
    }
  }
  if (model.structureType === "truss" || model.members.every((m) => m.memberType === "truss")) {
    let rCount = 0;
    for (const n of model.nodes) {
      if (n.support === "pin") rCount += 2;
      else if (n.support === "roller" || n.support === "roller_x") rCount += 1;
      else if (n.support === "fixed") rCount += 3;
    }
    const deficit = 2 * model.nodes.length - (model.members.length + rCount);
    if (deficit > 0) {
      reasons.push(
        `Rangka batang kekurangan kekangan (m + r = ${model.members.length} + ${rCount} = ${model.members.length + rCount} < 2j = ${2 * model.nodes.length}, kurang ${deficit} batang/reaksi).`
      );
      fixSuggestions.push(
        `Tambahkan ${deficit} batang diagonal pengaku pada panel segi empat yang belum membentuk segitiga stabil atau periksa jenis tumpuan.`
      );
    }
  }
  let unstableNodeId;
  let unstableNodeLabel;
  let unstableDofType;
  if (failedCol !== void 0 && failedCol >= 0 && failedCol < freeDofs.length) {
    const globalDof = freeDofs[failedCol];
    const nodeIdx = Math.floor(globalDof / 3);
    const dofOffset = globalDof % 3;
    const nd = internalNodes[nodeIdx];
    if (nd) {
      const displayLabel = nd.isOriginal ? `simpul "${nd.label}"` : `titik mesh ${nd.label.replace(/\.(\d+)$/, " (segmen $1)")}`;
      unstableNodeId = nd.id;
      unstableNodeLabel = nd.isOriginal ? nd.label : nd.label.replace(/\.(\d+)$/, " (segmen $1)");
      unstableDofType = dofOffset === 0 ? "ux" : dofOffset === 1 ? "uy" : "rz";
      reasons.push(
        `Titik singular matriks kekakuan [Kff] terdeteksi pada ${displayLabel} derajat kebebasan ${unstableDofType} (${unstableDofType === "ux" ? "pergeseran arah X" : unstableDofType === "uy" ? "pergeseran arah Y" : "rotasi sendi/momen"}).`
      );
    }
  }
  if (reasons.length === 0) {
    reasons.push(
      "Terdapat mekanisme lokal atau sub-panel tanpa kekakuan lentur/diagonal yang menyebabkan matriks kekakuan [Kff] singular."
    );
  }
  if (fixSuggestions.length === 0) {
    fixSuggestions.push(
      "Periksa sambungan setiap simpul, pastikan minimal 3 reaksi tumpuan tak sejajar/tak konkuren, dan setiap panel rangka batang membentuk segitiga."
    );
  }
  return {
    isSingular: true,
    unstableDofType,
    unstableNodeId,
    unstableNodeLabel,
    disconnectedComponents,
    unrestrainedAxes,
    reasons,
    fixSuggestions,
    stabilizedPreviewUsed: true
  };
}
function cleanZero(val, tol = 1e-7) {
  return Math.abs(val) < tol ? 0 : val;
}
function classifyDeterminacy(model) {
  const { nodes, members, structureType } = model;
  let rCount = 0;
  for (const n of nodes) {
    if (n.support === "pin") rCount += 2;
    else if (n.support === "roller" || n.support === "roller_x") rCount += 1;
    else if (n.support === "fixed") rCount += 3;
  }
  if (structureType === "truss" || members.every((m2) => m2.memberType === "truss")) {
    const m2 = members.length;
    const j2 = nodes.length;
    const deg2 = m2 + rCount - 2 * j2;
    if (deg2 < 0 || rCount < 3) {
      return {
        degree: deg2,
        classification: "Tidak Stabil",
        methodUsed: "Direct Stiffness Method (2D Truss)",
        explanation: `Derajat ketidakpastian m + r - 2j = ${m2} + ${rCount} - 2(${j2}) = ${deg2} (< 0 atau reaksi < 3), struktur kurang kekangan.`
      };
    }
    if (deg2 === 0) {
      return {
        degree: 0,
        classification: "Statis Tertentu",
        methodUsed: "Metode Titik Buhul & Direct Stiffness Method",
        explanation: `Memenuhi m + r = 2j (${m2} + ${rCount} = ${2 * j2}). Dapat diselesaikan dengan keseimbangan titik buhul dan diverifikasi penuh dengan FEM.`
      };
    }
    return {
      degree: deg2,
      classification: "Statis Tak Tentu",
      methodUsed: "Direct Stiffness Method (2D Truss FEM)",
      explanation: `Derajat ketidaktentuan statis = m + r - 2j = ${deg2} > 0. Diselesaikan menggunakan metode kekakuan matriks (FEM).`
    };
  }
  const hinges = nodes.filter((n) => n.hinge).length;
  const m = members.length;
  const j = nodes.length;
  const deg = 3 * m + rCount - 3 * j - hinges;
  if (rCount < 3 || deg < 0) {
    return {
      degree: deg,
      classification: "Tidak Stabil",
      methodUsed: "Euler-Bernoulli 2D Frame FEM",
      explanation: `Jumlah reaksi tumpuan (${rCount}) atau derajat kebebasan (3m + r - 3j = ${deg}) tidak memenuhi syarat stabilitas minimum (\u2265 3 reaksi tak konkuren/tak sejajar).`
    };
  }
  if (deg === 0) {
    return {
      degree: 0,
      classification: "Statis Tertentu",
      methodUsed: "Persamaan Keseimbangan & Euler-Bernoulli FEM",
      explanation: `Derajat ketidaktentuan = 3m + r - 3j = 3(${m}) + ${rCount} - 3(${j}) = 0. Reaksi tumpuan dapat dihitung langsung dari \u03A3Fx=0, \u03A3Fy=0, \u03A3M=0, dan deformasi dihitung dengan metode elemen hingga.`
    };
  }
  return {
    degree: deg,
    classification: "Statis Tak Tentu",
    methodUsed: "Direct Stiffness Method / Finite Element Method",
    explanation: `Derajat ketidaktentuan statis = 3m + r - 3j = ${deg} > 0. Persamaan keseimbangan saja tidak mencukupi sehingga diselesaikan dengan matriks kekakuan global [K]{u}={F}.`
  };
}
function solveStructure(model) {
  const warnings = [];
  const determinacy = classifyDeterminacy(model);
  const emptyFailure = (msg) => ({
    valid: false,
    error: msg,
    warnings,
    determinacy: {
      ...determinacy,
      classification: "Tidak Stabil"
    },
    equilibriumCheck: { sumFx: 0, sumFy: 0, sumM: 0, balanced: false, tolerance: 1e-3 },
    reactions: [],
    femNodes: [],
    femElements: [],
    memberDiagrams: [],
    criticalPoints: [],
    extrema: {
      maxN: 0,
      minN: 0,
      maxQ: 0,
      minQ: 0,
      maxM: 0,
      minM: 0,
      maxDeflectionMM: 0,
      maxStressMPa: 0
    },
    steps: [],
    summary: {
      maxN: 0,
      minN: 0,
      maxQ: 0,
      minQ: 0,
      maxM: 0,
      minM: 0,
      maxDeflectionMM: 0,
      maxStressMPa: 0,
      equilibriumBalanced: false,
      classification: "Tidak Stabil",
      methodUsed: determinacy.methodUsed
    }
  });
  if (model.nodes.length < 2 || model.members.length < 1) {
    return emptyFailure("Model struktur membutuhkan minimal 2 titik simpul (node) dan 1 elemen batang.");
  }
  const nodeMap = /* @__PURE__ */ new Map();
  for (const n of model.nodes) {
    nodeMap.set(n.id, n);
  }
  for (const m of model.members) {
    const ns = nodeMap.get(m.startNodeId);
    const ne = nodeMap.get(m.endNodeId);
    if (!ns || !ne) {
      return emptyFailure(`Elemen "${m.label}" merujuk ke simpul yang tidak ditemukan.`);
    }
    const len = Math.hypot(ne.x - ns.x, ne.y - ns.y);
    if (len < 1e-6) {
      return emptyFailure(`Elemen "${m.label}" memiliki panjang nol.`);
    }
    if (m.E <= 0 || m.A <= 0 || m.I <= 0) {
      return emptyFailure(`Parameter material/penampang (E, A, I) pada "${m.label}" harus bernilai positif.`);
    }
  }
  const internalNodes = [];
  const originalNodeIdxMap = /* @__PURE__ */ new Map();
  const flexuralOverrideSet = /* @__PURE__ */ new Set();
  for (const l of model.loads) {
    if (l.type !== "nodal" && l.memberId) {
      flexuralOverrideSet.add(l.memberId);
    }
  }
  for (const n of model.nodes) {
    const idx = internalNodes.length;
    originalNodeIdxMap.set(n.id, idx);
    const connectedMembers = model.members.filter(
      (m) => m.startNodeId === n.id || m.endNodeId === n.id
    );
    const allTruss = connectedMembers.length > 0 && connectedMembers.every((m) => m.memberType === "truss" && !flexuralOverrideSet.has(m.id));
    internalNodes.push({
      id: n.id,
      label: n.label,
      x: n.x,
      y: n.y,
      support: n.support,
      isOriginal: true,
      originalNodeId: n.id,
      rotationalRestrainedOnly: allTruss
    });
  }
  const meshCount = Math.max(1, Math.min(24, Math.round(model.meshRefinement || 8)));
  const internalElements = [];
  const intermediateNodalLoads = [];
  for (const member of model.members) {
    const ns = nodeMap.get(member.startNodeId);
    const ne = nodeMap.get(member.endNodeId);
    const totalLen = Math.hypot(ne.x - ns.x, ne.y - ns.y);
    const cos = (ne.x - ns.x) / totalLen;
    const sin = (ne.y - ns.y) / totalLen;
    const angleRad = Math.atan2(ne.y - ns.y, ne.x - ns.x);
    const memberLoads = model.loads.filter(
      (l) => l.type !== "nodal" && l.memberId === member.id
    );
    const isTruss = member.memberType === "truss" && memberLoads.length === 0;
    const splitSet = /* @__PURE__ */ new Set([0, 1]);
    if (!isTruss) {
      for (let i = 1; i < meshCount; i++) {
        splitSet.add(Number((i / meshCount).toFixed(6)));
      }
      for (const l of memberLoads) {
        if (l.type === "point" || l.type === "moment") {
          const r = Math.max(0, Math.min(1, l.positionRatio));
          splitSet.add(Number(r.toFixed(6)));
        } else if (l.type === "distributed") {
          const rs = Math.max(0, Math.min(1, Math.min(l.startRatio, l.endRatio)));
          const re = Math.max(0, Math.min(1, Math.max(l.startRatio, l.endRatio)));
          splitSet.add(Number(rs.toFixed(6)));
          splitSet.add(Number(re.toFixed(6)));
        }
      }
    }
    const sortedRatios = Array.from(splitSet).sort((a, b) => a - b);
    const ratios = [sortedRatios[0]];
    for (let i = 1; i < sortedRatios.length; i++) {
      if (sortedRatios[i] - ratios[ratios.length - 1] > 1e-5) {
        ratios.push(sortedRatios[i]);
      }
    }
    if (ratios[ratios.length - 1] < 1 - 1e-5) {
      ratios[ratios.length - 1] = 1;
    } else {
      ratios[ratios.length - 1] = 1;
    }
    const ratioToNodeIdx = /* @__PURE__ */ new Map();
    ratioToNodeIdx.set(0, originalNodeIdxMap.get(member.startNodeId));
    ratioToNodeIdx.set(1, originalNodeIdxMap.get(member.endNodeId));
    for (let i = 1; i < ratios.length - 1; i++) {
      const r = ratios[i];
      const idx = internalNodes.length;
      internalNodes.push({
        id: `${member.id}_n${i}`,
        label: `${member.label}.${i}`,
        x: ns.x + r * (ne.x - ns.x),
        y: ns.y + r * (ne.y - ns.y),
        support: "none",
        isOriginal: false,
        rotationalRestrainedOnly: isTruss
      });
      ratioToNodeIdx.set(r, idx);
    }
    const findNodeIdxAtRatio = (targetR) => {
      let bestR = ratios[0];
      let bestDiff = Math.abs(targetR - bestR);
      for (const r of ratios) {
        const diff = Math.abs(targetR - r);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestR = r;
        }
      }
      return ratioToNodeIdx.get(bestR);
    };
    for (const l of memberLoads) {
      if (l.type === "point") {
        const idx = findNodeIdxAtRatio(Math.max(0, Math.min(1, l.positionRatio)));
        const { fx, fy } = resolvePointLoadVector(l.magnitude, l.angleDeg);
        intermediateNodalLoads.push({ nodeIdx: idx, fx, fy, mz: 0 });
      } else if (l.type === "moment") {
        const idx = findNodeIdxAtRatio(Math.max(0, Math.min(1, l.positionRatio)));
        intermediateNodalLoads.push({ nodeIdx: idx, fx: 0, fy: 0, mz: l.magnitude });
      }
    }
    const EA = member.E * member.A * 100;
    const EI = member.E * member.I * 0.01;
    for (let i = 0; i < ratios.length - 1; i++) {
      const r1 = ratios[i];
      const r2 = ratios[i + 1];
      const n1Idx = ratioToNodeIdx.get(r1);
      const n2Idx = ratioToNodeIdx.get(r2);
      const n1 = internalNodes[n1Idx];
      const n2 = internalNodes[n2Idx];
      const Le = Math.hypot(n2.x - n1.x, n2.y - n1.y);
      let qPerp1 = 0;
      let qPerp2 = 0;
      let qAxial1 = 0;
      let qAxial2 = 0;
      for (const l of memberLoads) {
        if (l.type !== "distributed") continue;
        const rs = Math.min(l.startRatio, l.endRatio);
        const re = Math.max(l.startRatio, l.endRatio);
        if (re <= rs + 1e-6) continue;
        if (r2 <= rs + 1e-6 || r1 >= re - 1e-6) continue;
        const qS = l.startRatio <= l.endRatio ? l.startMag : l.endMag;
        const qE = l.startRatio <= l.endRatio ? l.endMag : l.startMag;
        const t1 = Math.max(0, Math.min(1, (r1 - rs) / (re - rs)));
        const t2 = Math.max(0, Math.min(1, (r2 - rs) / (re - rs)));
        const qVal1 = qS + (qE - qS) * t1;
        const qVal2 = qS + (qE - qS) * t2;
        const vec1 = resolveDistributedLoadVector(l.direction, qVal1, cos, sin);
        const vec2 = resolveDistributedLoadVector(l.direction, qVal2, cos, sin);
        qPerp1 += vec1.qPerp;
        qPerp2 += vec2.qPerp;
        qAxial1 += vec1.qAxial;
        qAxial2 += vec2.qAxial;
      }
      const kLocal = createZeroMatrix(6, 6);
      const kAx = EA / Le;
      kLocal[0][0] = kAx;
      kLocal[0][3] = -kAx;
      kLocal[3][0] = -kAx;
      kLocal[3][3] = kAx;
      if (!isTruss) {
        const k11 = 12 * EI / (Le * Le * Le);
        const k12 = 6 * EI / (Le * Le);
        const k22 = 4 * EI / Le;
        const k24 = 2 * EI / Le;
        kLocal[1][1] = k11;
        kLocal[1][2] = k12;
        kLocal[1][4] = -k11;
        kLocal[1][5] = k12;
        kLocal[2][1] = k12;
        kLocal[2][2] = k22;
        kLocal[2][4] = -k12;
        kLocal[2][5] = k24;
        kLocal[4][1] = -k11;
        kLocal[4][2] = -k12;
        kLocal[4][4] = k11;
        kLocal[4][5] = -k12;
        kLocal[5][1] = k12;
        kLocal[5][2] = k24;
        kLocal[5][4] = -k12;
        kLocal[5][5] = k22;
      } else {
        kLocal[2][2] = 1e-6;
        kLocal[5][5] = 1e-6;
      }
      const T = createZeroMatrix(6, 6);
      T[0][0] = cos;
      T[0][1] = sin;
      T[1][0] = -sin;
      T[1][1] = cos;
      T[2][2] = 1;
      T[3][3] = cos;
      T[3][4] = sin;
      T[4][3] = -sin;
      T[4][4] = cos;
      T[5][5] = 1;
      const fEqLocal = isTruss ? [
        Le * (qAxial1 / 3 + qAxial2 / 6),
        -Le * (qPerp1 / 2 + qPerp2 / 2) * 0,
        0,
        Le * (qAxial1 / 6 + qAxial2 / 3),
        0,
        0
      ] : [
        Le * (qAxial1 / 3 + qAxial2 / 6),
        -Le * (7 / 20 * qPerp1 + 3 / 20 * qPerp2),
        -Le * Le * (1 / 20 * qPerp1 + 1 / 30 * qPerp2),
        Le * (qAxial1 / 6 + qAxial2 / 3),
        -Le * (3 / 20 * qPerp1 + 7 / 20 * qPerp2),
        Le * Le * (1 / 30 * qPerp1 + 1 / 20 * qPerp2)
      ];
      internalElements.push({
        id: `${member.id}_e${i + 1}`,
        elementNumber: internalElements.length + 1,
        label: ratios.length > 2 ? `${member.label} [${i + 1}]` : member.label,
        memberId: member.id,
        member,
        startIdx: n1Idx,
        endIdx: n2Idx,
        rStart: r1,
        rEnd: r2,
        x1: n1.x,
        y1: n1.y,
        x2: n2.x,
        y2: n2.y,
        L: Le,
        cos,
        sin,
        angleRad,
        isTruss,
        qPerp1,
        qPerp2,
        qAxial1,
        qAxial2,
        kLocal,
        T,
        fEqLocal
      });
    }
  }
  const numNodes = internalNodes.length;
  const totalDof = numNodes * 3;
  const K = createZeroMatrix(totalDof, totalDof);
  const F = new Array(totalDof).fill(0);
  for (const el of internalElements) {
    const Tt = transpose(el.T);
    const kGlobal = matMul(Tt, matMul(el.kLocal, el.T));
    const fEqGlobal = matVecMul(Tt, el.fEqLocal);
    const dofs = [
      el.startIdx * 3,
      el.startIdx * 3 + 1,
      el.startIdx * 3 + 2,
      el.endIdx * 3,
      el.endIdx * 3 + 1,
      el.endIdx * 3 + 2
    ];
    for (let i = 0; i < 6; i++) {
      F[dofs[i]] += fEqGlobal[i];
      for (let j = 0; j < 6; j++) {
        K[dofs[i]][dofs[j]] += kGlobal[i][j];
      }
    }
  }
  for (const l of model.loads) {
    if (l.type === "nodal") {
      const idx = originalNodeIdxMap.get(l.nodeId);
      if (idx !== void 0) {
        F[idx * 3] += l.fx;
        F[idx * 3 + 1] += l.fy;
        F[idx * 3 + 2] += l.mz;
      }
    }
  }
  for (const nl of intermediateNodalLoads) {
    F[nl.nodeIdx * 3] += nl.fx;
    F[nl.nodeIdx * 3 + 1] += nl.fy;
    F[nl.nodeIdx * 3 + 2] += nl.mz;
  }
  const restrained = new Array(totalDof).fill(false);
  for (let i = 0; i < numNodes; i++) {
    const node = internalNodes[i];
    if (node.support === "pin") {
      restrained[i * 3] = true;
      restrained[i * 3 + 1] = true;
    } else if (node.support === "roller") {
      restrained[i * 3 + 1] = true;
    } else if (node.support === "roller_x") {
      restrained[i * 3] = true;
    } else if (node.support === "fixed") {
      restrained[i * 3] = true;
      restrained[i * 3 + 1] = true;
      restrained[i * 3 + 2] = true;
    }
    if (node.rotationalRestrainedOnly) {
      restrained[i * 3 + 2] = true;
    }
  }
  const freeDofs = [];
  for (let d = 0; d < totalDof; d++) {
    if (!restrained[d]) freeDofs.push(d);
  }
  if (freeDofs.length === 0) {
    warnings.push("Semua derajat kebebasan terkekang (struktur kaku total).");
  }
  const Kff = createZeroMatrix(freeDofs.length, freeDofs.length);
  const Ff = new Array(freeDofs.length).fill(0);
  for (let i = 0; i < freeDofs.length; i++) {
    Ff[i] = F[freeDofs[i]];
    for (let j = 0; j < freeDofs.length; j++) {
      Kff[i][j] = K[freeDofs[i]][freeDofs[j]];
    }
  }
  const rawSolveRes = solveLinearSystem(Kff, Ff);
  let instability;
  let solveRes = rawSolveRes;
  let isSingularMechanism = false;
  if (!rawSolveRes.ok) {
    isSingularMechanism = true;
    instability = diagnoseInstability(
      model,
      internalNodes,
      internalElements,
      freeDofs,
      rawSolveRes.failedCol
    );
    warnings.push(
      "Struktur tidak stabil secara kinematis (matriks kekakuan singular). Menampilkan simulasi mode mekanisme dengan stabilisasi pegas lunak diagnostik."
    );
    for (const r of instability.reasons) {
      warnings.push(r);
    }
    let maxKDiag = 0;
    for (let i = 0; i < freeDofs.length; i++) {
      maxKDiag = Math.max(maxKDiag, Math.abs(Kff[i][i]));
    }
    const baseScale = maxKDiag > 1e-6 ? maxKDiag : 1e5;
    for (const epsRatio of [1e-6, 1e-4, 0.01, 0.1]) {
      const KffStab = Kff.map((row, idx) => {
        const nextRow = [...row];
        nextRow[idx] += baseScale * epsRatio;
        return nextRow;
      });
      const attempt = solveLinearSystem(KffStab, Ff);
      if (attempt.ok) {
        solveRes = attempt;
        break;
      }
    }
  }
  if (!isSingularMechanism && solveRes.minPivotRatio < 1e-7) {
    warnings.push(
      "Kondisi matriks mendekati singular \u2014 periksa kemungkinan ketidakstabilan lokal atau kekakuan yang sangat kecil."
    );
  }
  const uGlobal = new Array(totalDof).fill(0);
  for (let i = 0; i < freeDofs.length; i++) {
    uGlobal[freeDofs[i]] = Number.isFinite(solveRes.x[i]) ? solveRes.x[i] : 0;
  }
  const Ku = matVecMul(K, uGlobal);
  const reactionsVec = Ku.map((val, idx) => restrained[idx] ? cleanZero(val - F[idx], 1e-6) : 0);
  const reactions = [];
  for (let i = 0; i < numNodes; i++) {
    const node = internalNodes[i];
    if (!node.isOriginal || node.support === "none") continue;
    reactions.push({
      nodeId: node.id,
      label: node.label,
      x: node.x,
      y: node.y,
      support: node.support,
      Rx: cleanZero(reactionsVec[i * 3], 1e-5),
      Ry: cleanZero(reactionsVec[i * 3 + 1], 1e-5),
      Mz: cleanZero(node.rotationalRestrainedOnly ? 0 : reactionsVec[i * 3 + 2], 1e-5)
    });
  }
  let sumFx = 0;
  let sumFy = 0;
  let sumM = 0;
  for (const r of reactions) {
    sumFx += r.Rx;
    sumFy += r.Ry;
    sumM += r.Mz + r.x * r.Ry - r.y * r.Rx;
  }
  for (const l of model.loads) {
    if (l.type === "nodal") {
      const n = nodeMap.get(l.nodeId);
      if (n) {
        sumFx += l.fx;
        sumFy += l.fy;
        sumM += l.mz + n.x * l.fy - n.y * l.fx;
      }
    } else if (l.type === "point") {
      const m = model.members.find((mm) => mm.id === l.memberId);
      if (m) {
        const ns = nodeMap.get(m.startNodeId);
        const ne = nodeMap.get(m.endNodeId);
        const px = ns.x + l.positionRatio * (ne.x - ns.x);
        const py = ns.y + l.positionRatio * (ne.y - ns.y);
        const { fx, fy } = resolvePointLoadVector(l.magnitude, l.angleDeg);
        sumFx += fx;
        sumFy += fy;
        sumM += px * fy - py * fx;
      }
    } else if (l.type === "moment") {
      sumM += l.magnitude;
    } else if (l.type === "distributed") {
      const m = model.members.find((mm) => mm.id === l.memberId);
      if (m) {
        const ns = nodeMap.get(m.startNodeId);
        const ne = nodeMap.get(m.endNodeId);
        const L = Math.hypot(ne.x - ns.x, ne.y - ns.y);
        const cos = (ne.x - ns.x) / (L || 1);
        const sin = (ne.y - ns.y) / (L || 1);
        const rs = Math.min(l.startRatio, l.endRatio);
        const re = Math.max(l.startRatio, l.endRatio);
        const qS = l.startRatio <= l.endRatio ? l.startMag : l.endMag;
        const qE = l.startRatio <= l.endRatio ? l.endMag : l.startMag;
        const segLen = (re - rs) * L;
        if (segLen > 1e-8) {
          const totalW = 0.5 * (qS + qE) * segLen;
          const localCentroidFromStart = Math.abs(qS + qE) > 1e-8 ? segLen * (qS + 2 * qE) / (3 * (qS + qE)) : segLen / 2;
          const globalRatio = rs + localCentroidFromStart / L;
          const cx = ns.x + globalRatio * (ne.x - ns.x);
          const cy = ns.y + globalRatio * (ne.y - ns.y);
          const { qx: totalFx, qy: totalFy } = resolveDistributedLoadVector(l.direction, totalW, cos, sin);
          sumFx += totalFx;
          sumFy += totalFy;
          sumM += cx * totalFy - cy * totalFx;
        }
      }
    }
  }
  const eqTol = 0.01;
  const balanced = Math.abs(sumFx) < eqTol && Math.abs(sumFy) < eqTol && Math.abs(sumM) < eqTol;
  if (!balanced) {
    warnings.push(
      `Deviasi keseimbangan terdeteksi (\u03A3Fx=${sumFx.toFixed(4)}, \u03A3Fy=${sumFy.toFixed(4)}, \u03A3M=${sumM.toFixed(4)}).`
    );
  }
  const femElements = [];
  const memberSamplesMap = /* @__PURE__ */ new Map();
  for (const m of model.members) {
    memberSamplesMap.set(m.id, []);
  }
  let maxN = -Infinity;
  let minN = Infinity;
  let maxQ = -Infinity;
  let minQ = Infinity;
  let maxM = -Infinity;
  let minM = Infinity;
  let maxDeflectionMM = 0;
  let maxStressMPa = 0;
  for (const el of internalElements) {
    const uElemGlobal = [
      uGlobal[el.startIdx * 3],
      uGlobal[el.startIdx * 3 + 1],
      uGlobal[el.startIdx * 3 + 2],
      uGlobal[el.endIdx * 3],
      uGlobal[el.endIdx * 3 + 1],
      uGlobal[el.endIdx * 3 + 2]
    ];
    const uElemLocal = matVecMul(el.T, uElemGlobal);
    const kuLocal = matVecMul(el.kLocal, uElemLocal);
    const fEndLocal = kuLocal.map((val, i) => val - el.fEqLocal[i]);
    const N0 = cleanZero(-fEndLocal[0], 1e-5);
    const Q0 = el.isTruss ? 0 : cleanZero(fEndLocal[1], 1e-5);
    const M0 = el.isTruss ? 0 : cleanZero(-fEndLocal[2], 1e-5);
    const N1 = cleanZero(fEndLocal[3], 1e-5);
    const Q1 = el.isTruss ? 0 : cleanZero(-fEndLocal[4], 1e-5);
    const M1 = el.isTruss ? 0 : cleanZero(fEndLocal[5], 1e-5);
    const nsOrig = nodeMap.get(el.member.startNodeId);
    const neOrig = nodeMap.get(el.member.endNodeId);
    const memberLen = Math.hypot(neOrig.x - nsOrig.x, neOrig.y - nsOrig.y);
    const EI = el.member.E * el.member.I * 0.01;
    const A_m2 = el.member.A * 1e-4;
    const I_m4 = el.member.I * 1e-8;
    const c_m = el.member.h / 2 * 1e-3;
    const subSampleCount = el.isTruss ? 4 : 8;
    const elSamples = [];
    let elMaxDeflMM = 0;
    let elMaxStress = 0;
    for (let k = 0; k <= subSampleCount; k++) {
      const xi = k / subSampleCount;
      const sLocal = xi * el.L;
      const sMember = el.rStart * memberLen + sLocal;
      const N_s = cleanZero(N0 - el.qAxial1 * sLocal - (el.qAxial2 - el.qAxial1) / (2 * el.L) * sLocal * sLocal, 1e-5);
      const Q_s = el.isTruss ? 0 : cleanZero(Q0 - el.qPerp1 * sLocal - (el.qPerp2 - el.qPerp1) / (2 * el.L) * sLocal * sLocal, 1e-5);
      const M_s = el.isTruss ? 0 : cleanZero(
        M0 + Q0 * sLocal - 0.5 * el.qPerp1 * sLocal * sLocal - (el.qPerp2 - el.qPerp1) / (6 * el.L) * sLocal * sLocal * sLocal,
        1e-5
      );
      const uAx = (1 - xi) * uElemLocal[0] + xi * uElemLocal[3];
      let vTrans = (1 - xi) * uElemLocal[1] + xi * uElemLocal[4];
      if (!el.isTruss) {
        const H1 = 1 - 3 * xi * xi + 2 * xi * xi * xi;
        const H2 = el.L * xi * (1 - xi) * (1 - xi);
        const H3 = 3 * xi * xi - 2 * xi * xi * xi;
        const H4 = el.L * xi * xi * (xi - 1);
        const M_clamped_0 = -el.L * el.L * (1 / 20 * el.qPerp1 + 1 / 30 * el.qPerp2);
        const Q_clamped_0 = el.L * (7 / 20 * el.qPerp1 + 3 / 20 * el.qPerp2);
        const vPart = (0.5 * M_clamped_0 * sLocal * sLocal + 1 / 6 * Q_clamped_0 * Math.pow(sLocal, 3) - 1 / 24 * el.qPerp1 * Math.pow(sLocal, 4) - (el.qPerp2 - el.qPerp1) / (120 * el.L) * Math.pow(sLocal, 5)) / EI;
        vTrans = H1 * uElemLocal[1] + H2 * uElemLocal[2] + H3 * uElemLocal[4] + H4 * uElemLocal[5] + vPart;
      }
      const dxGlob = uAx * el.cos - vTrans * el.sin;
      const dyGlob = uAx * el.sin + vTrans * el.cos;
      const sigmaAxial = Math.abs(N_s) / A_m2 / 1e3;
      const sigmaBend = el.isTruss ? 0 : Math.abs(M_s) * c_m / I_m4 / 1e3;
      const stressMPa = sigmaAxial + sigmaBend;
      const deflMM = Math.hypot(dxGlob, dyGlob) * 1e3;
      elMaxDeflMM = Math.max(elMaxDeflMM, deflMM);
      elMaxStress = Math.max(elMaxStress, stressMPa);
      maxN = Math.max(maxN, N_s);
      minN = Math.min(minN, N_s);
      maxQ = Math.max(maxQ, Q_s);
      minQ = Math.min(minQ, Q_s);
      maxM = Math.max(maxM, M_s);
      minM = Math.min(minM, M_s);
      maxDeflectionMM = Math.max(maxDeflectionMM, deflMM);
      maxStressMPa = Math.max(maxStressMPa, stressMPa);
      elSamples.push({
        s: sMember,
        x: el.x1 + xi * (el.x2 - el.x1),
        y: el.y1 + xi * (el.y2 - el.y1),
        dx: dxGlob,
        dy: dyGlob,
        N: N_s,
        Q: Q_s,
        M: M_s,
        deflection: vTrans,
        stressMPa
      });
    }
    memberSamplesMap.get(el.memberId).push(...elSamples);
    const EA = el.member.E * el.member.A * 100;
    femElements.push({
      id: el.id,
      elementNumber: el.elementNumber,
      label: el.label,
      memberId: el.memberId,
      startNodeId: internalNodes[el.startIdx].id,
      endNodeId: internalNodes[el.endIdx].id,
      x1: el.x1,
      y1: el.y1,
      x2: el.x2,
      y2: el.y2,
      length: el.L,
      angleRad: el.angleRad,
      kAxial: EA / el.L,
      kBending: el.isTruss ? 0 : 12 * EI / Math.pow(el.L, 3),
      axialStart: N0,
      axialEnd: N1,
      shearStart: Q0,
      shearEnd: Q1,
      momentStart: M0,
      momentEnd: M1,
      maxDeflectionMM: elMaxDeflMM,
      maxStressMPa: elMaxStress
    });
  }
  const femNodes = internalNodes.map((n, i) => ({
    id: n.id,
    label: n.label,
    x: n.x,
    y: n.y,
    isOriginalNode: n.isOriginal,
    support: n.support,
    dofLabels: n.rotationalRestrainedOnly ? ["ux", "uy"] : ["ux", "uy", "rz"],
    dx: cleanZero(uGlobal[i * 3], 1e-10),
    dy: cleanZero(uGlobal[i * 3 + 1], 1e-10),
    rz: cleanZero(uGlobal[i * 3 + 2], 1e-10),
    reaction: reactions.find((r) => r.nodeId === n.id)
  }));
  const memberDiagrams = model.members.map((m) => {
    const ns = nodeMap.get(m.startNodeId);
    const ne = nodeMap.get(m.endNodeId);
    return {
      memberId: m.id,
      label: m.label,
      memberType: m.memberType,
      length: Math.hypot(ne.x - ns.x, ne.y - ns.y),
      x1: ns.x,
      y1: ns.y,
      x2: ne.x,
      y2: ne.y,
      samples: memberSamplesMap.get(m.id) || []
    };
  });
  const criticalPoints = [];
  for (const md of memberDiagrams) {
    if (md.samples.length === 0) continue;
    const first = md.samples[0];
    const last = md.samples[md.samples.length - 1];
    let maxAbsM = md.samples[0];
    for (const smp of md.samples) {
      if (Math.abs(smp.M) > Math.abs(maxAbsM.M)) {
        maxAbsM = smp;
      }
    }
    criticalPoints.push({
      label: `${md.label} (Awal)`,
      memberId: md.memberId,
      memberLabel: md.label,
      s: first.s,
      x: first.x,
      y: first.y,
      N: first.N,
      Q: first.Q,
      M: first.M,
      deflectionMM: Math.hypot(first.dx, first.dy) * 1e3,
      stressMPa: first.stressMPa
    });
    if (Math.abs(maxAbsM.s - first.s) > 0.05 && Math.abs(maxAbsM.s - last.s) > 0.05) {
      criticalPoints.push({
        label: `${md.label} (M Ekstrem)`,
        memberId: md.memberId,
        memberLabel: md.label,
        s: maxAbsM.s,
        x: maxAbsM.x,
        y: maxAbsM.y,
        N: maxAbsM.N,
        Q: maxAbsM.Q,
        M: maxAbsM.M,
        deflectionMM: Math.hypot(maxAbsM.dx, maxAbsM.dy) * 1e3,
        stressMPa: maxAbsM.stressMPa
      });
    }
    criticalPoints.push({
      label: `${md.label} (Akhir)`,
      memberId: md.memberId,
      memberLabel: md.label,
      s: last.s,
      x: last.x,
      y: last.y,
      N: last.N,
      Q: last.Q,
      M: last.M,
      deflectionMM: Math.hypot(last.dx, last.dy) * 1e3,
      stressMPa: last.stressMPa
    });
  }
  const extrema = {
    maxN: cleanZero(maxN === -Infinity ? 0 : maxN, 1e-5),
    minN: cleanZero(minN === Infinity ? 0 : minN, 1e-5),
    maxQ: cleanZero(maxQ === -Infinity ? 0 : maxQ, 1e-5),
    minQ: cleanZero(minQ === Infinity ? 0 : minQ, 1e-5),
    maxM: cleanZero(maxM === -Infinity ? 0 : maxM, 1e-5),
    minM: cleanZero(minM === Infinity ? 0 : minM, 1e-5),
    maxDeflectionMM: cleanZero(maxDeflectionMM, 1e-6),
    maxStressMPa: cleanZero(maxStressMPa, 1e-5)
  };
  const baseResult = {
    valid: !isSingularMechanism,
    error: isSingularMechanism ? `Struktur tidak stabil secara kinematis (matriks kekakuan singular). ${instability?.reasons[0] || "Periksa jumlah dan posisi tumpuan (minimal 3 reaksi tak sejajar/tak konkuren)."}` : void 0,
    warnings,
    instability,
    determinacy: isSingularMechanism ? {
      ...determinacy,
      classification: "Tidak Stabil"
    } : determinacy,
    equilibriumCheck: {
      sumFx: cleanZero(sumFx, 1e-5),
      sumFy: cleanZero(sumFy, 1e-5),
      sumM: cleanZero(sumM, 1e-5),
      balanced: isSingularMechanism ? false : balanced,
      tolerance: eqTol
    },
    reactions,
    femNodes,
    femElements,
    memberDiagrams,
    criticalPoints,
    extrema,
    summary: {
      maxN: extrema.maxN,
      minN: extrema.minN,
      maxQ: extrema.maxQ,
      minQ: extrema.minQ,
      maxM: extrema.maxM,
      minM: extrema.minM,
      maxDeflectionMM: extrema.maxDeflectionMM,
      maxStressMPa: extrema.maxStressMPa,
      equilibriumBalanced: isSingularMechanism ? false : balanced,
      classification: isSingularMechanism ? "Tidak Stabil" : determinacy.classification,
      methodUsed: isSingularMechanism ? `${determinacy.methodUsed} + Stabilisasi Mekanisme Diagnostik` : determinacy.methodUsed
    }
  };
  const steps = generateSolutionSteps(model, baseResult);
  return {
    ...baseResult,
    steps
  };
}

// src/utils/wireframePng.ts
import { deflateSync } from "node:zlib";
var FONT_3X5 = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "-": ["000", "000", "111", "000", "000"],
  "+": ["000", "010", "111", "010", "000"],
  ".": ["000", "000", "000", "000", "010"],
  ":": ["000", "010", "000", "010", "000"],
  "/": ["001", "001", "010", "100", "100"],
  "\\": ["100", "100", "010", "001", "001"],
  "=": ["000", "111", "000", "111", "000"],
  " ": ["000", "000", "000", "000", "000"],
  "k": ["100", "101", "110", "101", "101"],
  "m": ["000", "111", "111", "101", "101"],
  "n": ["000", "110", "101", "101", "101"],
  "A": ["010", "101", "111", "101", "101"],
  "B": ["110", "101", "110", "101", "110"],
  "C": ["011", "100", "100", "100", "011"],
  "D": ["110", "101", "101", "101", "110"],
  "E": ["111", "100", "110", "100", "111"],
  "F": ["111", "100", "110", "100", "100"],
  "G": ["011", "100", "101", "101", "011"],
  "H": ["101", "101", "111", "101", "101"],
  "I": ["111", "010", "010", "010", "111"],
  "J": ["001", "001", "001", "101", "010"],
  "K": ["101", "101", "110", "101", "101"],
  "L": ["100", "100", "100", "100", "111"],
  "M": ["101", "111", "111", "101", "101"],
  "N": ["101", "111", "111", "111", "101"],
  "O": ["010", "101", "101", "101", "010"],
  "P": ["110", "101", "110", "100", "100"],
  "Q": ["010", "101", "101", "011", "001"],
  "R": ["110", "101", "110", "101", "101"],
  "S": ["011", "100", "010", "001", "110"],
  "T": ["111", "010", "010", "010", "010"],
  "U": ["101", "101", "101", "101", "111"],
  "V": ["101", "101", "101", "101", "010"],
  "W": ["101", "101", "111", "111", "101"],
  "X": ["101", "101", "010", "101", "101"],
  "Y": ["101", "101", "010", "010", "010"],
  "Z": ["111", "001", "010", "100", "111"]
};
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
function crc32(buf) {
  let c = 4294967295;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  }
  return (c ^ 4294967295) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}
function renderWireframePngBase64(nodes, members, loads = [], width = 680, height = 680) {
  const raw = Buffer.alloc(height * (1 + width * 3), 255);
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0;
  }
  const setPixel = (x, y, r, g, b) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const offset = iy * (1 + width * 3) + 1 + ix * 3;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
  };
  const drawThickPixel = (x, y, radius, r, g, b) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius + 0.3) {
          setPixel(x + dx, y + dy, r, g, b);
        }
      }
    }
  };
  const drawLine = (x0, y0, x1, y1, radius, r, g, b) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      drawThickPixel(x0 + dx * t, y0 + dy * t, radius, r, g, b);
    }
  };
  const drawText = (text, x, y, scalePx, r, g, b) => {
    let cursorX = Math.round(x);
    for (const ch of text) {
      const glyph = FONT_3X5[ch] ?? FONT_3X5[ch.toUpperCase()];
      if (!glyph) {
        cursorX += scalePx * 3;
        continue;
      }
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          if (glyph[row][col] === "1") {
            for (let sy = 0; sy < scalePx; sy++) {
              for (let sx = 0; sx < scalePx; sx++) {
                setPixel(cursorX + col * scalePx + sx, y + row * scalePx + sy, r, g, b);
              }
            }
          }
        }
      }
      cursorX += scalePx * 4;
    }
  };
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 6;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 4;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const pad = 88;
  const drawW = width - pad * 2;
  const drawH = height - pad * 2;
  const scale = Math.min(drawW / spanX, drawH / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const toX = (x) => width / 2 + (x - midX) * scale;
  const toY = (y) => height / 2 - (y - midY) * scale;
  drawLine(24, 22, 48, 22, 2, 37, 99, 235);
  drawText("= \\", 54, 17, 2, 37, 99, 235);
  drawLine(120, 22, 144, 22, 2, 234, 88, 12);
  drawText("= /", 150, 17, 2, 234, 88, 12);
  const degreeMap = /* @__PURE__ */ new Map();
  for (const n of nodes) degreeMap.set(n.id, 0);
  for (const m of members) {
    degreeMap.set(m.startNodeId, (degreeMap.get(m.startNodeId) ?? 0) + 1);
    degreeMap.set(m.endNodeId, (degreeMap.get(m.endNodeId) ?? 0) + 1);
  }
  const isolatedNodesCount = nodes.filter((n) => (degreeMap.get(n.id) ?? 0) === 0).length;
  if (isolatedNodesCount > 0) {
    drawText(`MISSING BARS: ${isolatedNodesCount}`, 260, 17, 2, 220, 38, 38);
  }
  const step = Math.max(spanX, spanY) > 12 ? 2 : 1;
  for (let gx = Math.floor(minX); gx <= Math.ceil(maxX); gx += step) {
    const sx = toX(gx);
    drawLine(sx, pad - 14, sx, height - pad + 14, 0, 226, 232, 240);
    drawText(String(gx), sx - 4, height - pad + 20, 2, 100, 116, 139);
  }
  for (let gy = Math.floor(minY); gy <= Math.ceil(maxY); gy += step) {
    const sy = toY(gy);
    drawLine(pad - 14, sy, width - pad + 14, sy, 0, 226, 232, 240);
    drawText(String(gy), pad - 34, sy - 5, 2, 100, 116, 139);
  }
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  for (const m of members) {
    const n1 = nodeMap.get(m.startNodeId);
    const n2 = nodeMap.get(m.endNodeId);
    if (!n1 || !n2) continue;
    const dx = n2.x - n1.x;
    const dy = n2.y - n1.y;
    const isSlanted = Math.abs(dx) > 0.15 && Math.abs(dy) > 0.15;
    if (isSlanted) {
      const isBackslash = dx * dy < 0;
      const [r, g, b] = isBackslash ? [37, 99, 235] : [234, 88, 12];
      drawLine(toX(n1.x), toY(n1.y), toX(n2.x), toY(n2.y), 2, r, g, b);
    } else {
      drawLine(toX(n1.x), toY(n1.y), toX(n2.x), toY(n2.y), 1, 15, 23, 42);
    }
  }
  for (const n of nodes) {
    const sx = toX(n.x);
    const sy = toY(n.y);
    const isIsolated = (degreeMap.get(n.id) ?? 0) === 0;
    if (isIsolated) {
      for (let a = 0; a < 24; a++) {
        const ang1 = a / 24 * Math.PI * 2;
        const ang2 = (a + 1) / 24 * Math.PI * 2;
        drawLine(
          sx + Math.cos(ang1) * 10,
          sy + Math.sin(ang1) * 10,
          sx + Math.cos(ang2) * 10,
          sy + Math.sin(ang2) * 10,
          1,
          220,
          38,
          38
        );
      }
    }
    drawThickPixel(sx, sy, 4, 255, 255, 255);
    drawThickPixel(sx, sy, 3, isIsolated ? 220 : 15, isIsolated ? 38 : 23, isIsolated ? 38 : 42);
    const shortLbl = n.label.slice(0, 3);
    drawText(shortLbl, sx - 16, sy - 14, 1, isIsolated ? 220 : 71, isIsolated ? 38 : 85, isIsolated ? 38 : 105);
    if (n.support === "pin") {
      drawLine(sx, sy, sx - 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx - 12, sy + 18, sx + 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx + 12, sy + 18, sx, sy, 1, 5, 150, 105);
    } else if (n.support === "roller") {
      for (let a = 0; a < 36; a++) {
        const ang1 = a / 36 * Math.PI * 2;
        const ang2 = (a + 1) / 36 * Math.PI * 2;
        drawLine(
          sx + Math.cos(ang1) * 9,
          sy + 10 + Math.sin(ang1) * 9,
          sx + Math.cos(ang2) * 9,
          sy + 10 + Math.sin(ang2) * 9,
          1,
          2,
          132,
          199
        );
      }
      drawLine(sx - 13, sy + 21, sx + 13, sy + 21, 1, 2, 132, 199);
    } else if (n.support === "roller_x") {
      for (let a = 0; a < 36; a++) {
        const ang1 = a / 36 * Math.PI * 2;
        const ang2 = (a + 1) / 36 * Math.PI * 2;
        drawLine(
          sx + 10 + Math.cos(ang1) * 9,
          sy + Math.sin(ang1) * 9,
          sx + 10 + Math.cos(ang2) * 9,
          sy + Math.sin(ang2) * 9,
          1,
          2,
          132,
          199
        );
      }
      drawLine(sx + 21, sy - 13, sx + 21, sy + 13, 1, 2, 132, 199);
    } else if (n.support === "fixed") {
      drawLine(sx - 4, sy - 14, sx - 4, sy + 14, 2, 100, 116, 139);
    }
  }
  for (const l of loads) {
    if (l.kind === "distributed" && l.x2 !== void 0 && l.y2 !== void 0) {
      const sx1 = toX(l.x);
      const sy1 = toY(l.y);
      const sx2 = toX(l.x2);
      const sy2 = toY(l.y2);
      const baseDx = l.dirX ?? 0;
      const baseDy = l.dirY ?? -1;
      const uLen = Math.hypot(baseDx, baseDy) || 1;
      const sux = baseDx / uLen;
      const suy = -baseDy / uLen;
      const perpX = -suy;
      const perpY = sux;
      const q1 = l.mag ?? 0;
      const q2 = l.mag2 ?? q1;
      const maxAbs = Math.max(Math.abs(q1), Math.abs(q2), 1);
      const maxH = 26;
      const h1 = Math.abs(q1) > 1e-4 ? Math.max(8, Math.abs(q1) / maxAbs * maxH) : 0;
      const h2 = Math.abs(q2) > 1e-4 ? Math.max(8, Math.abs(q2) / maxAbs * maxH) : 0;
      const sgn1 = q1 < 0 ? -1 : 1;
      const sgn2 = q2 < 0 ? -1 : 1;
      const topX1 = sx1 - sux * sgn1 * h1;
      const topY1 = sy1 - suy * sgn1 * h1;
      const topX2 = sx2 - sux * sgn2 * h2;
      const topY2 = sy2 - suy * sgn2 * h2;
      drawLine(topX1, topY1, topX2, topY2, 1, 217, 119, 6);
      drawLine(sx1, sy1, topX1, topY1, 1, 217, 119, 6);
      drawLine(sx2, sy2, topX2, topY2, 1, 217, 119, 6);
      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        const qt = q1 + (q2 - q1) * t;
        if (Math.abs(qt) <= 1e-4) continue;
        const sgn = qt < 0 ? -1 : 1;
        const ht = Math.max(8, Math.abs(qt) / maxAbs * maxH);
        const ax = sx1 + (sx2 - sx1) * t;
        const ay = sy1 + (sy2 - sy1) * t;
        const dx = sux * sgn;
        const dy = suy * sgn;
        const tailX = ax - dx * ht;
        const tailY = ay - dy * ht;
        const tipX = ax - dx * 2;
        const tipY = ay - dy * 2;
        drawLine(tailX, tailY, tipX, tipY, 1, 217, 119, 6);
        drawLine(tipX, tipY, tipX - dx * 6 + perpX * 3, tipY - dy * 6 + perpY * 3, 1, 217, 119, 6);
        drawLine(tipX, tipY, tipX - dx * 6 - perpX * 3, tipY - dy * 6 - perpY * 3, 1, 217, 119, 6);
      }
      const midTopX = (topX1 + topX2) / 2 - sux * 16 - 14;
      const midTopY = (topY1 + topY2) / 2 - suy * 14 - 4;
      const qLabel = Math.abs(q1 - q2) < 0.05 ? `Q=${Math.abs(q1).toFixed(0)}` : `Q=${Math.abs(q1).toFixed(0)}/${Math.abs(q2).toFixed(0)}`;
      drawText(qLabel, midTopX, midTopY, 2, 180, 83, 9);
      continue;
    }
    if (l.kind === "moment" && l.mag && Math.abs(l.mag) > 1e-3) {
      const mx = toX(l.x);
      const my = toY(l.y);
      const radius = 18;
      const isCw = l.mag < 0;
      const startA = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
      const endA = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
      const segs = 28;
      let prevX = mx + Math.cos(startA) * radius;
      let prevY = my + Math.sin(startA) * radius;
      for (let s = 1; s <= segs; s++) {
        const a = startA + (endA - startA) * s / segs;
        const nx = mx + Math.cos(a) * radius;
        const ny = my + Math.sin(a) * radius;
        drawLine(prevX, prevY, nx, ny, 1, 124, 58, 237);
        prevX = nx;
        prevY = ny;
      }
      const tangAngle = isCw ? endA + Math.PI / 2 : endA - Math.PI / 2;
      drawLine(
        prevX,
        prevY,
        prevX - Math.cos(tangAngle - 0.5) * 8,
        prevY - Math.sin(tangAngle - 0.5) * 8,
        1,
        124,
        58,
        237
      );
      drawLine(
        prevX,
        prevY,
        prevX - Math.cos(tangAngle + 0.5) * 8,
        prevY - Math.sin(tangAngle + 0.5) * 8,
        1,
        124,
        58,
        237
      );
      drawText(`M=${l.mag.toFixed(0)}`, mx + 22, my - 6, 2, 109, 40, 217);
      continue;
    }
    const sx = toX(l.x);
    const sy = toY(l.y);
    const fx = l.fx ?? 0;
    const fy = l.fy ?? 0;
    const fMag = Math.hypot(fx, fy);
    if (fMag <= 1e-3) continue;
    if (l.kind === "point") {
      const ux = fx / fMag;
      const uy = -fy / fMag;
      const tipX = sx - ux * 5;
      const tipY = sy - uy * 5;
      const tailX = sx - ux * 42;
      const tailY = sy - uy * 42;
      drawLine(tailX, tailY, tipX, tipY, 1, 220, 38, 38);
      const px = -uy;
      const py = ux;
      drawLine(tipX, tipY, tipX - ux * 8 + px * 5, tipY - uy * 8 + py * 5, 1, 220, 38, 38);
      drawLine(tipX, tipY, tipX - ux * 8 - px * 5, tipY - uy * 8 - py * 5, 1, 220, 38, 38);
      drawText(fMag.toFixed(0), tailX - ux * 14 - 8, tailY - uy * 12 - 5, 2, 220, 38, 38);
    } else {
      if (Math.abs(fx) > 1e-3) {
        const dir = fx > 0 ? 1 : -1;
        const tailX = sx - dir * 36;
        const tipX = sx - dir * 5;
        drawLine(tailX, sy, tipX, sy, 1, 220, 38, 38);
        drawLine(tipX, sy, tipX - dir * 8, sy - 5, 1, 220, 38, 38);
        drawLine(tipX, sy, tipX - dir * 8, sy + 5, 1, 220, 38, 38);
        drawText(Math.abs(fx).toFixed(0), dir > 0 ? tailX - 22 : tailX + 4, sy - 12, 2, 220, 38, 38);
      }
      if (Math.abs(fy) > 1e-3) {
        const isDown = fy < 0;
        const pullBelow = isDown && Boolean(l.placeBelow);
        const tailY = pullBelow ? sy + 5 : isDown ? sy - 38 : sy + 38;
        const tipY = pullBelow ? sy + 38 : isDown ? sy - 5 : sy + 5;
        const headDir = isDown ? -1 : 1;
        drawLine(sx, tailY, sx, tipY, 1, 220, 38, 38);
        drawLine(sx, tipY, sx - 5, tipY + headDir * 8, 1, 220, 38, 38);
        drawLine(sx, tipY, sx + 5, tipY + headDir * 8, 1, 220, 38, 38);
        drawText(
          Math.abs(fy).toFixed(0),
          sx - 10,
          pullBelow ? tipY + 6 : isDown ? tailY - 14 : tailY + 6,
          2,
          220,
          38,
          38
        );
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = deflateSync(raw, { level: 6 });
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    pngSig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
  return png.toString("base64");
}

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
        process.env.VERCEL ? params.model === PRIMARY_MODEL ? 1e4 : 2e4 : params.model === PRIMARY_MODEL ? 12e3 : 24e3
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
var RECOGNIZE_CACHE_MAX = 32;
var RECOGNIZE_CACHE_TTL_MS = 20 * 6e4;
var recognizeCache = /* @__PURE__ */ new Map();
var inFlightRecognize = /* @__PURE__ */ new Map();
function getCachedRecognize(cacheKey) {
  const entry = recognizeCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > RECOGNIZE_CACHE_TTL_MS) {
    recognizeCache.delete(cacheKey);
    return null;
  }
  recognizeCache.delete(cacheKey);
  recognizeCache.set(cacheKey, entry);
  return entry.payload;
}
function setCachedRecognize(cacheKey, payload) {
  if (recognizeCache.size >= RECOGNIZE_CACHE_MAX) {
    const oldestKey = recognizeCache.keys().next().value;
    if (oldestKey) recognizeCache.delete(oldestKey);
  }
  recognizeCache.set(cacheKey, { timestamp: Date.now(), payload });
}
async function handleAiRecognize(req, res) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }
  if (req.method && req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  const reqStartMs = Date.now();
  const isVercelServerless = Boolean(process.env.VERCEL);
  try {
    const { imageBase64, mimeType, problemText, bypassCache } = await readJsonBody(req);
    if (!imageBase64 && (!problemText || !problemText.trim())) {
      sendJson(res, 400, { error: "Unggah gambar/PDF soal atau isi deskripsi soal terlebih dahulu." });
      return;
    }
    const cleanedBase64 = imageBase64 && mimeType ? imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64 : "";
    const cacheKey = createHash("sha256").update(`${mimeType || ""}|${problemText || ""}|${cleanedBase64}`).digest("hex");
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
    const parts = [];
    if (cleanedBase64 && mimeType) {
      parts.push({
        inlineData: {
          mimeType,
          data: cleanedBase64
        }
      });
    }
    const hasImage = Boolean(cleanedBase64 && mimeType);
    const instruction = `You are a Senior Structural Engineer and Computational Mechanics OCR Specialist.
Analyze the provided structural engineering problem (${hasImage ? "image/PDF uploaded by user" : "text description"}) and extract the exact digital structural model AUTOMATICALLY.
CRITICAL RULES:
1. NEVER invent or fabricate dimensions, loads, or supports that are not clearly visible or stated.
2. If the image is blurry, unreadable, or missing key numerical values (such as span length L or load magnitude P/q), set "isReadable" to false (or set "clarificationNeeded" explaining exactly which numbers are missing or ambiguous) while extracting whatever IS readable.
3. AUTOMATIC PROBLEM DESCRIPTION ("extractedProblemText"):
   - Write a complete, natural, fluent Indonesian civil engineering problem statement describing EVERYTHING visible in the photo/problem: structure type, node labels (A, B, C, ...), member lengths/coordinates in meters, support type at every support node (sendi/pin, rol/roller, jepit/fixed), and every load (terpusat P in kN, merata/segitiga/trapesium q in kN/m, momen M in kNm, gaya simpul Fx/Fy) along with its exact position/span.
4. AUTOMATIC CLASSIFICATION: You MUST automatically determine both "title" and "structureType" directly from the problem \u2014 the user does NOT select them manually.
   - "title": Write a concise, informative Indonesian engineering title summarizing the structure, supports, span, and loads.
   - "structureType": Choose strictly ONE of: "beam", "cantilever", "overhang", "continuous_beam", "frame", "truss".
5. DIMENSION NOTATION "N@Lm" (CRITICAL!):
   - Engineering drawings often write repeated bay spacing as "2@2m", "3@2m", "7@2m" meaning COUNT \xD7 SPACING (2\xD72m = 4m, 3\xD72m = 6m, 7\xD72m = 14m).
   - Due to font scaling/anti-aliasing, "@" frequently looks like "0" (e.g., "202 m" = 2@2m = 4 m total; "302 m" = 3@2m = 6 m total; "702 m" = 7@2m = 14 m total).
   - ALWAYS cross-check vertical heights against horizontal widths (e.g. 4m, 3m, 2m, 1m). A truss 8m wide NEVER has 202m, 302m, or 702m height! Convert all bay stacks into exact meter coordinates starting from y=0 at the bottom supports.
   - Trace vertical extension lines of bottom horizontal dimension chains strictly left-to-right, distinguishing column faces from centered support axes (e.g., if a dimension line ends on a support's centerline beneath a symmetric V-leg, center that upper tower \xB1half-width symmetrically around that support's X coordinate: e.g. 4m + 3m = 7m support centerline with 1m half-width -> chords at x=6 and x=8) so X-coordinates match the drawing's exact geometry.
6. UNIQUE NODE IDS, SUPPORT ELEVATIONS & COMPLETE JOINT COVERAGE:
   - Extract EVERY SINGLE geometric joint in the ENTIRE drawing (all supports, every intermediate floor/bay joint, all top chord joints, across ALL towers/bays \u2014 left, middle, and right).
   - UNLABELED INTERSECTION NODES (CRITICAL FOR MULTI-STORY TRUSSES!): Do NOT extract ONLY joints that have printed letters (e.g. P, Q, R)! Where a horizontal floor bar meets an unlabeled vertical chord column inside a tower (for example the left vertical chord below "O" or right corners opposite A, B, C, D), you MUST STILL create a distinct node for that intersection so EVERY bay has all 4 corner nodes!
   - UNEQUAL COLUMN & SUPPORT ELEVATIONS (CRITICAL!): NEVER assume all supports lie on y=0! Always derive EVERY joint's Y-coordinate from the vertical dimension chains and dashed horizontal extension lines! For example, if the left rafter AB rises 8 m from pin A(0,0) to beam level B..E at y=8, and right column EF has vertical dimension "4 m" dropping from E(16,8) to roller F, then F MUST be at y = 8 - 4 = 4 (F=(16,4)), NEVER (16,0)! Verify EVERY support's elevation carefully.
   - Every distinct geometric joint MUST have a STRICTLY UNIQUE "id" (e.g., "nA", "nB", "nSup1", "nSup2", "nR1", "nR2" or "n1", "n2", ...) and a SHORT distinct "label" (1\u20134 chars \u2014 NEVER reuse "S1"/"S2" at supports if S/T/U appear on upper floors; use "Sup1"/"Sup2"/"Sup3" or printed letters!).
   - If two separate joints share the same printed letter (e.g. "T" or "U"), NEVER reuse the same "id"! Give distinct IDs ("nT1", "nT2") and distinct labels ("T1", "T2").
   - Convert all coordinates to meters (m) from the lowest-left datum (0,0), and all loads to kN or kN/m.
7. COMPLETE MEMBER CONNECTIVITY & CANONICAL ORIENTATION (DO NOT STOP EARLY!):
   - CRITICAL WARNING: Exam/textbook text often asks to solve a small subset of bars (e.g. "Hitung gaya dalam pada batang WA, AX, XE, AE, EB, EF dan AB"). NEVER output only those 5\u20137 asked bars! You MUST output EVERY SINGLE physical bar/line segment drawn in the ENTIRE structural diagram (every vertical chord, inclined outer chord, horizontal level beam, horizontal inter-tower tie link, and every diagonal brace \u2014 often 30\u201358+ bars in a compound truss)!
   - CANONICAL ORIENTATION: For beams, overhangs, and inclined members, ALWAYS orient startNodeId -> endNodeId left-to-right (startNode.x < endNode.x), and for vertical columns orient bottom-to-top (startNode.y < endNode.y), so "positionRatio" (0..1) and "startRatio..endRatio" (0..1) ALWAYS run left-to-right or bottom-to-top cleanly!
   - CHECK EVERY SINGLE RECTANGULAR/TRAPEZOIDAL BAY IN TRUSSES: In a multi-story truss tower (e.g. 6 stacked bays from y=2 to y=14, plus 5 stacked bays on the left tower), inspect EACH bay carefully bottom-to-top and include ALL horizontal tie bars bridging between towers AND the diagonal bracing visible inside EACH bay! Look closely for BOTH single-diagonal bays ("/" OR "\\") AND X-braced bays where TWO crossing diagonals ("/" AND "\\") visibly intersect inside the same bay!
   - ZERO nodes may be left disconnected (degree = 0)! Verify every single node in "nodes" is connected in "members".
   - Ensure every member's startNodeId/endNodeId references an exact valid node "id" from "nodes" and startNodeId !== endNodeId. Omit optional E/A/I/h fields on members unless non-standard properties are printed in the problem (server supplies steel defaults).
8. SUPPORT DETECTION RULES (VERY IMPORTANT):
   - Support types allowed: "none", "pin", "roller", "roller_x", "fixed".
   - Carefully distinguish PIN ("pin" = sendi, triangle resting directly on hatched ground line without rollers/gap, resists BOTH Fx and Fy) vs ROLLER ("roller" = rol, circle resting above hatched ground or triangle sitting on circles/wheels, resists Fy only). Note: Multiple supports can be triangles resting directly on hatched ground (e.g. BOTH left and middle supports = "pin", right support = "roller").
   - If horizontal loads (fx != 0) act on the structure, double-check every support symbol carefully so pin/fixed supports are accurately labeled.
9. COMPLETE LOAD EXTRACTION \u2014 CONCENTRATED FORCES, MOMENTS & DISTRIBUTED LOADS (CRITICAL!):
   - Scan EVERY SINGLE part of the drawing for external loads:
     a) JOINT CONCENTRATED LOADS -> "nodalLoads":
        - STRICT JOINT-ALIGNMENT RULE: Any arrow pointing directly ONTO a labeled joint (e.g. C or D) OR aligned directly with a span-divider dimension extension line (e.g. at the 5 m | 3 m or 3 m | 2 m divider line!) MUST go in "nodalLoads" at that exact node ID \u2014 NEVER place a joint-aligned arrow as a mid-span "pointLoads" at positionRatio=0.5!
        - Check ABOVE beams/top chords (e.g. 50 kN \u2193 pointing at C -> fx=0, fy=-50), BELOW beams/bottom chords (e.g. 50 kN \u2191 pushing upward at D -> fx=0, fy=+50; 25 kN \u2193 dangling below F -> fx=0, fy=-25), and LEFT/RIGHT of joints (e.g. +10 kN \u2192 -> fx=+10).
        - If a concentrated moment arc acts directly ON a joint, set "mz" (negative for clockwise, positive for counter-clockwise).
     b) INTERMEDIATE MEMBER POINT LOADS -> "pointLoads":
        - Use "pointLoads" ONLY when an arrow clearly hits STRICTLY BETWEEN two nodes along a member's span/height (0 < positionRatio < 1, e.g. 30 kN \u2192 at mid-height of column AB -> positionRatio: 0.5, direction: "right", angleDeg: 0).
        - "positionRatio": 0.0 (startNode) to 1.0 (endNode) measured STRICTLY along startNode -> endNode (left-to-right for beams/inclined, bottom-to-top for columns).
        - ALWAYS extract a POSITIVE "magnitude" (> 0) AND BOTH explicit "direction" AND "angleDeg" matching the arrow head direction in the drawing:
          * "right" (angleDeg: 0): horizontal arrow pointing RIGHT (\u2192)
          * "down" (angleDeg: 90): vertical arrow pointing DOWN (\u2193)
          * "left" (angleDeg: 180): horizontal arrow pointing LEFT (\u2190)
          * "up" (angleDeg: -90): vertical arrow pointing UP (\u2191) (NEVER confuse \u2191 with \u2193!)
          * "angled": inclined/oblique arrow where cos(angleDeg) is X direction and -sin(angleDeg) is Y direction.
     c) CONCENTRATED MOMENTS ON MEMBERS -> "momentLoads":
        - Look carefully for ANY curved circular/C-shaped arrow labeled in kN\xB7m or kNm on vertical columns, beams, or overhangs (e.g. "60 kN\xB7m" clockwise arc at mid-height of column DE)!
        - Extract EVERY curved moment arrow with "positionRatio" (0..1) and "magnitude": NEGATIVE (e.g. -60) for CLOCKWISE (\u21BB / searah jarum jam), POSITIVE (e.g. +60) for COUNTER-CLOCKWISE (\u21BA / berlawanan jarum jam)!
     d) DISTRIBUTED LOADS -> "distributedLoads":
        - Uniform rectangular, triangular, or trapezoidal load arrow banks (e.g. q = 40 kN/m on cantilever W-A, or 10 kN/m \u2190 horizontal wind load on column E-F):
        - "startRatio".."endRatio" (0..1 from startNode to endNode), POSITIVE "startMag" & "endMag" in kN/m, AND explicit "direction":
          * "down": arrows point VERTICALLY DOWNWARD (\u2193) \u2014 use this for gravity loads on horizontal OR inclined beams/rafters (e.g. 20 kN/m \u2193 on sloped beam AB)!
          * "up": arrows point VERTICALLY UPWARD (\u2191)
          * "left": arrows point HORIZONTALLY LEFTWARD (\u2190) \u2014 e.g. 10 kN/m \u2190 pushing leftward on the right face of vertical column EF -> direction: "left", startMag: 10, endMag: 10!
          * "right": arrows point HORIZONTALLY RIGHTWARD (\u2192) \u2014 e.g. wind load pushing rightward on the left face of a vertical column -> direction: "right"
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
    const sanitizeRecognized = (rawParsed) => {
      const seenNodeIds = /* @__PURE__ */ new Set();
      const rawNodes = Array.isArray(rawParsed.nodes) ? rawParsed.nodes : [];
      const cleanNodes = [];
      const nodeAliasMap = /* @__PURE__ */ new Map();
      for (let idx = 0; idx < rawNodes.length; idx++) {
        const n = rawNodes[idx];
        const rawId = String(n.id || `n${idx + 1}`).trim() || `n${idx + 1}`;
        const nx = Number.isFinite(Number(n.x)) ? Number(n.x) : 0;
        const ny = Number.isFinite(Number(n.y)) ? Number(n.y) : 0;
        const nSupp = ["none", "pin", "roller", "roller_x", "fixed"].includes(String(n.support)) ? String(n.support) : "none";
        const coordDup = cleanNodes.find((existing) => Math.hypot(existing.x - nx, existing.y - ny) < 0.05);
        if (coordDup) {
          if (coordDup.support === "none" && nSupp !== "none") {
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
          support: nSupp
        });
      }
      const validNodeMap = new Map(cleanNodes.map((n) => [n.id, n]));
      const labelCounts = /* @__PURE__ */ new Map();
      for (const n of cleanNodes) {
        const l = n.label.trim().toLowerCase();
        labelCounts.set(l, (labelCounts.get(l) ?? 0) + 1);
      }
      const labelLookup = /* @__PURE__ */ new Map();
      for (const n of cleanNodes) {
        const lowerLabel = n.label.trim().toLowerCase();
        if ((labelCounts.get(lowerLabel) ?? 0) === 1 && !labelLookup.has(lowerLabel)) {
          labelLookup.set(lowerLabel, n.id);
        }
        const stripped = n.id.replace(/^n/i, "").toLowerCase();
        if (stripped && !labelLookup.has(stripped)) labelLookup.set(stripped, n.id);
      }
      const resolveNodeId = (ref) => {
        const trimmed = ref.trim();
        if (validNodeMap.has(trimmed)) return trimmed;
        if (nodeAliasMap.has(trimmed)) return nodeAliasMap.get(trimmed);
        const lower = trimmed.toLowerCase();
        if (labelLookup.has(lower)) return labelLookup.get(lower);
        const withPrefix = `n${trimmed}`;
        if (validNodeMap.has(withPrefix)) return withPrefix;
        if (nodeAliasMap.has(withPrefix)) return nodeAliasMap.get(withPrefix);
        return "";
      };
      const seenMemberIds = /* @__PURE__ */ new Set();
      const seenEdgePairs = /* @__PURE__ */ new Set();
      const flippedMemberIds = /* @__PURE__ */ new Set();
      const rawMembers = Array.isArray(rawParsed.members) ? rawParsed.members : [];
      const cleanMembers = rawMembers.map((m, idx) => {
        let id = String(m.id || `m${idx + 1}`).trim() || `m${idx + 1}`;
        if (seenMemberIds.has(id)) {
          let suffix = 2;
          while (seenMemberIds.has(`${id}_${suffix}`)) suffix += 1;
          id = `${id}_${suffix}`;
        }
        seenMemberIds.add(id);
        const sId = resolveNodeId(String(m.startNodeId || ""));
        const eId = resolveNodeId(String(m.endNodeId || ""));
        const n1 = validNodeMap.get(sId);
        const n2 = validNodeMap.get(eId);
        if (!n1 || !n2 || sId === eId) return null;
        if (Math.hypot(n2.x - n1.x, n2.y - n1.y) < 1e-5) return null;
        const pairKey = [sId, eId].sort().join("::");
        if (seenEdgePairs.has(pairKey)) return null;
        seenEdgePairs.add(pairKey);
        const dx = n2.x - n1.x;
        const dy = n2.y - n1.y;
        const needsCanonicalFlip = Math.abs(dx) > 0.05 && dx < 0 || Math.abs(dx) <= 0.05 && dy < 0;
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
        const defaultMemberType = rawParsed.structureType === "truss" ? "truss" : "beam";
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
          memberType: ["beam", "column", "truss"].includes(String(m.memberType)) ? String(m.memberType) : defaultMemberType
        };
      }).filter((m) => m !== null);
      const redundantParentSubMap = /* @__PURE__ */ new Map();
      const redundantParentIds = /* @__PURE__ */ new Set();
      for (const m of cleanMembers) {
        const a = validNodeMap.get(m.startNodeId);
        const b = validNodeMap.get(m.endNodeId);
        if (!a || !b) continue;
        const ux = b.x - a.x;
        const uy = b.y - a.y;
        const lenSq = ux * ux + uy * uy;
        const len = Math.sqrt(lenSq);
        if (len < 1e-4) continue;
        const collinearSegments = [];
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
      const dedupedMembers = redundantParentIds.size > 0 ? cleanMembers.filter((m) => !redundantParentIds.has(m.id)) : cleanMembers;
      const memberLookup = /* @__PURE__ */ new Map();
      const normKey = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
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
      const resolveMember = (ref) => {
        const trimmed = ref.trim();
        if (!trimmed) return void 0;
        return memberLookup.get(trimmed.toLowerCase()) || memberLookup.get(normKey(trimmed));
      };
      const promotedNodalLoads = [];
      const remapMemberLoadRatio = (memberId, posRatio) => {
        const subs = redundantParentSubMap.get(memberId);
        if (!subs || subs.length === 0) {
          return { targetMemberId: memberId, mappedRatio: posRatio };
        }
        const match = subs.find(
          (seg) => posRatio >= Math.min(seg.tStart, seg.tEnd) - 0.02 && posRatio <= Math.max(seg.tStart, seg.tEnd) + 0.02
        ) || subs[0];
        const span = match.tEnd - match.tStart;
        const localRatio = Math.abs(span) > 1e-4 ? (posRatio - match.tStart) / span : 0.5;
        return {
          targetMemberId: match.sub.id,
          mappedRatio: Math.max(0, Math.min(1, Number(localRatio.toFixed(6))))
        };
      };
      const lookupSet = new Map(dedupedMembers.map((m) => [m.id, m]));
      const remapResolvedMember = (resolved, rawRatio) => {
        if (!resolved) return null;
        if (!redundantParentIds.has(resolved.id)) {
          return { member: resolved, ratio: rawRatio };
        }
        const { targetMemberId, mappedRatio } = remapMemberLoadRatio(resolved.id, rawRatio);
        const subMember = lookupSet.get(targetMemberId);
        return subMember ? { member: subMember, ratio: mappedRatio } : null;
      };
      const cleanPointLoads = (Array.isArray(rawParsed.pointLoads) ? rawParsed.pointLoads : []).map((l, idx) => {
        const resolved = resolveMember(String(l.memberId || ""));
        const rawMag = Number(l.magnitude) || 0;
        if (!resolved || Math.abs(rawMag) <= 1e-4) return null;
        const rawDir = String(l.direction || "").toLowerCase();
        const dirEnum = ["down", "up", "left", "right", "angled"].includes(rawDir) ? rawDir : void 0;
        const dirAngle = angleDegFromDirection(dirEnum);
        let angleDeg = dirAngle !== null ? dirAngle : Number(l.angleDeg ?? 90);
        let mag = rawMag;
        let finalDir = dirEnum;
        if (mag < 0) {
          mag = Math.abs(mag);
          angleDeg = (angleDeg + 180 + 540) % 360 - 180;
          if (dirEnum === "down") finalDir = "up";
          else if (dirEnum === "up") finalDir = "down";
          else if (dirEnum === "left") finalDir = "right";
          else if (dirEnum === "right") finalDir = "left";
        }
        const rawPosRatio = Number(l.positionRatio);
        let posRatio = Math.max(0, Math.min(1, Number.isFinite(rawPosRatio) ? rawPosRatio : 0.5));
        if (flippedMemberIds.has(resolved.id)) {
          posRatio = Number((1 - posRatio).toFixed(6));
        }
        const remapped = remapResolvedMember(resolved, posRatio);
        const finalMember = remapped ? remapped.member : resolved;
        posRatio = remapped ? remapped.ratio : posRatio;
        if (posRatio <= 0.015 || posRatio >= 0.985) {
          const targetNodeId = posRatio <= 0.015 ? finalMember.startNodeId : finalMember.endNodeId;
          const { fx, fy } = resolvePointLoadVector(mag, angleDeg);
          promotedNodalLoads.push({
            id: String(l.id || `nl_pt_${idx + 1}`),
            nodeId: targetNodeId,
            fx: Number(fx.toFixed(4)),
            fy: Number(fy.toFixed(4)),
            mz: 0,
            label: l.label ? String(l.label) : void 0
          });
          return null;
        }
        return {
          ...l,
          memberId: finalMember.id,
          positionRatio: posRatio,
          magnitude: mag,
          angleDeg,
          direction: finalDir
        };
      }).filter((l) => l !== null);
      const cleanDistLoads = (Array.isArray(rawParsed.distributedLoads) ? rawParsed.distributedLoads : []).map((l) => {
        const resolved = resolveMember(String(l.memberId || ""));
        let sMag = Number(l.startMag) || 0;
        let eMag = Number(l.endMag ?? l.startMag) || 0;
        if (!resolved || Math.abs(sMag) <= 1e-4 && Math.abs(eMag) <= 1e-4) return null;
        const rawDir = String(l.direction || "down").toLowerCase();
        let direction = [
          "down",
          "up",
          "left",
          "right",
          "local_perp"
        ].includes(rawDir) ? rawDir : "down";
        if (sMag <= 0 && eMag <= 0 && (sMag < 0 || eMag < 0)) {
          sMag = Math.abs(sMag);
          eMag = Math.abs(eMag);
          if (direction === "down") direction = "up";
          else if (direction === "up") direction = "down";
          else if (direction === "left") direction = "right";
          else if (direction === "right") direction = "left";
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
          direction
        };
      }).filter((l) => l !== null);
      const cleanMomentLoads = (Array.isArray(rawParsed.momentLoads) ? rawParsed.momentLoads : []).map((l) => {
        const resolved = resolveMember(String(l.memberId || ""));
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
      }).filter((l) => l !== null);
      const remappedDistLoads = [];
      for (const dl of cleanDistLoads) {
        const mId = String(dl.memberId || "");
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
          const qAtStart = dlStartMag + (dlEndMag - dlStartMag) * (oStart - dlStart) / totalSpan;
          const qAtEnd = dlStartMag + (dlEndMag - dlStartMag) * (oEnd - dlStart) / totalSpan;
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
            id: `${String(dl.id || "dl")}_s${idx + 1}`,
            memberId: seg.sub.id,
            startRatio: Math.max(0, Math.min(1, Number(r1.toFixed(6)))),
            endRatio: Math.max(0, Math.min(1, Number(r2.toFixed(6)))),
            startMag: Number(q1.toFixed(4)),
            endMag: Number(q2.toFixed(4))
          });
        }
      }
      const flexuralMemberIds = /* @__PURE__ */ new Set([
        ...cleanPointLoads.map((l) => l.memberId),
        ...remappedDistLoads.map((l) => String(l.memberId)),
        ...cleanMomentLoads.map((l) => l.memberId)
      ]);
      for (const m of dedupedMembers) {
        if (m.memberType === "truss" && flexuralMemberIds.has(m.id)) {
          const n1 = validNodeMap.get(m.startNodeId);
          const n2 = validNodeMap.get(m.endNodeId);
          const isVertical = n1 && n2 && Math.abs(n2.x - n1.x) < 0.25;
          m.memberType = isVertical ? "column" : "beam";
        }
      }
      const rawCleanNodalLoads = (Array.isArray(rawParsed.nodalLoads) ? rawParsed.nodalLoads : []).map((l) => {
        const resolved = resolveNodeId(String(l.nodeId || ""));
        const fx = Number(l.fx) || 0;
        const fy = Number(l.fy) || 0;
        const mz = Number(l.mz) || 0;
        if (!resolved || Math.hypot(fx, fy, mz) <= 1e-4) return null;
        return { ...l, nodeId: resolved, fx, fy, mz };
      }).filter((l) => l !== null);
      const cleanNodalLoads = [...rawCleanNodalLoads];
      for (const promoted of promotedNodalLoads) {
        const duplicate = cleanNodalLoads.some(
          (nl) => nl.nodeId === promoted.nodeId && Math.hypot(nl.fx - promoted.fx, nl.fy - promoted.fy, nl.mz - promoted.mz) < 0.05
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
        cleanNodalLoads
      };
    };
    const buildAuditModel = (clean) => {
      const stypeRaw = String(clean.rawParsed.structureType || "truss");
      const structureType = ["beam", "cantilever", "overhang", "continuous_beam", "frame", "truss"].includes(stypeRaw) ? stypeRaw : "truss";
      const nodes = clean.cleanNodes.map((n) => ({
        id: n.id,
        label: n.label,
        x: n.x,
        y: n.y,
        support: n.support
      }));
      const members = clean.cleanMembers.map((m) => ({
        id: m.id,
        label: m.label,
        startNodeId: m.startNodeId,
        endNodeId: m.endNodeId,
        E: m.E,
        A: m.A,
        I: m.I,
        h: m.h,
        memberType: m.memberType || "truss"
      }));
      const loads = [
        ...clean.cleanPointLoads.map((l, i) => ({
          id: String(l.id || `p${i + 1}`),
          type: "point",
          memberId: String(l.memberId),
          positionRatio: Number.isFinite(Number(l.positionRatio)) ? Number(l.positionRatio) : 0.5,
          magnitude: Number(l.magnitude) || 0,
          angleDeg: Number(l.angleDeg ?? 90),
          direction: l.direction || void 0,
          label: l.label ? String(l.label) : void 0
        })),
        ...clean.cleanDistLoads.map((l, i) => ({
          id: String(l.id || `d${i + 1}`),
          type: "distributed",
          memberId: String(l.memberId),
          startRatio: Number.isFinite(Number(l.startRatio)) ? Number(l.startRatio) : 0,
          endRatio: Number.isFinite(Number(l.endRatio)) ? Number(l.endRatio) : 1,
          startMag: Number(l.startMag) || 0,
          endMag: Number(l.endMag) || 0,
          direction: l.direction || "down",
          label: l.label ? String(l.label) : void 0
        })),
        ...clean.cleanMomentLoads.map((l, i) => ({
          id: String(l.id || `ml${i + 1}`),
          type: "moment",
          memberId: String(l.memberId),
          positionRatio: Number.isFinite(Number(l.positionRatio)) ? Number(l.positionRatio) : 0.5,
          magnitude: Number(l.magnitude) || 0,
          label: l.label ? String(l.label) : void 0
        })),
        ...clean.cleanNodalLoads.map((l, i) => ({
          id: String(l.id || `nl${i + 1}`),
          type: "nodal",
          nodeId: String(l.nodeId),
          fx: Number(l.fx) || 0,
          fy: Number(l.fy) || 0,
          mz: Number(l.mz) || 0,
          label: l.label ? String(l.label) : void 0
        }))
      ];
      return {
        id: "audit",
        title: String(clean.rawParsed.title || "Audit"),
        course: "Analisis Struktur",
        structureType,
        problemText: "",
        materialName: String(clean.rawParsed.materialName || "Baja"),
        units: { force: "kN", length: "m" },
        nodes,
        members,
        loads,
        meshRefinement: 4,
        assumptions: []
      };
    };
    const auditTopology = (clean) => {
      const issues = [];
      const adj = /* @__PURE__ */ new Map();
      const nodeMap = new Map(clean.cleanNodes.map((n) => [n.id, n]));
      for (const n of clean.cleanNodes) adj.set(n.id, /* @__PURE__ */ new Set());
      for (const m of clean.cleanMembers) {
        adj.get(m.startNodeId)?.add(m.endNodeId);
        adj.get(m.endNodeId)?.add(m.startNodeId);
      }
      const isolated = clean.cleanNodes.filter((n) => (adj.get(n.id)?.size ?? 0) === 0);
      if (isolated.length > 0) {
        issues.push(
          `Isolated nodes with ZERO connected bars: ${isolated.map((n) => `${n.id}(${n.label} @ ${n.x},${n.y})`).join(", ")}. Every joint in the drawing MUST have its connecting chords, verticals, and diagonals in "members"!`
        );
      }
      const visited = /* @__PURE__ */ new Set();
      let components = 0;
      for (const n of clean.cleanNodes) {
        if (visited.has(n.id)) continue;
        components += 1;
        const q = [n.id];
        visited.add(n.id);
        while (q.length > 0) {
          const cur = q.shift();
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
      const stype = String(clean.rawParsed.structureType || "");
      const underConnectedTruss = stype === "truss" && clean.cleanNodes.length >= 6 && clean.cleanMembers.length < Math.round(clean.cleanNodes.length * 1.35);
      if (underConnectedTruss) {
        issues.push(
          `Critically incomplete truss extraction (${clean.cleanMembers.length} bars for ${clean.cleanNodes.length} nodes). A complete 2D truss needs roughly 2*nodes - 3 bars (~${2 * clean.cleanNodes.length - 3} bars). Do NOT stop early \u2014 trace EVERY bay bottom-to-top across ALL towers and output ALL chords, verticals, horizontals, and single diagonals!`
        );
      }
      const unbracedQuads = [];
      const xBracedQuads = [];
      if (stype === "truss" && clean.cleanNodes.length >= 4) {
        const seenQuads = /* @__PURE__ */ new Set();
        const ids = clean.cleanNodes.map((n) => n.id);
        for (const aId of ids) {
          const aNbrs = Array.from(adj.get(aId) || []);
          for (let i = 0; i < aNbrs.length; i++) {
            for (let j = i + 1; j < aNbrs.length; j++) {
              const bId = aNbrs[i];
              const dId = aNbrs[j];
              const hasDiagBD = Boolean(adj.get(bId)?.has(dId));
              const bNbrs = adj.get(bId) || /* @__PURE__ */ new Set();
              const dNbrs = adj.get(dId) || /* @__PURE__ */ new Set();
              for (const cId of bNbrs) {
                if (cId === aId || cId === dId || !dNbrs.has(cId)) continue;
                const hasDiagAC = Boolean(adj.get(aId)?.has(cId));
                if (hasDiagBD !== hasDiagAC) continue;
                const quadKey = [aId, bId, cId, dId].sort().join("|");
                if (seenQuads.has(quadKey)) continue;
                seenQuads.add(quadKey);
                const pts = [aId, bId, cId, dId].map((id) => nodeMap.get(id)).filter(Boolean);
                if (pts.length !== 4) continue;
                const qxs = pts.map((p) => p.x);
                const qys = pts.map((p) => p.y);
                const qw = Math.max(...qxs) - Math.min(...qxs);
                const qh = Math.max(...qys) - Math.min(...qys);
                if (qw > 0.25 && qh > 0.25 && qw <= Math.max(4.5, spanX * 0.56) && qh <= 2.8) {
                  const quadLabel = `[${pts.map((p) => `${p.label}(${p.x},${p.y})`).join(" - ")}]`;
                  if (!hasDiagBD && !hasDiagAC) {
                    unbracedQuads.push(quadLabel);
                  } else if (hasDiagBD && hasDiagAC) {
                    const edgeDiag1 = clean.cleanMembers.find(
                      (m) => m.startNodeId === aId && m.endNodeId === cId || m.startNodeId === cId && m.endNodeId === aId
                    );
                    const edgeDiag2 = clean.cleanMembers.find(
                      (m) => m.startNodeId === bId && m.endNodeId === dId || m.startNodeId === dId && m.endNodeId === bId
                    );
                    const fmtDiag = (m) => {
                      if (!m) return "";
                      const s = nodeMap.get(m.startNodeId);
                      const e = nodeMap.get(m.endNodeId);
                      const slope = (e.x - s.x) * (e.y - s.y) < 0 ? "\\ (TL->BR)" : "/ (BL->TR)";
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
            `Found ${unbracedQuads.length} un-braced rectangular/trapezoidal truss bay(s) missing diagonal bracing: ${unbracedQuads.slice(0, 8).join("; ")}. Inspect the photo closely inside EACH of these bays and add its visible diagonal bar ("/" or "\\") to "members"!`
          );
        }
      }
      const collinearUnbraced = [];
      if (stype === "truss" && clean.cleanNodes.length >= 4) {
        for (const n of clean.cleanNodes) {
          if (n.support !== "none") continue;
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
            `Found ${collinearUnbraced.length} unsupported truss joint(s) connected ONLY by two collinear straight bars (causing kinematic collapse): ${collinearUnbraced.join(", ")}. Inspect the photo at each listed node's exact (x, y) level and add the missing horizontal floor beam and/or diagonal brace connecting that joint to the opposite chord!`
          );
        }
      }
      let solverValid = true;
      let maxDeflMM = 0;
      if (clean.cleanNodes.length >= 2 && clean.cleanMembers.length >= 1) {
        try {
          const sim = solveStructure(buildAuditModel(clean));
          solverValid = sim.valid;
          maxDeflMM = sim.extrema.maxDeflectionMM;
          if (!sim.valid || stype === "truss" && maxDeflMM > 250) {
            issues.push(
              `Structural stiffness verification failed (${!sim.valid ? sim.error || "singular stiffness matrix" : `collapse deflection \u03B4=${maxDeflMM.toFixed(1)} mm`}). Re-check ALL missing diagonal braces, horizontal floor/tie bars at every y-level, and exact support symbols (pin triangle on ground vs roller circle)!`
            );
          }
        } catch {
        }
      }
      const crossingFloorBars = [];
      if (stype === "truss") {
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
            if (m1.startNodeId === m2.startNodeId || m1.startNodeId === m2.endNodeId || m1.endNodeId === m2.startNodeId || m1.endNodeId === m2.endNodeId) {
              continue;
            }
            const b1 = nodeMap.get(m2.startNodeId);
            const b2 = nodeMap.get(m2.endNodeId);
            if (!b1 || !b2) continue;
            const isHoriz2 = Math.abs(b2.y - b1.y) < 0.08 && Math.abs(b2.x - b1.x) > 0.25;
            const isDiag2 = Math.abs(b2.x - b1.x) > 0.15 && Math.abs(b2.y - b1.y) > 0.15;
            if (!(isDiag1 && isHoriz2 || isDiag2 && isHoriz1)) continue;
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
            `Found ${crossingFloorBars.length} multi-story diagonal(s) crossing THROUGH an intermediate horizontal floor bar instead of connecting adjacent 1-story floor levels: ${crossingFloorBars.slice(0, 6).join("; ")}. Split/reconnect EVERY bay diagonal cleanly to connect adjacent floor levels (e.g. y_k to y_{k+1}) without jumping over floor bars!`
          );
        }
      }
      const horizontalSummary = clean.cleanMembers.map((m) => {
        const n1 = nodeMap.get(m.startNodeId);
        const n2 = nodeMap.get(m.endNodeId);
        if (!n1 || !n2) return null;
        if (Math.abs(n2.y - n1.y) > 0.08 || Math.abs(n2.x - n1.x) < 0.25) return null;
        const left = n1.x <= n2.x ? n1 : n2;
        const right = n1.x <= n2.x ? n2 : n1;
        return {
          y: left.y,
          x: left.x,
          text: `y=${left.y}: ${left.label}(${left.x})-${right.label}(${right.x}) [width=${(right.x - left.x).toFixed(2)}m]`
        };
      }).filter((h) => h !== null).sort((a, b) => a.y - b.y || a.x - b.x).map((h) => h.text);
      const diagSummary = clean.cleanMembers.map((m) => {
        const n1 = nodeMap.get(m.startNodeId);
        const n2 = nodeMap.get(m.endNodeId);
        if (!n1 || !n2) return null;
        const dx = n2.x - n1.x;
        const dy = n2.y - n1.y;
        if (Math.abs(dx) <= 0.15 || Math.abs(dy) <= 0.15) return null;
        const left = n1.x <= n2.x ? n1 : n2;
        const right = n1.x <= n2.x ? n2 : n1;
        const slope = (right.x - left.x) * (right.y - left.y) < 0 ? "\\ BLUE (TL->BR)" : "/ ORANGE (BL->TR)";
        return {
          minY: Math.min(n1.y, n2.y),
          midX: (n1.x + n2.x) / 2,
          text: `${m.id} (${left.label}[${left.x},${left.y}]->${right.label}[${right.x},${right.y}]): ${slope}`
        };
      }).filter((d) => d !== null).sort((a, b) => a.midX - b.midX || a.minY - b.minY).map((d) => d.text);
      const totalExtractedLoads = clean.cleanNodalLoads.length + clean.cleanPointLoads.length + clean.cleanDistLoads.length + clean.cleanMomentLoads.length;
      const descText = `${String(clean.rawParsed.title || "")} ${String(clean.rawParsed.extractedProblemText || "")}`.toLowerCase();
      let consistencyPenalty = 0;
      if (/(merata|terdistribusi|kN\/m|kn\/m|udl)/i.test(descText) && clean.cleanDistLoads.length === 0) {
        consistencyPenalty += 180;
        issues.push(
          `CONSISTENCY ERROR: Problem text/title mentions a distributed load ("merata" / "kN/m"), but "distributedLoads" is EMPTY []. Inspect Image 1 (e.g. overhang/cantilever or beam) and populate "distributedLoads" immediately!`
        );
      }
      if (/(segitiga|triangular|trapesium|linearly varying)/i.test(descText) && clean.cleanDistLoads.length > 0 && clean.cleanDistLoads.every((d) => Math.abs((Number(d.startMag) || 0) - (Number(d.endMag) || 0)) < 0.05)) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes a triangular/trapezoidal distributed load, but startMag equals endMag! Set exact varying startMag -> endMag (e.g. 0 -> q or q -> 0).`
        );
      }
      if (/(momen|kn[·.\s*]?m\b)/i.test(descText) && clean.cleanMomentLoads.length === 0 && clean.cleanNodalLoads.every((l) => Math.abs(l.mz) <= 1e-4)) {
        consistencyPenalty += 180;
        issues.push(
          `CONSISTENCY ERROR: Problem text/title mentions a concentrated moment ("momen" / "kN\xB7m"), but "momentLoads" is EMPTY [] and all nodal mz=0! Extract the curved moment arrow into "momentLoads" (memberId, positionRatio, magnitude negative for CW, positive for CCW)!`
        );
      }
      if (/(jepit|kantilever|cantilever)/i.test(descText) && clean.cleanNodes.every((n) => n.support !== "fixed")) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem mentions fixed/cantilever ("jepit"), but NO node has support="fixed"!`
        );
      }
      if (/(angin|horizontal|mendatar|ke kanan|ke kiri)/i.test(descText) && clean.cleanNodalLoads.every((l) => Math.abs(l.fx) <= 1e-4) && clean.cleanPointLoads.every((l) => l.direction !== "left" && l.direction !== "right" && l.direction !== "angled") && clean.cleanDistLoads.every((l) => l.direction !== "left" && l.direction !== "right" && l.direction !== "local_perp")) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes horizontal/lateral loading ("horizontal"/"angin"/"ke kanan"/"ke kiri"), but no load has horizontal Fx or direction "left"/"right"!`
        );
      }
      if (/(ke atas|mengangkat|upward)/i.test(descText) && clean.cleanNodalLoads.every((l) => l.fy <= 1e-4) && clean.cleanPointLoads.every((l) => l.direction !== "up" && Number(l.angleDeg) !== -90) && clean.cleanDistLoads.every((l) => l.direction !== "up")) {
        consistencyPenalty += 140;
        issues.push(
          `CONSISTENCY ERROR: Problem describes an upward load ("ke atas"), but no load has upward fy>0 or direction="up" / angleDeg=-90!`
        );
      }
      if (/(miring|sudut|\b\d{1,2}\s*°)/i.test(descText) && clean.cleanNodalLoads.every((l) => Math.abs(l.fx) <= 1e-4) && clean.cleanPointLoads.every((l) => l.direction !== "angled" && (Math.abs(Math.abs(Number(l.angleDeg)) - 90) < 1 || Number(l.angleDeg) === 0 || Number(l.angleDeg) === 180))) {
        consistencyPenalty += 130;
        issues.push(
          `CONSISTENCY ERROR: Problem mentions an angled/inclined force ("miring"/"sudut"/degrees), yet ALL forces are purely vertical/horizontal! Extract exact angled vector (direction="angled" + angleDeg or both fx and fy components).`
        );
      }
      if (clean.cleanPointLoads.length > 0) {
        const missingJointLoads = clean.cleanNodes.filter((n) => {
          if (n.support !== "none") return false;
          const lbl = n.label.trim().toLowerCase();
          if (lbl.length !== 1 || !/^[a-z]$/.test(lbl)) return false;
          const mentionsJointLoad = new RegExp(`(?:titik|simpul|joint|di|pada)\\s+${lbl}\\b[^.;\\n]{0,40}\\bkn\\b`, "i").test(descText);
          if (!mentionsJointLoad) return false;
          return !clean.cleanNodalLoads.some((nl) => nl.nodeId === n.id);
        });
        if (missingJointLoads.length > 0) {
          consistencyPenalty += 140;
          issues.push(
            `CONSISTENCY ERROR: Problem text states a concentrated force acting directly at joint(s) ${missingJointLoads.map((n) => `${n.label}(${n.id})`).join(", ")}, but nodalLoads has no load there while pointLoads is non-empty. Move any joint-aligned force into nodalLoads!`
          );
        }
      }
      const supportNodes = clean.cleanNodes.filter((n) => n.support !== "none");
      if (stype !== "truss" && supportNodes.length >= 2 && supportNodes.every((n) => Math.abs(n.y) < 0.05) && /\bkolom\b[^.\n]{0,40}\b(\d+(?:[.,]\d+)?)\s*m\b/i.test(descText)) {
        const colHeights = [...descText.matchAll(/\bkolom\b[^.\n]{0,40}\b(\d+(?:[.,]\d+)?)\s*m\b/gi)].map((m) => Number(m[1].replace(",", "."))).filter((v) => Number.isFinite(v) && v > 0);
        if (colHeights.some((ch) => Math.abs(ch - maxY) > 0.5)) {
          consistencyPenalty += 120;
          issues.push(
            `CONSISTENCY ERROR: Text mentions a column height (${colHeights.join("m, ")}m) different from frame elevation maxY=${maxY}m, yet ALL supports are placed at y=0! Check if one support rests at a higher elevation (e.g. y = ${maxY} - ${colHeights[0]}).`
          );
        }
      }
      const score = (solverValid && maxDeflMM <= 250 ? 1e3 : 0) + (totalExtractedLoads > 0 ? 120 : -300) - consistencyPenalty + (isolated.length === 0 ? 150 : -isolated.length * 35) + (components <= 1 ? 120 : -components * 50) - (underConnectedTruss ? 450 : 0) - unbracedQuads.length * 40 - collinearUnbraced.length * 40 - crossingFloorBars.length * 50;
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
        score
      };
    };
    const buildWireframePreviewPart = (clean) => {
      const nodeMap = new Map(clean.cleanNodes.map((n) => [n.id, n]));
      const memberMap = new Map(clean.cleanMembers.map((m) => [m.id, m]));
      const hasUpwardBar = (nid) => {
        const nd = nodeMap.get(nid);
        if (!nd) return false;
        return clean.cleanMembers.some((m) => {
          const otherId = m.startNodeId === nid ? m.endNodeId : m.endNodeId === nid ? m.startNodeId : "";
          const other = otherId ? nodeMap.get(otherId) : void 0;
          return Boolean(other && other.y > nd.y + 0.25 && Math.abs(other.x - nd.x) < 0.25);
        });
      };
      const wfLoads = [
        ...clean.cleanNodalLoads.flatMap((l) => {
          const nd = nodeMap.get(l.nodeId);
          if (!nd) return [];
          const out = [];
          if (Math.abs(l.fx) > 1e-4 || Math.abs(l.fy) > 1e-4) {
            out.push({
              kind: "nodal",
              x: nd.x,
              y: nd.y,
              fx: l.fx,
              fy: l.fy,
              placeBelow: nd.support === "none" && hasUpwardBar(nd.id)
            });
          }
          if (Math.abs(l.mz) > 1e-4) {
            out.push({ kind: "moment", x: nd.x, y: nd.y, mag: l.mz });
          }
          return out;
        }),
        ...clean.cleanPointLoads.map((l) => {
          const m = memberMap.get(String(l.memberId || ""));
          const n1 = m ? nodeMap.get(m.startNodeId) : void 0;
          const n2 = m ? nodeMap.get(m.endNodeId) : void 0;
          if (!n1 || !n2) return null;
          const r = Number(l.positionRatio ?? 0.5);
          const mag = Number(l.magnitude) || 0;
          const { fx, fy } = resolvePointLoadVector(mag, Number(l.angleDeg ?? 90));
          return {
            kind: "point",
            x: n1.x + r * (n2.x - n1.x),
            y: n1.y + r * (n2.y - n1.y),
            fx,
            fy
          };
        }),
        ...clean.cleanDistLoads.map((l) => {
          const m = memberMap.get(String(l.memberId || ""));
          const n1 = m ? nodeMap.get(m.startNodeId) : void 0;
          const n2 = m ? nodeMap.get(m.endNodeId) : void 0;
          if (!n1 || !n2) return null;
          const mLen = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
          const cos = (n2.x - n1.x) / mLen;
          const sin = (n2.y - n1.y) / mLen;
          const r1 = Number(l.startRatio ?? 0);
          const r2 = Number(l.endRatio ?? 1);
          const sMag = Number(l.startMag ?? 0);
          const eMag = Number(l.endMag ?? sMag);
          const dir = l.direction || "down";
          const { dirX, dirY } = getDistributedArrowVector(dir, 1, cos, sin);
          return {
            kind: "distributed",
            x: n1.x + r1 * (n2.x - n1.x),
            y: n1.y + r1 * (n2.y - n1.y),
            x2: n1.x + r2 * (n2.x - n1.x),
            y2: n1.y + r2 * (n2.y - n1.y),
            dirX,
            dirY,
            mag: sMag,
            mag2: eMag
          };
        }),
        ...clean.cleanMomentLoads.map((l) => {
          const m = memberMap.get(String(l.memberId || ""));
          const n1 = m ? nodeMap.get(m.startNodeId) : void 0;
          const n2 = m ? nodeMap.get(m.endNodeId) : void 0;
          if (!n1 || !n2) return null;
          const r = Number(l.positionRatio ?? 0.5);
          return {
            kind: "moment",
            x: n1.x + r * (n2.x - n1.x),
            y: n1.y + r * (n2.y - n1.y),
            mag: Number(l.magnitude) || 0
          };
        })
      ].filter((x) => x !== null);
      const base64 = renderWireframePngBase64(
        clean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support })),
        clean.cleanMembers.map((m) => ({ startNodeId: m.startNodeId, endNodeId: m.endNodeId })),
        wfLoads
      );
      return {
        inlineData: {
          mimeType: "image/png",
          data: base64
        }
      };
    };
    parts.push({
      text: `${instruction}

Additional user text / context:
${problemText && problemText.trim() ? problemText : "(None provided \u2014 extract EVERYTHING purely from the uploaded photo/PDF)"}`
    });
    const runPipeline = async () => {
      const pipelineDeadlineMs = reqStartMs + (isVercelServerless ? 44e3 : 52e3);
      const { result: response1, modelUsed: modelUsed1 } = await runWithModelFallbackAndRetry(
        (modelName) => generateWithActiveTransport({
          model: modelName,
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel: hasImage ? "MEDIUM" : "LOW" },
            responseMimeType: "application/json",
            responseSchema: recognitionSchema
          }
        }),
        void 0,
        pipelineDeadlineMs
      );
      const parsed1 = JSON.parse((response1.text ?? "{}").trim());
      let finalClean = sanitizeRecognized(parsed1);
      let finalModelUsed = modelUsed1;
      let bestAudit = auditTopology(finalClean);
      const pass1Loads = finalClean.cleanNodalLoads.length + finalClean.cleanPointLoads.length + finalClean.cleanDistLoads.length + finalClean.cleanMomentLoads.length;
      console.log(
        `AI OCR Pass-1 (${Date.now() - reqStartMs}ms) loads: nodal=${finalClean.cleanNodalLoads.length}, point=${finalClean.cleanPointLoads.length}, dist=${finalClean.cleanDistLoads.length}, moment=${finalClean.cleanMomentLoads.length}, members=${finalClean.cleanMembers.length}/${finalClean.cleanNodes.length}, score=${bestAudit.score}`
      );
      const isRasterImage = Boolean(hasImage && (!mimeType || mimeType.startsWith("image/")));
      const hasPass1Issues = bestAudit.issues.length > 0 || bestAudit.isolatedCount > 0 || bestAudit.components > 1 || !bestAudit.solverValid || pass1Loads === 0;
      const shouldRunPass2 = hasPass1Issues;
      for (let pass = 2; pass <= 3 && hasImage; pass += 1) {
        if (pass === 2 && !shouldRunPass2) {
          break;
        }
        const elapsedMs = Date.now() - reqStartMs;
        const severeTopologyBroken = bestAudit.isolatedCount > 0 || bestAudit.components > 1 || !bestAudit.solverValid || bestAudit.issues.length > 0;
        const passCutoffMs = pass === 2 && severeTopologyBroken ? isVercelServerless ? 38e3 : 44e3 : pass === 2 ? isVercelServerless ? 24e3 : 28e3 : isVercelServerless ? 4e4 : 46e3;
        if (elapsedMs > passCutoffMs) {
          console.warn(`AI OCR skipping Pass-${pass} at ${elapsedMs}ms to stay fast.`);
          break;
        }
        if (pass === 3 && bestAudit.issues.length === 0) {
          break;
        }
        const issueSummary = [
          ...bestAudit.issues,
          ...bestAudit.xBracedQuads.length > 0 ? [
            `Double-Diagonal Notice: Bays ${bestAudit.xBracedQuads.slice(0, 6).join("; ")} currently have BOTH diagonals ("/" AND "\\"). Compare carefully against Image 1: keep BOTH only if an X-brace is actually drawn in Image 1, otherwise remove the extra diagonal.`
          ] : []
        ];
        console.warn(`AI OCR Pass-${pass} visual & physics verification (${issueSummary.length} flags)`);
        const wireframePart = isRasterImage ? buildWireframePreviewPart(finalClean) : null;
        const membersAreCriticallyIncomplete = bestAudit.isolatedCount > 0 || bestAudit.components > 1 || finalClean.cleanNodes.length >= 6 && finalClean.cleanMembers.length < Math.round(finalClean.cleanNodes.length * 1.25);
        const supportsElevationSummary = finalClean.cleanNodes.filter((n) => n.support !== "none").map((n) => `${n.label}(x=${n.x}, y=${n.y}, ${n.support})`).join(", ");
        const repairPrompt = `VISUAL FIDELITY & PHYSICS VERIFICATION PASS #${pass}:
${wireframePart ? `You are given TWO IMAGES: Image 1 is the user's ORIGINAL problem photo. Image 2 is the CAD WIREFRAME RECONSTRUCTION of your previous JSON (coordinate grid in meters, horizontal/vertical bars=black, "\\" diagonals (top-left->bottom-right)=BLUE, "/" diagonals (bottom-left->top-right)=ORANGE, RED circles around any disconnected joint missing bars, green triangles=pin, blue circles=roller, red arrows=concentrated P/nodal loads with values, amber arrows=distributed load Q, purple curved arcs=concentrated moment M).` : ""}
Compare Image 1 vs Image 2 carefully bar-by-bar, joint-by-joint, load-by-load, and moment-by-moment:

${supportsElevationSummary ? `Supports & Elevations currently in Image 2 (CHECK Y ELEVATION OF EVERY SUPPORT against Image 1 vertical dimensions \u2014 e.g., if left height is 8 m and right column is 4 m, right support is y=4, NEVER y=0!):
  ${supportsElevationSummary}

` : ""}${issueSummary.length > 0 ? `Detected engineering/geometry warnings to FIX NOW:
${issueSummary.map((iss, idx) => `${idx + 1}. ${iss}`).join("\n")}
` : ""}${bestAudit.horizontalSummary.length > 0 ? `Horizontal floor/tie widths currently in Image 2 (verify tapered top widths vs Image 1 dimensions, e.g. 4m base tapering to 2m top):
${bestAudit.horizontalSummary.map((h) => `  - ${h}`).join("\n")}

` : ""}${bestAudit.diagSummary.length > 0 ? `Slanted/Diagonal bars currently in Image 2 (verify EVERY ONE connects ADJACENT 1-bay floor levels AND matches Image 1 slope BLUE "\\" vs ORANGE "/"):
${bestAudit.diagSummary.map((d, idx) => `  ${idx + 1}. ${d}`).join("\n")}

` : ""}CRITICAL VISUAL, GEOMETRIC & LOAD CHECKLIST (FIX EVERY MISMATCH!):
1. GAPS & MULTI-TOWER SPACING: If Image 1 shows an open clear horizontal gap between two towers/bays bridged only at specific tie levels, verify Image 2 shows that exact gap! NEVER merge distinct vertical columns together at the same X coordinate!
2. EVERY JOINT & BAY BRACING: Compare EVERY bay inside Image 1 vs Image 2:
   - Any RED circle in Image 2 marks an ISOLATED JOINT missing its bars! Trace EVERY column, horizontal floor beam, inter-tower tie link, and diagonal brace connecting ALL joints!
   - EVERY bay diagonal MUST span ONLY 1 single bay (adjacent floor levels y_k -> y_{k+1}), NEVER jumping across an intermediate horizontal bar!
   - If Image 1 shows ONE diagonal ("/" ORANGE bottom-left->top-right OR "\\" BLUE top-left->bottom-right) in a bay, match that exact direction; if Image 1 visibly shows TWO crossing diagonals ("X") in a bay, keep BOTH!
3. EXACT DIMENSION, ELEVATION & CHORD GEOMETRY: Verify X and Y coordinates strictly match EVERY dimension line in Image 1 (unequal column heights e.g. 8 m left vs 4 m right, tapered outer chords, support V-legs & centerlines, e.g. 2@2m = 4m, 3@2m = 6m, 7@2m = 14m).
4. SUPPORTS: Verify green pins vs blue rollers vs fixed blocks match Image 1, and do NOT add phantom lateral arrows at supports unless explicitly drawn in Image 1.
5. COMPLETE EXTERNAL LOADS & EXACT JOINT/MEMBER POSITION AUDIT (CRITICAL!):
   Compare EVERY load arrow in Image 1 against the red/amber/purple load markings in Image 2 AND the previous load arrays below:
   - JOINT-ALIGNED vs MID-SPAN: Check dashed dimension lines and joint letters! If an arrow points directly ON a labeled joint (C, D, etc.) or aligns with a span dimension divider (e.g. 5 m | 3 m | 2 m), put it in "nodalLoads" at that exact node \u2014 NEVER misplace it at positionRatio=0.5 mid-span!
   - ARROWHEAD DIRECTION: Verify \u2191 ("up", angleDeg:-90, fy>0) vs \u2193 ("down", angleDeg:90, fy<0) vs \u2192 ("right", angleDeg:0, fx>0) vs \u2190 ("left", angleDeg:180, fx<0). NEVER flip \u2191 and \u2193!
   - DISTRIBUTED LOAD DIRECTIONS: Vertical downward loads use direction:"down" (\u2193); horizontal leftward wind loads use direction:"left" (\u2190); horizontal rightward wind loads use direction:"right" (\u2192); upward UDLs use direction:"up" (\u2191).
   - CONCENTRATED MOMENT ARCS (CW / CCW): Any curved kN\xB7m arrow goes in "momentLoads" (or nodalLoads.mz) negative for CLOCKWISE, positive for COUNTER-CLOCKWISE. Members carrying mid-span loads/moments must use memberType="beam" or "column".

Previous nodes (${finalClean.cleanNodes.length}): ${JSON.stringify(
          finalClean.cleanNodes.map((n) => ({ id: n.id, label: n.label, x: n.x, y: n.y, support: n.support }))
        )}
${!membersAreCriticallyIncomplete ? `Previous members (${finalClean.cleanMembers.length}): ${JSON.stringify(
          finalClean.cleanMembers.map((m) => ({ id: m.id, s: m.startNodeId, e: m.endNodeId, t: m.memberType }))
        )}` : `(CRITICAL: Previous member list was incomplete at ${finalClean.cleanMembers.length} bars for ${finalClean.cleanNodes.length} nodes! Do NOT output only 5\u20137 bars from question part b \u2014 trace and output ALL 30\u201360+ bars connecting EVERY SINGLE node and bay across ALL towers of Image 1!)`}
Previous nodalLoads (${finalClean.cleanNodalLoads.length}): ${JSON.stringify(finalClean.cleanNodalLoads)}
Previous pointLoads (${finalClean.cleanPointLoads.length}): ${JSON.stringify(finalClean.cleanPointLoads)}
Previous distributedLoads (${finalClean.cleanDistLoads.length}): ${JSON.stringify(finalClean.cleanDistLoads)}
Previous momentLoads (${finalClean.cleanMomentLoads.length}): ${JSON.stringify(finalClean.cleanMomentLoads)}

Return the corrected 100% geometrically and load-accurate JSON model matching Image 1 with zero missing bars or inverted load arrows.`;
        try {
          const repairParts = wireframePart ? [parts[0], wireframePart, { text: repairPrompt }] : [parts[0], { text: repairPrompt }];
          const repairThinkingLevel = pass === 2 && bestAudit.issues.length === 0 ? "LOW" : "MEDIUM";
          const { result: responseNext, modelUsed: modelUsedNext } = await runWithModelFallbackAndRetry(
            (modelName) => generateWithActiveTransport({
              model: modelName,
              contents: { parts: repairParts },
              config: {
                thinkingConfig: { thinkingLevel: repairThinkingLevel },
                responseMimeType: "application/json",
                responseSchema: recognitionSchema
              }
            }),
            bestAudit.issues.length > 0 ? void 0 : finalModelUsed,
            pipelineDeadlineMs
          );
          const parsedNext = JSON.parse((responseNext.text ?? "{}").trim());
          const cleanNext = sanitizeRecognized(parsedNext);
          const auditNext = auditTopology(cleanNext);
          console.log(
            `AI OCR Pass-${pass} (${Date.now() - reqStartMs}ms) loads: nodal=${cleanNext.cleanNodalLoads.length}, point=${cleanNext.cleanPointLoads.length}, dist=${cleanNext.cleanDistLoads.length}, moment=${cleanNext.cleanMomentLoads.length}, members=${cleanNext.cleanMembers.length}/${cleanNext.cleanNodes.length}, score=${auditNext.score}`
          );
          const nextLoadCount = cleanNext.cleanNodalLoads.length + cleanNext.cleanPointLoads.length + cleanNext.cleanDistLoads.length + cleanNext.cleanMomentLoads.length;
          const bestLoadCount = finalClean.cleanNodalLoads.length + finalClean.cleanPointLoads.length + finalClean.cleanDistLoads.length + finalClean.cleanMomentLoads.length;
          if (cleanNext.cleanNodes.length >= 2 && cleanNext.cleanMembers.length >= 1 && (auditNext.score > bestAudit.score || auditNext.score === bestAudit.score && (nextLoadCount >= bestLoadCount || auditNext.issues.length < bestAudit.issues.length || cleanNext.cleanMembers.length > finalClean.cleanMembers.length))) {
            finalClean = cleanNext;
            finalModelUsed = modelUsedNext;
            bestAudit = auditNext;
          }
        } catch (repairErr) {
          console.warn(`AI OCR Pass-${pass} visual-diff warning:`, repairErr);
          break;
        }
      }
      const isTopologyIncomplete = bestAudit.isolatedCount > 0 || bestAudit.components > 1 || !bestAudit.solverValid && finalClean.cleanNodes.length >= 4 && finalClean.cleanMembers.length < finalClean.cleanNodes.length;
      const responsePayload = {
        ...finalClean.rawParsed,
        nodes: finalClean.cleanNodes,
        members: finalClean.cleanMembers,
        pointLoads: finalClean.cleanPointLoads,
        distributedLoads: finalClean.cleanDistLoads,
        momentLoads: finalClean.cleanMomentLoads,
        nodalLoads: finalClean.cleanNodalLoads,
        modelUsed: finalModelUsed,
        auditWarnings: bestAudit.issues,
        isTopologyIncomplete
      };
      const totalFinalLoads = finalClean.cleanNodalLoads.length + finalClean.cleanPointLoads.length + finalClean.cleanDistLoads.length + finalClean.cleanMomentLoads.length;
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
  } catch (err) {
    console.error("AI recognize error:", err);
    const parsedErr = parseGeminiError(err);
    sendJson(res, parsedErr.code, {
      error: parsedErr.message,
      retryable: parsedErr.retryable
    });
  }
}

export default async function handler(req, res) {
  try {
    await handleAiRecognize(req, res);
  } catch (err) {
    console.error('Unhandled API error in api/ai/recognize.mjs:', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    try {
      sendJson(res, 500, { error: msg });
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: msg }));
    }
  }
}
