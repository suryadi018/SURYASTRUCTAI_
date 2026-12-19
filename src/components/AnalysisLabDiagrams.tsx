import { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  SkipBack,
  SkipForward,
  Layers,
  Box,
  Columns2,
  Activity,
  AlertTriangle,
} from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';
import { solveStructure } from '../engine/solver';
import { SvgDiagramCanvas, type DiagramMode } from './SvgDiagramCanvas';
import { ThreeStructuralViewer, type ThreeContourField } from './ThreeStructuralViewer';

interface AnalysisLabDiagramsProps {
  model: StructuralModel;
  result: AnalysisResult;
  mode: DiagramMode;
  onModeChange: (m: DiagramMode) => void;
  forceUnit: 'kN' | 'N';
  lengthUnit: 'm' | 'mm';
  isDark: boolean;
  highlightMemberLabels?: string[];
  highlightNodeLabels?: string[];
  focusAnnotation?: string;
  onClearFocus?: () => void;
}

type LabDimensionView = '2d' | '3d' | 'split';
type LabAnimKind = 'sweep' | 'harmonic';

export function AnalysisLabDiagrams({
  model,
  result,
  mode,
  onModeChange,
  forceUnit,
  lengthUnit,
  isDark,
  highlightMemberLabels,
  highlightNodeLabels,
  focusAnnotation,
  onClearFocus,
}: AnalysisLabDiagramsProps) {
  const [dimView, setDimView] = useState<LabDimensionView>('split');
  const [animKind, setAnimKind] = useState<LabAnimKind>('sweep');
  const [threeField, setThreeField] = useState<ThreeContourField>(
    model.structureType === 'truss' ? 'axial' : 'moment'
  );
  const [deformScale, setDeformScale] = useState(50);
  const [loadScale, setLoadScale] = useState(1);

  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(1); // 0..1
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [flowTick, setFlowTick] = useState(0);

  useEffect(() => {
    setThreeField(model.structureType === 'truss' ? 'axial' : 'moment');
    setLoadScale(1);
  }, [model.id, model.structureType]);

  // Live interactive load scaling: actually re-solves stiffness matrix in real time
  const activeBundle = useMemo<{ model: StructuralModel; result: AnalysisResult }>(() => {
    if (Math.abs(loadScale - 1) < 1e-4) {
      return { model, result };
    }
    const scaledModel: StructuralModel = {
      ...model,
      loads: model.loads.map((l) => {
        if (l.type === 'point' || l.type === 'moment') {
          return { ...l, magnitude: l.magnitude * loadScale };
        }
        if (l.type === 'distributed') {
          return {
            ...l,
            startMag: l.startMag * loadScale,
            endMag: l.endMag * loadScale,
          };
        }
        return {
          ...l,
          fx: l.fx * loadScale,
          fy: l.fy * loadScale,
          mz: l.mz * loadScale,
        };
      }),
    };
    const scaledResult = solveStructure(scaledModel);
    return { model: scaledModel, result: scaledResult };
  }, [model, result, loadScale]);

  const activeModel = activeBundle.model;
  const activeResult = activeBundle.result;

  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + 0.024 * speed;
        return next > 1 ? 0 : next;
      });
      setFlowTick((t) => (t + 0.06 * speed) % 10);
    }, 55);
    return () => window.clearInterval(interval);
  }, [isPlaying, speed]);

  // Keep 3D contour channel synced cleanly when clicking single 2D diagram tab
  const handle2DModeChange = (nextMode: DiagramMode) => {
    onModeChange(nextMode);
    if (nextMode === 'M') setThreeField('moment');
    else if (nextMode === 'Q') setThreeField('shear');
    else if (nextMode === 'N') setThreeField('axial');
    else if (nextMode === 'DEFORM') setThreeField('displacement');
    else if (nextMode === 'FBD') setThreeField('stress');
  };

  const animFactor =
    animKind === 'sweep'
      ? Math.min(1, 0.2 + 0.8 * Math.sin(progress * Math.PI * 0.5))
      : 0.25 + 0.75 * Math.abs(Math.sin(progress * Math.PI));

  const sweepProgress = animKind === 'sweep' ? progress : 1;

  // Compute sample telemetry at current sweep wavefront
  const wavefrontSample = useMemo(() => {
    const allSamples = activeResult.memberDiagrams.flatMap((md) => md.samples);
    if (allSamples.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const n of activeModel.nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
    }
    const targetX = minX + Math.max(0.1, maxX - minX) * sweepProgress;
    let closest = allSamples[0];
    let bestDist = Infinity;
    for (const s of allSamples) {
      const d = Math.abs(s.x - targetX);
      if (d < bestDist) {
        bestDist = d;
        closest = s;
      }
    }
    return closest;
  }, [activeModel.nodes, activeResult.memberDiagrams, sweepProgress]);

  const fMult = forceUnit === 'N' ? 1000 : 1;
  const lMult = lengthUnit === 'mm' ? 1000 : 1;
  const mMult = fMult * lMult;

  const phaseNarrative =
    progress < 0.25
      ? 'Tahap 1 (Pembebanan Awal): Beban eksternal (P, q) mulai bekerja dan disalurkan ke tumpuan menghasilkan reaksi awal.'
      : progress < 0.65
        ? 'Tahap 2 (Penyebaran Gaya Dalam): Gaya geser (Q), gaya aksial (N), dan momen lentur (M) merambat sepanjang elemen struktur.'
        : 'Tahap 3 (Keseimbangan & Deformasi Penuh): Distribusi gaya dalam mencapai nilai puncak kritis disertai kurva lendutan maksimum struktur.';

  return (
    <div className="space-y-4">
      {!result.valid && (
        <div
          data-testid="instability-warning-banner"
          className="p-4 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 space-y-2"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="text-sm font-bold">
                Peringatan Stabilitas: Menampilkan Mode Mekanisme &amp; Simulasi Stabilisasi Diagnostik
              </p>
              <p>{result.error}</p>
              {result.instability && result.instability.fixSuggestions.length > 0 && (
                <p className="font-semibold text-amber-800 dark:text-amber-300">
                  Saran Perbaikan: {result.instability.fixSuggestions[0]}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Unified 2D / 3D Animation Control Deck */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 2D / 3D / Split Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDimView('2d')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dimView === '2d'
                    ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Layers className="w-3.5 h-3.5" /> Animasi 2D
              </button>
              <button
                type="button"
                onClick={() => setDimView('3d')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dimView === '3d'
                    ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Box className="w-3.5 h-3.5" /> Animasi 3D
              </button>
              <button
                type="button"
                onClick={() => setDimView('split')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dimView === 'split'
                    ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" /> 2D + 3D Sinkron
              </button>
            </div>

            <select
              value={animKind}
              onChange={(e) => setAnimKind(e.target.value as LabAnimKind)}
              aria-label="Mode Animasi Analysis Lab"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1.5 text-xs"
            >
              <option value="sweep">Penyebaran Beban &amp; Gaya (Sweep 0→100%)</option>
              <option value="harmonic">Osilasi Dinamis Gaya &amp; Deformasi</option>
            </select>

            {dimView !== '2d' && (
              <select
                value={threeField}
                onChange={(e) => setThreeField(e.target.value as ThreeContourField)}
                aria-label="Tampilan Diagram 3D"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1.5 text-xs"
              >
                <option value="moment">3D Momen Lentur (M)</option>
                <option value="shear">3D Gaya Geser (Q)</option>
                <option value="axial">3D Gaya Aksial (N)</option>
                <option value="stress">3D Stress Contour (σ)</option>
                <option value="displacement">3D Deformasi (δ)</option>
              </select>
            )}
          </div>

          {/* Transport Playback Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setProgress((p) => Math.max(0, Number((p - 0.1).toFixed(2))));
              }}
              aria-label="Mundur Frame Diagram"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="lab-play-toggle"
              onClick={() => {
                if (!isPlaying && progress >= 0.99) setProgress(0);
                setIsPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors"
            >
              <span key={isPlaying ? 'pause-icon' : 'play-icon'} className="inline-flex">
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </span>
              <span className="notranslate">
                {isPlaying ? 'Pause Animasi' : 'Play Animasi 2D/3D'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setProgress(1);
                setFlowTick(0);
              }}
              aria-label="Stop Animasi Diagram"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setProgress(0);
                setIsPlaying(true);
              }}
              aria-label="Ulangi Animasi Diagram"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setProgress((p) => Math.min(1, Number((p + 0.1).toFixed(2))));
              }}
              aria-label="Maju Frame Diagram"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 ml-1">
              {([0.5, 1, 2] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className={`px-2 py-1 text-xs font-mono rounded border ${
                    speed === sp
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-500 font-semibold'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Timeline Scrubber + Live Load Multiplier + Deform Scale */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-[200px] flex items-center gap-3">
            <span className="text-xs font-mono text-slate-500 whitespace-nowrap">
              Timeline Gaya
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={progress}
              aria-label="Timeline Penyebaran Gaya"
              onChange={(e) => {
                setIsPlaying(false);
                setProgress(Number(e.target.value));
              }}
              className="flex-1 accent-cyan-500"
            />
            <span className="text-xs font-mono font-semibold text-cyan-600 dark:text-cyan-400 w-12 text-right tabular-nums">
              {(progress * 100).toFixed(0)}%
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span className="whitespace-nowrap">Skala Beban:</span>
            <input
              type="range"
              min={0.25}
              max={2.5}
              step={0.05}
              value={loadScale}
              aria-label="Skala Beban Langsung"
              onChange={(e) => setLoadScale(Number(e.target.value))}
              className="w-24 accent-emerald-500"
            />
            <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 w-11 text-right tabular-nums">
              {loadScale.toFixed(2)}×
            </span>
            {Math.abs(loadScale - 1) > 1e-3 && (
              <button
                type="button"
                onClick={() => setLoadScale(1)}
                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            )}
          </div>

          {dimView !== '2d' && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="whitespace-nowrap">Skala 3D:</span>
              <input
                type="range"
                min={10}
                max={140}
                value={deformScale}
                onChange={(e) => setDeformScale(Number(e.target.value))}
                className="w-24 accent-cyan-500"
              />
              <span className="font-mono tabular-nums">{deformScale}×</span>
            </label>
          )}
        </div>

        {/* Live Propagation Telemetry & Narration */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#080D18] border border-slate-200/70 dark:border-slate-800 text-xs">
          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <Activity className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
            <span>{phaseNarrative}</span>
          </span>
          {wavefrontSample && (
            <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-400 notranslate">
              {`Front x=${(wavefrontSample.x * lMult).toFixed(2)} ${lengthUnit} · N=${(wavefrontSample.N * fMult * animFactor).toFixed(2)} ${forceUnit} · Q=${(wavefrontSample.Q * fMult * animFactor).toFixed(2)} ${forceUnit} · M=${(wavefrontSample.M * mMult * animFactor).toFixed(2)} ${forceUnit}·${lengthUnit}`}
            </span>
          )}
        </div>
      </div>

      {/* 3D Animated Force & Load View (when 3D or Split is selected) */}
      {(dimView === '3d' || dimView === 'split') && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Visualisasi Animasi 3D Penyebaran Beban, Reaksi &amp; Diagram Gaya
            </span>
            <span className="text-[11px] font-mono text-slate-500">
              Panah Merah/Kuning: Beban · Panah Hijau: Reaksi Tumpuan · Kurva: Diagram 3D
            </span>
          </div>
          <ThreeStructuralViewer
            model={activeModel}
            result={activeResult}
            contourField={threeField}
            deformScale={deformScale}
            animationFactor={animFactor}
            sweepProgress={sweepProgress}
            phase={isPlaying ? flowTick : progress}
            showLoadsAndReactions={true}
            heightClass={dimView === '3d' ? 'h-[460px]' : 'h-[360px]'}
            isDark={isDark}
          />
        </div>
      )}

      {/* 2D Animated FBD / N / Q / M / Deformation Diagrams */}
      {(dimView === '2d' || dimView === 'split') && (
        <SvgDiagramCanvas
          model={activeModel}
          result={activeResult}
          mode={mode}
          onModeChange={handle2DModeChange}
          forceUnit={forceUnit}
          lengthUnit={lengthUnit}
          animationFactor={animFactor}
          sweepProgress={sweepProgress}
          flowPhase={isPlaying ? flowTick : 0}
          highlightMemberLabels={highlightMemberLabels}
          highlightNodeLabels={highlightNodeLabels}
          focusAnnotation={focusAnnotation}
          onClearFocus={onClearFocus}
        />
      )}
    </div>
  );
}
