import { useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, FileSpreadsheet, Layers } from 'lucide-react';
import type { AnalysisResult, StructuralModel, StudentIdentity } from '../engine/types';
import { buildManualConclusion, buildManualSegments } from '../engine/steps';
import { computeIndeterminateMethods } from '../engine/indeterminateMethods';
import { generateExcelReportBlob } from '../reports/excelGenerator';
import { MathBlock } from './MathBlock';

interface SolutionStepsPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
  identity?: StudentIdentity;
}

export function SolutionStepsPanel({ model, result, identity }: SolutionStepsPanelProps) {
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [classicalTab, setClassicalTab] = useState<'cross' | 'slope'>('cross');

  const hasDiagrams = result.memberDiagrams.length > 0;

  const segments = useMemo(
    () => (hasDiagrams ? buildManualSegments(model, result) : []),
    [model, result, hasDiagrams]
  );
  const conclusion = useMemo(
    () => (hasDiagrams ? buildManualConclusion(model, result) : null),
    [model, result, hasDiagrams]
  );
  const indeterminateRes = useMemo(
    () => (hasDiagrams ? computeIndeterminateMethods(model, result) : null),
    [model, result, hasDiagrams]
  );

  if (!result.valid && !hasDiagrams) {
    return (
      <div className="p-6 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
        <div>
          <h3 className="font-semibold text-base">Struktur Tidak Dapat Diselesaikan</h3>
          <p className="text-sm mt-1">{result.error}</p>
        </div>
      </div>
    );
  }

  const handleQuickExcelExport = async () => {
    setExportingXlsx(true);
    try {
      const fallbackIdentity: StudentIdentity = identity || {
        studentName: '',
        nim: '',
        assignmentTitle: model.title,
        course: model.course || 'Mekanika Teknik & Analisis Struktur',
        lecturer: '',
        department: 'Teknik Sipil',
        faculty: 'Fakultas Teknik',
        university: '',
        academicYear: '2026/2027',
        submissionDate: new Date().toISOString().slice(0, 10),
      };
      const blob = await generateExcelReportBlob(fallbackIdentity, model, result);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = model.title.replace(/[^a-zA-Z0-9_\- ]/g, '').replace(/\s+/g, '_');
      a.href = url;
      a.download = `Perhitungan_Manual_Plot_A4_${safeName || 'SURYASTRUCT'}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingXlsx(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Detailed Instability Diagnosis Banner when Singular / Unstable */}
      {!result.valid && (
        <div
          data-testid="steps-instability-diagnosis"
          className="p-5 rounded-xl border border-amber-500/50 bg-amber-500/10 text-slate-900 dark:text-slate-100 space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="font-bold text-base text-amber-700 dark:text-amber-300">
                Peringatan Ketidakstabilan Kinematis — Tetap Dianalisis dengan Simulasi Diagnostik
              </h3>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200">{result.error}</p>
            </div>
          </div>

          {result.instability && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 text-xs">
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#080D18] border border-amber-500/30 space-y-1.5">
                <p className="font-bold text-rose-600 dark:text-rose-400">
                  Mengapa Struktur Ini Tidak Stabil:
                </p>
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {result.instability.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
              <div className="p-3 rounded-lg bg-white/80 dark:bg-[#080D18] border border-emerald-500/30 space-y-1.5">
                <p className="font-bold text-emerald-700 dark:text-emerald-400">
                  Cara Memperbaiki Agar Stabil:
                </p>
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {result.instability.fixSuggestions.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Validation & Determinacy Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <p className="text-xs text-slate-500 dark:text-slate-400">Klasifikasi &amp; Metode</p>
          <p className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1">
            {result.determinacy.classification} (Derajat = {result.determinacy.degree})
          </p>
          <p className="text-xs text-cyan-600 dark:text-cyan-400 mt-1">
            {result.determinacy.methodUsed}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <p className="text-xs text-slate-500 dark:text-slate-400">Validasi Keseimbangan Statis</p>
          <div className="flex items-center gap-2 mt-1">
            {result.equilibriumCheck.balanced ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            )}
            <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {result.instability?.isSingular
                ? 'Mode Mekanisme (Stabilisasi Pegas)'
                : result.equilibriumCheck.balanced
                  ? 'ΣFx = 0, ΣFy = 0, ΣM = 0 Valid'
                  : 'Periksa Galat'}
            </span>
          </div>
          <p className="text-xs font-mono text-slate-500 mt-1">
            ΣFx={result.equilibriumCheck.sumFx.toFixed(2)} kN · ΣFy={result.equilibriumCheck.sumFy.toFixed(2)} kN · ΣM={result.equilibriumCheck.sumM.toFixed(2)} kNm
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-col justify-between gap-2">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Ekspor Perhitungan Manual &amp; Plot</p>
            <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
              M_max(+)={result.extrema.maxM.toFixed(2)} · δ_max={result.extrema.maxDeflectionMM.toFixed(3)} mm
            </p>
          </div>
          <button
            type="button"
            onClick={handleQuickExcelExport}
            disabled={exportingXlsx}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exportingXlsx ? 'Menyusun Excel .XLSX...' : 'Download Excel (.XLSX) Rumus Link + Plot A4'}
          </button>
        </div>
      </div>

      {/* Reactions Table & Critical Points Table */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {result.instability?.isSingular
                ? `Estimasi Reaksi Tumpuan — Stabilisasi Diagnostik (${model.units.force}, ${model.units.length})`
                : `Tabel Reaksi Tumpuan (${model.units.force}, ${model.units.length})`}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/70 dark:bg-slate-900/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 text-left">Tumpuan</th>
                  <th className="px-4 py-2.5 text-left">Jenis</th>
                  <th className="px-4 py-2.5 text-right">Rx (kN)</th>
                  <th className="px-4 py-2.5 text-right">Ry (kN)</th>
                  <th className="px-4 py-2.5 text-right">Mz (kNm)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {result.reactions.map((r) => (
                  <tr key={r.nodeId}>
                    <td className="px-4 py-2 font-sans font-semibold">{r.label}</td>
                    <td className="px-4 py-2 font-sans text-slate-500">{r.support}</td>
                    <td className="px-4 py-2 text-right">{r.Rx.toFixed(3)}</td>
                    <td className="px-4 py-2 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                      {r.Ry.toFixed(3)}
                    </td>
                    <td className="px-4 py-2 text-right">{r.Mz.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tabel Titik Kritis Gaya Dalam (N, Q, M)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/70 dark:bg-slate-900/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 text-left">Titik</th>
                  <th className="px-3 py-2.5 text-right">s (m)</th>
                  <th className="px-3 py-2.5 text-right">N (kN)</th>
                  <th className="px-3 py-2.5 text-right">Q (kN)</th>
                  <th className="px-3 py-2.5 text-right">M (kNm)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {result.criticalPoints.slice(0, 12).map((pt, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 font-sans">{pt.label}</td>
                    <td className="px-3 py-2 text-right">{pt.s.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right">{pt.N.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right text-blue-600 dark:text-blue-400">
                      {pt.Q.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right text-rose-600 dark:text-rose-400 font-semibold">
                      {pt.M.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Explicit Piecewise Manual Equations Table */}
      {segments.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ringkasan Persamaan Hitungan Manual Per Segmen (N, Q, M &amp; Lokasi Q = 0)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/70 dark:bg-slate-900/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 text-left">Elemen</th>
                  <th className="px-3 py-2.5 text-left">Interval x</th>
                  <th className="px-3 py-2.5 text-left">Persamaan Geser Q(x)</th>
                  <th className="px-3 py-2.5 text-left">Persamaan Momen M(x)</th>
                  <th className="px-3 py-2.5 text-right">Nilai M di Batas / Titik Kritis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {segments.map((sg, idx) => (
                  <tr key={idx} className="align-top">
                    <td className="px-3 py-2.5 font-sans font-semibold">{sg.memberLabel}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{sg.intervalLabel}</td>
                    <td className="px-3 py-2.5 text-blue-600 dark:text-blue-400">{sg.qEquationPlain}</td>
                    <td className="px-3 py-2.5 text-rose-600 dark:text-rose-400">{sg.mEquationPlain}</td>
                    <td className="px-3 py-2.5 text-right">
                      <div>
                        {sg.mStart.toFixed(2)} → {sg.mEnd.toFixed(2)} kNm
                      </div>
                      {sg.xZeroShear !== undefined && sg.mZeroShear !== undefined && (
                        <div className="text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5">
                          Q=0 di x*={sg.xZeroShear.toFixed(3)} m ⇒ M={sg.mZeroShear.toFixed(2)} kNm
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Metode Cross (Distribusi Momen) & Slope Deflection Verification Panel */}
      {indeterminateRes && indeterminateRes.applicable && (
        <div
          data-testid="indeterminate-methods-panel"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-500 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Verifikasi Metode Klasik: Cross (Distribusi Momen) &amp; Slope Deflection
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {indeterminateRes.hasSignificantSway
                    ? 'Terdeteksi goyangan lateral (sway) — persamaan Slope Deflection & FEM menyertakan drift ψ.'
                    : `Konvergen dalam ${indeterminateRes.iterationsUsed} siklus · Selisih maksimum Cross vs Slope Deflection: ${indeterminateRes.maxCrossVsSlopeDiffKNm.toFixed(3)} kNm`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setClassicalTab('cross')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  classicalTab === 'cross'
                    ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Tabel Metode Cross
              </button>
              <button
                type="button"
                onClick={() => setClassicalTab('slope')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  classicalTab === 'slope'
                    ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Slope Deflection
              </button>
            </div>
          </div>

          {classicalTab === 'cross' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50/70 dark:bg-slate-900/60 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5 text-left whitespace-nowrap">Tahap / Siklus Cross</th>
                    {indeterminateRes.memberEndKeys.map((col) => (
                      <th key={col.key} className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                  </tr>
                  <tr className="border-t border-slate-200/70 dark:border-slate-800/80 text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                    <th className="px-3 py-1.5 text-left font-sans font-medium">Faktor Distribusi (DF)</th>
                    {indeterminateRes.memberEndKeys.map((col) => {
                      const mp = indeterminateRes.members.find((m) => m.memberId === col.memberId);
                      const isStart = col.key.endsWith('_start');
                      const df = mp ? (isStart ? mp.dfStart : mp.dfEnd) : 0;
                      const modified = mp ? (isStart ? mp.isModifiedStart : mp.isModifiedEnd) : false;
                      return (
                        <th key={col.key} className="px-3 py-1.5 text-right tabular-nums">
                          {df.toFixed(3)}{modified ? '*' : ''}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {indeterminateRes.cycles.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className={
                        row.type === 'Total'
                          ? 'bg-emerald-500/10 font-bold text-slate-900 dark:text-white'
                          : row.type === 'FEM'
                            ? 'bg-cyan-500/5'
                            : ''
                      }
                    >
                      <td className="px-3 py-2 font-sans whitespace-nowrap">{row.step}</td>
                      {indeterminateRes.memberEndKeys.map((col) => {
                        const v = row.values[col.key];
                        return (
                          <td key={col.key} className="px-3 py-2 text-right whitespace-nowrap">
                            {v !== undefined && (Math.abs(v) >= 0.005 || row.type === 'Total' || row.type === 'FEM')
                              ? v.toFixed(2)
                              : '–'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-4 py-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-slate-800/80">
                Konvensi tanda: Momen berlawanan arah jarum jam (CCW) pada ujung batang bernilai positif (+). Tanda * menandakan kekakuan termodifikasi 3EI/L (ujung jauh sendi/rol luar).
              </p>
            </div>
          ) : (
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-2.5">
                {indeterminateRes.slopeDeflection.map((sd) => (
                  <div
                    key={sd.memberId}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-[#070B14] border border-slate-200/70 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Elemen {sd.memberLabel} (L = {sd.length.toFixed(2)} m · EI = {sd.EI_kNm2.toFixed(1)} kNm²)
                      </span>
                      <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400 tabular-nums">
                        θ_{sd.startLabel}={sd.thetaStartRad.toFixed(5)} rad · θ_{sd.endLabel}={sd.thetaEndRad.toFixed(5)} rad · ψ={sd.chordDriftPsiRad.toFixed(5)}
                      </span>
                    </div>
                    <div className="overflow-x-auto space-y-1 text-sm text-slate-900 dark:text-slate-100">
                      <MathBlock latex={sd.equationStartLatex} />
                      <MathBlock latex={sd.equationEndLatex} />
                    </div>
                  </div>
                ))}
              </div>
              {indeterminateRes.jointChecks.length > 0 && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span className="font-sans font-semibold text-slate-600 dark:text-slate-300">
                    Cek Keseimbangan Simpul (ΣM):
                  </span>
                  {indeterminateRes.jointChecks.map((jc) => (
                    <span
                      key={jc.nodeId}
                      className={jc.balanced ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}
                    >
                      ΣM_{jc.label}={jc.sumMomentSlopeDefl.toFixed(3)} kNm ({jc.balanced ? 'Valid' : 'Cek'})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 17-Step Academic Solution Breakdown */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Penyelesaian Manual Lengkap Langkah demi Langkah (17 Tahapan)
        </h3>
        <div className="grid grid-cols-1 gap-3">
          {result.steps.map((step) => (
            <div
              key={step.number}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-2"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {String(step.number).padStart(2, '0')}. {step.title}
                </h4>
                <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                  Tahap {step.number}/17
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {step.concept}
              </p>
              {step.latexEquations.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#070B14] border border-slate-200/70 dark:border-slate-800/80 text-slate-900 dark:text-slate-100 overflow-x-auto space-y-1">
                  {step.latexEquations.map((eq, idx) => (
                    <div key={idx} className="text-sm">
                      <MathBlock latex={eq} />
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Hasil: {step.resultSummary}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Explicit Final Conclusion Card */}
      {conclusion && (
        <div className="p-5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-cyan-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Kesimpulan Akhir Perhitungan &amp; Analisis
            </h3>
          </div>
          <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {conclusion.bulletPoints.map((pt, i) => (
              <li key={i}>{pt}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
