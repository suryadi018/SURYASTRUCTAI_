import { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  SkipBack,
  SkipForward,
  Box,
  Layers,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  Repeat,
} from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';
import { buildManualConclusion } from '../engine/steps';
import { ThreeStructuralViewer, type ThreeContourField } from './ThreeStructuralViewer';

interface FemLabPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
  onMeshRefinementChange: (nextMesh: number) => void;
  isDark: boolean;
}

type ContourField = ThreeContourField;
type FemAnimPattern = 'sweep' | 'harmonic';

const FIELD_ORDER: ContourField[] = [
  'stress',
  'displacement',
  'moment',
  'shear',
  'axial',
];

const FIELD_META: Record<
  ContourField,
  {
    label: string;
    shortTitle: string;
    unit: string;
    formula: string;
    physicsMeaning: string;
    visualGuide: string;
  }
> = {
  stress: {
    label: 'Stress Contour (MPa)',
    shortTitle: 'Animasi Kontur Tegangan (Stress Contour)',
    unit: 'MPa',
    formula: 'σ_kombinasi = |N| / A + (|M| · c) / I',
    physicsMeaning:
      'Menunjukkan intensitas tegangan normal gabungan (aksial + lentur serat terluar c = h/2) di setiap elemen hingga. Zona merah menandakan serat material paling kritis yang berisiko leleh lebih dulu bila melebihi tegangan izin baja (fy).',
    visualGuide:
      'Biru = tegangan rendah mendekati netral; Hijau/Kuning = zona transisi beban; Merah + lingkaran fokus = titik konsentrasi tegangan puncak (σ_max).',
  },
  displacement: {
    label: 'Displacement (mm)',
    shortTitle: 'Animasi Deformasi & Lendutan (Displacement)',
    unit: 'mm',
    formula: 'EI · d²v/dx² = M(x),   [K]{u} = {F}',
    physicsMeaning:
      'Memvisualisasikan pergeseran elastis aktual setiap simpul FEM (δx, δy, rotasi rz) akibat pembebanan terhadap geometri awal (garis putus-putus). Lendutan harus memenuhi batas layan L/360 agar struktur tidak melendut berlebih.',
    visualGuide:
      'Garis putus-putus abu-abu = posisi awal sebelum dibebani; Kurva berwarna + panah vektor tipis = arah dan besar perpindahan simpul hingga δ_max.',
  },
  moment: {
    label: 'Bending Moment (M)',
    shortTitle: 'Animasi Momen Lentur (Bending Moment)',
    unit: 'kNm',
    formula: 'M(x) = M₀ + ∫ Q(ξ) dξ',
    physicsMeaning:
      'Menggambarkan besar gaya lentur internal yang menyebabkan batang melengkung. Pada balok horizontal konvensi teknik sipil, momen positif (+) membuat serat bawah tertarik dan serat atas tertekan, sedangkan momen negatif (-) terjadi di atas tumpuan jepit/menerus.',
    visualGuide:
      'Kurva selubung merah pada 2D & tirai momen 3D merambat menunjukkan lokasi Q = 0 tempat momen lentur mencapai nilai ekstrem.',
  },
  shear: {
    label: 'Shear Force (Q)',
    shortTitle: 'Animasi Gaya Geser (Shear Force)',
    unit: 'kN',
    formula: 'Q(x) = Q₀ − ∫ q(ξ) dξ = dM/dx',
    physicsMeaning:
      'Menunjukkan gaya melintang tegak lurus sumbu batang yang bekerja menggeser penampang. Lonjakan vertikal pada diagram Q menandakan titik kerja beban terpusat atau reaksi tumpuan; kemiringan garis menunjukkan intensitas beban merata q.',
    visualGuide:
      'Selubung biru + panah geser melintang menunjukkan arah gaya geser positif/negatif yang membesar di dekat tumpuan.',
  },
  axial: {
    label: 'Axial Force (N)',
    shortTitle: 'Animasi Gaya Aksial (Axial Force)',
    unit: 'kN',
    formula: 'N(x) = −∫ p_aksial dξ,   k_aksial = EA / L',
    physicsMeaning:
      'Memetakan gaya searah sumbu memanjang batang: gaya Tarik (+ Tension) berusaha memanjangkan elemen dan gaya Tekan (- Compression) berusaha memendekkan elemen (penting untuk kontrol tekuk kolom dan rangka batang/truss).',
    visualGuide:
      'Partikel bergerak keluar menjauhi tengah batang = Batang Tarik (+); Partikel bergerak masuk saling menekan = Batang Tekan (-).',
  },
};

function contourHex(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t < 0.25) return '#2563EB';
  if (t < 0.5) return '#06B6D4';
  if (t < 0.75) return '#F59E0B';
  return '#EF4444';
}

export function FemLabPanel({
  model,
  result,
  onMeshRefinementChange,
  isDark,
}: FemLabPanelProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    result.femNodes[0]?.id || ''
  );
  const [selectedElementId, setSelectedElementId] = useState<string>(
    result.femElements[0]?.id || ''
  );
  const [showNumbers, setShowNumbers] = useState(true);
  const [showUndeformed, setShowUndeformed] = useState(true);
  const [deformScale, setDeformScale] = useState(50);
  const [contourField, setContourField] = useState<ContourField>('stress');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');

  // Animation Controller State
  const [animPattern, setAnimPattern] = useState<FemAnimPattern>('sweep');
  const [autoCycle, setAutoCycle] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(1); // 0..1
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [flowPhase, setFlowPhase] = useState(0);

  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      setFlowPhase((f) => (f + 0.06 * speed) % 10);
      setProgress((prev) => {
        const next = prev + 0.028 * speed;
        if (next > 1) {
          if (autoCycle) {
            setContourField((cur) => {
              const idx = FIELD_ORDER.indexOf(cur);
              return FIELD_ORDER[(idx + 1) % FIELD_ORDER.length];
            });
          }
          return 0;
        }
        return next;
      });
    }, 55);
    return () => window.clearInterval(interval);
  }, [isPlaying, speed, autoCycle]);

  const animFactor =
    animPattern === 'sweep'
      ? Math.min(1, 0.18 + 0.82 * Math.sin(progress * Math.PI * 0.5))
      : 0.2 + 0.8 * Math.abs(Math.sin(progress * Math.PI));

  const sweepProgress = animPattern === 'sweep' ? progress : 1;

  const activeNode =
    result.femNodes.find((n) => n.id === selectedNodeId) || result.femNodes[0];
  const activeElement =
    result.femElements.find((e) => e.id === selectedElementId) ||
    result.femElements[0];

  const conclusion = useMemo(
    () => buildManualConclusion(model, result),
    [model, result]
  );

  // Find critical element per contour field
  const fieldInsights = useMemo(() => {
    const els = result.femElements;
    const topStress =
      els.length > 0
        ? els.reduce((best, cur) => (cur.maxStressMPa > best.maxStressMPa ? cur : best), els[0])
        : undefined;
    const topDisp =
      els.length > 0
        ? els.reduce(
            (best, cur) => (cur.maxDeflectionMM > best.maxDeflectionMM ? cur : best),
            els[0]
          )
        : undefined;
    const topMoment =
      els.length > 0
        ? els.reduce((best, cur) => {
            const mCur = Math.max(Math.abs(cur.momentStart), Math.abs(cur.momentEnd));
            const mBest = Math.max(Math.abs(best.momentStart), Math.abs(best.momentEnd));
            return mCur > mBest ? cur : best;
          }, els[0])
        : undefined;
    const topShear =
      els.length > 0
        ? els.reduce((best, cur) => {
            const qCur = Math.max(Math.abs(cur.shearStart), Math.abs(cur.shearEnd));
            const qBest = Math.max(Math.abs(best.shearStart), Math.abs(best.shearEnd));
            return qCur > qBest ? cur : best;
          }, els[0])
        : undefined;
    const topAxial =
      els.length > 0
        ? els.reduce((best, cur) => {
            const nCur = Math.max(Math.abs(cur.axialStart), Math.abs(cur.axialEnd));
            const nBest = Math.max(Math.abs(best.axialStart), Math.abs(best.axialEnd));
            return nCur > nBest ? cur : best;
          }, els[0])
        : undefined;

    const fyAssume = 240; // MPa BJ-37 reference
    const stressRatioPct = (result.extrema.maxStressMPa / fyAssume) * 100;
    const maxAbsM = Math.max(
      Math.abs(result.extrema.maxM),
      Math.abs(result.extrema.minM)
    );
    const maxAbsQ = Math.max(
      Math.abs(result.extrema.maxQ),
      Math.abs(result.extrema.minQ)
    );
    const maxAbsN = Math.max(
      Math.abs(result.extrema.maxN),
      Math.abs(result.extrema.minN)
    );

    return {
      stress: {
        valueText: `${result.extrema.maxStressMPa.toFixed(2)} MPa`,
        locationText: topStress
          ? `Elemen E${topStress.elementNumber} (${topStress.label})`
          : '-',
        explanation: `Tegangan serat terluar maksimum mencapai ${result.extrema.maxStressMPa.toFixed(
          2
        )} MPa (${stressRatioPct.toFixed(
          1
        )}% terhadap tegangan leleh referensi baja BJ-37 fy = 240 MPa) pada ${
          topStress ? `Elemen E${topStress.elementNumber} (${topStress.label})` : 'elemen kritis'
        }. Nilai ini merupakan kombinasi tegangan lentur dominan M·c/I dan aksial N/A.`,
      },
      displacement: {
        valueText: `${result.extrema.maxDeflectionMM.toFixed(3)} mm`,
        locationText: topDisp
          ? `Elemen E${topDisp.elementNumber} (${topDisp.label})`
          : '-',
        explanation: `Lendutan terbesar tercatat ${result.extrema.maxDeflectionMM.toFixed(
          3
        )} mm (${
          conclusion.deflectionSafe ? 'MEMENUHI' : 'MELEBIHI'
        } syarat batas layan L/360 = ${conclusion.allowableDeflectionMM.toFixed(
          2
        )} mm). Deformasi terjadi maksimal pada daerah dengan kelengkungan M/EI terbesar di ${
          topDisp ? `Elemen E${topDisp.elementNumber}` : 'bentang kritis'
        }.`,
      },
      moment: {
        valueText: `${maxAbsM.toFixed(2)} kNm`,
        locationText:
          Math.abs(conclusion.maxPositiveMoment.value) >=
          Math.abs(conclusion.maxNegativeMoment.value)
            ? conclusion.maxPositiveMoment.location
            : conclusion.maxNegativeMoment.location,
        explanation: `Momen positif maksimum M(+) = ${conclusion.maxPositiveMoment.value.toFixed(
          2
        )} kNm (${conclusion.maxPositiveMoment.location}) dan momen negatif maksimum M(-) = ${conclusion.maxNegativeMoment.value.toFixed(
          2
        )} kNm (${conclusion.maxNegativeMoment.location}). Titik ekstrem momen muncul tepat saat grafik gaya geser memotong nol (Q = 0) atau di tumpuan jepit/menerus${
          topMoment ? ` (E${topMoment.elementNumber})` : ''
        }.`,
      },
      shear: {
        valueText: `${maxAbsQ.toFixed(2)} kN`,
        locationText: conclusion.maxAbsShear.location,
        explanation: `Gaya geser absolut terbesar |Q|_max = ${maxAbsQ.toFixed(
          2
        )} kN berada pada ${conclusion.maxAbsShear.location} (Elemen ${
          topShear ? `E${topShear.elementNumber}` : '-'
        }). Gaya geser umumnya memuncak tepat di sisi tumpuan utama tempat reaksi vertikal disalurkan dan turun secara linier/bertahap akibat beban merata serta beban terpusat.`,
      },
      axial: {
        valueText: `${maxAbsN.toFixed(2)} kN`,
        locationText: conclusion.maxAbsAxial.location,
        explanation:
          maxAbsN < 0.05
            ? 'Gaya aksial bernilai mendekati 0.00 kN karena seluruh beban bekerja tegak lurus sumbu balok horizontal tanpa komponen gaya horizontal luar yang signifikan (perilaku lentur murni).'
            : `Gaya aksial ekstrem mencapai ${maxAbsN.toFixed(2)} kN (${
                result.extrema.maxN >= Math.abs(result.extrema.minN)
                  ? `Tarik +${result.extrema.maxN.toFixed(2)} kN`
                  : `Tekan ${result.extrema.minN.toFixed(2)} kN`
              }) pada ${conclusion.maxAbsAxial.location} (Elemen ${
                topAxial ? `E${topAxial.elementNumber}` : '-'
              }).`,
      },
    };
  }, [result, conclusion]);

  // Bounding box for 2D FEM contour SVG
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of result.femNodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(0.1, maxY - minY);
  const isHorizontal = spanY < 0.2;
  const isDense = model.members.length > 8 || result.femElements.length > 12;
  const isTall = !isHorizontal && spanY > spanX * 0.9;
  const svgW = 860;
  const svgH = isTall ? 460 : isDense ? 400 : 340;
  const scale = isHorizontal
    ? (svgW - 140) / spanX
    : Math.min((svgW - 160) / spanX, (svgH - 90) / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const toX = (x: number) => svgW / 2 + (x - midX) * scale;
  const toY = (y: number) => svgH * 0.52 - (y - midY) * scale;
  const sweepX = minX + spanX * sweepProgress;

  const maxDeflM = Math.max(1e-6, result.extrema.maxDeflectionMM / 1000);
  const targetDeflPx = isDense ? Math.min(18, Math.max(6, scale * 0.42)) : 42;
  const defScalePx = Math.min(2500, ((targetDeflPx * (deformScale / 50)) / maxDeflM) * animFactor);

  const maxMetric =
    contourField === 'stress'
      ? Math.max(0.01, result.extrema.maxStressMPa)
      : contourField === 'displacement'
        ? Math.max(0.001, result.extrema.maxDeflectionMM)
        : contourField === 'moment'
          ? Math.max(0.01, Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM))
          : contourField === 'shear'
            ? Math.max(0.01, Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ))
            : Math.max(0.01, Math.abs(result.extrema.maxN), Math.abs(result.extrema.minN));

  const activeMeta = FIELD_META[contourField];
  const activeInsight = fieldInsights[contourField];

  return (
    <div className="space-y-6">
      {!result.valid && (
        <div
          data-testid="fem-instability-banner"
          className="p-4 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-start gap-3 text-xs"
        >
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-bold">
              Mode Diagnostik Ketidakstabilan Kinematis (Pegas Penstabil Aktif)
            </p>
            <p>{result.error}</p>
            {result.instability && (
              <p className="font-semibold">
                Rekomendasi Perbaikan: {result.instability.fixSuggestions.join(' ')}
              </p>
            )}
          </div>
        </div>
      )}
      {/* Top Controls Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === '2d'
                  ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> 2D FEM Contour
            </button>
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === '3d'
                  ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Box className="w-3.5 h-3.5" /> 3D Structural Lab
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <span>Mesh:</span>
            <input
              type="range"
              min={2}
              max={20}
              value={model.meshRefinement}
              onChange={(e) => onMeshRefinementChange(Number(e.target.value))}
              className="w-24 accent-cyan-500"
            />
            <span className="font-mono font-semibold">{model.meshRefinement} el/bentang</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <span>Skala Deformasi:</span>
            <input
              type="range"
              min={5}
              max={150}
              value={deformScale}
              onChange={(e) => setDeformScale(Number(e.target.value))}
              className="w-24 accent-cyan-500"
            />
            <span className="font-mono">{deformScale}×</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNumbers((s) => !s)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showNumbers
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            Nomor Node &amp; Elemen
          </button>
          <button
            type="button"
            onClick={() => setShowUndeformed((u) => !u)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showUndeformed
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            Bentuk Awal
          </button>
        </div>
      </div>

      {/* 5 FEM Animation Mode Selector + Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900"
          role="tablist"
          aria-label="Pilih Mode Animasi FEM"
        >
          {FIELD_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={contourField === id}
              onClick={() => {
                setContourField(id);
                setProgress(0);
                setIsPlaying(true);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                contourField === id
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {FIELD_META[id].label}
            </button>
          ))}
        </div>

        {/* Contour Color Legend */}
        <div className="flex items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-400">
          <span>0</span>
          <div
            className="w-32 h-3 rounded"
            style={{
              background:
                contourField === 'axial'
                  ? 'linear-gradient(90deg, #2563EB 0%, #64748B 50%, #EF4444 100%)'
                  : 'linear-gradient(90deg, #2563EB 0%, #06B6D4 35%, #F59E0B 70%, #EF4444 100%)',
            }}
          />
          <span>
            {maxMetric.toFixed(2)} {activeMeta.unit}
          </span>
        </div>
      </div>

      {/* Main 2D or 3D FEM Viewport */}
      {viewMode === '3d' ? (
        <ThreeStructuralViewer
          model={model}
          result={result}
          contourField={contourField}
          deformScale={deformScale}
          animationFactor={animFactor}
          sweepProgress={sweepProgress}
          phase={isPlaying ? flowPhase : progress}
          showLoadsAndReactions={true}
          isDark={isDark}
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-cyan-600 dark:text-cyan-400">
              {activeMeta.shortTitle}
            </span>
            <span className="font-mono text-slate-500 notranslate">
              {`Puncak Terhitung: ${activeInsight.valueText} · ${activeInsight.locationText}`}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className={`w-full ${isTall ? 'h-[420px]' : isDense ? 'h-96' : 'h-80'}`}
            data-testid="fem-2d-svg"
          >
            {/* Undeformed ghost geometry */}
            {showUndeformed &&
              model.members.map((m) => {
                const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                if (!n1 || !n2) return null;
                return (
                  <line
                    key={`ghost-${m.id}`}
                    x1={toX(n1.x)}
                    y1={toY(n1.y)}
                    x2={toX(n2.x)}
                    y2={toY(n2.y)}
                    stroke="#64748B"
                    strokeDasharray="6 4"
                    strokeWidth={2}
                    opacity={0.55}
                  />
                );
              })}

            {/* Overlay Diagram Envelope for Moment / Shear / Axial modes */}
            {(contourField === 'moment' ||
              contourField === 'shear' ||
              contourField === 'axial') &&
              result.memberDiagrams.map((md) => {
                const activeSamples =
                  sweepProgress >= 0.99
                    ? md.samples
                    : md.samples.filter((s) => s.x <= sweepX + 1e-4);
                if (activeSamples.length < 2) return null;
                const dx = md.x2 - md.x1;
                const dy = md.y2 - md.y1;
                const L = Math.hypot(dx, dy) || 1;
                const mathSignDir = contourField === 'moment' ? -1 : 1;
                const nx = (-dy / L) * mathSignDir;
                const ny = -(dx / L) * mathSignDir;
                const ampPx = isHorizontal ? 62 : isDense ? Math.min(14, Math.max(7, scale * 0.28)) : 28;
                const envColor =
                  contourField === 'moment'
                    ? '#EF4444'
                    : contourField === 'shear'
                      ? '#3B82F6'
                      : '#0EA5E9';

                const pts = activeSamples.map((s) => {
                  const val =
                    contourField === 'moment'
                      ? s.M
                      : contourField === 'shear'
                        ? s.Q
                        : s.N;
                  const off = ((val * animFactor) / maxMetric) * ampPx;
                  return {
                    px: toX(s.x) + nx * off,
                    py: toY(s.y) + ny * off,
                    val,
                  };
                });
                const lastS = activeSamples[activeSamples.length - 1];
                const poly = [
                  `${toX(activeSamples[0].x)},${toY(activeSamples[0].y)}`,
                  ...pts.map((p) => `${p.px},${p.py}`),
                  `${toX(lastS.x)},${toY(lastS.y)}`,
                ].join(' ');
                const line = pts.map((p) => `${p.px},${p.py}`).join(' ');

                return (
                  <g key={`fem-env-${md.memberId}`}>
                    <polygon points={poly} fill={envColor} fillOpacity={0.18} />
                    <polyline
                      points={line}
                      fill="none"
                      stroke={envColor}
                      strokeWidth={2}
                    />
                  </g>
                );
              })}

            {/* Deformed Finite Elements */}
            {(() => {
              const placedElLabels: Array<{ x: number; y: number }> = [];
              return result.femElements.map((el) => {
                const fn1 = result.femNodes.find((n) => n.id === el.startNodeId);
                const fn2 = result.femNodes.find((n) => n.id === el.endNodeId);
                if (!fn1 || !fn2) return null;

                const elMidX = (fn1.x + fn2.x) * 0.5;
                const localFactor =
                  sweepProgress >= 0.99
                    ? 1
                    : elMidX <= sweepX
                      ? 1
                      : Math.max(0.08, 1 - (elMidX - sweepX) / Math.max(0.5, spanX * 0.15));

                const x1 = toX(fn1.x) + fn1.dx * defScalePx * localFactor;
                const y1 = toY(fn1.y) - fn1.dy * defScalePx * localFactor;
                const x2 = toX(fn2.x) + fn2.dx * defScalePx * localFactor;
                const y2 = toY(fn2.y) - fn2.dy * defScalePx * localFactor;

                const metricVal =
                  contourField === 'stress'
                    ? el.maxStressMPa
                    : contourField === 'displacement'
                      ? el.maxDeflectionMM
                      : contourField === 'moment'
                        ? Math.max(Math.abs(el.momentStart), Math.abs(el.momentEnd))
                        : contourField === 'shear'
                          ? Math.max(Math.abs(el.shearStart), Math.abs(el.shearEnd))
                          : Math.max(Math.abs(el.axialStart), Math.abs(el.axialEnd));

                const avgAxial = (el.axialStart + el.axialEnd) * 0.5;
                const color =
                  contourField === 'axial'
                    ? Math.abs(avgAxial) < 0.05
                      ? '#475569'
                      : avgAxial > 0
                        ? '#EF4444'
                        : '#2563EB'
                    : contourHex((metricVal * animFactor * localFactor) / maxMetric);

                const isSelected = el.id === activeElement?.id;
                const isStressHotspot =
                  contourField === 'stress' &&
                  metricVal / maxMetric > 0.72 &&
                  localFactor > 0.5;

                const flowT = avgAxial >= 0 ? flowPhase % 1 : 1 - (flowPhase % 1);
                const flowX = x1 + (x2 - x1) * flowT;
                const flowY = y1 + (y2 - y1) * flowT;

                const lx = (x1 + x2) / 2;
                const ly = (y1 + y2) / 2 - (isDense ? 7 : 12);
                const memberPxLen = Math.hypot(x2 - x1, y2 - y1);
                const showElLabel =
                  showNumbers &&
                  (!isDense ||
                    isSelected ||
                    (memberPxLen >= 28 &&
                      !placedElLabels.some((p) => Math.hypot(p.x - lx, p.y - ly) < 30)));
                if (showElLabel && isDense && !isSelected) {
                  placedElLabels.push({ x: lx, y: ly });
                }

                return (
                  <g
                    key={el.id}
                    onClick={() => setSelectedElementId(el.id)}
                    className="cursor-pointer"
                  >
                    {isStressHotspot && (
                      <circle
                        cx={(x1 + x2) / 2}
                        cy={(y1 + y2) / 2}
                        r={(isDense ? 6 : 10) + (isDense ? 3 : 6) * animFactor}
                        fill="none"
                        stroke="#EF4444"
                        strokeWidth={1.5}
                        strokeOpacity={0.55}
                      />
                    )}
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={color}
                      strokeWidth={isSelected ? (isDense ? 6 : 11) : isDense ? 3.5 : 7}
                      strokeLinecap="round"
                    />
                    {contourField === 'axial' && Math.abs(avgAxial) >= 0.05 && (
                      <circle
                        cx={flowX}
                        cy={flowY}
                        r={isDense ? 2.8 : 4}
                        fill={avgAxial > 0 ? '#FCA5A5' : '#93C5FD'}
                      />
                    )}
                    {showElLabel && (
                      <text
                        x={lx}
                        y={ly}
                        textAnchor="middle"
                        fontSize={isDense ? 8.5 : 10}
                        className="fill-slate-600 dark:fill-slate-300 font-mono"
                      >
                        E{el.elementNumber}
                      </text>
                    )}
                  </g>
                );
              });
            })()}

            {/* FEM Nodes + Displacement Vectors in displacement mode */}
            {(() => {
              const placedFemNodeLabels: Array<{ x: number; y: number }> = [];
              return result.femNodes.map((fn, idx) => {
                const ux = fn.dx * defScalePx;
                const uy = -fn.dy * defScalePx;
                const baseX = toX(fn.x);
                const baseY = toY(fn.y);
                const nx = baseX + ux;
                const ny = baseY + uy;
                const isSel = fn.id === activeNode?.id;
                const lblY = ny + (isDense ? 13 : 18);
                const showNodeLabel =
                  showNumbers &&
                  (!isDense ||
                    isSel ||
                    (fn.isOriginalNode &&
                      !placedFemNodeLabels.some(
                        (p) => Math.hypot(p.x - nx, p.y - lblY) < 26
                      )));
                if (showNodeLabel && isDense && !isSel) {
                  placedFemNodeLabels.push({ x: nx, y: lblY });
                }
                return (
                  <g
                    key={fn.id}
                    onClick={() => setSelectedNodeId(fn.id)}
                    className="cursor-pointer"
                  >
                    {contourField === 'displacement' && Math.hypot(ux, uy) > 4 && (
                      <line
                        x1={baseX}
                        y1={baseY}
                        x2={nx}
                        y2={ny}
                        stroke="#10B981"
                        strokeWidth={1.5}
                        strokeOpacity={0.75}
                      />
                    )}
                    <circle
                      cx={nx}
                      cy={ny}
                      r={isSel ? (isDense ? 5.5 : 7) : fn.isOriginalNode ? (isDense ? 4 : 5.5) : isDense ? 2.2 : 4}
                      fill={isSel ? '#06B6D4' : fn.isOriginalNode ? '#F8FAFC' : '#38BDF8'}
                      stroke="#0F172A"
                      strokeWidth={isDense ? 1.2 : 1.5}
                    />
                    {showNodeLabel && (
                      <text
                        x={nx}
                        y={lblY}
                        textAnchor="middle"
                        fontSize={isDense ? 8.5 : 10}
                        className="fill-slate-500 dark:fill-slate-400 font-mono"
                      >
                        N{idx + 1}
                      </text>
                    )}
                  </g>
                );
              });
            })()}

            {/* Sweep front line */}
            {sweepProgress > 0.01 && sweepProgress < 0.99 && (
              <line
                x1={toX(sweepX)}
                y1={16}
                x2={toX(sweepX)}
                y2={svgH - 16}
                stroke="#06B6D4"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            )}
          </svg>
        </div>
      )}

      {/* Interactive Structural Animation Playback Deck */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Pola Animasi ({activeMeta.label}):
            </span>
            <select
              value={animPattern}
              onChange={(e) => setAnimPattern(e.target.value as FemAnimPattern)}
              aria-label="Pola Animasi FEM"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1 text-xs"
            >
              <option value="sweep">Penjalaran Progresif (0% → 100%)</option>
              <option value="harmonic">Osilasi Dinamis Penuh</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setAutoCycle((c) => {
                  const next = !c;
                  if (next && !isPlaying) {
                    setProgress(0);
                    setIsPlaying(true);
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors ${
                autoCycle
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-cyan-500'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>{autoCycle ? 'Putar Berurutan 5 Mode: Aktif' : 'Putar Semua 5 Mode Otomatis'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setProgress((p) => Math.max(0, Number((p - 0.1).toFixed(2))));
              }}
              aria-label="Frame Backward"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isPlaying && progress >= 0.99) setProgress(0);
                setIsPlaying((p) => !p);
              }}
              aria-label={isPlaying ? 'Pause Animation' : 'Play Animation'}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold"
            >
              <span key={isPlaying ? 'fem-pause' : 'fem-play'} className="inline-flex">
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </span>
              <span className="notranslate">{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setAutoCycle(false);
                setProgress(1);
              }}
              aria-label="Stop Animation"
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
              aria-label="Replay Animation"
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
              aria-label="Frame Forward"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 ml-2">
              {([0.5, 1, 2] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeed(sp)}
                  className={`px-2 py-1 text-xs font-mono rounded border ${
                    speed === sp
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-500'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-slate-500 w-16">Timeline</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={progress}
            aria-label="Timeline Animasi FEM"
            onChange={(e) => {
              setIsPlaying(false);
              setProgress(Number(e.target.value));
            }}
            className="flex-1 accent-cyan-500"
          />
          <span className="text-xs font-mono text-slate-500 w-14 text-right">
            {(progress * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      {/* Node Inspection & Element Inspection */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Node Inspection */}
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Node Inspection
            </h3>
            <select
              value={activeNode?.id || ''}
              onChange={(e) => setSelectedNodeId(e.target.value)}
              aria-label="Pilih FEM Node"
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1 text-xs font-mono"
            >
              {result.femNodes.map((n, idx) => (
                <option key={n.id} value={n.id}>
                  N{idx + 1} ({n.label})
                </option>
              ))}
            </select>
          </div>
          {activeNode && (
            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Koordinat</span>
                <span className="font-semibold">
                  ({activeNode.x.toFixed(2)} m, {activeNode.y.toFixed(2)} m)
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Degree of Freedom</span>
                <span className="font-semibold">{activeNode.dofLabels.join(', ')}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Displacement X</span>
                <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                  {(activeNode.dx * 1000).toFixed(4)} mm
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Displacement Y</span>
                <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                  {(activeNode.dy * 1000).toFixed(4)} mm
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Rotasi (rz)</span>
                <span className="font-semibold">
                  {(activeNode.rz * 1000).toFixed(4)} mrad
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Reaksi Tumpuan</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {activeNode.reaction
                    ? `Ry=${activeNode.reaction.Ry.toFixed(2)} kN`
                    : 'Non-tumpuan'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Element Inspection */}
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Element Inspection
            </h3>
            <select
              value={activeElement?.id || ''}
              onChange={(e) => setSelectedElementId(e.target.value)}
              aria-label="Pilih FEM Element"
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-1 text-xs font-mono"
            >
              {result.femElements.map((el) => (
                <option key={el.id} value={el.id}>
                  E{el.elementNumber} ({el.label})
                </option>
              ))}
            </select>
          </div>
          {activeElement && (
            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Panjang Elemen (Le)</span>
                <span className="font-semibold">{activeElement.length.toFixed(3)} m</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Kekakuan EA/L</span>
                <span className="font-semibold">{activeElement.kAxial.toFixed(0)} kN/m</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Gaya Aksial (N)</span>
                <span className="font-semibold">
                  {activeElement.axialStart.toFixed(2)} → {activeElement.axialEnd.toFixed(2)} kN
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Gaya Geser (Q)</span>
                <span className="font-semibold">
                  {activeElement.shearStart.toFixed(2)} → {activeElement.shearEnd.toFixed(2)} kN
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Momen Ujung (M)</span>
                <span className="font-semibold">
                  {activeElement.momentStart.toFixed(2)} / {activeElement.momentEnd.toFixed(2)} kNm
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#080D18]">
                <span className="text-slate-500 block">Tegangan Maksimum</span>
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  {activeElement.maxStressMPa.toFixed(2)} MPa
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Detailed FEM Explanation & Final Conclusion Section */}
      <section
        data-testid="fem-detailed-conclusion"
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <BookOpen className="w-5 h-5 text-cyan-500 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Penjelasan Lengkap &amp; Kesimpulan Analisis FEM
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Interpretasi mendalam seluruh parameter kontur (Stress, Displacement, Bending Moment, Shear Force, Axial Force) untuk model{' '}
                <span className="font-semibold text-slate-800 dark:text-slate-200">{model.title}</span>.
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold ${
              conclusion.deflectionSafe && result.equilibriumCheck.balanced
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
            }`}
          >
            {conclusion.deflectionSafe && result.equilibriumCheck.balanced ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" />
            )}
            {conclusion.deflectionSafe && result.equilibriumCheck.balanced
              ? 'Struktur Seimbang & Memenuhi Batas Layan'
              : 'Perlu Peninjauan Defleksi / Keseimbangan'}
          </span>
        </div>

        {/* Highlight Card for Currently Active Animation Mode */}
        <div className="p-4 rounded-xl border border-cyan-500/35 bg-cyan-500/5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
              Penjelasan Mode Aktif: {activeMeta.shortTitle}
            </span>
            <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
              Puncak: {activeInsight.valueText} ({activeInsight.locationText})
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {activeMeta.physicsMeaning}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-xs">
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#080D18] border border-slate-200/70 dark:border-slate-800">
              <span className="block font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                Persamaan Utama &amp; Cara Membaca Visual:
              </span>
              <p className="font-mono text-cyan-700 dark:text-cyan-300">{activeMeta.formula}</p>
              <p className="text-slate-600 dark:text-slate-400 mt-1">{activeMeta.visualGuide}</p>
            </div>
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#080D18] border border-slate-200/70 dark:border-slate-800">
              <span className="block font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                Hasil Terhitung Pada Struktur Ini:
              </span>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {activeInsight.explanation}
              </p>
            </div>
          </div>
        </div>

        {/* Complete 5-Parameter Engineering Breakdown */}
        <div className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Rincian Lengkap Kelima Parameter Analisis Struktur (FEM)
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {FIELD_ORDER.map((fieldKey, idx) => {
              const meta = FIELD_META[fieldKey];
              const insight = fieldInsights[fieldKey];
              const isCurrent = contourField === fieldKey;
              return (
                <div
                  key={fieldKey}
                  className={`p-4 rounded-xl border text-xs space-y-2 transition-colors ${
                    isCurrent
                      ? 'border-cyan-500/60 bg-cyan-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#080D18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {idx + 1}. {meta.label}
                    </span>
                    <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400 shrink-0">
                      {insight.valueText}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Lokasi kritis: {insight.locationText}
                  </p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {insight.explanation}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Comprehensive Final Engineering Conclusion */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Kesimpulan Akhir &amp; Verifikasi Teknis Struktur
          </h4>
          <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5">
            {conclusion.bulletPoints.map((pt, i) => (
              <li key={i} className="leading-relaxed">
                {pt}
              </li>
            ))}
            <li className="leading-relaxed">
              Diskritisasi FEM menggunakan {result.femNodes.length} simpul dan{' '}
              {result.femElements.length} elemen menghasilkan kurva kontinyu antar-simpul dengan
              selisih keseimbangan statis global ΣFx={result.equilibriumCheck.sumFx.toFixed(4)} kN
              dan ΣFy={result.equilibriumCheck.sumFy.toFixed(4)} kN.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
