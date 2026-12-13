import { useEffect, useState } from 'react';
import { Calculator, ArrowRightLeft, Play, Sparkles, RotateCcw } from 'lucide-react';
import type {
  AnalysisResult,
  DistributedLoad,
  StructuralLoad,
  StructuralModel,
  StructuralNode,
  SupportType,
} from '../engine/types';
import { SvgDiagramCanvas, type DiagramMode } from './SvgDiagramCanvas';

interface CalculatorPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
  onApplyAndSolve: (next: StructuralModel) => void;
}

const MATERIALS = [
  { name: 'Baja Struktural BJ-37 (E = 200 GPa)', E: 200, A: 53.8, I: 8356, h: 300 },
  { name: "Beton Bertulang fc' 30 MPa (E = 25.7 GPa)", E: 25.7, A: 1500, I: 312500, h: 500 },
  { name: 'Aluminium 6061-T6 (E = 69 GPa)', E: 69, A: 35, I: 4200, h: 200 },
  { name: 'Kayu Struktural Kelas I (E = 12 GPa)', E: 12, A: 300, I: 22500, h: 300 },
];

const SUPPORT_OPTIONS: { value: SupportType; label: string }[] = [
  { value: 'none', label: 'Bebas (None)' },
  { value: 'pin', label: 'Sendi (Pin)' },
  { value: 'roller', label: 'Rol Vertikal (Roller)' },
  { value: 'roller_x', label: 'Rol Horizontal (Roller X)' },
  { value: 'fixed', label: 'Jepit (Fixed)' },
];

function matchMaterialIndex(E: number, materialName: string): number {
  const exactIdx = MATERIALS.findIndex((m) => Math.abs(m.E - E) < 0.5);
  if (exactIdx >= 0) return exactIdx;
  const lower = materialName.toLowerCase();
  if (lower.includes('beton') || lower.includes('concrete')) return 1;
  if (lower.includes('alum')) return 2;
  if (lower.includes('kayu') || lower.includes('wood')) return 3;
  return -1; // custom from problem
}

function roundClean(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

interface SingleBeamDraft {
  span: number;
  leftSupport: SupportType;
  rightSupport: SupportType;
  pointLoad: number;
  pointRatio: number;
  pointAngleDeg: number;
  udlStart: number;
  udlEnd: number;
  udlStartRatio: number;
  udlEndRatio: number;
  udlDirection: NonNullable<DistributedLoad['direction']>;
  momentLoad: number;
  momentRatio: number;
  matIdx: number; // -1 means custom material from active model
  customMat: { name: string; E: number; A: number; I: number; h: number };
  extraLoads: StructuralLoad[];
}

function extractSingleBeamDraft(model: StructuralModel): SingleBeamDraft {
  const n0 = model.nodes[0];
  const n1 = model.nodes[1];
  const [leftNode, rightNode] = n0 && n1 && n0.x <= n1.x ? [n0, n1] : [n1 || n0, n0 || n1];
  const m0 = model.members[0];
  const span =
    leftNode && rightNode
      ? Math.max(0.2, roundClean(Math.hypot(rightNode.x - leftNode.x, rightNode.y - leftNode.y), 3))
      : 6;

  const pointLoads = model.loads.filter((l) => l.type === 'point');
  const distLoads = model.loads.filter((l) => l.type === 'distributed');
  const momentLoads = model.loads.filter((l) => l.type === 'moment');
  const nodalLoads = model.loads.filter((l) => l.type === 'nodal');

  const firstP = pointLoads[0];
  const firstD = distLoads[0];
  const firstM = momentLoads[0];

  const extraLoads: StructuralLoad[] = [
    ...pointLoads.slice(1),
    ...distLoads.slice(1),
    ...momentLoads.slice(1),
    ...nodalLoads,
  ];

  const matIdx = m0 ? matchMaterialIndex(m0.E, model.materialName) : 0;

  return {
    span,
    leftSupport: leftNode?.support ?? 'pin',
    rightSupport: rightNode?.support ?? 'roller',
    pointLoad: firstP ? roundClean(firstP.magnitude, 3) : 0,
    pointRatio: firstP ? roundClean(firstP.positionRatio, 4) : 0.5,
    pointAngleDeg: firstP ? firstP.angleDeg : 90,
    udlStart: firstD ? roundClean(firstD.startMag, 3) : 0,
    udlEnd: firstD ? roundClean(firstD.endMag, 3) : 0,
    udlStartRatio: firstD ? firstD.startRatio : 0,
    udlEndRatio: firstD ? firstD.endRatio : 1,
    udlDirection: firstD?.direction ?? 'down',
    momentLoad: firstM ? roundClean(firstM.magnitude, 3) : 0,
    momentRatio: firstM ? roundClean(firstM.positionRatio, 4) : 0.5,
    matIdx,
    customMat: {
      name: model.materialName || 'Material Soal',
      E: m0?.E ?? 200,
      A: m0?.A ?? 53.8,
      I: m0?.I ?? 8356,
      h: m0?.h ?? 300,
    },
    extraLoads,
  };
}

export function CalculatorPanel({
  model,
  result,
  onApplyAndSolve,
}: CalculatorPanelProps) {
  const isSingleBeamModel = model.members.length === 1 && model.nodes.length === 2;

  const [mode, setMode] = useState<'auto_single' | 'auto_complex' | 'manual_single'>(
    isSingleBeamModel ? 'auto_single' : 'auto_complex'
  );

  const [beamDraft, setBeamDraft] = useState<SingleBeamDraft>(() => extractSingleBeamDraft(model));
  const [complexDraft, setComplexDraft] = useState<StructuralModel>(() => structuredClone(model));
  const [complexMatIdx, setComplexMatIdx] = useState<number>(() =>
    model.members[0] ? matchMaterialIndex(model.members[0].E, model.materialName) : 0
  );
  const [diagramMode, setDiagramMode] = useState<DiagramMode>('ALL');

  // Unit converter state
  const [convVal, setConvVal] = useState(100);
  const [convFrom, setConvFrom] = useState<
    'kN' | 'N' | 'MPa' | 'GPa' | 'm' | 'mm' | 'kN/m' | 'N/m'
  >('kN');

  // Auto-sync calculator whenever active problem/photo model changes
  useEffect(() => {
    const single = model.members.length === 1 && model.nodes.length === 2;
    setMode(single ? 'auto_single' : 'auto_complex');
    setBeamDraft(extractSingleBeamDraft(model));
    setComplexDraft(structuredClone(model));
    setComplexMatIdx(
      model.members[0] ? matchMaterialIndex(model.members[0].E, model.materialName) : 0
    );
  }, [model]);

  const convertValue = () => {
    switch (convFrom) {
      case 'kN':
        return `${(convVal * 1000).toLocaleString('en-US')} N`;
      case 'N':
        return `${(convVal / 1000).toFixed(4)} kN`;
      case 'GPa':
        return `${(convVal * 1000).toLocaleString('en-US')} MPa`;
      case 'MPa':
        return `${(convVal / 1000).toFixed(4)} GPa`;
      case 'm':
        return `${(convVal * 100).toFixed(2)} cm / ${(convVal * 1000).toFixed(0)} mm`;
      case 'mm':
        return `${(convVal / 10).toFixed(2)} cm / ${(convVal / 1000).toFixed(4)} m`;
      case 'kN/m':
        return `${(convVal * 1000).toLocaleString('en-US')} N/m`;
      case 'N/m':
        return `${(convVal / 1000).toFixed(4)} kN/m`;
    }
  };

  const handleCalculateSingle = () => {
    const mat =
      beamDraft.matIdx >= 0 && beamDraft.matIdx < MATERIALS.length
        ? MATERIALS[beamDraft.matIdx]
        : beamDraft.customMat;

    const baseNodeA = model.nodes[0]?.id ?? 'nA';
    const baseNodeB = model.nodes[1]?.id ?? 'nB';
    const [leftNodeId, rightNodeId] =
      model.nodes.length === 2 && model.nodes[0].x <= model.nodes[1].x
        ? [baseNodeA, baseNodeB]
        : ['nA', 'nB'];
    const [leftLabel, rightLabel] =
      model.nodes.length === 2 && model.nodes[0].x <= model.nodes[1].x
        ? [model.nodes[0].label, model.nodes[1].label]
        : ['A', 'B'];
    const memberId = mode === 'auto_single' && model.members[0] ? model.members[0].id : 'm1';
    const memberLabel =
      mode === 'auto_single' && model.members[0] ? model.members[0].label : `Balok ${leftLabel}${rightLabel}`;

    const isCantilever =
      (beamDraft.leftSupport === 'fixed' && beamDraft.rightSupport === 'none') ||
      (beamDraft.leftSupport === 'none' && beamDraft.rightSupport === 'fixed');

    const rebuiltLoads: StructuralLoad[] = [];
    if (beamDraft.pointLoad !== 0) {
      rebuiltLoads.push({
        id: 'pl_calc',
        type: 'point',
        memberId,
        positionRatio: beamDraft.pointRatio,
        magnitude: beamDraft.pointLoad,
        angleDeg: beamDraft.pointAngleDeg,
        label: `P = ${beamDraft.pointLoad} kN`,
      });
    }
    if (beamDraft.udlStart !== 0 || beamDraft.udlEnd !== 0) {
      rebuiltLoads.push({
        id: 'dl_calc',
        type: 'distributed',
        memberId,
        startRatio: beamDraft.udlStartRatio,
        endRatio: beamDraft.udlEndRatio,
        startMag: beamDraft.udlStart,
        endMag: beamDraft.udlEnd,
        direction: beamDraft.udlDirection,
        label:
          beamDraft.udlStart === beamDraft.udlEnd
            ? `q = ${beamDraft.udlStart} kN/m`
            : `q = ${beamDraft.udlStart}→${beamDraft.udlEnd} kN/m`,
      });
    }
    if (beamDraft.momentLoad !== 0) {
      rebuiltLoads.push({
        id: 'ml_calc',
        type: 'moment',
        memberId,
        positionRatio: beamDraft.momentRatio,
        magnitude: beamDraft.momentLoad,
        label: `M = ${beamDraft.momentLoad} kNm`,
      });
    }
    if (mode === 'auto_single' && beamDraft.extraLoads.length > 0) {
      rebuiltLoads.push(...beamDraft.extraLoads);
    }

    const nextModel: StructuralModel = {
      id: mode === 'auto_single' ? model.id : `calc_${Date.now()}`,
      title:
        mode === 'manual_single'
          ? `Kalkulator Balok L = ${beamDraft.span} m (${beamDraft.leftSupport}-${beamDraft.rightSupport})`
          : model.title,
      course: mode === 'auto_single' ? model.course : 'Kalkulator Struktur',
      structureType: isCantilever ? 'cantilever' : 'beam',
      materialName: mat.name,
      units: model.units || { force: 'kN', length: 'm' },
      problemText: `Balok bentang ${beamDraft.span} m dengan tumpuan kiri ${beamDraft.leftSupport} dan kanan ${beamDraft.rightSupport}, beban terpusat P = ${beamDraft.pointLoad} kN pada rasio ${beamDraft.pointRatio}, serta beban terdistribusi q = ${beamDraft.udlStart}${beamDraft.udlEnd !== beamDraft.udlStart ? `→${beamDraft.udlEnd}` : ''} kN/m.`,
      meshRefinement: model.meshRefinement || 12,
      assumptions: [
        `Material ${mat.name} (E = ${mat.E} GPa, A = ${mat.A} cm², I = ${mat.I} cm⁴).`,
        'Analisis linier elastis teori balok Euler-Bernoulli.',
      ],
      nodes: [
        { id: leftNodeId, label: leftLabel, x: 0, y: 0, support: beamDraft.leftSupport },
        {
          id: rightNodeId,
          label: rightLabel,
          x: beamDraft.span,
          y: 0,
          support: beamDraft.rightSupport,
        },
      ],
      members: [
        {
          id: memberId,
          label: memberLabel,
          startNodeId: leftNodeId,
          endNodeId: rightNodeId,
          E: mat.E,
          A: mat.A,
          I: mat.I,
          h: mat.h,
          memberType: model.members[0]?.memberType === 'column' ? 'column' : 'beam',
        },
      ],
      loads: rebuiltLoads,
    };
    onApplyAndSolve(nextModel);
  };

  const handleCalculateComplex = () => {
    const selectedMat =
      complexMatIdx >= 0 && complexMatIdx < MATERIALS.length ? MATERIALS[complexMatIdx] : null;
    const nextModel: StructuralModel = {
      ...complexDraft,
      materialName: selectedMat ? selectedMat.name : complexDraft.materialName,
      members: selectedMat
        ? complexDraft.members.map((m) => ({
            ...m,
            E: selectedMat.E,
            A: selectedMat.A,
            I: selectedMat.I,
            h: selectedMat.h,
          }))
        : complexDraft.members,
    };
    onApplyAndSolve(nextModel);
  };

  const handleResetToManualBeam = () => {
    setMode('manual_single');
    setBeamDraft({
      span: 6,
      leftSupport: 'pin',
      rightSupport: 'roller',
      pointLoad: 25,
      pointRatio: 0.5,
      pointAngleDeg: 90,
      udlStart: 10,
      udlEnd: 10,
      udlStartRatio: 0,
      udlEndRatio: 1,
      udlDirection: 'down',
      momentLoad: 0,
      momentRatio: 0.5,
      matIdx: 0,
      customMat: MATERIALS[0],
      extraLoads: [],
    });
  };

  const handleRestoreFromProblem = () => {
    const single = model.members.length === 1 && model.nodes.length === 2;
    setMode(single ? 'auto_single' : 'auto_complex');
    setBeamDraft(extractSingleBeamDraft(model));
    setComplexDraft(structuredClone(model));
  };

  const xs = complexDraft.nodes.map((n) => n.x);
  const ys = complexDraft.nodes.map((n) => n.y);
  const totalSpanX = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const totalHeightY = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Auto-Synced Parametric Input Form */}
        <div className="xl:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calculator className="w-5 h-5 text-cyan-500" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Structural Calculator
              </h2>
            </div>
            {mode !== 'manual_single' ? (
              <button
                type="button"
                onClick={handleResetToManualBeam}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3 h-3" /> Balok Baru
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRestoreFromProblem}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20"
              >
                <Sparkles className="w-3 h-3" /> Isi dari Soal
              </button>
            )}
          </div>

          {/* Active Problem Auto-Fill Status */}
          {mode !== 'manual_single' && (
            <div
              data-testid="calculator-auto-filled-banner"
              className="p-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 space-y-1 text-xs"
            >
              <div className="flex items-center gap-1.5 font-semibold text-cyan-600 dark:text-cyan-400">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>Terisi Otomatis dari Soal Aktif</span>
              </div>
              <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                {model.title}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                {model.problemText}
              </p>
            </div>
          )}

          {/* SINGLE-SPAN BEAM / CANTILEVER AUTO-FILLED FORM */}
          {mode !== 'auto_complex' && (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Panjang Bentang L (m)</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={beamDraft.span}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({
                        ...prev,
                        span: Math.max(0.5, Number(e.target.value)),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Material &amp; Profil</span>
                  <select
                    value={beamDraft.matIdx}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({ ...prev, matIdx: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                  >
                    {beamDraft.matIdx === -1 && (
                      <option value={-1}>
                        Sesuai Soal (E={beamDraft.customMat.E} GPa)
                      </option>
                    )}
                    {MATERIALS.map((m, i) => (
                      <option key={m.name} value={i}>
                        {m.name.split('(')[0].trim()}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Tumpuan Kiri (A)</span>
                  <select
                    value={beamDraft.leftSupport}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({
                        ...prev,
                        leftSupport: e.target.value as SupportType,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                  >
                    <option value="pin">Sendi (Pin)</option>
                    <option value="fixed">Jepit (Fixed)</option>
                    <option value="roller">Rol (Roller)</option>
                    <option value="roller_x">Rol Horizontal</option>
                    <option value="none">Bebas (None)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Tumpuan Kanan (B)</span>
                  <select
                    value={beamDraft.rightSupport}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({
                        ...prev,
                        rightSupport: e.target.value as SupportType,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                  >
                    <option value="roller">Rol (Roller)</option>
                    <option value="pin">Sendi (Pin)</option>
                    <option value="fixed">Jepit (Fixed)</option>
                    <option value="roller_x">Rol Horizontal</option>
                    <option value="none">Bebas (Kantilever)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Beban Terpusat P (kN)</span>
                  <input
                    type="number"
                    value={beamDraft.pointLoad}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({ ...prev, pointLoad: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Posisi P (Rasio 0..1)</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={beamDraft.pointRatio}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({
                        ...prev,
                        pointRatio: Math.max(0, Math.min(1, Number(e.target.value))),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Beban Merata q₁ (kN/m)</span>
                  <input
                    type="number"
                    value={beamDraft.udlStart}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setBeamDraft((prev) => ({
                        ...prev,
                        udlStart: val,
                        udlEnd: prev.udlStart === prev.udlEnd ? val : prev.udlEnd,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">q₂ Ujung (kN/m)</span>
                  <input
                    type="number"
                    value={beamDraft.udlEnd}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({ ...prev, udlEnd: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Arah Beban P</span>
                  <select
                    value={beamDraft.pointAngleDeg}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({ ...prev, pointAngleDeg: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                  >
                    <option value={90}>↓ Bawah (90°)</option>
                    <option value={-90}>↑ Atas (-90°)</option>
                    <option value={0}>→ Kanan (0°)</option>
                    <option value={180}>← Kiri (180°)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Arah Beban q</span>
                  <select
                    value={beamDraft.udlDirection}
                    onChange={(e) =>
                      setBeamDraft((prev) => ({
                        ...prev,
                        udlDirection: e.target.value as NonNullable<DistributedLoad['direction']>,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                  >
                    <option value="down">↓ Ke Bawah (-Y)</option>
                    <option value="up">↑ Ke Atas (+Y)</option>
                    <option value="left">← Ke Kiri (-X)</option>
                    <option value="right">→ Ke Kanan (+X)</option>
                  </select>
                </label>

                {(beamDraft.momentLoad !== 0 || mode === 'manual_single') && (
                  <>
                    <label className="space-y-1">
                      <span className="text-slate-600 dark:text-slate-400">Beban Momen M (kNm)</span>
                      <input
                        type="number"
                        value={beamDraft.momentLoad}
                        onChange={(e) =>
                          setBeamDraft((prev) => ({ ...prev, momentLoad: Number(e.target.value) }))
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600 dark:text-slate-400">Posisi M (Rasio 0..1)</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={beamDraft.momentRatio}
                        onChange={(e) =>
                          setBeamDraft((prev) => ({
                            ...prev,
                            momentRatio: Math.max(0, Math.min(1, Number(e.target.value))),
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 font-mono"
                      />
                    </label>
                  </>
                )}
              </div>

              {beamDraft.extraLoads.length > 0 && mode === 'auto_single' && (
                <p className="text-[11px] text-slate-500">
                  +{beamDraft.extraLoads.length} beban tambahan dari soal ikut dipertahankan saat dihitung ulang.
                </p>
              )}

              <button
                type="button"
                onClick={handleCalculateSingle}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold transition-colors"
              >
                <Play className="w-4 h-4" /> Hitung Struktur
              </button>
            </>
          )}

          {/* MULTI-MEMBER / TRUSS / PORTAL / CONTINUOUS BEAM AUTO-FILLED FORM */}
          {mode === 'auto_complex' && (
            <>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]">
                  <p className="text-[10px] text-slate-500">Dimensi Struktur</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    L = {totalSpanX.toFixed(2)} m · H = {totalHeightY.toFixed(2)} m
                  </p>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]">
                  <p className="text-[10px] text-slate-500">Topologi Model</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {complexDraft.nodes.length} Simpul · {complexDraft.members.length} Batang
                  </p>
                </div>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-slate-600 dark:text-slate-400">Material &amp; Profil Elemen</span>
                <select
                  value={complexMatIdx}
                  onChange={(e) => setComplexMatIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2"
                >
                  {complexMatIdx === -1 && (
                    <option value={-1}>
                      Sesuai Soal ({complexDraft.materialName}, E={complexDraft.members[0]?.E ?? 200} GPa)
                    </option>
                  )}
                  {MATERIALS.map((m, i) => (
                    <option key={m.name} value={i}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* Auto-Populated Nodes & Supports */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Simpul &amp; Tumpuan ({complexDraft.nodes.length})
                </p>
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {complexDraft.nodes.map((node: StructuralNode, idx: number) => (
                    <div
                      key={node.id}
                      className="grid grid-cols-12 gap-1.5 items-center text-[11px] p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]"
                    >
                      <span className="col-span-2 font-mono font-bold text-cyan-600 dark:text-cyan-400 truncate">
                        {node.label}
                      </span>
                      <input
                        type="number"
                        step={0.5}
                        aria-label={`Koordinat X simpul ${node.label}`}
                        value={node.x}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setComplexDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n, i) => (i === idx ? { ...n, x: val } : n)),
                          }));
                        }}
                        className="col-span-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-1 font-mono"
                      />
                      <input
                        type="number"
                        step={0.5}
                        aria-label={`Koordinat Y simpul ${node.label}`}
                        value={node.y}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setComplexDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n, i) => (i === idx ? { ...n, y: val } : n)),
                          }));
                        }}
                        className="col-span-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-1 font-mono"
                      />
                      <select
                        aria-label={`Tumpuan simpul ${node.label}`}
                        value={node.support}
                        onChange={(e) => {
                          const sup = e.target.value as SupportType;
                          setComplexDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n, i) => (i === idx ? { ...n, support: sup } : n)),
                          }));
                        }}
                        className="col-span-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-1"
                      >
                        {SUPPORT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Auto-Populated Loads */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Beban Terbaca dari Soal ({complexDraft.loads.length})
                </p>
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {complexDraft.loads.length === 0 ? (
                    <p className="text-[11px] text-slate-500">Tidak ada beban aktif.</p>
                  ) : (
                    complexDraft.loads.map((load, idx) => {
                      if (load.type === 'nodal') {
                        const nodeLabel =
                          complexDraft.nodes.find((n) => n.id === load.nodeId)?.label || load.nodeId;
                        return (
                          <div
                            key={load.id}
                            className="grid grid-cols-12 gap-1.5 items-center text-[11px] p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]"
                          >
                            <span className="col-span-4 font-mono text-rose-500 truncate">
                              Titik {nodeLabel}
                            </span>
                            <label className="col-span-4 flex items-center gap-1">
                              <span className="text-slate-400">Fx</span>
                              <input
                                type="number"
                                value={load.fx}
                                onChange={(e) => {
                                  const fx = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'nodal' ? { ...l, fx } : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-0.5 font-mono"
                              />
                            </label>
                            <label className="col-span-4 flex items-center gap-1">
                              <span className="text-slate-400">Fy</span>
                              <input
                                type="number"
                                value={load.fy}
                                onChange={(e) => {
                                  const fy = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'nodal' ? { ...l, fy } : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-0.5 font-mono"
                              />
                            </label>
                          </div>
                        );
                      }
                      if (load.type === 'point') {
                        return (
                          <div
                            key={load.id}
                            className="grid grid-cols-12 gap-1.5 items-center text-[11px] p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]"
                          >
                            <span className="col-span-3 font-mono text-rose-500 truncate">
                              P ({load.memberId})
                            </span>
                            <label className="col-span-3 flex items-center gap-1">
                              <span className="text-slate-400">kN</span>
                              <input
                                type="number"
                                value={load.magnitude}
                                onChange={(e) => {
                                  const magnitude = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'point'
                                        ? { ...l, magnitude, label: `P = ${magnitude} kN` }
                                        : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                              />
                            </label>
                            <label className="col-span-3 flex items-center gap-1">
                              <span className="text-slate-400">°</span>
                              <input
                                type="number"
                                step={15}
                                value={load.angleDeg}
                                onChange={(e) => {
                                  const angleDeg = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'point'
                                        ? { ...l, angleDeg, direction: undefined }
                                        : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                              />
                            </label>
                            <label className="col-span-3 flex items-center gap-1">
                              <span className="text-slate-400">r</span>
                              <input
                                type="number"
                                min={0}
                                max={1}
                                step={0.05}
                                value={load.positionRatio}
                                onChange={(e) => {
                                  const positionRatio = Math.max(0, Math.min(1, Number(e.target.value)));
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'point' ? { ...l, positionRatio } : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                              />
                            </label>
                          </div>
                        );
                      }
                      if (load.type === 'distributed') {
                        return (
                          <div
                            key={load.id}
                            className="grid grid-cols-12 gap-1.5 items-center text-[11px] p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]"
                          >
                            <span className="col-span-3 font-mono text-amber-500 truncate">
                              q ({load.memberId})
                            </span>
                            <label className="col-span-3 flex items-center gap-1">
                              <span className="text-slate-400">q1</span>
                              <input
                                type="number"
                                value={load.startMag}
                                onChange={(e) => {
                                  const startMag = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'distributed' ? { ...l, startMag } : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                              />
                            </label>
                            <label className="col-span-3 flex items-center gap-1">
                              <span className="text-slate-400">q2</span>
                              <input
                                type="number"
                                value={load.endMag}
                                onChange={(e) => {
                                  const endMag = Number(e.target.value);
                                  setComplexDraft((prev) => ({
                                    ...prev,
                                    loads: prev.loads.map((l, i) =>
                                      i === idx && l.type === 'distributed' ? { ...l, endMag } : l
                                    ),
                                  }));
                                }}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                              />
                            </label>
                            <select
                              aria-label={`Arah beban merata ${load.memberId}`}
                              value={load.direction ?? 'down'}
                              onChange={(e) => {
                                const direction = e.target.value as NonNullable<DistributedLoad['direction']>;
                                setComplexDraft((prev) => ({
                                  ...prev,
                                  loads: prev.loads.map((l, i) =>
                                    i === idx && l.type === 'distributed' ? { ...l, direction } : l
                                  ),
                                }));
                              }}
                              className="col-span-3 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1 py-0.5 font-mono"
                            >
                              <option value="down">↓</option>
                              <option value="up">↑</option>
                              <option value="left">←</option>
                              <option value="right">→</option>
                              <option value="local_perp">⊥</option>
                            </select>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={load.id}
                          className="grid grid-cols-12 gap-1.5 items-center text-[11px] p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]"
                        >
                          <span className="col-span-5 font-mono text-cyan-500 truncate">
                            M ({load.memberId})
                          </span>
                          <label className="col-span-7 flex items-center gap-1">
                            <span className="text-slate-400">kNm</span>
                            <input
                              type="number"
                              value={load.magnitude}
                              onChange={(e) => {
                                const magnitude = Number(e.target.value);
                                setComplexDraft((prev) => ({
                                  ...prev,
                                  loads: prev.loads.map((l, i) =>
                                    i === idx && l.type === 'moment' ? { ...l, magnitude } : l
                                  ),
                                }));
                              }}
                              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-1.5 py-0.5 font-mono"
                            />
                          </label>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleCalculateComplex}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold transition-colors"
              >
                <Play className="w-4 h-4" /> Hitung Struktur
              </button>
            </>
          )}

          {/* Engineering Unit Converter */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <ArrowRightLeft className="w-3.5 h-3.5 text-cyan-500" />
              Konversi Satuan Teknik Sipil
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={convVal}
                aria-label="Nilai yang akan dikonversi"
                onChange={(e) => setConvVal(Number(e.target.value))}
                className="w-24 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2 py-1.5 text-xs font-mono"
              />
              <select
                value={convFrom}
                aria-label="Satuan asal"
                onChange={(e) => setConvFrom(e.target.value as typeof convFrom)}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2 py-1.5 text-xs font-mono"
              >
                <option value="kN">kN</option>
                <option value="N">N</option>
                <option value="kN/m">kN/m</option>
                <option value="N/m">N/m</option>
                <option value="m">m</option>
                <option value="mm">mm</option>
                <option value="GPa">GPa</option>
                <option value="MPa">MPa</option>
              </select>
              <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400 font-semibold">
                = {convertValue()}
              </span>
            </div>
          </div>
        </div>

        {/* Live Output Diagrams */}
        <div className="xl:col-span-8">
          <SvgDiagramCanvas
            model={model}
            result={result}
            mode={diagramMode}
            onModeChange={setDiagramMode}
          />
        </div>
      </div>
    </div>
  );
}
