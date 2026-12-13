import type {
  AnalysisResult,
  CriticalPoint,
  DiagramSample,
  DistributedLoad,
  FemElementResult,
  FemNodeResult,
  InstabilityDiagnostic,
  MemberDiagramResult,
  MomentLoad,
  NodalLoad,
  NodeReaction,
  PointLoad,
  StructuralLoad,
  StructuralMember,
  StructuralModel,
  StructuralNode,
  SupportType,
} from './types';
import { resolveDistributedLoadVector, resolvePointLoadVector } from './loadVectors';
import { generateSolutionSteps } from './steps';

interface InternalNode {
  id: string;
  label: string;
  x: number;
  y: number;
  support: SupportType;
  isOriginal: boolean;
  originalNodeId?: string;
  rotationalRestrainedOnly?: boolean;
}

interface InternalElement {
  id: string;
  elementNumber: number;
  label: string;
  memberId: string;
  member: StructuralMember;
  startIdx: number;
  endIdx: number;
  rStart: number;
  rEnd: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  L: number;
  cos: number;
  sin: number;
  angleRad: number;
  isTruss: boolean;
  qPerp1: number; // kN/m (+ downward in local -y')
  qPerp2: number;
  qAxial1: number; // kN/m (+ in local +x')
  qAxial2: number;
  kLocal: number[][];
  T: number[][];
  fEqLocal: number[];
}

function createZeroMatrix(rows: number, cols: number): number[][] {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

function matMul(A: number[][], B: number[][]): number[][] {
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

function transpose(A: number[][]): number[][] {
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

function matVecMul(A: number[][], v: number[]): number[] {
  return A.map((row) => row.reduce((sum, val, j) => sum + val * v[j], 0));
}

function solveLinearSystem(
  A: number[][],
  b: number[]
): { ok: boolean; x: number[]; minPivotRatio: number; failedCol?: number } {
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

  const x = new Array<number>(n).fill(0);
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

function diagnoseInstability(
  model: StructuralModel,
  internalNodes: InternalNode[],
  internalElements: InternalElement[],
  freeDofs: number[],
  failedCol: number | undefined
): InstabilityDiagnostic {
  const reasons: string[] = [];
  const fixSuggestions: string[] = [];
  const unrestrainedAxes: Array<'Fx' | 'Fy' | 'Mz'> = [];

  const supportedNodes = model.nodes.filter((n) => n.support !== 'none');
  const hasUx = supportedNodes.some(
    (n) => n.support === 'pin' || n.support === 'roller_x' || n.support === 'fixed'
  );
  const hasUy = supportedNodes.some(
    (n) => n.support === 'pin' || n.support === 'roller' || n.support === 'fixed'
  );
  const hasFixed = supportedNodes.some((n) => n.support === 'fixed');

  const uyXCoords = new Set(
    supportedNodes
      .filter((n) => n.support === 'pin' || n.support === 'roller' || n.support === 'fixed')
      .map((n) => n.x.toFixed(3))
  );
  const uxYCoords = new Set(
    supportedNodes
      .filter((n) => n.support === 'pin' || n.support === 'roller_x' || n.support === 'fixed')
      .map((n) => n.y.toFixed(3))
  );

  if (!hasUx) {
    unrestrainedAxes.push('Fx');
    reasons.push(
      'Tidak ada tumpuan yang menahan pergeseran horizontal arah X (ΣFx): semua tumpuan terdeteksi hanya sebagai rol vertikal atau bebas.'
    );
    fixSuggestions.push(
      'Ubah minimal satu tumpuan rol (misalnya tumpuan kiri atau kanan) menjadi tumpuan SENDI (Pin) atau JEPIT (Fixed) agar arah X tertahan.'
    );
  }
  if (!hasUy) {
    unrestrainedAxes.push('Fy');
    reasons.push(
      'Tidak ada tumpuan yang menahan arah vertikal Y (ΣFy), sehingga struktur bebas jatuh/bergerak vertikal.'
    );
    fixSuggestions.push('Tambahkan minimal satu tumpuan vertikal (Sendi atau Rol vertikal).');
  }
  if (!hasFixed && uyXCoords.size < 2 && uxYCoords.size < 2) {
    unrestrainedAxes.push('Mz');
    reasons.push(
      'Seluruh reaksi tumpuan sejajar atau bekerja pada satu titik/garis yang sama (konkuren), sehingga tidak dapat menahan momen guling (ΣMz).'
    );
    fixSuggestions.push(
      'Tambahkan tumpuan pada koordinat X yang berbeda (minimal bentang terpisah) atau ubah tumpuan menjadi Jepit (Fixed).'
    );
  }

  // Check connectivity across internalNodes
  const adj = new Map<number, number[]>();
  for (let i = 0; i < internalNodes.length; i++) adj.set(i, []);
  for (const el of internalElements) {
    adj.get(el.startIdx)?.push(el.endIdx);
    adj.get(el.endIdx)?.push(el.startIdx);
  }
  const visited = new Set<number>();
  let disconnectedComponents = 0;
  for (let i = 0; i < internalNodes.length; i++) {
    if (visited.has(i)) continue;
    disconnectedComponents += 1;
    const queue = [i];
    visited.add(i);
    const compLabels: string[] = [];
    let compHasSupport = false;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const nd = internalNodes[cur];
      if (nd.isOriginal) compLabels.push(nd.label);
      if (nd.support !== 'none') compHasSupport = true;
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (!compHasSupport && compLabels.length > 0) {
      reasons.push(
        `Simpul / sub-bagian (${compLabels.slice(0, 6).join(', ')}) terpisah dan tidak terhubung ke tumpuan mana pun.`
      );
      fixSuggestions.push(
        `Hubungkan simpul ${compLabels[0]} dengan elemen batang pengikat atau berikan tumpuan pada sub-struktur tersebut.`
      );
    }
  }

  if (model.structureType === 'truss' || model.members.every((m) => m.memberType === 'truss')) {
    let rCount = 0;
    for (const n of model.nodes) {
      if (n.support === 'pin') rCount += 2;
      else if (n.support === 'roller' || n.support === 'roller_x') rCount += 1;
      else if (n.support === 'fixed') rCount += 3;
    }
    const deficit = 2 * model.nodes.length - (model.members.length + rCount);
    if (deficit > 0) {
      reasons.push(
        `Rangka batang kekurangan kekangan (m + r = ${model.members.length} + ${rCount} = ${
          model.members.length + rCount
        } < 2j = ${2 * model.nodes.length}, kurang ${deficit} batang/reaksi).`
      );
      fixSuggestions.push(
        `Tambahkan ${deficit} batang diagonal pengaku pada panel segi empat yang belum membentuk segitiga stabil atau periksa jenis tumpuan.`
      );
    }
  }

  let unstableNodeId: string | undefined;
  let unstableNodeLabel: string | undefined;
  let unstableDofType: 'ux' | 'uy' | 'rz' | undefined;
  if (failedCol !== undefined && failedCol >= 0 && failedCol < freeDofs.length) {
    const globalDof = freeDofs[failedCol];
    const nodeIdx = Math.floor(globalDof / 3);
    const dofOffset = globalDof % 3;
    const nd = internalNodes[nodeIdx];
    if (nd) {
      const displayLabel = nd.isOriginal
        ? `simpul "${nd.label}"`
        : `titik mesh ${nd.label.replace(/\.(\d+)$/, ' (segmen $1)')}`;
      unstableNodeId = nd.id;
      unstableNodeLabel = nd.isOriginal ? nd.label : nd.label.replace(/\.(\d+)$/, ' (segmen $1)');
      unstableDofType = dofOffset === 0 ? 'ux' : dofOffset === 1 ? 'uy' : 'rz';
      reasons.push(
        `Titik singular matriks kekakuan [Kff] terdeteksi pada ${displayLabel} derajat kebebasan ${unstableDofType} (${
          unstableDofType === 'ux'
            ? 'pergeseran arah X'
            : unstableDofType === 'uy'
              ? 'pergeseran arah Y'
              : 'rotasi sendi/momen'
        }).`
      );
    }
  }

  if (reasons.length === 0) {
    reasons.push(
      'Terdapat mekanisme lokal atau sub-panel tanpa kekakuan lentur/diagonal yang menyebabkan matriks kekakuan [Kff] singular.'
    );
  }
  if (fixSuggestions.length === 0) {
    fixSuggestions.push(
      'Periksa sambungan setiap simpul, pastikan minimal 3 reaksi tumpuan tak sejajar/tak konkuren, dan setiap panel rangka batang membentuk segitiga.'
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
    stabilizedPreviewUsed: true,
  };
}

function cleanZero(val: number, tol = 1e-7): number {
  return Math.abs(val) < tol ? 0 : val;
}

function classifyDeterminacy(model: StructuralModel): AnalysisResult['determinacy'] {
  const { nodes, members, structureType } = model;
  let rCount = 0;
  for (const n of nodes) {
    if (n.support === 'pin') rCount += 2;
    else if (n.support === 'roller' || n.support === 'roller_x') rCount += 1;
    else if (n.support === 'fixed') rCount += 3;
  }

  if (structureType === 'truss' || members.every((m) => m.memberType === 'truss')) {
    const m = members.length;
    const j = nodes.length;
    const deg = m + rCount - 2 * j;
    if (deg < 0 || rCount < 3) {
      return {
        degree: deg,
        classification: 'Tidak Stabil',
        methodUsed: 'Direct Stiffness Method (2D Truss)',
        explanation: `Derajat ketidakpastian m + r - 2j = ${m} + ${rCount} - 2(${j}) = ${deg} (< 0 atau reaksi < 3), struktur kurang kekangan.`,
      };
    }
    if (deg === 0) {
      return {
        degree: 0,
        classification: 'Statis Tertentu',
        methodUsed: 'Metode Titik Buhul & Direct Stiffness Method',
        explanation: `Memenuhi m + r = 2j (${m} + ${rCount} = ${2 * j}). Dapat diselesaikan dengan keseimbangan titik buhul dan diverifikasi penuh dengan FEM.`,
      };
    }
    return {
      degree: deg,
      classification: 'Statis Tak Tentu',
      methodUsed: 'Direct Stiffness Method (2D Truss FEM)',
      explanation: `Derajat ketidaktentuan statis = m + r - 2j = ${deg} > 0. Diselesaikan menggunakan metode kekakuan matriks (FEM).`,
    };
  }

  // Beam / Frame
  const hinges = nodes.filter((n) => n.hinge).length;
  // For general 2D frame/beam: degree = 3*m + r - 3*j - hinges
  const m = members.length;
  const j = nodes.length;
  const deg = 3 * m + rCount - 3 * j - hinges;

  if (rCount < 3 || deg < 0) {
    return {
      degree: deg,
      classification: 'Tidak Stabil',
      methodUsed: 'Euler-Bernoulli 2D Frame FEM',
      explanation: `Jumlah reaksi tumpuan (${rCount}) atau derajat kebebasan (3m + r - 3j = ${deg}) tidak memenuhi syarat stabilitas minimum (≥ 3 reaksi tak konkuren/tak sejajar).`,
    };
  }

  if (deg === 0) {
    return {
      degree: 0,
      classification: 'Statis Tertentu',
      methodUsed: 'Persamaan Keseimbangan & Euler-Bernoulli FEM',
      explanation: `Derajat ketidaktentuan = 3m + r - 3j = 3(${m}) + ${rCount} - 3(${j}) = 0. Reaksi tumpuan dapat dihitung langsung dari ΣFx=0, ΣFy=0, ΣM=0, dan deformasi dihitung dengan metode elemen hingga.`,
    };
  }

  return {
    degree: deg,
    classification: 'Statis Tak Tentu',
    methodUsed: 'Direct Stiffness Method / Finite Element Method',
    explanation: `Derajat ketidaktentuan statis = 3m + r - 3j = ${deg} > 0. Persamaan keseimbangan saja tidak mencukupi sehingga diselesaikan dengan matriks kekakuan global [K]{u}={F}.`,
  };
}

export function solveStructure(model: StructuralModel): AnalysisResult {
  const warnings: string[] = [];
  const determinacy = classifyDeterminacy(model);

  const emptyFailure = (msg: string): AnalysisResult => ({
    valid: false,
    error: msg,
    warnings,
    determinacy: {
      ...determinacy,
      classification: 'Tidak Stabil',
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
      maxStressMPa: 0,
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
      classification: 'Tidak Stabil',
      methodUsed: determinacy.methodUsed,
    },
  });

  if (model.nodes.length < 2 || model.members.length < 1) {
    return emptyFailure('Model struktur membutuhkan minimal 2 titik simpul (node) dan 1 elemen batang.');
  }

  const nodeMap = new Map<string, StructuralNode>();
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

  // Build FEM mesh nodes & elements
  const internalNodes: InternalNode[] = [];
  const originalNodeIdxMap = new Map<string, number>();

  const flexuralOverrideSet = new Set<string>();
  for (const l of model.loads) {
    if (l.type !== 'nodal' && l.memberId) {
      flexuralOverrideSet.add(l.memberId);
    }
  }

  for (const n of model.nodes) {
    const idx = internalNodes.length;
    originalNodeIdxMap.set(n.id, idx);
    const connectedMembers = model.members.filter(
      (m) => m.startNodeId === n.id || m.endNodeId === n.id
    );
    const allTruss =
      connectedMembers.length > 0 &&
      connectedMembers.every((m) => m.memberType === 'truss' && !flexuralOverrideSet.has(m.id));
    internalNodes.push({
      id: n.id,
      label: n.label,
      x: n.x,
      y: n.y,
      support: n.support,
      isOriginal: true,
      originalNodeId: n.id,
      rotationalRestrainedOnly: allTruss,
    });
  }

  const meshCount = Math.max(1, Math.min(24, Math.round(model.meshRefinement || 8)));
  const internalElements: InternalElement[] = [];

  // Track nodal point loads & moment loads placed on member interiors
  const intermediateNodalLoads: Array<{
    nodeIdx: number;
    fx: number;
    fy: number;
    mz: number;
  }> = [];

  for (const member of model.members) {
    const ns = nodeMap.get(member.startNodeId)!;
    const ne = nodeMap.get(member.endNodeId)!;
    const totalLen = Math.hypot(ne.x - ns.x, ne.y - ns.y);
    const cos = (ne.x - ns.x) / totalLen;
    const sin = (ne.y - ns.y) / totalLen;
    const angleRad = Math.atan2(ne.y - ns.y, ne.x - ns.x);
    const memberLoads = model.loads.filter(
      (l): l is PointLoad | DistributedLoad | MomentLoad =>
        l.type !== 'nodal' && l.memberId === member.id
    );
    const isTruss = member.memberType === 'truss' && memberLoads.length === 0;

    const splitSet = new Set<number>([0, 1]);

    if (!isTruss) {
      for (let i = 1; i < meshCount; i++) {
        splitSet.add(Number((i / meshCount).toFixed(6)));
      }
      for (const l of memberLoads) {
        if (l.type === 'point' || l.type === 'moment') {
          const r = Math.max(0, Math.min(1, l.positionRatio));
          splitSet.add(Number(r.toFixed(6)));
        } else if (l.type === 'distributed') {
          const rs = Math.max(0, Math.min(1, Math.min(l.startRatio, l.endRatio)));
          const re = Math.max(0, Math.min(1, Math.max(l.startRatio, l.endRatio)));
          splitSet.add(Number(rs.toFixed(6)));
          splitSet.add(Number(re.toFixed(6)));
        }
      }
    }

    const sortedRatios = Array.from(splitSet).sort((a, b) => a - b);
    const ratios: number[] = [sortedRatios[0]];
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

    const ratioToNodeIdx = new Map<number, number>();
    ratioToNodeIdx.set(0, originalNodeIdxMap.get(member.startNodeId)!);
    ratioToNodeIdx.set(1, originalNodeIdxMap.get(member.endNodeId)!);

    for (let i = 1; i < ratios.length - 1; i++) {
      const r = ratios[i];
      const idx = internalNodes.length;
      internalNodes.push({
        id: `${member.id}_n${i}`,
        label: `${member.label}.${i}`,
        x: ns.x + r * (ne.x - ns.x),
        y: ns.y + r * (ne.y - ns.y),
        support: 'none',
        isOriginal: false,
        rotationalRestrainedOnly: isTruss,
      });
      ratioToNodeIdx.set(r, idx);
    }

    // Helper to snap a ratio to nearest node index in this member
    const findNodeIdxAtRatio = (targetR: number): number => {
      let bestR = ratios[0];
      let bestDiff = Math.abs(targetR - bestR);
      for (const r of ratios) {
        const diff = Math.abs(targetR - r);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestR = r;
        }
      }
      return ratioToNodeIdx.get(bestR)!;
    };

    // Assign member point loads and moment loads to exact split nodes
    for (const l of memberLoads) {
      if (l.type === 'point') {
        const idx = findNodeIdxAtRatio(Math.max(0, Math.min(1, l.positionRatio)));
        const { fx, fy } = resolvePointLoadVector(l.magnitude, l.angleDeg);
        intermediateNodalLoads.push({ nodeIdx: idx, fx, fy, mz: 0 });
      } else if (l.type === 'moment') {
        const idx = findNodeIdxAtRatio(Math.max(0, Math.min(1, l.positionRatio)));
        intermediateNodalLoads.push({ nodeIdx: idx, fx: 0, fy: 0, mz: l.magnitude });
      }
    }

    const EA = member.E * member.A * 100; // kN
    const EI = member.E * member.I * 0.01; // kNm^2

    for (let i = 0; i < ratios.length - 1; i++) {
      const r1 = ratios[i];
      const r2 = ratios[i + 1];
      const n1Idx = ratioToNodeIdx.get(r1)!;
      const n2Idx = ratioToNodeIdx.get(r2)!;
      const n1 = internalNodes[n1Idx];
      const n2 = internalNodes[n2Idx];
      const Le = Math.hypot(n2.x - n1.x, n2.y - n1.y);

      // Compute distributed load local projections at r1 and r2 across all directions
      let qPerp1 = 0;
      let qPerp2 = 0;
      let qAxial1 = 0;
      let qAxial2 = 0;
      for (const l of memberLoads) {
        if (l.type !== 'distributed') continue;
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
        const k11 = (12 * EI) / (Le * Le * Le);
        const k12 = (6 * EI) / (Le * Le);
        const k22 = (4 * EI) / Le;
        const k24 = (2 * EI) / Le;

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
        // Minimal rotational stabilization for truss member local DOF (node rz is restrained anyway)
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

      const fEqLocal = isTruss
        ? [
            Le * (qAxial1 / 3 + qAxial2 / 6),
            -Le * (qPerp1 / 2 + qPerp2 / 2) * 0,
            0,
            Le * (qAxial1 / 6 + qAxial2 / 3),
            0,
            0,
          ]
        : [
            Le * (qAxial1 / 3 + qAxial2 / 6),
            -Le * ((7 / 20) * qPerp1 + (3 / 20) * qPerp2),
            -Le * Le * ((1 / 20) * qPerp1 + (1 / 30) * qPerp2),
            Le * (qAxial1 / 6 + qAxial2 / 3),
            -Le * ((3 / 20) * qPerp1 + (7 / 20) * qPerp2),
            Le * Le * ((1 / 30) * qPerp1 + (1 / 20) * qPerp2),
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
        fEqLocal,
      });
    }
  }

  const numNodes = internalNodes.length;
  const totalDof = numNodes * 3;
  const K = createZeroMatrix(totalDof, totalDof);
  const F = new Array<number>(totalDof).fill(0);

  // Assemble global stiffness matrix and equivalent nodal load vector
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
      el.endIdx * 3 + 2,
    ];

    for (let i = 0; i < 6; i++) {
      F[dofs[i]] += fEqGlobal[i];
      for (let j = 0; j < 6; j++) {
        K[dofs[i]][dofs[j]] += kGlobal[i][j];
      }
    }
  }

  // Add direct nodal loads
  for (const l of model.loads) {
    if (l.type === 'nodal') {
      const idx = originalNodeIdxMap.get(l.nodeId);
      if (idx !== undefined) {
        F[idx * 3] += l.fx;
        F[idx * 3 + 1] += l.fy;
        F[idx * 3 + 2] += l.mz;
      }
    }
  }

  // Add intermediate point/moment loads
  for (const nl of intermediateNodalLoads) {
    F[nl.nodeIdx * 3] += nl.fx;
    F[nl.nodeIdx * 3 + 1] += nl.fy;
    F[nl.nodeIdx * 3 + 2] += nl.mz;
  }

  // Identify restrained DOFs
  const restrained = new Array<boolean>(totalDof).fill(false);
  for (let i = 0; i < numNodes; i++) {
    const node = internalNodes[i];
    if (node.support === 'pin') {
      restrained[i * 3] = true;
      restrained[i * 3 + 1] = true;
    } else if (node.support === 'roller') {
      restrained[i * 3 + 1] = true;
    } else if (node.support === 'roller_x') {
      restrained[i * 3] = true;
    } else if (node.support === 'fixed') {
      restrained[i * 3] = true;
      restrained[i * 3 + 1] = true;
      restrained[i * 3 + 2] = true;
    }
    if (node.rotationalRestrainedOnly) {
      restrained[i * 3 + 2] = true;
    }
  }

  const freeDofs: number[] = [];
  for (let d = 0; d < totalDof; d++) {
    if (!restrained[d]) freeDofs.push(d);
  }

  if (freeDofs.length === 0) {
    warnings.push('Semua derajat kebebasan terkekang (struktur kaku total).');
  }

  const Kff = createZeroMatrix(freeDofs.length, freeDofs.length);
  const Ff = new Array<number>(freeDofs.length).fill(0);
  for (let i = 0; i < freeDofs.length; i++) {
    Ff[i] = F[freeDofs[i]];
    for (let j = 0; j < freeDofs.length; j++) {
      Kff[i][j] = K[freeDofs[i]][freeDofs[j]];
    }
  }

  const rawSolveRes = solveLinearSystem(Kff, Ff);
  let instability: InstabilityDiagnostic | undefined;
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
      'Struktur tidak stabil secara kinematis (matriks kekakuan singular). Menampilkan simulasi mode mekanisme dengan stabilisasi pegas lunak diagnostik.'
    );
    for (const r of instability.reasons) {
      warnings.push(r);
    }

    // Soft elastic boundary spring regularization (Tikhonov stabilization) so diagrams, 2D/3D animations, and diagnostic forces remain computable
    let maxKDiag = 0;
    for (let i = 0; i < freeDofs.length; i++) {
      maxKDiag = Math.max(maxKDiag, Math.abs(Kff[i][i]));
    }
    const baseScale = maxKDiag > 1e-6 ? maxKDiag : 1e5;

    for (const epsRatio of [1e-6, 1e-4, 1e-2, 1e-1]) {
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
      'Kondisi matriks mendekati singular — periksa kemungkinan ketidakstabilan lokal atau kekakuan yang sangat kecil.'
    );
  }

  const uGlobal = new Array<number>(totalDof).fill(0);
  for (let i = 0; i < freeDofs.length; i++) {
    uGlobal[freeDofs[i]] = Number.isFinite(solveRes.x[i]) ? solveRes.x[i] : 0;
  }

  // Reactions: R = K*u - F
  const Ku = matVecMul(K, uGlobal);
  const reactionsVec = Ku.map((val, idx) => (restrained[idx] ? cleanZero(val - F[idx], 1e-6) : 0));

  const reactions: NodeReaction[] = [];
  for (let i = 0; i < numNodes; i++) {
    const node = internalNodes[i];
    if (!node.isOriginal || node.support === 'none') continue;
    reactions.push({
      nodeId: node.id,
      label: node.label,
      x: node.x,
      y: node.y,
      support: node.support,
      Rx: cleanZero(reactionsVec[i * 3], 1e-5),
      Ry: cleanZero(reactionsVec[i * 3 + 1], 1e-5),
      Mz: cleanZero(node.rotationalRestrainedOnly ? 0 : reactionsVec[i * 3 + 2], 1e-5),
    });
  }

  // Global equilibrium verification across ALL loads and reactions
  let sumFx = 0;
  let sumFy = 0;
  let sumM = 0;

  for (const r of reactions) {
    sumFx += r.Rx;
    sumFy += r.Ry;
    sumM += r.Mz + r.x * r.Ry - r.y * r.Rx;
  }

  for (const l of model.loads) {
    if (l.type === 'nodal') {
      const n = nodeMap.get(l.nodeId);
      if (n) {
        sumFx += l.fx;
        sumFy += l.fy;
        sumM += l.mz + n.x * l.fy - n.y * l.fx;
      }
    } else if (l.type === 'point') {
      const m = model.members.find((mm) => mm.id === l.memberId);
      if (m) {
        const ns = nodeMap.get(m.startNodeId)!;
        const ne = nodeMap.get(m.endNodeId)!;
        const px = ns.x + l.positionRatio * (ne.x - ns.x);
        const py = ns.y + l.positionRatio * (ne.y - ns.y);
        const { fx, fy } = resolvePointLoadVector(l.magnitude, l.angleDeg);
        sumFx += fx;
        sumFy += fy;
        sumM += px * fy - py * fx;
      }
    } else if (l.type === 'moment') {
      sumM += l.magnitude;
    } else if (l.type === 'distributed') {
      const m = model.members.find((mm) => mm.id === l.memberId);
      if (m) {
        const ns = nodeMap.get(m.startNodeId)!;
        const ne = nodeMap.get(m.endNodeId)!;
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
          const localCentroidFromStart =
            Math.abs(qS + qE) > 1e-8 ? (segLen * (qS + 2 * qE)) / (3 * (qS + qE)) : segLen / 2;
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

  const eqTol = 1e-2;
  const balanced = Math.abs(sumFx) < eqTol && Math.abs(sumFy) < eqTol && Math.abs(sumM) < eqTol;
  if (!balanced) {
    warnings.push(
      `Deviasi keseimbangan terdeteksi (ΣFx=${sumFx.toFixed(4)}, ΣFy=${sumFy.toFixed(4)}, ΣM=${sumM.toFixed(4)}).`
    );
  }

  // Compute element end forces & diagram samples
  const femElements: FemElementResult[] = [];
  const memberSamplesMap = new Map<string, DiagramSample[]>();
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
      uGlobal[el.endIdx * 3 + 2],
    ];
    const uElemLocal = matVecMul(el.T, uElemGlobal);
    const kuLocal = matVecMul(el.kLocal, uElemLocal);
    const fEndLocal = kuLocal.map((val, i) => val - el.fEqLocal[i]);

    // Civil Engineering Internal Forces at start (s=0) & end (s=L)
    const N0 = cleanZero(-fEndLocal[0], 1e-5);
    const Q0 = el.isTruss ? 0 : cleanZero(fEndLocal[1], 1e-5);
    const M0 = el.isTruss ? 0 : cleanZero(-fEndLocal[2], 1e-5);

    const N1 = cleanZero(fEndLocal[3], 1e-5);
    const Q1 = el.isTruss ? 0 : cleanZero(-fEndLocal[4], 1e-5);
    const M1 = el.isTruss ? 0 : cleanZero(fEndLocal[5], 1e-5);

    const nsOrig = nodeMap.get(el.member.startNodeId)!;
    const neOrig = nodeMap.get(el.member.endNodeId)!;
    const memberLen = Math.hypot(neOrig.x - nsOrig.x, neOrig.y - nsOrig.y);

    const EI = el.member.E * el.member.I * 0.01; // kNm^2
    const A_m2 = el.member.A * 1e-4;
    const I_m4 = el.member.I * 1e-8;
    const c_m = (el.member.h / 2) * 1e-3;

    const subSampleCount = el.isTruss ? 4 : 8;
    const elSamples: DiagramSample[] = [];
    let elMaxDeflMM = 0;
    let elMaxStress = 0;

    for (let k = 0; k <= subSampleCount; k++) {
      const xi = k / subSampleCount;
      const sLocal = xi * el.L;
      const sMember = el.rStart * memberLen + sLocal;

      const N_s = cleanZero(N0 - el.qAxial1 * sLocal - ((el.qAxial2 - el.qAxial1) / (2 * el.L)) * sLocal * sLocal, 1e-5);
      const Q_s = el.isTruss
        ? 0
        : cleanZero(Q0 - el.qPerp1 * sLocal - ((el.qPerp2 - el.qPerp1) / (2 * el.L)) * sLocal * sLocal, 1e-5);
      const M_s = el.isTruss
        ? 0
        : cleanZero(
            M0 +
              Q0 * sLocal -
              0.5 * el.qPerp1 * sLocal * sLocal -
              ((el.qPerp2 - el.qPerp1) / (6 * el.L)) * sLocal * sLocal * sLocal,
            1e-5
          );

      // Transverse & axial deflection inside element using Hermite polynomials + exact clamped particular solution
      const uAx = (1 - xi) * uElemLocal[0] + xi * uElemLocal[3];
      let vTrans = (1 - xi) * uElemLocal[1] + xi * uElemLocal[4];
      if (!el.isTruss) {
        const H1 = 1 - 3 * xi * xi + 2 * xi * xi * xi;
        const H2 = el.L * xi * (1 - xi) * (1 - xi);
        const H3 = 3 * xi * xi - 2 * xi * xi * xi;
        const H4 = el.L * xi * xi * (xi - 1);

        const M_clamped_0 = -el.L * el.L * ((1 / 20) * el.qPerp1 + (1 / 30) * el.qPerp2);
        const Q_clamped_0 = el.L * ((7 / 20) * el.qPerp1 + (3 / 20) * el.qPerp2);
        const vPart =
          (0.5 * M_clamped_0 * sLocal * sLocal +
            (1 / 6) * Q_clamped_0 * Math.pow(sLocal, 3) -
            (1 / 24) * el.qPerp1 * Math.pow(sLocal, 4) -
            ((el.qPerp2 - el.qPerp1) / (120 * el.L)) * Math.pow(sLocal, 5)) /
          EI;

        vTrans = H1 * uElemLocal[1] + H2 * uElemLocal[2] + H3 * uElemLocal[4] + H4 * uElemLocal[5] + vPart;
      }

      const dxGlob = uAx * el.cos - vTrans * el.sin;
      const dyGlob = uAx * el.sin + vTrans * el.cos;

      // Stress in MPa: (kN / m^2) / 1000 = MPa
      const sigmaAxial = (Math.abs(N_s) / A_m2) / 1000;
      const sigmaBend = el.isTruss ? 0 : ((Math.abs(M_s) * c_m) / I_m4) / 1000;
      const stressMPa = sigmaAxial + sigmaBend;

      const deflMM = Math.hypot(dxGlob, dyGlob) * 1000;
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
        stressMPa,
      });
    }

    memberSamplesMap.get(el.memberId)!.push(...elSamples);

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
      kBending: el.isTruss ? 0 : (12 * EI) / Math.pow(el.L, 3),
      axialStart: N0,
      axialEnd: N1,
      shearStart: Q0,
      shearEnd: Q1,
      momentStart: M0,
      momentEnd: M1,
      maxDeflectionMM: elMaxDeflMM,
      maxStressMPa: elMaxStress,
    });
  }

  const femNodes: FemNodeResult[] = internalNodes.map((n, i) => ({
    id: n.id,
    label: n.label,
    x: n.x,
    y: n.y,
    isOriginalNode: n.isOriginal,
    support: n.support,
    dofLabels: n.rotationalRestrainedOnly ? ['ux', 'uy'] : ['ux', 'uy', 'rz'],
    dx: cleanZero(uGlobal[i * 3], 1e-10),
    dy: cleanZero(uGlobal[i * 3 + 1], 1e-10),
    rz: cleanZero(uGlobal[i * 3 + 2], 1e-10),
    reaction: reactions.find((r) => r.nodeId === n.id),
  }));

  const memberDiagrams: MemberDiagramResult[] = model.members.map((m) => {
    const ns = nodeMap.get(m.startNodeId)!;
    const ne = nodeMap.get(m.endNodeId)!;
    return {
      memberId: m.id,
      label: m.label,
      memberType: m.memberType,
      length: Math.hypot(ne.x - ns.x, ne.y - ns.y),
      x1: ns.x,
      y1: ns.y,
      x2: ne.x,
      y2: ne.y,
      samples: memberSamplesMap.get(m.id) || [],
    };
  });

  // Extract key critical points per member (start, mid/max moment, end)
  const criticalPoints: CriticalPoint[] = [];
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
      deflectionMM: Math.hypot(first.dx, first.dy) * 1000,
      stressMPa: first.stressMPa,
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
        deflectionMM: Math.hypot(maxAbsM.dx, maxAbsM.dy) * 1000,
        stressMPa: maxAbsM.stressMPa,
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
      deflectionMM: Math.hypot(last.dx, last.dy) * 1000,
      stressMPa: last.stressMPa,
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
    maxStressMPa: cleanZero(maxStressMPa, 1e-5),
  };

  const baseResult: Omit<AnalysisResult, 'steps'> = {
    valid: !isSingularMechanism,
    error: isSingularMechanism
      ? `Struktur tidak stabil secara kinematis (matriks kekakuan singular). ${
          instability?.reasons[0] ||
          'Periksa jumlah dan posisi tumpuan (minimal 3 reaksi tak sejajar/tak konkuren).'
        }`
      : undefined,
    warnings,
    instability,
    determinacy: isSingularMechanism
      ? {
          ...determinacy,
          classification: 'Tidak Stabil',
        }
      : determinacy,
    equilibriumCheck: {
      sumFx: cleanZero(sumFx, 1e-5),
      sumFy: cleanZero(sumFy, 1e-5),
      sumM: cleanZero(sumM, 1e-5),
      balanced: isSingularMechanism ? false : balanced,
      tolerance: eqTol,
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
      classification: isSingularMechanism ? 'Tidak Stabil' : determinacy.classification,
      methodUsed: isSingularMechanism
        ? `${determinacy.methodUsed} + Stabilisasi Mekanisme Diagnostik`
        : determinacy.methodUsed,
    },
  };

  const steps = generateSolutionSteps(model, baseResult);

  return {
    ...baseResult,
    steps,
  };
}
