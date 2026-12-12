import { useMemo, useState } from 'react';
import { Scissors } from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';
import { computeSectionCut } from '../engine/sectionCut';
import { MathBlock } from './MathBlock';

interface SectionCutPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
}

export function SectionCutPanel({ model, result }: SectionCutPanelProps) {
  const [selectedMemberId, setSelectedMemberId] = useState(
    model.members[0]?.id || ''
  );

  const activeMember =
    model.members.find((m) => m.id === selectedMemberId) || model.members[0];
  const diagram = result.memberDiagrams.find(
    (d) => d.memberId === activeMember?.id
  );
  const memberLen = diagram?.length || 6;

  const [cutS, setCutS] = useState(() => Number((memberLen / 2).toFixed(2)));

  const clampedS = Math.max(0, Math.min(memberLen, cutS));

  const cutResult = useMemo(() => {
    if (!activeMember) return null;
    return computeSectionCut(model, result, activeMember.id, clampedS);
  }, [model, result, activeMember, clampedS]);

  if (!activeMember || !cutResult) {
    return (
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
        Selesaikan analisis struktur terlebih dahulu untuk menggunakan Interactive Section Cut.
      </div>
    );
  }

  const ratio = memberLen > 0 ? clampedS / memberLen : 0.5;
  const leftW = Math.max(80, ratio * 360);
  const rightW = Math.max(80, (1 - ratio) * 360);

  return (
    <div className="space-y-6">
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Scissors className="w-5 h-5 text-cyan-500" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Interactive Section Cut (Metode Potongan Real-Time)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Geser garis potongan sepanjang elemen untuk melihat FBD potongan kiri, potongan kanan, dan gaya dalam aktual.
              </p>
            </div>
          </div>

          {model.members.length > 1 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="cut-member-select"
                className="text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Elemen:
              </label>
              <select
                id="cut-member-select"
                value={activeMember.id}
                onChange={(e) => {
                  const nextM = result.memberDiagrams.find(
                    (d) => d.memberId === e.target.value
                  );
                  setSelectedMemberId(e.target.value);
                  setCutS(Number(((nextM?.length || 4) / 2).toFixed(2)));
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-1.5 text-xs font-medium"
              >
                {model.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Interactive Slider */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="section-cut-slider"
              className="text-sm font-medium text-slate-800 dark:text-slate-200"
            >
              Koordinat Potongan (s):{' '}
              <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                {clampedS.toFixed(2)} m
              </span>{' '}
              <span className="text-xs text-slate-500 font-mono">
                / {memberLen.toFixed(2)} m
              </span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.1"
                min={0}
                max={memberLen}
                value={clampedS}
                aria-label="Nilai koordinat potongan dalam meter"
                onChange={(e) => setCutS(Number(e.target.value))}
                className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0C1322] px-2 py-1 text-xs font-mono text-right"
              />
              <span className="text-xs font-mono text-slate-500">m</span>
            </div>
          </div>

          <input
            id="section-cut-slider"
            type="range"
            min={0}
            max={memberLen}
            step={0.05}
            value={clampedS}
            onChange={(e) => setCutS(Number(e.target.value))}
            className="w-full accent-cyan-500 cursor-pointer"
          />

          <div className="flex justify-between text-[11px] font-mono text-slate-500">
            <span>0.00 m (Ujung Awal)</span>
            <span>{(memberLen * 0.25).toFixed(2)} m</span>
            <span>{(memberLen * 0.5).toFixed(2)} m (Tengah)</span>
            <span>{(memberLen * 0.75).toFixed(2)} m</span>
            <span>{memberLen.toFixed(2)} m (Ujung Akhir)</span>
          </div>
        </div>

        {/* Real-time Internal Force Telemetry Row */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Gaya Normal (N)</p>
            <p className="text-xl font-mono font-bold text-sky-600 dark:text-sky-400 mt-1" data-testid="cut-normal">
              {cutResult.N.toFixed(2)} <span className="text-xs font-normal">kN</span>
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Gaya Geser (Q)</p>
            <p className="text-xl font-mono font-bold text-blue-600 dark:text-blue-400 mt-1" data-testid="cut-shear">
              {cutResult.Q.toFixed(2)} <span className="text-xs font-normal">kN</span>
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Momen Lentur (M)</p>
            <p className="text-xl font-mono font-bold text-rose-600 dark:text-rose-400 mt-1" data-testid="cut-moment">
              {cutResult.M.toFixed(2)} <span className="text-xs font-normal">kNm</span>
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Lendutan Lokal</p>
            <p className="text-xl font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {cutResult.deflectionMM.toFixed(3)} <span className="text-xs font-normal">mm</span>
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Tegangan Serat</p>
            <p className="text-xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1">
              {cutResult.stressMPa.toFixed(2)} <span className="text-xs font-normal">MPa</span>
            </p>
          </div>
        </div>

        {/* Left Cut vs Right Cut Free Body Diagrams */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left Segment FBD */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>Potongan Bagian Kiri (0 → {clampedS.toFixed(2)} m)</span>
              <span className="font-mono text-cyan-500">FBD Kiri</span>
            </div>
            <svg viewBox="0 0 440 160" className="w-full h-36">
              {/* Beam left segment */}
              <rect
                x={40}
                y={74}
                width={Math.min(320, leftW * 0.8)}
                height={12}
                rx={2}
                className="fill-slate-700 dark:fill-slate-300"
              />
              {/* Cut dashed face */}
              <line
                x1={40 + Math.min(320, leftW * 0.8)}
                y1={36}
                x2={40 + Math.min(320, leftW * 0.8)}
                y2={128}
                stroke="#06B6D4"
                strokeDasharray="4 4"
                strokeWidth={2}
              />
              {/* Internal N arrow at right cut face */}
              <line
                x1={40 + Math.min(320, leftW * 0.8)}
                y1={80}
                x2={40 + Math.min(320, leftW * 0.8) + (cutResult.N >= 0 ? 44 : -44)}
                y2={80}
                stroke="#0EA5E9"
                strokeWidth={2.5}
              />
              <text
                x={40 + Math.min(320, leftW * 0.8) + 46}
                y={84}
                fontSize={11}
                className="fill-sky-500 font-mono font-semibold"
              >
                N={cutResult.N.toFixed(1)}
              </text>
              {/* Internal Q arrow at cut face (downward when +Q) */}
              <line
                x1={40 + Math.min(320, leftW * 0.8) + 8}
                y1={80}
                x2={40 + Math.min(320, leftW * 0.8) + 8}
                y2={cutResult.Q >= 0 ? 124 : 36}
                stroke="#3B82F6"
                strokeWidth={2.5}
              />
              <text
                x={40 + Math.min(320, leftW * 0.8) + 16}
                y={cutResult.Q >= 0 ? 132 : 34}
                fontSize={11}
                className="fill-blue-500 font-mono font-semibold"
              >
                Q={cutResult.Q.toFixed(1)}
              </text>
              {/* Internal Moment label */}
              <text
                x={40 + Math.min(320, leftW * 0.8) - 10}
                y={52}
                textAnchor="end"
                fontSize={11}
                className="fill-rose-500 font-mono font-semibold"
              >
                M={cutResult.M.toFixed(1)} kNm
              </text>
            </svg>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Gaya sisi kiri:{' '}
              {cutResult.leftForces.length > 0
                ? cutResult.leftForces.map((f) => `${f.label}`).join(' · ')
                : 'Tidak ada gaya luar di segmen kiri'}
            </div>
          </div>

          {/* Right Segment FBD */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>
                Potongan Bagian Kanan ({clampedS.toFixed(2)} → {memberLen.toFixed(2)} m)
              </span>
              <span className="font-mono text-cyan-500">FBD Kanan</span>
            </div>
            <svg viewBox="0 0 440 160" className="w-full h-36">
              {/* Beam right segment */}
              <rect
                x={400 - Math.min(320, rightW * 0.8)}
                y={74}
                width={Math.min(320, rightW * 0.8)}
                height={12}
                rx={2}
                className="fill-slate-700 dark:fill-slate-300"
              />
              {/* Cut dashed face */}
              <line
                x1={400 - Math.min(320, rightW * 0.8)}
                y1={36}
                x2={400 - Math.min(320, rightW * 0.8)}
                y2={128}
                stroke="#06B6D4"
                strokeDasharray="4 4"
                strokeWidth={2}
              />
              {/* Opposite internal forces on right face */}
              <line
                x1={400 - Math.min(320, rightW * 0.8)}
                y1={80}
                x2={400 - Math.min(320, rightW * 0.8) - (cutResult.N >= 0 ? 44 : -44)}
                y2={80}
                stroke="#0EA5E9"
                strokeWidth={2.5}
              />
              <line
                x1={400 - Math.min(320, rightW * 0.8) - 8}
                y1={80}
                x2={400 - Math.min(320, rightW * 0.8) - 8}
                y2={cutResult.Q >= 0 ? 36 : 124}
                stroke="#3B82F6"
                strokeWidth={2.5}
              />
              <text
                x={400 - Math.min(320, rightW * 0.8) - 16}
                y={cutResult.Q >= 0 ? 34 : 134}
                textAnchor="end"
                fontSize={11}
                className="fill-blue-500 font-mono font-semibold"
              >
                Q={cutResult.Q.toFixed(1)} kN
              </text>
              <text
                x={400 - Math.min(320, rightW * 0.8) + 12}
                y={52}
                fontSize={11}
                className="fill-rose-500 font-mono font-semibold"
              >
                M={cutResult.M.toFixed(1)} kNm
              </text>
            </svg>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Gaya sisi kanan:{' '}
              {cutResult.rightForces.length > 0
                ? cutResult.rightForces.map((f) => `${f.label}`).join(' · ')
                : 'Tidak ada gaya luar di segmen kanan'}
            </div>
          </div>
        </div>

        {/* Equilibrium Equations & Conceptual Explanation */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Persamaan Keseimbangan Potongan
            </h3>
            <div className="text-sm text-slate-900 dark:text-slate-100 space-y-1">
              <MathBlock latex={cutResult.equations.sumFxLatex} />
              <MathBlock latex={cutResult.equations.sumFyLatex} />
              <MathBlock latex={cutResult.equations.sumMLatex} />
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Interpretasi Fisika Gaya Dalam
            </h3>
            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {cutResult.explanation}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
