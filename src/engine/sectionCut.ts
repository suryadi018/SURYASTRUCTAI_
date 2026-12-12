import type { AnalysisResult, SectionCutResult, StructuralModel } from './types';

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
    if (Math.abs(startReaction.Ry) > 1e-4) {
      leftForces.push({
        label: `R_${startReaction.label}y`,
        fx: startReaction.Rx,
        fy: startReaction.Ry,
        x: 0,
        type: 'reaction',
        value: startReaction.Ry,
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
    if (Math.abs(endReaction.Ry) > 1e-4) {
      rightForces.push({
        label: `R_${endReaction.label}y`,
        fx: endReaction.Rx,
        fy: endReaction.Ry,
        x: L,
        type: 'reaction',
        value: endReaction.Ry,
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
      const rad = (l.angleDeg * Math.PI) / 180;
      const fx = l.magnitude * Math.cos(rad);
      const fy = -l.magnitude * Math.sin(rad);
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
      const s1 = Math.min(l.startRatio, l.endRatio) * L;
      const s2 = Math.max(l.startRatio, l.endRatio) * L;
      if (s1 < clampedS) {
        const subEnd = Math.min(s2, clampedS);
        const avgQ = 0.5 * (l.startMag + l.endMag);
        const wLeft = avgQ * (subEnd - s1);
        leftForces.push({
          label: `q_kiri (${wLeft.toFixed(2)} kN)`,
          fx: 0,
          fy: -wLeft,
          x: 0.5 * (s1 + subEnd),
          type: 'distributed',
          value: wLeft,
        });
      }
      if (s2 > clampedS) {
        const subStart = Math.max(s1, clampedS);
        const avgQ = 0.5 * (l.startMag + l.endMag);
        const wRight = avgQ * (s2 - subStart);
        rightForces.push({
          label: `q_kanan (${wRight.toFixed(2)} kN)`,
          fx: 0,
          fy: -wRight,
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
