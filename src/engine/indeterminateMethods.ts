import type { AnalysisResult, StructuralMember, StructuralModel, StructuralNode } from './types';
import { resolveDistributedLoadVector, resolvePointLoadVector } from './loadVectors';

export interface MemberCrossProperty {
  memberId: string;
  memberLabel: string;
  startNodeId: string;
  startLabel: string;
  endNodeId: string;
  endLabel: string;
  length: number;
  EI_kNm2: number;
  stiffnessStart: number; // kNm/rad (4EI/L or 3EI/L modified)
  stiffnessEnd: number;
  isModifiedStart: boolean;
  isModifiedEnd: boolean;
  dfStart: number;
  dfEnd: number;
  cofStartToEnd: number;
  cofEndToStart: number;
  femStart: number; // kNm (+ CCW)
  femEnd: number;   // kNm (+ CCW)
  finalCrossStart: number; // kNm (+ CCW)
  finalCrossEnd: number;   // kNm (+ CCW)
}

export interface CrossCycleRow {
  step: string;
  type: 'FEM' | 'Balance' | 'Carry-Over' | 'Total';
  values: Record<string, number>; // key: `${memberId}_start` or `${memberId}_end`
  maxResidual: number;
}

export interface SlopeDeflectionMemberResult {
  memberId: string;
  memberLabel: string;
  startLabel: string;
  endLabel: string;
  length: number;
  EI_kNm2: number;
  thetaStartRad: number;
  thetaEndRad: number;
  chordDriftPsiRad: number;
  femStart: number;
  femEnd: number;
  mStart: number; // kNm (+ CCW)
  mEnd: number;   // kNm (+ CCW)
  equationStartLatex: string;
  equationEndLatex: string;
  equationStartPlain: string;
  equationEndPlain: string;
}

export interface JointEquilibriumCheck {
  nodeId: string;
  label: string;
  sumMomentCross: number;
  sumMomentSlopeDefl: number;
  balanced: boolean;
}

export interface IndeterminateMethodsResult {
  applicable: boolean;
  reason?: string;
  hasSignificantSway: boolean;
  memberEndKeys: Array<{ key: string; label: string; memberId: string; nodeId: string; nodeLabel: string }>;
  members: MemberCrossProperty[];
  cycles: CrossCycleRow[];
  iterationsUsed: number;
  converged: boolean;
  slopeDeflection: SlopeDeflectionMemberResult[];
  jointChecks: JointEquilibriumCheck[];
  maxCrossVsSlopeDiffKNm: number;
}

// 5-point Gauss-Legendre quadrature nodes and weights on [-1, 1]
// Exact for polynomials up to degree 9 (distributed load FEM integrand is degree <= 4)
const GL_POINTS = [-0.906179845938664, -0.538469310105683, 0, 0.538469310105683, 0.906179845938664];
const GL_WEIGHTS = [0.236926885056189, 0.478628670499366, 0.568888888888889, 0.478628670499366, 0.236926885056189];

function f2(v: number): string {
  return Math.abs(v) < 1e-4 ? '0.00' : v.toFixed(2);
}

function f4(v: number): string {
  return Math.abs(v) < 1e-6 ? '0.0000' : v.toFixed(4);
}

/**
 * Computes exact classical Fixed-End Moments (FEM) in Slope-Deflection / Cross sign convention:
 * Counter-Clockwise (CCW) moment exerted BY the joint ON the member end is POSITIVE (+).
 */
export function computeMemberFixedEndMoments(
  member: StructuralMember,
  n1: StructuralNode,
  n2: StructuralNode,
  model: StructuralModel
): { femStart: number; femEnd: number } {
  const dx = n2.x - n1.x;
  const dy = n2.y - n1.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return { femStart: 0, femEnd: 0 };
  const cos = dx / L;
  const sin = dy / L;

  let femStart = 0;
  let femEnd = 0;

  for (const load of model.loads) {
    if (load.type === 'nodal' || load.memberId !== member.id) continue;

    if (load.type === 'point') {
      const { fx, fy } = resolvePointLoadVector(load.magnitude, load.angleDeg);
      // Local perpendicular force acting in -localY (downward relative to member axis i->j)
      // localY unit vector = (-sin, cos), so +localY component = -sin*fx + cos*fy
      const pPerpDown = -(-sin * fx + cos * fy);
      const a = Math.max(0, Math.min(1, load.positionRatio)) * L;
      const b = L - a;
      if (a > 1e-6 && b > 1e-6 && Math.abs(pPerpDown) > 1e-9) {
        femStart += (pPerpDown * a * b * b) / (L * L);
        femEnd -= (pPerpDown * a * a * b) / (L * L);
      }
    } else if (load.type === 'distributed') {
      const rs = Math.max(0, Math.min(1, Math.min(load.startRatio, load.endRatio)));
      const re = Math.max(0, Math.min(1, Math.max(load.startRatio, load.endRatio)));
      const qS = load.startRatio <= load.endRatio ? load.startMag : load.endMag;
      const qE = load.startRatio <= load.endRatio ? load.endMag : load.startMag;
      const x1 = rs * L;
      const x2 = re * L;
      const span = x2 - x1;
      if (span < 1e-6) continue;

      const mid = 0.5 * (x1 + x2);
      const half = 0.5 * span;
      let intStart = 0;
      let intEnd = 0;
      for (let g = 0; g < GL_POINTS.length; g += 1) {
        const x = mid + half * GL_POINTS[g];
        const t = (x - x1) / span;
        const qVal = qS + (qE - qS) * t;
        const vec = resolveDistributedLoadVector(load.direction, qVal, cos, sin);
        const qPerpDown = vec.qPerp;
        const w = half * GL_WEIGHTS[g];
        const b = L - x;
        intStart += w * qPerpDown * ((x * b * b) / (L * L));
        intEnd += w * qPerpDown * ((x * x * b) / (L * L));
      }
      femStart += intStart;
      femEnd -= intEnd;
    } else if (load.type === 'moment') {
      const a = Math.max(0, Math.min(1, load.positionRatio)) * L;
      const b = L - a;
      const M0 = load.magnitude; // +CCW external moment
      if (a > 1e-6 && b > 1e-6 && Math.abs(M0) > 1e-9) {
        // Exact FEM for external CCW moment M0 at a from start, b from end
        femStart += (M0 * b * (2 * a - b)) / (L * L);
        femEnd += (M0 * a * (2 * b - a)) / (L * L);
      }
    }
  }

  return { femStart, femEnd };
}

function getFemNodalRotation(result: AnalysisResult, nodeId: string): { dx: number; dy: number; rz: number } {
  const fn = result.femNodes.find((n) => n.isOriginalNode && n.id === nodeId);
  if (fn) return { dx: fn.dx, dy: fn.dy, rz: fn.rz };
  // Fallback: match by label/coordinates if FEM node IDs carry prefixes
  const fallback = result.femNodes.find((n) => n.id.includes(nodeId));
  return fallback ? { dx: fallback.dx, dy: fallback.dy, rz: fallback.rz } : { dx: 0, dy: 0, rz: 0 };
}

export function computeIndeterminateMethods(
  model: StructuralModel,
  result: AnalysisResult
): IndeterminateMethodsResult {
  if (model.structureType === 'truss') {
    return {
      applicable: false,
      reason: 'Metode Cross dan Slope Deflection khusus untuk balok dan portal lentur (bukan rangka batang aksial murni).',
      hasSignificantSway: false,
      memberEndKeys: [],
      members: [],
      cycles: [],
      iterationsUsed: 0,
      converged: false,
      slopeDeflection: [],
      jointChecks: [],
      maxCrossVsSlopeDiffKNm: 0,
    };
  }

  const flexuralMembers = model.members.filter((m) => m.memberType !== 'truss');
  if (flexuralMembers.length === 0 || !result.valid) {
    return {
      applicable: false,
      reason: 'Struktur harus stabil dan memiliki minimal satu elemen lentur (balok/kolom) untuk analisis Metode Cross & Slope Deflection.',
      hasSignificantSway: false,
      memberEndKeys: [],
      members: [],
      cycles: [],
      iterationsUsed: 0,
      converged: false,
      slopeDeflection: [],
      jointChecks: [],
      maxCrossVsSlopeDiffKNm: 0,
    };
  }

  const nodeMap = new Map(model.nodes.map((n) => [n.id, n]));
  const degreeMap = new Map<string, number>();
  for (const m of flexuralMembers) {
    degreeMap.set(m.startNodeId, (degreeMap.get(m.startNodeId) || 0) + 1);
    degreeMap.set(m.endNodeId, (degreeMap.get(m.endNodeId) || 0) + 1);
  }

  // Detect whether a joint is an exterior pinned/roller end (allows modified 3EI/L stiffness)
  const isFreePinnedEnd = (nodeId: string): boolean => {
    const node = nodeMap.get(nodeId);
    if (!node) return false;
    const deg = degreeMap.get(nodeId) || 0;
    const pinnedLike = node.support === 'pin' || node.support === 'roller' || node.support === 'roller_x';
    return deg === 1 && pinnedLike;
  };

  // Detect whether a joint is fixed (DF = 0, absorbs all moment)
  const isFixedJoint = (nodeId: string): boolean => {
    const node = nodeMap.get(nodeId);
    return node?.support === 'fixed';
  };

  // Check if any member experiences noticeable lateral sway / chord drift
  let maxAbsPsi = 0;
  const memberProps: MemberCrossProperty[] = [];
  const stiffnessSumByNode = new Map<string, number>();

  for (const m of flexuralMembers) {
    const n1 = nodeMap.get(m.startNodeId);
    const n2 = nodeMap.get(m.endNodeId);
    if (!n1 || !n2) continue;

    const dx = n2.x - n1.x;
    const dy = n2.y - n1.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const cos = dx / L;
    const sin = dy / L;

    const EI_kNm2 = m.E * m.I * 0.01; // GPa * cm^4 * 0.01 = kN*m^2
    const u1 = getFemNodalRotation(result, m.startNodeId);
    const u2 = getFemNodalRotation(result, m.endNodeId);
    const v1Local = -sin * u1.dx + cos * u1.dy;
    const v2Local = -sin * u2.dx + cos * u2.dy;
    const psi = (v2Local - v1Local) / L;
    if (Math.abs(psi) > maxAbsPsi) maxAbsPsi = Math.abs(psi);

    const endFreePin = isFreePinnedEnd(m.endNodeId);
    const startFreePin = isFreePinnedEnd(m.startNodeId);

    const isModifiedStart = endFreePin && !startFreePin;
    const isModifiedEnd = startFreePin && !endFreePin;

    const kStart = ((isModifiedStart ? 3 : 4) * EI_kNm2) / L;
    const kEnd = ((isModifiedEnd ? 3 : 4) * EI_kNm2) / L;

    let { femStart, femEnd } = computeMemberFixedEndMoments(m, n1, n2, model);

    // Apply modified FEM release when far end is a simple exterior pin/roller
    if (isModifiedStart) {
      femStart = femStart - 0.5 * femEnd;
      femEnd = 0;
    } else if (isModifiedEnd) {
      femEnd = femEnd - 0.5 * femStart;
      femStart = 0;
    }

    if (!isFixedJoint(m.startNodeId) && !startFreePin) {
      stiffnessSumByNode.set(m.startNodeId, (stiffnessSumByNode.get(m.startNodeId) || 0) + kStart);
    }
    if (!isFixedJoint(m.endNodeId) && !endFreePin) {
      stiffnessSumByNode.set(m.endNodeId, (stiffnessSumByNode.get(m.endNodeId) || 0) + kEnd);
    }

    memberProps.push({
      memberId: m.id,
      memberLabel: m.label,
      startNodeId: m.startNodeId,
      startLabel: n1.label,
      endNodeId: m.endNodeId,
      endLabel: n2.label,
      length: L,
      EI_kNm2,
      stiffnessStart: kStart,
      stiffnessEnd: kEnd,
      isModifiedStart,
      isModifiedEnd,
      dfStart: 0,
      dfEnd: 0,
      cofStartToEnd: isModifiedStart ? 0 : 0.5,
      cofEndToStart: isModifiedEnd ? 0 : 0.5,
      femStart,
      femEnd,
      finalCrossStart: femStart,
      finalCrossEnd: femEnd,
    });
  }

  // Assign Distribution Factors (DF)
  for (const mp of memberProps) {
    if (isFixedJoint(mp.startNodeId)) {
      mp.dfStart = 0;
    } else if (isFreePinnedEnd(mp.startNodeId)) {
      mp.dfStart = 1;
    } else {
      const denom = stiffnessSumByNode.get(mp.startNodeId) || 1;
      mp.dfStart = mp.stiffnessStart / denom;
    }

    if (isFixedJoint(mp.endNodeId)) {
      mp.dfEnd = 0;
    } else if (isFreePinnedEnd(mp.endNodeId)) {
      mp.dfEnd = 1;
    } else {
      const denom = stiffnessSumByNode.get(mp.endNodeId) || 1;
      mp.dfEnd = mp.stiffnessEnd / denom;
    }
  }

  // Build ordered member-end columns
  const memberEndKeys: IndeterminateMethodsResult['memberEndKeys'] = [];
  for (const mp of memberProps) {
    memberEndKeys.push({
      key: `${mp.memberId}_start`,
      label: `M_${mp.startLabel}${mp.endLabel}`,
      memberId: mp.memberId,
      nodeId: mp.startNodeId,
      nodeLabel: mp.startLabel,
    });
    memberEndKeys.push({
      key: `${mp.memberId}_end`,
      label: `M_${mp.endLabel}${mp.startLabel}`,
      memberId: mp.memberId,
      nodeId: mp.endNodeId,
      nodeLabel: mp.endLabel,
    });
  }

  // Initialize Cross Moment Distribution table
  const totals: Record<string, number> = {};
  const initFemValues: Record<string, number> = {};
  for (const mp of memberProps) {
    const sk = `${mp.memberId}_start`;
    const ek = `${mp.memberId}_end`;
    initFemValues[sk] = mp.femStart;
    initFemValues[ek] = mp.femEnd;
    totals[sk] = mp.femStart;
    totals[ek] = mp.femEnd;
  }

  // Account for external nodal moments applied at interior joints
  const externalNodalMoment = new Map<string, number>();
  for (const l of model.loads) {
    if (l.type === 'nodal' && Math.abs(l.mz) > 1e-6) {
      externalNodalMoment.set(l.nodeId, (externalNodalMoment.get(l.nodeId) || 0) + l.mz);
    }
  }

  // Pending unbalanced carry-over moments per member end
  let pending: Record<string, number> = { ...initFemValues };
  const cycles: CrossCycleRow[] = [
    {
      step: 'FEM (Momen Primer)',
      type: 'FEM',
      values: { ...initFemValues },
      maxResidual: 0,
    },
  ];

  // Add external nodal moments to joint unbalance tracking (once at cycle 1)
  const appliedNodal = new Set<string>();
  const MAX_CYCLES = 16;
  let iterationsUsed = 0;
  let converged = false;

  const freeJointIds = model.nodes
    .filter((n) => !isFixedJoint(n.id) && (degreeMap.get(n.id) || 0) > 0)
    .map((n) => n.id);

  for (let c = 1; c <= MAX_CYCLES; c += 1) {
    const distRow: Record<string, number> = {};
    const carryRow: Record<string, number> = {};
    const nextPending: Record<string, number> = {};
    let maxUnbal = 0;

    for (const jId of freeJointIds) {
      // Skip already-released exterior pins (their DF = 1, handled via modified stiffness)
      if (isFreePinnedEnd(jId) && Math.abs(externalNodalMoment.get(jId) || 0) < 1e-6) continue;

      let unbal = 0;
      for (const mp of memberProps) {
        if (mp.startNodeId === jId) unbal += pending[`${mp.memberId}_start`] || 0;
        if (mp.endNodeId === jId) unbal += pending[`${mp.memberId}_end`] || 0;
      }
      if (!appliedNodal.has(jId)) {
        unbal -= externalNodalMoment.get(jId) || 0;
        appliedNodal.add(jId);
      }

      if (Math.abs(unbal) > maxUnbal) maxUnbal = Math.abs(unbal);
      if (Math.abs(unbal) < 1e-6) continue;

      for (const mp of memberProps) {
        if (mp.startNodeId === jId && mp.dfStart > 0) {
          const dVal = -unbal * mp.dfStart;
          const sk = `${mp.memberId}_start`;
          const ek = `${mp.memberId}_end`;
          distRow[sk] = (distRow[sk] || 0) + dVal;
          totals[sk] = (totals[sk] || 0) + dVal;
          if (mp.cofStartToEnd > 0) {
            const coVal = dVal * mp.cofStartToEnd;
            carryRow[ek] = (carryRow[ek] || 0) + coVal;
            nextPending[ek] = (nextPending[ek] || 0) + coVal;
            totals[ek] = (totals[ek] || 0) + coVal;
          }
        }
        if (mp.endNodeId === jId && mp.dfEnd > 0) {
          const dVal = -unbal * mp.dfEnd;
          const ek = `${mp.memberId}_end`;
          const sk = `${mp.memberId}_start`;
          distRow[ek] = (distRow[ek] || 0) + dVal;
          totals[ek] = (totals[ek] || 0) + dVal;
          if (mp.cofEndToStart > 0) {
            const coVal = dVal * mp.cofEndToStart;
            carryRow[sk] = (carryRow[sk] || 0) + coVal;
            nextPending[sk] = (nextPending[sk] || 0) + coVal;
            totals[sk] = (totals[sk] || 0) + coVal;
          }
        }
      }
    }

    iterationsUsed = c;
    if (Object.keys(distRow).length > 0) {
      cycles.push({
        step: `Distribusi #${c}`,
        type: 'Balance',
        values: distRow,
        maxResidual: maxUnbal,
      });
    }
    if (Object.keys(carryRow).length > 0) {
      cycles.push({
        step: `Induksi / Carry-Over #${c}`,
        type: 'Carry-Over',
        values: carryRow,
        maxResidual: maxUnbal,
      });
    }

    pending = nextPending;
    if (maxUnbal < 0.01) {
      converged = true;
      break;
    }
  }

  cycles.push({
    step: 'Total Momen Akhir Cross',
    type: 'Total',
    values: { ...totals },
    maxResidual: 0,
  });

  for (const mp of memberProps) {
    mp.finalCrossStart = totals[`${mp.memberId}_start`] || 0;
    mp.finalCrossEnd = totals[`${mp.memberId}_end`] || 0;
  }

  // Exact Slope Deflection verification using full FEM nodal displacements & rotations
  const slopeDeflection: SlopeDeflectionMemberResult[] = [];
  let maxCrossVsSlopeDiffKNm = 0;

  for (const m of flexuralMembers) {
    const n1 = nodeMap.get(m.startNodeId);
    const n2 = nodeMap.get(m.endNodeId);
    if (!n1 || !n2) continue;
    const dx = n2.x - n1.x;
    const dy = n2.y - n1.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const cos = dx / L;
    const sin = dy / L;

    const EI_kNm2 = m.E * m.I * 0.01;
    const { femStart, femEnd } = computeMemberFixedEndMoments(m, n1, n2, model);
    const u1 = getFemNodalRotation(result, m.startNodeId);
    const u2 = getFemNodalRotation(result, m.endNodeId);
    const v1Local = -sin * u1.dx + cos * u1.dy;
    const v2Local = -sin * u2.dx + cos * u2.dy;
    const psi = (v2Local - v1Local) / L;

    const k2 = (2 * EI_kNm2) / L;
    const mStart = femStart + k2 * (2 * u1.rz + u2.rz - 3 * psi);
    const mEnd = femEnd + k2 * (u1.rz + 2 * u2.rz - 3 * psi);

    const crossMatch = memberProps.find((p) => p.memberId === m.id);
    if (crossMatch) {
      maxCrossVsSlopeDiffKNm = Math.max(
        maxCrossVsSlopeDiffKNm,
        Math.abs(crossMatch.finalCrossStart - mStart),
        Math.abs(crossMatch.finalCrossEnd - mEnd)
      );
    }

    slopeDeflection.push({
      memberId: m.id,
      memberLabel: m.label,
      startLabel: n1.label,
      endLabel: n2.label,
      length: L,
      EI_kNm2,
      thetaStartRad: u1.rz,
      thetaEndRad: u2.rz,
      chordDriftPsiRad: psi,
      femStart,
      femEnd,
      mStart,
      mEnd,
      equationStartLatex: `M_{${n1.label}${n2.label}} = ${f2(femStart)} + \\frac{2EI}{${f2(L)}}(2\\theta_{${n1.label}} + \\theta_{${n2.label}} - 3\\psi) = ${f2(mStart)}\\text{ kNm}`,
      equationEndLatex: `M_{${n2.label}${n1.label}} = ${f2(femEnd)} + \\frac{2EI}{${f2(L)}}(\\theta_{${n1.label}} + 2\\theta_{${n2.label}} - 3\\psi) = ${f2(mEnd)}\\text{ kNm}`,
      equationStartPlain: `M_${n1.label}${n2.label} = ${f2(femStart)} + (2EI/${f2(L)})*(2*${f4(u1.rz)} + ${f4(u2.rz)} - 3*${f4(psi)}) = ${f2(mStart)} kNm`,
      equationEndPlain: `M_${n2.label}${n1.label} = ${f2(femEnd)} + (2EI/${f2(L)})*(${f4(u1.rz)} + 2*${f4(u2.rz)} - 3*${f4(psi)}) = ${f2(mEnd)} kNm`,
    });
  }

  // Joint moment equilibrium checks
  const jointChecks: JointEquilibriumCheck[] = freeJointIds.map((jId) => {
    const node = nodeMap.get(jId)!;
    const extM = externalNodalMoment.get(jId) || 0;
    let sumCross = -extM;
    let sumSD = -extM;
    for (const mp of memberProps) {
      if (mp.startNodeId === jId) sumCross += mp.finalCrossStart;
      if (mp.endNodeId === jId) sumCross += mp.finalCrossEnd;
    }
    for (const sd of slopeDeflection) {
      const m = flexuralMembers.find((fm) => fm.id === sd.memberId);
      if (!m) continue;
      if (m.startNodeId === jId) sumSD += sd.mStart;
      if (m.endNodeId === jId) sumSD += sd.mEnd;
    }
    return {
      nodeId: jId,
      label: node.label,
      sumMomentCross: sumCross,
      sumMomentSlopeDefl: sumSD,
      balanced: Math.abs(sumSD) < 0.05,
    };
  });

  return {
    applicable: true,
    hasSignificantSway: maxAbsPsi > 1e-4,
    memberEndKeys,
    members: memberProps,
    cycles,
    iterationsUsed,
    converged,
    slopeDeflection,
    jointChecks,
    maxCrossVsSlopeDiffKNm,
  };
}
