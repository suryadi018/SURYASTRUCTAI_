import { useRef, useState } from 'react';
import {
  Upload,
  Camera,
  Sparkles,
  Play,
  AlertTriangle,
  CheckCircle2,
  X,
  FileText,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  DistributedLoad,
  PointLoad,
  StructuralLoad,
  StructuralMember,
  StructuralModel,
  StructuralNode,
  SupportType,
} from '../engine/types';
import { formatDistributedDirectionLabel } from '../engine/loadVectors';
import { SAMPLE_MODELS } from '../engine/presets';

interface PhotoSolverPanelProps {
  model: StructuralModel;
  onModelChange: (next: StructuralModel) => void;
  onSolve: () => void;
}

const STRUCTURE_TYPE_LABELS: Record<StructuralModel['structureType'], string> = {
  beam: 'Balok Sederhana (Simply Supported Beam)',
  cantilever: 'Balok Kantilever (Cantilever Beam)',
  overhang: 'Balok Overhang (Overhanging Beam)',
  continuous_beam: 'Balok Menerus (Continuous Beam)',
  frame: 'Portal 2D (2D Rigid Frame)',
  truss: 'Rangka Batang (2D Truss)',
};

const SUPPORT_LABELS: Record<SupportType, string> = {
  none: 'Bebas (None)',
  pin: 'Sendi (Pin)',
  roller: 'Rol Vertikal',
  roller_x: 'Rol Horizontal',
  fixed: 'Jepit (Fixed)',
};

const MEMBER_TYPE_LABELS: Record<StructuralMember['memberType'], string> = {
  beam: 'Balok',
  column: 'Kolom',
  truss: 'Batang Rangka',
};

const VALID_STRUCTURE_TYPES: StructuralModel['structureType'][] = [
  'beam',
  'cantilever',
  'overhang',
  'continuous_beam',
  'frame',
  'truss',
];

export function PhotoSolverPanel({
  model,
  onModelChange,
  onSolve,
}: PhotoSolverPanelProps) {
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(
    model.sourceImageDataUrl || null
  );
  const [uploadedMime, setUploadedMime] = useState<string>('image/png');
  const [isDragging, setIsDragging] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiClassifiedBadge, setAiClassifiedBadge] = useState(
    Boolean(model.sourceImageDataUrl)
  );
  const [autoDescription, setAutoDescription] = useState<string>(
    model.sourceImageDataUrl ? model.problemText : ''
  );
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualTextInput, setManualTextInput] = useState('');
  const [clarification, setClarification] = useState<string | null>(
    model.clarificationNeeded || null
  );
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const handleFile = (file: File) => {
    setAiError(null);
    setClarification(null);
    setAutoDescription('');
    setAiClassifiedBadge(false);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (file.type.startsWith('image/')) {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1600;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const targetW = Math.round(img.width * scale);
          const targetH = Math.round(img.height * scale);
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          let outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          let compressedUrl = dataUrl;
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            compressedUrl =
              outMime === 'image/png'
                ? canvas.toDataURL('image/png')
                : canvas.toDataURL('image/jpeg', 0.92);
            // Keep payload well under 4.5 MB serverless body limit while staying sharp for OCR
            if (compressedUrl.length > 2_800_000) {
              outMime = 'image/jpeg';
              compressedUrl = canvas.toDataURL('image/jpeg', 0.9);
              if (compressedUrl.length > 2_800_000) {
                compressedUrl = canvas.toDataURL('image/jpeg', 0.8);
              }
            }
          }
          const mime = ctx ? outMime : file.type || 'image/png';
          setUploadedPreview(compressedUrl);
          setUploadedMime(mime);
          // Strictly pass empty text so AI reads 100% from the photo
          void runAiRecognition(compressedUrl, mime, '');
        };
        img.onerror = () => {
          const mime = file.type || 'image/png';
          setUploadedPreview(dataUrl);
          setUploadedMime(mime);
          void runAiRecognition(dataUrl, mime, '');
        };
        img.src = dataUrl;
      } else {
        const mime = file.type || 'application/pdf';
        setUploadedPreview(dataUrl);
        setUploadedMime(mime);
        void runAiRecognition(dataUrl, mime, '');
      }
    };
    reader.readAsDataURL(file);
  };

  const openCamera = async () => {
    setCameraError(null);
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError(
        'Kamera tidak dapat diakses di browser ini. Gunakan tombol Pilih File JPG / PNG / PDF.'
      );
    }
  };

  const closeCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      setUploadedPreview(dataUrl);
      setUploadedMime('image/jpeg');
      setAutoDescription('');
      setAiClassifiedBadge(false);
      closeCamera();
      void runAiRecognition(dataUrl, 'image/jpeg', '');
      return;
    }
    closeCamera();
  };

  const runAiRecognition = async (
    overrideImage?: string | null,
    overrideMime?: string,
    overrideText?: string
  ) => {
    const activeImage = overrideImage !== undefined ? overrideImage : uploadedPreview;
    const activeMime = overrideMime ?? uploadedMime;
    const activeText = overrideText !== undefined ? overrideText : '';

    if (!activeImage && !activeText.trim()) {
      setAiError('Silakan unggah foto/PDF soal terlebih dahulu agar dapat dibaca otomatis.');
      return;
    }

    setIsRecognizing(true);
    setAiError(null);
    setClarification(null);
    try {
      const res = await fetch('/api/ai/recognize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: activeImage || undefined,
          mimeType: activeImage ? activeMime : undefined,
          problemText: activeText,
        }),
      });
      const rawText = await res.text();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        const trimmed = rawText.trim();
        if (res.status === 404 || trimmed.includes('NOT_FOUND')) {
          data = {
            error:
              'Layanan AI OCR (/api/ai/recognize) tidak ditemukan (404). Pastikan server API aktif dan deployment terbaru sudah menyertakan endpoint /api serta GEMINI_API_KEY.',
          };
        } else if (trimmed.includes('FUNCTION_INVOCATION_TIMEOUT') || res.status === 504) {
          data = {
            error:
              'Waktu eksekusi fungsi server AI habis (504 Timeout). Coba unggah ulang foto beresolusi sedikit lebih kecil atau pastikan Fluid Compute / timeout fungsi Vercel aktif.',
          };
        } else if (trimmed.includes('FUNCTION_INVOCATION_FAILED')) {
          data = {
            error:
              'Fungsi server AI (/api/ai/recognize) mengalami kegagalan eksekusi di hosting. Pastikan deployment terbaru sudah ter-build ulang dan GEMINI_API_KEY valid pada Environment Variables.',
          };
        } else if (res.status === 413) {
          data = {
            error:
              'Ukuran foto atau PDF melebihi batas unggahan server (413). Silakan gunakan foto dengan resolusi atau ukuran lebih kecil.',
          };
        } else if (trimmed.startsWith('<')) {
          data = {
            error: `Server mengembalikan respons tidak terduga (${res.status}). Silakan coba lagi sebentar.`,
          };
        } else {
          data = { error: trimmed || 'Respons server tidak valid.' };
        }
      }
      if (!res.ok) {
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : 'Server AI sedang padat (503). Silakan coba beberapa detik lagi.';
        throw new Error(msg);
      }

      if (data.clarificationNeeded) {
        setClarification(String(data.clarificationNeeded));
      }

      const nodes: StructuralNode[] = (data.nodes || []).map((n: StructuralNode) => ({
        id: n.id,
        label: n.label,
        x: Number(n.x) || 0,
        y: Number(n.y) || 0,
        support: (['none', 'pin', 'roller', 'roller_x', 'fixed'].includes(n.support)
          ? n.support
          : 'none') as SupportType,
      }));

      const members: StructuralMember[] = (data.members || []).map((m: StructuralMember) => ({
        id: m.id,
        label: m.label,
        startNodeId: m.startNodeId,
        endNodeId: m.endNodeId,
        E: Number(m.E) || 200,
        A: Number(m.A) || 53.8,
        I: Number(m.I) || 8356,
        h: Number(m.h) || 300,
        memberType: (['beam', 'column', 'truss'].includes(m.memberType)
          ? m.memberType
          : 'beam') as StructuralMember['memberType'],
      }));

      const loads: StructuralLoad[] = [
        ...(data.pointLoads || []).map((p: Record<string, unknown>, i: number) => ({
          id: String(p.id || `pl_${i + 1}`),
          type: 'point' as const,
          memberId: String(p.memberId),
          positionRatio: Number(p.positionRatio ?? 0.5),
          magnitude: Number(p.magnitude ?? 0),
          angleDeg: Number(p.angleDeg ?? 90),
          direction: (['down', 'up', 'left', 'right', 'angled'].includes(String(p.direction || ''))
            ? String(p.direction)
            : undefined) as PointLoad['direction'],
          label: String(p.label || `P = ${p.magnitude} kN`),
        })),
        ...(data.distributedLoads || []).map((d: Record<string, unknown>, i: number) => ({
          id: String(d.id || `dl_${i + 1}`),
          type: 'distributed' as const,
          memberId: String(d.memberId),
          startRatio: Number(d.startRatio ?? 0),
          endRatio: Number(d.endRatio ?? 1),
          startMag: Number(d.startMag ?? 0),
          endMag: Number(d.endMag ?? d.startMag ?? 0),
          direction: (['down', 'up', 'left', 'right', 'local_perp'].includes(String(d.direction || ''))
            ? String(d.direction)
            : 'down') as DistributedLoad['direction'],
          label: String(d.label || `q = ${d.startMag} kN/m`),
        })),
        ...(data.momentLoads || []).map((m: Record<string, unknown>, i: number) => ({
          id: String(m.id || `ml_${i + 1}`),
          type: 'moment' as const,
          memberId: String(m.memberId),
          positionRatio: Number(m.positionRatio ?? 0.5),
          magnitude: Number(m.magnitude ?? 0),
          label: String(m.label || `M = ${m.magnitude} kNm`),
        })),
        ...(data.nodalLoads || []).map((nl: Record<string, unknown>, i: number) => ({
          id: String(nl.id || `nl_${i + 1}`),
          type: 'nodal' as const,
          nodeId: String(nl.nodeId),
          fx: Number(nl.fx ?? 0),
          fy: Number(nl.fy ?? 0),
          mz: Number(nl.mz ?? 0),
          label: String(nl.label || 'Beban Simpul'),
        })),
      ];

      const normalizedType: StructuralModel['structureType'] = VALID_STRUCTURE_TYPES.includes(
        data.structureType
      )
        ? data.structureType
        : model.structureType;

      const extractedText =
        (typeof data.extractedProblemText === 'string' && data.extractedProblemText.trim()) ||
        activeText ||
        '';

      setAutoDescription(extractedText);

      if (nodes.length >= 2 && members.length >= 1) {
        onModelChange({
          ...model,
          id: `ai_${Date.now()}`,
          title: (typeof data.title === 'string' && data.title.trim()) || model.title,
          structureType: normalizedType,
          materialName:
            (typeof data.materialName === 'string' && data.materialName.trim()) ||
            model.materialName,
          problemText: extractedText || model.problemText,
          assumptions:
            Array.isArray(data.assumptions) && data.assumptions.length > 0
              ? data.assumptions
              : model.assumptions,
          nodes,
          members,
          loads,
          clarificationNeeded: data.clarificationNeeded || undefined,
          sourceImageDataUrl: activeImage || undefined,
        });
        setAiClassifiedBadge(true);
      } else {
        setClarification(
          data.clarificationNeeded ||
            'Foto soal belum menampilkan simpul dan bentang secara lengkap. Pastikan angka dimensi dan tumpuan terlihat jelas.'
        );
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'Terjadi kesalahan saat membaca soal.');
    } finally {
      setIsRecognizing(false);
    }
  };

  const getNodeLabel = (nodeId: string) =>
    model.nodes.find((n) => n.id === nodeId)?.label || nodeId;

  const getMemberInfo = (memberId: string) => {
    const member = model.members.find((m) => m.id === memberId);
    if (!member) return { label: memberId, length: 0 };
    const n1 = model.nodes.find((n) => n.id === member.startNodeId);
    const n2 = model.nodes.find((n) => n.id === member.endNodeId);
    const length = n1 && n2 ? Math.hypot(n2.x - n1.x, n2.y - n1.y) : 0;
    return { label: member.label || `${n1?.label ?? ''}${n2?.label ?? ''}`, length };
  };

  const displayedDescription = autoDescription || (uploadedPreview ? '' : model.problemText);

  return (
    <div className="space-y-6">
      {/* Top 2-column: Photo Input + Auto Description vs Automatic Structural Reconstruction */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: Upload / Camera + Auto-Filled Problem Description */}
        <div className="xl:col-span-5 flex flex-col gap-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              01. Input Foto / PDF Soal
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Kirim foto atau PDF soal — deskripsi soal, jenis struktur, tumpuan, dan beban akan terbaca otomatis.
            </p>
          </div>

          {/* Drag & Drop Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            className={`relative rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-cyan-500 bg-cyan-500/10'
                : 'border-slate-300 dark:border-slate-700 hover:border-cyan-500/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Unggah file gambar atau PDF soal struktur"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.currentTarget.value = '';
              }}
            />

            {uploadedPreview ? (
              <div className="space-y-3">
                {uploadedMime === 'application/pdf' ? (
                  <div className="py-6 px-4 rounded-lg bg-slate-100 dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-300">
                    Dokumen PDF soal siap diproses AI OCR
                  </div>
                ) : (
                  <img
                    src={uploadedPreview}
                    alt="Pratinjau gambar soal struktur"
                    referrerPolicy="no-referrer"
                    className="max-h-48 mx-auto rounded-lg object-contain border border-slate-200 dark:border-slate-700"
                  />
                )}
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isRecognizing}
                    className="inline-flex items-center gap-1.5 text-xs text-cyan-600 dark:text-cyan-400 hover:underline font-medium"
                  >
                    <Upload className="w-3.5 h-3.5" /> Ganti Foto
                  </button>
                  <button
                    type="button"
                    onClick={() => runAiRecognition(uploadedPreview, uploadedMime, '')}
                    disabled={isRecognizing}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Baca Ulang Foto
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedPreview(null);
                      setAutoDescription('');
                      setAiClassifiedBadge(false);
                      setClarification(null);
                      setAiError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-rose-500 hover:text-rose-400 font-medium"
                  >
                    <X className="w-3.5 h-3.5" /> Hapus Foto
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <Upload className="w-7 h-7 mx-auto text-cyan-500" />
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  Seret gambar soal (JPG, PNG, PDF) ke sini
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    Pilih File JPG / PNG / PDF
                  </button>
                  <button
                    type="button"
                    onClick={openCamera}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5" /> Buka Kamera
                  </button>
                </div>
              </div>
            )}
          </div>

          {cameraOpen && (
            <div className="p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 space-y-2">
              {cameraError ? (
                <p className="text-xs text-amber-400">{cameraError}</p>
              ) : (
                <video ref={videoRef} autoPlay playsInline className="w-full rounded-md max-h-48 object-cover" />
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeCamera}
                  className="px-3 py-1.5 text-xs rounded-md text-slate-300 hover:bg-slate-800"
                >
                  Tutup
                </button>
                {!cameraError && (
                  <button
                    type="button"
                    onClick={capturePhoto}
                    className="px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-500 text-slate-950"
                  >
                    Ambil Foto
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Auto-Filled Problem Description Read-Only Card */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <FileText className="w-3.5 h-3.5 text-cyan-500" />
                Deskripsi Soal (Otomatis dari Foto)
              </span>
              {aiClassifiedBadge && (
                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  Terbaca otomatis
                </span>
              )}
            </div>

            <div
              data-testid="auto-problem-description"
              className="min-h-[92px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] px-3.5 py-2.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200"
            >
              {isRecognizing ? (
                <span className="inline-flex items-center gap-2 text-cyan-600 dark:text-cyan-400 text-xs font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  AI sedang membaca teks, dimensi, tumpuan, dan beban dari foto soal Anda...
                </span>
              ) : displayedDescription ? (
                displayedDescription
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Deskripsi soal akan terisi otomatis setelah Anda mengunggah atau memotret soal.
                </span>
              )}
            </div>
          </div>

          {aiError && (
            <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{aiError}</span>
              </div>
              {uploadedPreview && (
                <button
                  type="button"
                  onClick={() => runAiRecognition(uploadedPreview, uploadedMime, '')}
                  disabled={isRecognizing}
                  className="px-2.5 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-700 dark:text-rose-200 font-semibold shrink-0 transition-colors"
                >
                  Coba Lagi
                </button>
              )}
            </div>
          )}

          {/* Optional Preset Quick Loader & Collapsible Manual Text Fallback */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5 mt-auto">
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Contoh soal siap pakai (tanpa foto):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_MODELS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onModelChange(preset);
                      setUploadedPreview(null);
                      setAutoDescription(preset.problemText);
                      setAiClassifiedBadge(false);
                      setClarification(null);
                      setAiError(null);
                    }}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors text-left ${
                      model.id === preset.id && !uploadedPreview
                        ? 'border-cyan-500 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                    }`}
                  >
                    {preset.title.split('(')[0].trim()}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowManualFallback((prev) => !prev)}
              className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-cyan-500 transition-colors"
            >
              {showManualFallback
                ? 'Sembunyikan input teks manual'
                : 'Tidak punya foto? Ketik teks soal untuk dibaca AI'}
            </button>

            {showManualFallback && (
              <div className="space-y-2 pt-1">
                <textarea
                  rows={3}
                  value={manualTextInput}
                  onChange={(e) => setManualTextInput(e.target.value)}
                  placeholder="Contoh: Balok sederhana AB bentang 6 m, sendi di A, rol di B, beban merata 10 kN/m..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setUploadedPreview(null);
                    void runAiRecognition(null, undefined, manualTextInput);
                  }}
                  disabled={isRecognizing || !manualTextInput.trim()}
                  className="inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Proses Teks Soal Secara Otomatis
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: 100% Automatic Structural Model Reconstruction (Read-Only Verified Output) */}
        <div className="xl:col-span-7 flex flex-col gap-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                02. Rekonstruksi & Verifikasi Model Struktur (Otomatis)
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Seluruh geometri, tumpuan, elemen, dan pembebanan diisi otomatis dari foto soal Anda.
              </p>
            </div>
            <button
              type="button"
              onClick={onSolve}
              disabled={isRecognizing || model.nodes.length < 2 || model.members.length < 1}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-sm font-bold transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" /> Hitung & Buat Diagram
            </button>
          </div>

          {clarification && (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Klarifikasi Diperlukan dari Foto:</p>
                <p className="mt-0.5">{clarification}</p>
              </div>
            </div>
          )}

          {isRecognizing ? (
            <div className="flex-1 flex flex-col items-center justify-center py-14 px-6 rounded-xl border border-cyan-500/30 bg-cyan-500/5 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-cyan-500 animate-spin" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Merekonstruksi Model Struktur Secara Otomatis...
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                AI sedang mengekstrak judul soal, jenis struktur, koordinat simpul, jenis tumpuan, panjang bentang, dan seluruh pembebanan langsung dari foto.
              </p>
            </div>
          ) : (
            <>
              {/* Auto-Determined Model Title & Structure Type */}
              <div className="p-3.5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Hasil Rekonstruksi Otomatis AI
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {aiClassifiedBadge
                      ? 'Terdeteksi otomatis dari foto yang dikirim'
                      : 'Contoh bawaan (otomatis berubah saat foto dikirim)'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  <div className="md:col-span-2">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Judul Model / Soal
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {model.title}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Jenis Struktur
                    </p>
                    <p className="text-sm font-semibold text-cyan-600 dark:text-cyan-400 mt-0.5">
                      {STRUCTURE_TYPE_LABELS[model.structureType] || model.structureType}
                    </p>
                  </div>
                </div>
              </div>

              {/* Nodes & Supports (Read-Only) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Simpul &amp; Tumpuan Terdeteksi
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    {model.nodes.length} simpul
                  </span>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2 text-left">Simpul</th>
                        <th className="px-3 py-2 text-right">X (m)</th>
                        <th className="px-3 py-2 text-right">Y (m)</th>
                        <th className="px-3 py-2 text-left">Tumpuan Otomatis</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {model.nodes.map((node) => (
                        <tr key={node.id} className="text-slate-800 dark:text-slate-200">
                          <td className="px-3 py-2 font-mono font-semibold">{node.label}</td>
                          <td className="px-3 py-2 text-right font-mono">{node.x.toFixed(2)}</td>
                          <td className="px-3 py-2 text-right font-mono">{node.y.toFixed(2)}</td>
                          <td className="px-3 py-2 font-medium text-cyan-700 dark:text-cyan-300">
                            {SUPPORT_LABELS[node.support] || node.support}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Members / Spans (Read-Only) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Elemen / Bentang Struktur Terdeteksi
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    Material: {model.materialName}
                  </span>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2 text-left">Elemen</th>
                        <th className="px-3 py-2 text-left">Simpul</th>
                        <th className="px-3 py-2 text-right">Panjang L (m)</th>
                        <th className="px-3 py-2 text-left">Tipe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {model.members.map((member) => {
                        const startLabel = getNodeLabel(member.startNodeId);
                        const endLabel = getNodeLabel(member.endNodeId);
                        const { length } = getMemberInfo(member.id);
                        return (
                          <tr key={member.id} className="text-slate-800 dark:text-slate-200">
                            <td className="px-3 py-2 font-mono font-semibold">
                              {member.label || `${startLabel}${endLabel}`}
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {startLabel} → {endLabel}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{length.toFixed(2)}</td>
                            <td className="px-3 py-2">
                              {MEMBER_TYPE_LABELS[member.memberType] || member.memberType}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Loads (Read-Only) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Pembebanan Terdeteksi Otomatis
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    {model.loads.length} beban
                  </span>
                </div>

                {model.loads.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800">
                    Tidak ada beban luar terdeteksi.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {model.loads.map((load) => {
                      if (load.type === 'point') {
                        const info = getMemberInfo(load.memberId);
                        const distM = load.positionRatio * info.length;
                        return (
                          <div
                            key={load.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] text-xs"
                          >
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              Beban Terpusat ({info.label})
                            </span>
                            <span className="font-mono text-slate-700 dark:text-slate-200">
                              P = {load.magnitude} kN · x = {distM.toFixed(2)} m (rasio{' '}
                              {load.positionRatio.toFixed(2)}) · sudut {load.angleDeg}°
                            </span>
                          </div>
                        );
                      }
                      if (load.type === 'distributed') {
                        const info = getMemberInfo(load.memberId);
                        const xStart = load.startRatio * info.length;
                        const xEnd = load.endRatio * info.length;
                        return (
                          <div
                            key={load.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] text-xs"
                          >
                            <span className="font-semibold text-amber-600 dark:text-amber-400">
                              {Math.abs(load.startMag - load.endMag) < 1e-6
                                ? `Beban Merata (${info.label})`
                                : `Beban Trapesium/Segitiga (${info.label})`}
                            </span>
                            <span className="font-mono text-slate-700 dark:text-slate-200">
                              q = {load.startMag} → {load.endMag} kN/m · x = {xStart.toFixed(2)}–
                              {xEnd.toFixed(2)} m · {formatDistributedDirectionLabel(load.direction)}
                            </span>
                          </div>
                        );
                      }
                      if (load.type === 'moment') {
                        const info = getMemberInfo(load.memberId);
                        const distM = load.positionRatio * info.length;
                        return (
                          <div
                            key={load.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] text-xs"
                          >
                            <span className="font-semibold text-blue-500">
                              Beban Momen ({info.label})
                            </span>
                            <span className="font-mono text-slate-700 dark:text-slate-200">
                              M = {load.magnitude} kNm · x = {distM.toFixed(2)} m
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={load.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] text-xs"
                        >
                          <span className="font-semibold text-cyan-500">
                            Beban Simpul ({getNodeLabel(load.nodeId)})
                          </span>
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            Fx = {load.fx} kN · Fy = {load.fy} kN · Mz = {load.mz} kNm
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {model.assumptions.length > 0 && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Asumsi Teknis:{' '}
                  </span>
                  {model.assumptions.join(' · ')}
                </div>
              )}
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 mt-auto border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Model siap diselesaikan dengan Direct Stiffness / FEM Solver
            </span>
            <span className="font-mono">
              {model.nodes.length} simpul · {model.members.length} elemen · {model.loads.length} beban
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
