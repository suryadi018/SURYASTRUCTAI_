import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Info,
  Sparkles,
  Crosshair,
  Loader2,
  ChevronDown,
  ChevronUp,
  Layers,
  Calculator,
} from 'lucide-react';
import type { AnalysisResult, StructuralModel, TaskAnswer, TaskCategory } from '../engine/types';
import {
  analyzeRequestedTasks,
  evaluateProblemLoadCombination,
  mergeTaskAnswers,
} from '../engine/taskAnalyzer';
import type { DiagramMode } from './SvgDiagramCanvas';

interface ProblemAnswersPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
  activeTaskId?: string | null;
  onFocusOnPlot: (payload: {
    taskId: string;
    mode: DiagramMode;
    members: string[];
    nodes: string[];
    annotation: string;
  }) => void;
  onSaveTaskAnswers?: (answers: TaskAnswer[]) => void;
}

const CATEGORY_LABEL: Record<TaskCategory, string> = {
  reaction: 'Reaksi Perletakan',
  diagram: 'Diagram Gaya Dalam',
  member_force: 'Gaya Batang / Elemen Kritis',
  deflection: 'Lendutan & Penampang WF',
  p_delta: 'Stabilitas P-Δ & Tekuk',
  load_combo: 'Kombinasi Beban',
  general: 'Analisis Struktur',
};

function buildSolverDigest(model: StructuralModel, result: AnalysisResult): string {
  const rxLines = result.reactions.map(
    (r) => `${r.label}(${r.support}): Rx=${r.Rx.toFixed(2)} kN, Ry=${r.Ry.toFixed(2)} kN, Mz=${r.Mz.toFixed(2)} kNm`
  );
  const memLines = result.memberDiagrams.slice(0, 20).map((md) => {
    let maxN = 0;
    let maxQ = 0;
    let maxM = 0;
    let minM = 0;
    let maxD = 0;
    for (const s of md.samples) {
      if (Math.abs(s.N) > Math.abs(maxN)) maxN = s.N;
      if (Math.abs(s.Q) > Math.abs(maxQ)) maxQ = s.Q;
      maxM = Math.max(maxM, s.M);
      minM = Math.min(minM, s.M);
      maxD = Math.max(maxD, Math.hypot(s.dx, s.dy) * 1000);
    }
    return `${md.label}(L=${md.length.toFixed(2)}m): N=${maxN.toFixed(2)}kN, Q=${maxQ.toFixed(2)}kN, M+=${maxM.toFixed(2)}kNm, M-=${minM.toFixed(2)}kNm, d=${maxD.toFixed(3)}mm`;
  });

  return [
    `Struktur: ${model.structureType} | Klasifikasi: ${result.determinacy.classification} (deg=${result.determinacy.degree}) | Metode: ${result.determinacy.methodUsed}`,
    `Keseimbangan: sumFx=${result.equilibriumCheck.sumFx.toFixed(4)} kN, sumFy=${result.equilibriumCheck.sumFy.toFixed(4)} kN, sumM=${result.equilibriumCheck.sumM.toFixed(4)} kNm`,
    `Ekstrem: N=[${result.extrema.minN.toFixed(2)}, ${result.extrema.maxN.toFixed(2)}] kN, Q=[${result.extrema.minQ.toFixed(2)}, ${result.extrema.maxQ.toFixed(2)}] kN, M=[${result.extrema.minM.toFixed(2)}, ${result.extrema.maxM.toFixed(2)}] kNm, deflMax=${result.extrema.maxDeflectionMM.toFixed(3)} mm, stressMax=${result.extrema.maxStressMPa.toFixed(2)} MPa`,
    `Reaksi: ${rxLines.join('; ')}`,
    `Elemen:\n${memLines.join('\n')}`,
  ].join('\n');
}

export function ProblemAnswersPanel({
  model,
  result,
  activeTaskId,
  onFocusOnPlot,
  onSaveTaskAnswers,
}: ProblemAnswersPanelProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [isEnriching, setIsEnriching] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDoneBanner, setAiDoneBanner] = useState(false);

  const deterministicAnswers = useMemo(
    () => analyzeRequestedTasks(model, result),
    [model, result]
  );

  const answers = useMemo(
    () => mergeTaskAnswers(deterministicAnswers, model.taskAnswers),
    [deterministicAnswers, model.taskAnswers]
  );

  const loadCombo = useMemo(() => evaluateProblemLoadCombination(model), [model]);

  const toggleExpand = (taskId: string) => {
    setExpandedIds((prev) => ({ ...prev, [taskId]: !(prev[taskId] ?? true) }));
  };

  const handleEnrichWithAi = async () => {
    if (isEnriching || answers.length === 0) return;
    setIsEnriching(true);
    setAiError(null);
    setAiDoneBanner(false);
    try {
      const res = await fetch('/api/ai/answer-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelTitle: model.title,
          materialNotes: model.materialNotes,
          extraNotes: model.extraNotes,
          loadCombinationFormula: model.loadCombinationFormula,
          solverDigest: buildSolverDigest(model, result),
          deterministicAnswers: deterministicAnswers.map((a) => ({
            taskId: a.taskId,
            number: a.number,
            question: a.question,
            category: a.category,
            summaryAnswer: a.summaryAnswer,
            metrics: a.metrics,
            calculationSteps: a.calculationSteps,
          })),
        }),
      });
      const raw = await res.text();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(raw.trim() || `Respons server tidak valid (${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal memperdalam jawaban soal dengan AI.');
      }

      if (Array.isArray(data.answers) && data.answers.length > 0 && onSaveTaskAnswers) {
        const merged = mergeTaskAnswers(deterministicAnswers, data.answers);
        onSaveTaskAnswers(merged);
        setAiDoneBanner(true);
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.');
    } finally {
      setIsEnriching(false);
    }
  };

  const totalWeight = answers.reduce((acc, a) => acc + (a.weightPercent || 0), 0);
  const hasExplicitTasks = Boolean(model.requestedTasks && model.requestedTasks.length > 0);
  const hasAiEnriched = answers.some((a) => a.source === 'ai');

  return (
    <section
      data-testid="problem-answers-panel"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Jawaban Lengkap Sesuai Pertanyaan Soal
            </h3>
            <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
              {answers.length} poin pertanyaan
              {totalWeight > 0 ? ` · bobot ${totalWeight}%` : ''}
              {hasAiEnriched ? ' · diperdalam AI' : ''}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {hasExplicitTasks
              ? 'Seluruh sub-pertanyaan diekstrak langsung dari foto/teks soal dan dijawab menggunakan hasil eksak solver FEM, profil baja WF, serta evaluasi stabilitas P-Δ.'
              : 'Menampilkan jawaban terstruktur berbasis hasil solver aktif. Unggah foto soal bernomor untuk ekstraksi sub-pertanyaan spesifik secara otomatis.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleEnrichWithAi()}
          disabled={isEnriching || !result.valid}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition-colors whitespace-nowrap shrink-0"
        >
          {isEnriching ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          {isEnriching ? 'Menyusun Uraian AI...' : 'Perdalam Jawaban dengan AI'}
        </button>
      </div>

      {/* Material / Extra Notes / Evaluated Load Combination */}
      {((model.materialNotes && model.materialNotes.length > 0) ||
        (model.extraNotes && model.extraNotes.length > 0) ||
        loadCombo) && (
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0A101E] space-y-2 text-xs">
          {model.materialNotes && model.materialNotes.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Data Material:</span>
              <span>{model.materialNotes.join(' · ')}</span>
            </div>
          )}
          {model.extraNotes && model.extraNotes.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Keterangan Tambahan:</span>
              <span>{model.extraNotes.join(' · ')}</span>
            </div>
          )}
          {loadCombo && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-cyan-700 dark:text-cyan-300 font-mono tabular-nums">
              <Calculator className="w-3.5 h-3.5 shrink-0" />
              <span>
                Kombinasi {loadCombo.formula} ⇒ q_u = <strong>{loadCombo.qu.toFixed(2)} kN/m</strong>
                {loadCombo.metrics.slice(1).map((m) => ` · ${m.label}=${m.value}`).join('')}
              </span>
            </div>
          )}
        </div>
      )}

      {aiError && (
        <div className="mx-5 mt-4 p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{aiError}</span>
        </div>
      )}

      {aiDoneBanner && (
        <div className="mx-5 mt-4 p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Uraian akademik lengkap sudah diperbarui dan otomatis ikut tersimpan ke laporan Word (.DOCX) &amp; PDF.</span>
        </div>
      )}

      {/* Question Cards */}
      <div className="divide-y divide-slate-200 dark:divide-slate-800">
        {answers.map((ans) => {
          const isOpen = expandedIds[ans.taskId] ?? true;
          const isFocused = activeTaskId === ans.taskId;
          const StatusIcon =
            ans.status === 'ok'
              ? CheckCircle2
              : ans.status === 'warning'
                ? AlertTriangle
                : Info;
          const statusColor =
            ans.status === 'ok'
              ? 'text-emerald-600 dark:text-emerald-400'
              : ans.status === 'warning'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-cyan-600 dark:text-cyan-400';

          return (
            <article
              key={ans.taskId}
              className={`px-5 py-4 transition-colors ${
                isFocused ? 'bg-cyan-500/5 dark:bg-cyan-500/10' : ''
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex-1 min-w-[240px] space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      Soal {ans.number}
                    </span>
                    <span>·</span>
                    <span>{CATEGORY_LABEL[ans.category]}</span>
                    {ans.weightPercent !== undefined && (
                      <>
                        <span>·</span>
                        <span>Bobot {ans.weightPercent}%</span>
                      </>
                    )}
                    {(ans.highlightMembers.length > 0 || ans.highlightNodes.length > 0) && (
                      <>
                        <span>·</span>
                        <span className="text-cyan-600 dark:text-cyan-400">
                          Target:{' '}
                          {[...ans.highlightMembers, ...ans.highlightNodes].join(', ')}
                        </span>
                      </>
                    )}
                  </div>

                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {ans.question}
                  </p>

                  <div className="flex items-start gap-2 pt-0.5">
                    <StatusIcon className={`w-4 h-4 shrink-0 mt-0.5 ${statusColor}`} />
                    <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-200 leading-relaxed tabular-nums">
                      {ans.summaryAnswer}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onFocusOnPlot({
                        taskId: ans.taskId,
                        mode: ans.recommendedDiagramMode,
                        members: ans.highlightMembers,
                        nodes: ans.highlightNodes,
                        annotation: `Soal ${ans.number}: ${CATEGORY_LABEL[ans.category]}${
                          ans.highlightMembers.length > 0
                            ? ` (${ans.highlightMembers.join(', ')})`
                            : ans.highlightNodes.length > 0
                              ? ` (${ans.highlightNodes.join(', ')})`
                              : ''
                        }`,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                      isFocused
                        ? 'border-cyan-500 bg-cyan-500 text-slate-950'
                        : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    Lihat di Plot
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleExpand(ans.taskId)}
                    aria-label={isOpen ? 'Tutup rincian langkah' : 'Buka rincian langkah'}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Numeric metrics row */}
              {ans.metrics.length > 0 && (
                <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {ans.metrics.slice(0, 6).map((m, mi) => (
                    <div
                      key={`${ans.taskId}-m-${mi}`}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] px-3 py-2"
                    >
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {m.label}
                      </p>
                      <p className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        {m.value}
                        {m.unit ? <span className="font-normal text-slate-500 ml-1">{m.unit}</span> : null}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Expanded Steps & Assumptions */}
              {isOpen && (
                <div className="mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-800/70 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Layers className="w-3.5 h-3.5" />
                    Rincian Penyelesaian
                  </div>
                  <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside leading-relaxed tabular-nums">
                    {ans.calculationSteps.map((step, si) => (
                      <li key={`${ans.taskId}-s-${si}`}>{step}</li>
                    ))}
                  </ol>
                  {ans.assumptions.length > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span className="font-semibold text-slate-600 dark:text-slate-300">Asumsi: </span>
                      {ans.assumptions.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
