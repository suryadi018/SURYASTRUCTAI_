export type StructureType =
  | 'beam'
  | 'cantilever'
  | 'overhang'
  | 'continuous_beam'
  | 'frame'
  | 'truss';

export type SupportType = 'none' | 'pin' | 'roller' | 'roller_x' | 'fixed';

export type ForceUnit = 'kN' | 'N';
export type LengthUnit = 'm' | 'cm' | 'mm';
export type StressUnit = 'MPa' | 'GPa';

export interface UnitSystem {
  force: ForceUnit;
  length: LengthUnit;
}

export interface StructuralNode {
  id: string;
  label: string;
  x: number; // meters (canonical internal SI: kN, m)
  y: number; // meters
  support: SupportType;
  hinge?: boolean;
}

export interface StructuralMember {
  id: string;
  label: string;
  startNodeId: string;
  endNodeId: string;
  E: number; // GPa (1 GPa = 1e6 kN/m^2)
  A: number; // cm^2 (1 cm^2 = 1e-4 m^2)
  I: number; // cm^4 (1 cm^4 = 1e-8 m^4)
  h: number; // mm section depth for extreme fiber bending stress
  memberType: 'beam' | 'column' | 'truss';
}

export interface PointLoad {
  id: string;
  type: 'point';
  memberId: string;
  positionRatio: number; // 0..1 along member
  magnitude: number; // kN
  angleDeg: number; // 90 = vertical downward (-Y), 0 = horizontal +X, 180 = horizontal -X, -90/270 = vertical upward (+Y)
  direction?: 'down' | 'up' | 'left' | 'right' | 'angled';
  label?: string;
}

export interface DistributedLoad {
  id: string;
  type: 'distributed';
  memberId: string;
  startRatio: number; // 0..1
  endRatio: number; // 0..1
  startMag: number; // kN/m
  endMag: number; // kN/m
  direction?: 'down' | 'up' | 'left' | 'right' | 'local_perp';
  label?: string;
}

export interface MomentLoad {
  id: string;
  type: 'moment';
  memberId: string;
  positionRatio: number; // 0..1
  magnitude: number; // kNm (+ counter-clockwise)
  label?: string;
}

export interface NodalLoad {
  id: string;
  type: 'nodal';
  nodeId: string;
  fx: number; // kN (+ right)
  fy: number; // kN (+ upward, negative = downward)
  mz: number; // kNm (+ CCW)
  label?: string;
}

export type StructuralLoad = PointLoad | DistributedLoad | MomentLoad | NodalLoad;

export type TaskCategory =
  | 'reaction'
  | 'diagram'
  | 'member_force'
  | 'deflection'
  | 'p_delta'
  | 'load_combo'
  | 'general';

export interface RequestedTask {
  id: string;
  number: string;
  question: string;
  weightPercent?: number;
  category?: TaskCategory;
  targetNodes?: string[];
  targetMembers?: string[];
  profileMentions?: string[];
}

export interface TaskAnswerMetric {
  label: string;
  value: string;
  unit?: string;
}

export interface TaskAnswer {
  taskId: string;
  number: string;
  question: string;
  weightPercent?: number;
  category: TaskCategory;
  summaryAnswer: string;
  calculationSteps: string[];
  metrics: TaskAnswerMetric[];
  status?: 'ok' | 'warning' | 'info';
  highlightMembers: string[];
  highlightNodes: string[];
  recommendedDiagramMode: 'FBD' | 'N' | 'Q' | 'M' | 'DEFORM';
  assumptions: string[];
  source: 'deterministic' | 'ai';
}

export interface StructuralModel {
  id: string;
  title: string;
  course: string;
  structureType: StructureType;
  problemText: string;
  materialName: string;
  units: UnitSystem;
  nodes: StructuralNode[];
  members: StructuralMember[];
  loads: StructuralLoad[];
  meshRefinement: number; // elements per member segment (4..24)
  assumptions: string[];
  clarificationNeeded?: string;
  sourceImageDataUrl?: string;
  requestedTasks?: RequestedTask[];
  materialNotes?: string[];
  extraNotes?: string[];
  loadCombinationFormula?: string;
  taskAnswers?: TaskAnswer[];
}

export interface NodeReaction {
  nodeId: string;
  label: string;
  x: number;
  y: number;
  support: SupportType;
  Rx: number; // kN
  Ry: number; // kN
  Mz: number; // kNm
}

export interface FemNodeResult {
  id: string;
  label: string;
  x: number;
  y: number;
  isOriginalNode: boolean;
  support: SupportType;
  dofLabels: string[];
  dx: number; // meters
  dy: number; // meters
  rz: number; // radians
  reaction?: NodeReaction;
}

export interface DiagramSample {
  s: number; // local coordinate from start of member (m)
  x: number; // global x (m)
  y: number; // global y (m)
  dx: number; // global displacement x (m)
  dy: number; // global displacement y (m)
  N: number; // kN (+ tension)
  Q: number; // kN (civil sign convention: + left-up / right-down)
  M: number; // kNm (+ sagging / bottom tension)
  deflection: number; // local transverse deflection (m)
  stressMPa: number; // combined max fiber stress (MPa)
}

export interface FemElementResult {
  id: string;
  elementNumber: number;
  label: string;
  memberId: string;
  startNodeId: string;
  endNodeId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
  angleRad: number;
  kAxial: number; // EA/L (kN/m)
  kBending: number; // 12EI/L^3 (kN/m)
  axialStart: number;
  axialEnd: number;
  shearStart: number;
  shearEnd: number;
  momentStart: number;
  momentEnd: number;
  maxDeflectionMM: number;
  maxStressMPa: number;
}

export interface MemberDiagramResult {
  memberId: string;
  label: string;
  memberType: 'beam' | 'column' | 'truss';
  length: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  samples: DiagramSample[];
}

export interface CriticalPoint {
  label: string;
  memberId: string;
  memberLabel: string;
  s: number;
  x: number;
  y: number;
  N: number;
  Q: number;
  M: number;
  deflectionMM: number;
  stressMPa: number;
}

export interface SolutionStep {
  number: number;
  title: string;
  concept: string;
  latexEquations: string[];
  resultSummary: string;
}

export interface AnalysisSummary {
  maxN: number;
  minN: number;
  maxQ: number;
  minQ: number;
  maxM: number;
  minM: number;
  maxDeflectionMM: number;
  maxStressMPa: number;
  equilibriumBalanced: boolean;
  classification: string;
  methodUsed: string;
}

export interface InstabilityDiagnostic {
  isSingular: boolean;
  unstableDofType?: 'ux' | 'uy' | 'rz';
  unstableNodeId?: string;
  unstableNodeLabel?: string;
  disconnectedComponents: number;
  unrestrainedAxes: Array<'Fx' | 'Fy' | 'Mz'>;
  reasons: string[];
  fixSuggestions: string[];
  stabilizedPreviewUsed: boolean;
}

export interface AnalysisResult {
  valid: boolean;
  error?: string;
  warnings: string[];
  instability?: InstabilityDiagnostic;
  determinacy: {
    degree: number;
    classification: 'Statis Tertentu' | 'Statis Tak Tentu' | 'Tidak Stabil';
    methodUsed: string;
    explanation: string;
  };
  equilibriumCheck: {
    sumFx: number;
    sumFy: number;
    sumM: number;
    balanced: boolean;
    tolerance: number;
  };
  reactions: NodeReaction[];
  femNodes: FemNodeResult[];
  femElements: FemElementResult[];
  memberDiagrams: MemberDiagramResult[];
  criticalPoints: CriticalPoint[];
  extrema: {
    maxN: number;
    minN: number;
    maxQ: number;
    minQ: number;
    maxM: number;
    minM: number;
    maxDeflectionMM: number;
    maxStressMPa: number;
  };
  steps: SolutionStep[];
  summary: AnalysisSummary;
}

export interface SectionCutResult {
  memberId: string;
  memberLabel: string;
  cutS: number; // meters from member start
  memberLength: number;
  N: number;
  Q: number;
  M: number;
  deflectionMM: number;
  stressMPa: number;
  leftForces: Array<{ label: string; fx: number; fy: number; x: number; type: 'reaction' | 'point' | 'distributed' | 'moment'; value: number }>;
  rightForces: Array<{ label: string; fx: number; fy: number; x: number; type: 'reaction' | 'point' | 'distributed' | 'moment'; value: number }>;
  equations: {
    sumFxLatex: string;
    sumFyLatex: string;
    sumMLatex: string;
  };
  explanation: string;
}

export interface StudentIdentity {
  studentName: string;
  nim: string;
  assignmentTitle: string;
  course: string;
  lecturer: string;
  department: string;
  faculty: string;
  university: string;
  academicYear: string;
  submissionDate: string;
  universityLogoDataUrl?: string;
}
