import type { AnalysisResult, SectionCutResult, StructuralModel } from './types';
import { resolveDistributedLoadVector, resolvePointLoadVector } from './loadVectors';

export function computeSectionCut(
  model: StructuralModel,
  result: AnalysisResult,
  memberId: string,
  cutS: number
): SectionCutResult | null {
  const diagram = result.memberDiagrams.find((m) => m.memberId === memberId);
  const member = model.members.find((m) => m.id === memberId);
  if (!diagram || !member || diagram.samples.length === 0) return null;

  const L = diagram.length;
  const memberCos = (diagram.x2 - diagram.x1) / (L || 1);
  const memberSin = (diagram.y2 - diagram.y1) / (L || 1);
  const clampedS = Math.max(0, Math.min(L, cutS));

  // Find closest samples immediately before/after clampedS (handles jump discontinuities cleanly)
  let best = diagram.samples[0];
  let bestDist = Math.abs(diagram.samples[0].s - clampedS);
  for (const smp of diagram.samples) {
    const d = Math.abs(smp.s - clampedS);
    if (d < bestDist - 1e-6) {
      bestDist = d;
      best = smp;
    }
  }

  // Linearly interpolate between bracketing samples if inside a continuous segment
  let N = best.N;
  let Q = best.Q;
  let M = best.M;
  let deflMM = Math.hypot(best.dx, best.dy) * 1000;
  let stressMPa = best.stressMPa;

  for (let i = 0; i < diagram.samples.length - 1; i++) {
    const a = diagram.samples[i];
    const b = diagram.samples[i + 1];
    if (b.s - a.s > 1e-6 && clampedS >= a.s - 1e-6 && clampedS <= b.s + 1e-6) {
      const t = Math.max(0, Math.min(1, (clampedS - a.s) / (b.s - a.s)));
      N = a.N + t * (b.N - a.N);
      Q = a.Q + t * (b.Q - a.Q);
      M = a.M + t * (b.M - a.M);
      const da = Math.hypot(a.dx, a.dy) * 1000;
      const db = Math.hypot(b.dx, b.dy) * 1000;
      deflMM = da + t * (db - da);
      stressMPa = a.stressMPa + t * (b.stressMPa - a.stressMPa);
      break;
    }
  }

  // Gather forces on left and right of cutS for this member
  const leftForces: SectionCutResult['leftForces'] = [];
  const rightForces: SectionCutResult['rightForces'] = [];

  const startReaction = result.reactions.find((r) => r.nodeId === member.startNodeId);
  const endReaction = result.reactions.find((r) => r.nodeId === member.endNodeId);

  if (startReaction) {
    if (Math.abs(startReaction.Rx) > 1e-4 || Math.abs(startReaction.Ry) > 1e-4) {
      leftForces.push({
        label: `R_${startReaction.label} (${startReaction.Rx.toFixed(1)}, ${startReaction.Ry.toFixed(1)} kN)`,
        fx: startReaction.Rx,
        fy: startReaction.Ry,
        x: 0,
        type: 'reaction',
        value: Math.abs(startReaction.Ry) > 1e-4 ? startReaction.Ry : startReaction.Rx,
      });
    }
    if (Math.abs(startReaction.Mz) > 1e-4) {
      leftForces.push({
        label: `M_${startReaction.label}`,
        fx: 0,
        fy: 0,
        x: 0,
        type: 'moment',
        value: startReaction.Mz,
      });
    }
  }

  if (endReaction) {
    if (Math.abs(endReaction.Rx) > 1e-4 || Math.abs(endReaction.Ry) > 1e-4) {
      rightForces.push({
        label: `R_${endReaction.label} (${endReaction.Rx.toFixed(1)}, ${endReaction.Ry.toFixed(1)} kN)`,
        fx: endReaction.Rx,
        fy: endReaction.Ry,
        x: L,
        type: 'reaction',
        value: Math.abs(endReaction.Ry) > 1e-4 ? endReaction.Ry : endReaction.Rx,
      });
    }
    if (Math.abs(endReaction.Mz) > 1e-4) {
      rightForces.push({
        label: `M_${endReaction.label}`,
        fx: 0,
        fy: 0,
        x: L,
        type: 'moment',
        value: endReaction.Mz,
      });
    }
  }

  for (const l of model.loads) {
    if (l.type === 'point' && l.memberId === member.id) {
      const pos = l.positionRatio * L;
      const { fx, fy } = resolvePointLoadVector(l.magnitude, l.angleDeg);
      const entry = {
        label: l.label || `P (${l.magnitude} kN)`,
        fx,
        fy,
        x: pos,
        type: 'point' as const,
        value: l.magnitude,
      };
      if (pos <= clampedS + 1e-4) leftForces.push(entry);
      else rightForces.push(entry);
    } else if (l.type === 'distributed' && l.memberId === member.id) {
      const rs = Math.min(l.startRatio, l.endRatio);
      const re = Math.max(l.startRatio, l.endRatio);
      const s1 = rs * L;
      const s2 = re * L;
      const qS = l.startRatio <= l.endRatio ? l.startMag : l.endMag;
      const qE = l.startRatio <= l.endRatio ? l.endMag : l.startMag;
      const span = Math.max(1e-6, s2 - s1);
      const qAt = (s: number) => qS + ((qE - qS) * (s - s1)) / span;
      if (s1 < clampedS) {
        const subEnd = Math.min(s2, clampedS);
        const wLeft = 0.5 * (qAt(s1) + qAt(subEnd)) * (subEnd - s1);
        const { qx, qy } = resolveDistributedLoadVector(l.direction, wLeft, memberCos, memberSin);
        leftForces.push({
          label: `q_kiri (${wLeft.toFixed(2)} kN)`,
          fx: qx,
          fy: qy,
          x: 0.5 * (s1 + subEnd),
          type: 'distributed',
          value: wLeft,
        });
      }
      if (s2 > clampedS) {
        const subStart = Math.max(s1, clampedS);
        const wRight = 0.5 * (qAt(subStart) + qAt(s2)) * (s2 - subStart);
        const { qx, qy } = resolveDistributedLoadVector(l.direction, wRight, memberCos, memberSin);
        rightForces.push({
          label: `q_kanan (${wRight.toFixed(2)} kN)`,
          fx: qx,
          fy: qy,
          x: 0.5 * (subStart + s2),
          type: 'distributed',
          value: wRight,
        });
      }
    } else if (l.type === 'moment' && l.memberId === member.id) {
      const pos = l.positionRatio * L;
      const entry = {
        label: l.label || `M (${l.magnitude} kNm)`,
        fx: 0,
        fy: 0,
        x: pos,
        type: 'moment' as const,
        value: l.magnitude,
      };
      if (pos <= clampedS + 1e-4) leftForces.push(entry);
      else rightForces.push(entry);
    }
  }

  const fmt = (n: number) => (Math.abs(n) < 1e-4 ? '0.00' : n.toFixed(2));

  const sumFxLatex = `\\sum F_x = 0 \\implies N(${clampedS.toFixed(2)}\\text{ m}) = ${fmt(N)}\\text{ kN}`;
  const sumFyLatex = `\\sum F_y = 0 \\implies Q(${clampedS.toFixed(2)}\\text{ m}) = ${fmt(Q)}\\text{ kN}`;
  const sumMLatex = `\\sum M_{\\text{pot}} = 0 \\implies M(${clampedS.toFixed(2)}\\text{ m}) = ${fmt(M)}\\text{ kNm}`;

  let explanation = `Pada posisi potongan s = ${clampedS.toFixed(2)} m dari ujung awal ${member.label}, `;
  if (Math.abs(Q) < 0.05) {
    explanation += `gaya geser Q mendekati nol (${fmt(Q)} kN), yang menandakan lokasi titik ekstrem/puncak momen lentur lokal (dM/dx = Q = 0) sebesar ${fmt(M)} kNm.`;
  } else if (Q > 0) {
    explanation += `gaya geser Q bernilai positif (+${fmt(Q)} kN), artinya kemiringan kurva momen lentur sedang menanjak (dM/dx > 0) dengan nilai momen saat ini ${fmt(M)} kNm.`;
  } else {
    explanation += `gaya geser Q bernilai negatif (${fmt(Q)} kN), artinya kurva momen lentur sedang menurun (dM/dx < 0) dengan nilai momen saat ini ${fmt(M)} kNm.`;
  }

  return {
    memberId: member.id,
    memberLabel: member.label,
    cutS: clampedS,
    memberLength: L,
    N,
    Q,
    M,
    deflectionMM: deflMM,
    stressMPa,
    leftForces,
    rightForces,
    equations: {
      sumFxLatex,
      sumFyLatex,
      sumMLatex,
    },
    explanation,
  };
}
