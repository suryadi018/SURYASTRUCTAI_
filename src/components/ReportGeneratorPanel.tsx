import { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Download,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Save,
  FileSpreadsheet,
  X,
  MessageCircle,
} from 'lucide-react';
import type { AnalysisResult, StructuralModel, StudentIdentity } from '../engine/types';
import { buildManualConclusion } from '../engine/steps';
import {
  exportCsvTable,
  generatePdfReportBlob,
  generateWordReportBlob,
  validateReportQuality,
  type ReportOptions,
} from '../reports/docxGenerator';
import { generateExcelReportBlob } from '../reports/excelGenerator';
import { renderReportDiagramPng, type DiagramKind } from '../utils/diagramExport';

interface ReportGeneratorPanelProps {
  identity: StudentIdentity;
  onIdentityChange: (next: StudentIdentity) => void;
  onSaveIdentity: (next: StudentIdentity) => void;
  model: StructuralModel;
  result: AnalysisResult;
  onReportRecorded: (format: 'docx' | 'pdf' | 'xlsx') => void;
}

const DIAGRAM_META: Array<{
  optionKey: keyof ReportOptions;
  kind: DiagramKind;
  title: string;
  caption: string;
}> = [
  { optionKey: 'includeFbd', kind: 'FBD', title: 'Free Body Diagram (FBD)', caption: 'Free Body Diagram & Reaksi Tumpuan Struktur' },
  { optionKey: 'includeNormal', kind: 'N', title: 'Diagram Gaya Normal (N)', caption: 'Distribusi Gaya Normal (N) [kN]' },
  { optionKey: 'includeShear', kind: 'Q', title: 'Diagram Gaya Geser (Q)', caption: 'Distribusi Gaya Geser (Q) [kN]' },
  { optionKey: 'includeMoment', kind: 'M', title: 'Diagram Momen Lentur (M)', caption: 'Distribusi Momen Lentur (M) [kNm]' },
  { optionKey: 'includeDeform', kind: 'DEFORM', title: 'Diagram Deformasi', caption: 'Kurva Deformasi / Lendutan Struktur [mm]' },
  { optionKey: 'includeFemMesh', kind: 'MESH', title: 'Diskritisasi FEM Mesh', caption: 'Node & Elemen Hingga (FEM)' },
  { optionKey: 'includeStress', kind: 'STRESS', title: 'Kontur Tegangan', caption: 'Kontur Tegangan Kombinasi Maksimum [MPa]' },
];

export function ReportGeneratorPanel({
  identity,
  onIdentityChange,
  onSaveIdentity,
  model,
  result,
  onReportRecorded,
}: ReportGeneratorPanelProps) {
  const [options, setOptions] = useState<ReportOptions>({
    includeFbd: true,
    includeNormal: true,
    includeShear: true,
    includeMoment: true,
    includeDeform: true,
    includeFemMesh: true,
    includeStress: true,
    includeBab1: true,
    includeBab2: true,
    includeBab3: true,
    includeBab4: true,
    includeBab5: true,
    landscapeWideDiagrams: false,
  });

  const [generating, setGenerating] = useState<'docx' | 'pdf' | 'xlsx' | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDiagrams, setPreviewDiagrams] = useState<Partial<Record<DiagramKind, string>>>({});
  const [renderingPlots, setRenderingPlots] = useState(false);
  const [identitySavedNotice, setIdentitySavedNotice] = useState(false);

  const qcItems = validateReportQuality(identity, model, result, options);
  const allQcPassed = qcItems.every((i) => i.passed);

  const hasPlotData = result.memberDiagrams.length > 0;

  const conclusion = useMemo(
    () => (hasPlotData ? buildManualConclusion(model, result) : null),
    [model, result, hasPlotData]
  );

  // Render full plot preview automatically whenever model/result/options change
  useEffect(() => {
    if (!hasPlotData) {
      setPreviewDiagrams({});
      return;
    }
    let active = true;
    setRenderingPlots(true);
    (async () => {
      const next: Partial<Record<DiagramKind, string>> = {};
      for (const meta of DIAGRAM_META) {
        if (options[meta.optionKey]) {
          next[meta.kind] = await renderReportDiagramPng(model, result, meta.kind, 1280, 512);
        }
      }
      if (active) {
        setPreviewDiagrams(next);
        setRenderingPlots(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [model, result, options, hasPlotData]);

  const handleLogoUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      onIdentityChange({
        ...identity,
        universityLogoDataUrl: reader.result as string,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadDocx = async () => {
    if (!hasPlotData) return;
    setGenerating('docx');
    try {
      const blob = await generateWordReportBlob(identity, model, result, options);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (identity.assignmentTitle || model.title)
        .replace(/[^a-zA-Z0-9_\- ]/g, '')
        .replace(/\s+/g, '_');
      a.href = url;
      a.download = `Laporan_${safeName || 'SURYASTRUCT'}.docx`;
      a.click();
      URL.revokeObjectURL(url);
      onReportRecorded('docx');
    } finally {
      setGenerating(null);
    }
  };

  const handleDownloadExcel = async () => {
    if (!hasPlotData) return;
    setGenerating('xlsx');
    try {
      const blob = await generateExcelReportBlob(identity, model, result, options);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (identity.assignmentTitle || model.title)
        .replace(/[^a-zA-Z0-9_\- ]/g, '')
        .replace(/\s+/g, '_');
      a.href = url;
      a.download = `Analisis_Plot_A4_${safeName || 'SURYASTRUCT'}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      onReportRecorded('xlsx');
    } finally {
      setGenerating(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (!hasPlotData) return;
    setGenerating('pdf');
    try {
      const blob = await generatePdfReportBlob(identity, model, result, options);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Laporan_${(identity.nim || 'SURYASTRUCT').replace(/\s+/g, '_')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      onReportRecorded('pdf');
    } finally {
      setGenerating(null);
    }
  };

  const handleDownloadCsv = () => {
    const csv = exportCsvTable(model, result);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Data_Gaya_Dalam_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeDiagramItems = DIAGRAM_META.filter(
    (m) => options[m.optionKey] && Boolean(previewDiagrams[m.kind])
  );

  const waMessage = encodeURIComponent(
    `Halo Surya (SURYASTRUCT AI), saya ingin melaporkan / berkonsultasi mengenai hasil analisis model "${model.title}".`
  );
  const waHref = `https://wa.me/6285823404991?text=${waMessage}`;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Student Identity Form */}
        <div className="xl:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                SURYA REPORT GENERATOR — Identitas Laporan Mahasiswa
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Isi data akademik untuk halaman sampul (Cover), header Word &amp; Excel A4 (margin kiri 3 cm, sisi lain 2 cm), lalu tinjau hasil plot di bawah sebelum generate.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onSaveIdentity(identity);
                setIdentitySavedNotice(true);
                window.setTimeout(() => setIdentitySavedNotice(false), 2500);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5 text-cyan-500" />
              {identitySavedNotice ? 'Identitas Tersimpan' : 'Simpan Identitas'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">1. Nama Lengkap *</span>
              <input
                type="text"
                value={identity.studentName}
                onChange={(e) => onIdentityChange({ ...identity, studentName: e.target.value })}
                placeholder="Contoh: Suryadi Pratama"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">2. NIM / NRP *</span>
              <input
                type="text"
                value={identity.nim}
                onChange={(e) => onIdentityChange({ ...identity, nim: e.target.value })}
                placeholder="Contoh: 2105110042"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">3. Nama / Judul Tugas *</span>
              <input
                type="text"
                value={identity.assignmentTitle}
                onChange={(e) => onIdentityChange({ ...identity, assignmentTitle: e.target.value })}
                placeholder="Contoh: Tugas 03 — Analisis Balok Sederhana & Diagram N, Q, M"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">4. Mata Kuliah *</span>
              <input
                type="text"
                value={identity.course}
                onChange={(e) => onIdentityChange({ ...identity, course: e.target.value })}
                placeholder="Mekanika Teknik I"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">5. Dosen Pengampu</span>
              <input
                type="text"
                value={identity.lecturer}
                onChange={(e) => onIdentityChange({ ...identity, lecturer: e.target.value })}
                placeholder="Dr. Ir. Ahmad Fauzi, M.T."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">6. Program Studi</span>
              <input
                type="text"
                value={identity.department}
                onChange={(e) => onIdentityChange({ ...identity, department: e.target.value })}
                placeholder="Teknik Sipil"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">7. Fakultas</span>
              <input
                type="text"
                value={identity.faculty}
                onChange={(e) => onIdentityChange({ ...identity, faculty: e.target.value })}
                placeholder="Fakultas Teknik"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">8. Universitas / Kampus</span>
              <input
                type="text"
                value={identity.university}
                onChange={(e) => onIdentityChange({ ...identity, university: e.target.value })}
                placeholder="Universitas Teknologi Indonesia"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">9. Tahun Akademik</span>
                <input
                  type="text"
                  value={identity.academicYear}
                  onChange={(e) => onIdentityChange({ ...identity, academicYear: e.target.value })}
                  placeholder="2026/2027"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">10. Tanggal</span>
                <input
                  type="date"
                  value={identity.submissionDate}
                  onChange={(e) => onIdentityChange({ ...identity, submissionDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-2.5 py-2 text-xs font-mono"
                />
              </label>
            </div>
          </div>

          {/* University Logo Upload */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              {identity.universityLogoDataUrl && (
                <img
                  src={identity.universityLogoDataUrl}
                  alt="Logo Universitas"
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-0.5"
                />
              )}
              <div>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Logo Universitas (Opsional untuk Cover)
                </p>
                <p className="text-[11px] text-slate-500">Format PNG / JPG ditempatkan di bagian atas sampul.</p>
              </div>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
              <Upload className="w-3.5 h-3.5" />
              Unggah Logo
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLogoUpload(f);
                }}
              />
            </label>
          </div>
        </div>

        {/* Right: Options, Quality Control, Preview & Multi-Format Export */}
        <div className="xl:col-span-5 flex flex-col gap-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pengaturan Diagram &amp; Format Laporan
          </h3>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {(
              [
                ['includeFbd', 'Free Body Diagram'],
                ['includeNormal', 'Diagram Normal (N)'],
                ['includeShear', 'Diagram Geser (Q)'],
                ['includeMoment', 'Diagram Momen (M)'],
                ['includeDeform', 'Diagram Deformasi'],
                ['includeFemMesh', 'FEM Mesh'],
                ['includeStress', 'Stress Contour'],
                ['landscapeWideDiagrams', 'Diagram Landscape'],
              ] as Array<[keyof ReportOptions, string]>
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
                  className="accent-cyan-500 rounded"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {/* Quality Control Panel */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Quality Control (Word &amp; Excel A4)
              </span>
              <span
                className={`text-xs font-mono font-semibold ${
                  allQcPassed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'
                }`}
              >
                {allQcPassed ? 'SIAP CETAK' : 'PERLU PERHATIAN'}
              </span>
            </div>
            <div className="space-y-1.5">
              {qcItems.map((item) => (
                <div key={item.id} className="flex items-start gap-2 text-[11px]">
                  {item.passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {item.label}:{' '}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">{item.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Primary Export Actions */}
          <div className="mt-auto space-y-2.5 pt-2">
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={generating !== null || !hasPlotData}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-sm font-bold transition-colors"
            >
              <FileText className="w-4 h-4" />
              {generating === 'docx' ? 'Menyusun Dokumen .DOCX...' : 'GENERATE WORD REPORT (.DOCX)'}
            </button>

            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={generating !== null || !hasPlotData}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {generating === 'xlsx'
                ? 'Menyusun Excel Rumus Link & Plot A4...'
                : 'GENERATE EXCEL (.XLSX) — RUMUS LINK & PLOT A4'}
            </button>
            <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
              Excel otomatis dilengkapi rumus terhubung antar-sheet, plot diagram, kertas A4 (Margin Kiri 3 cm, Atas/Kanan/Bawah 2 cm).
            </p>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" /> Preview A4
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={generating !== null || !hasPlotData}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                type="button"
                onClick={handleDownloadCsv}
                disabled={!hasPlotData}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> CSV
              </button>
            </div>

            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-xs font-semibold transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Laporkan Kendala / Tanya Surya via WhatsApp (0858-2340-4991)
            </a>
          </div>
        </div>
      </div>

      {/* Inline Full Plot Preview + Final Conclusion Before Exporting */}
      {hasPlotData && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Preview Lengkap Hasil Plot Diagram &amp; Kesimpulan Akhir (Sebelum Generate)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Periksa seluruh hasil grafik plot FBD, N, Q, M, Deformasi, FEM &amp; kesimpulan akhir sebelum mengunduh Word (.DOCX), Excel (.XLSX), atau PDF.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold hover:bg-slate-700 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-cyan-400" />
              Buka Preview Halaman A4
            </button>
          </div>

          {renderingPlots && activeDiagramItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">Menyusun pratinjau plot resolusi tinggi...</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeDiagramItems.map((item, idx) => (
                <div
                  key={item.kind}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Gambar {idx + 1}. {item.title}
                    </span>
                    <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400">
                      {item.kind}
                    </span>
                  </div>
                  <img
                    src={previewDiagrams[item.kind]}
                    alt={item.title}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 italic text-center">
                    {item.caption}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Final Conclusion Block in Report Generator */}
          {conclusion && (
            <div className="p-4 rounded-xl border border-cyan-500/30 bg-cyan-500/5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-cyan-500" />
                  Kesimpulan Akhir Laporan (BAB V / Ringkasan Cetak)
                </h4>
                <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  {result.equilibriumCheck.balanced ? 'SEIMBANG & SIAP CETAK' : 'PERLU PERIKSA'}
                </span>
              </div>
              <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {conclusion.bulletPoints.map((bp, i) => (
                  <li key={i}>{bp}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}

      {/* Live A4 Academic Word & Excel Preview Modal */}
      {previewOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Preview Dokumen Laporan A4"
        >
          <div className="bg-white text-slate-900 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-200 bg-slate-100">
              <span className="text-xs sm:text-sm font-semibold">
                Preview Lengkap Laporan A4 · Semua Plot &amp; Kesimpulan Akhir
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadDocx}
                  className="px-3 py-1.5 rounded-md bg-cyan-500 text-slate-950 text-xs font-bold"
                >
                  Download .DOCX
                </button>
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-bold"
                >
                  Download .XLSX (A4)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  aria-label="Tutup Preview"
                  className="p-1.5 rounded-md hover:bg-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 sm:p-8 bg-slate-200 space-y-6">
              {/* Simulated A4 Cover Page */}
              <div
                className="mx-auto bg-white shadow-md p-10 sm:p-14 text-center space-y-4 max-w-[700px]"
                style={{ fontFamily: '"Times New Roman", Times, serif' }}
              >
                {identity.universityLogoDataUrl && (
                  <img
                    src={identity.universityLogoDataUrl}
                    alt="Logo Kampus"
                    className="w-20 h-20 object-contain mx-auto mb-4"
                  />
                )}
                <p className="font-bold text-base uppercase">{identity.university || 'UNIVERSITAS TEKNIK'}</p>
                <p className="font-bold text-sm uppercase">{identity.faculty || 'FAKULTAS TEKNIK'}</p>
                <p className="font-bold text-sm uppercase pb-10">{identity.department || 'PROGRAM STUDI TEKNIK SIPIL'}</p>
                <p className="font-bold text-lg">LAPORAN TUGAS ANALISIS STRUKTUR</p>
                <p className="font-bold text-base uppercase">{identity.assignmentTitle || model.title}</p>
                <p className="text-sm pb-12">Mata Kuliah: {identity.course || model.course}</p>
                <p className="text-sm">Disusun oleh:</p>
                <p className="font-bold text-sm">Nama: {identity.studentName || '-'}</p>
                <p className="font-bold text-sm pb-8">NIM: {identity.nim || '-'}</p>
                {identity.lecturer && (
                  <p className="text-sm pb-6">Dosen Pengampu: {identity.lecturer}</p>
                )}
                <p className="font-bold text-sm">{identity.academicYear || '2026/2027'}</p>
              </div>

              {/* Simulated A4 Body Preview with All Plots + Conclusion */}
              <div
                className="mx-auto bg-white shadow-md p-10 sm:p-14 space-y-4 max-w-[700px] text-justify text-sm leading-relaxed"
                style={{ fontFamily: '"Times New Roman", Times, serif' }}
              >
                <h3 className="text-center font-bold text-base">BAB III — PEMBAHASAN, PLOT DIAGRAM &amp; HASIL</h3>
                <p>{model.problemText}</p>
                <p className="font-bold">Reaksi Tumpuan Terhitung:</p>
                <ul className="list-disc pl-6">
                  {result.reactions.map((r) => (
                    <li key={r.nodeId}>
                      Tumpuan {r.label} ({r.support}): Rx = {r.Rx.toFixed(2)} kN, Ry = {r.Ry.toFixed(2)} kN, Mz = {r.Mz.toFixed(2)} kNm
                    </li>
                  ))}
                </ul>

                {activeDiagramItems.map((item, idx) => (
                  <div key={item.kind} className="text-center space-y-1 pt-3">
                    <img
                      src={previewDiagrams[item.kind]}
                      alt={item.title}
                      className="w-full border border-slate-200"
                    />
                    <p className="italic text-xs">
                      Gambar {idx + 1}. {item.caption}.
                    </p>
                  </div>
                ))}

                {conclusion && (
                  <div className="pt-6 border-t border-slate-300 space-y-2">
                    <h3 className="text-center font-bold text-base">BAB V — KESIMPULAN AKHIR</h3>
                    <ol className="list-decimal pl-6 space-y-1.5 text-sm">
                      {conclusion.bulletPoints.map((bp, i) => (
                        <li key={i}>{bp}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
