import { useEffect, useMemo, useRef, useState } from 'react';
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
  Send,
  Bot,
  RotateCcw,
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
import {
  angleDegFromDirection,
  formatDistributedDirectionLabel,
  getDistributedArrowVector,
  resolvePointLoadVector,
} from '../engine/loadVectors';
import { solveStructure } from '../engine/solver';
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

const OCR_CACHE_STORAGE_KEY = 'suryastruct_ocr_cache_v1';
const OCR_CACHE_MAX_ENTRIES = 10;

function computeFastHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = Math.max(1, Math.floor(input.length / 8000));
  for (let i = 0; i < input.length; i += step) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${input.length}_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readClientOcrCache(key: string): any | null {
  try {
    const raw = localStorage.getItem(OCR_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as Array<{ k: string; v: unknown }>;
    const hit = list.find((item) => item.k === key);
    return hit ? hit.v : null;
  } catch {
    return null;
  }
}

function writeClientOcrCache(key: string, payload: unknown): void {
  try {
    const raw = localStorage.getItem(OCR_CACHE_STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as Array<{ k: string; v: unknown }>) : [];
    const filtered = list.filter((item) => item.k !== key);
    filtered.unshift({ k: key, v: payload });
    if (filtered.length > OCR_CACHE_MAX_ENTRIES) {
      filtered.length = OCR_CACHE_MAX_ENTRIES;
    }
    localStorage.setItem(OCR_CACHE_STORAGE_KEY, JSON.stringify(filtered));
  } catch {
    // Ignore storage quota errors
  }
}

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
  const [serverAuditWarnings, setServerAuditWarnings] = useState<string[]>([]);
  const [recognitionHint, setRecognitionHint] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [correctionInput, setCorrectionInput] = useState('');
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionMessages, setCorrectionMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; text: string }>
  >([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const correctionInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!isRecognizing) {
      setElapsedSec(0);
      return undefined;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec((Date.now() - start) / 1000);
    }, 150);
    return () => window.clearInterval(id);
  }, [isRecognizing]);

  const handleFile = (file: File) => {
    setAiError(null);
    setClarification(null);
    setServerAuditWarnings([]);
    setAutoDescription('');
    setAiClassifiedBadge(false);
    setCorrectionMessages([]);
    setCorrectionError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (file.type.startsWith('image/')) {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1280;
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
                : canvas.toDataURL('image/jpeg', 0.88);
            // Convert large PNG screenshots (> ~260 KB) to crisp JPEG for much faster AI Vision upload & tokenization
            if (compressedUrl.length > 260_000) {
              outMime = 'image/jpeg';
              compressedUrl = canvas.toDataURL('image/jpeg', 0.88);
              if (compressedUrl.length > 750_000) {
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
      setServerAuditWarnings([]);
      closeCamera();
      void runAiRecognition(dataUrl, 'image/jpeg', '');
      return;
    }
    closeCamera();
  };

  const runAiRecognition = async (
    overrideImage?: string | null,
    overrideMime?: string,
    overrideText?: string,
    bypassCache = false
  ) => {
    const activeImage = overrideImage !== undefined ? overrideImage : uploadedPreview;
    const activeMime = overrideMime ?? uploadedMime;
    const activeText = overrideText !== undefined ? overrideText : '';

    if (!activeImage && !activeText.trim()) {
      setAiError('Silakan unggah foto/PDF soal terlebih dahulu agar dapat dibaca otomatis.');
      return;
    }

    const clientCacheKey = computeFastHash(
      `${activeImage ? activeMime : 'text'}|${activeText.trim()}|${activeImage || ''}`
    );

    setIsRecognizing(true);
    setAiError(null);
    setClarification(null);
    setServerAuditWarnings([]);
    setRecognitionHint(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any = !bypassCache ? readClientOcrCache(clientCacheKey) : null;

      if (!data) {
        const sendRecognizeRequest = async () => {
          const res = await fetch('/api/ai/recognize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: activeImage || undefined,
              mimeType: activeImage ? activeMime : undefined,
              problemText: activeText,
              bypassCache,
            }),
          });
          const rawText = await res.text();
          return { res, rawText };
        };

        let { res, rawText } = await sendRecognizeRequest();
        // Only auto-retry once on transient 503/504; never amplify 429 rate-limit hits
        if ([503, 504].includes(res.status)) {
          setRecognitionHint(
            'Jalur AI sedang padat sesaat. Mengalihkan ke jalur cadangan secara otomatis...'
          );
          await new Promise((r) => setTimeout(r, 1200));
          ({ res, rawText } = await sendRecognizeRequest());
        }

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
                'Waktu eksekusi fungsi server AI habis (504 Timeout). Coba unggah ulang foto beresolusi sedikit lebih kecil atau tekan Coba Lagi.',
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

        if (
          !data.isTopologyIncomplete &&
          Array.isArray(data.nodes) &&
          data.nodes.length >= 2 &&
          Array.isArray(data.members) &&
          data.members.length >= 1
        ) {
          writeClientOcrCache(clientCacheKey, data);
        }
      }

      applyApiPayloadToModel(data, activeImage || undefined, activeText);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'Terjadi kesalahan saat membaca soal.');
    } finally {
      setIsRecognizing(false);
      setRecognitionHint(null);
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyApiPayloadToModel = (data: any, sourceImage?: string, fallbackText = ''): boolean => {
    if (data.clarificationNeeded) {
      setClarification(String(data.clarificationNeeded));
    } else {
      setClarification(null);
    }
    if (Array.isArray(data.auditWarnings)) {
      setServerAuditWarnings(
        data.auditWarnings.map((w: unknown) => String(w)).filter(Boolean)
      );
    } else {
      setServerAuditWarnings([]);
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
      fallbackText ||
      '';

    if (extractedText) {
      setAutoDescription(extractedText);
    }

    const extractedTasks = Array.isArray(data.requestedTasks)
      ? data.requestedTasks
          .filter((t: Record<string, unknown>) => t && typeof t.question === 'string' && t.question.trim())
          .map((t: Record<string, unknown>, i: number) => ({
            id: `task_${Date.now()}_${i + 1}`,
            number: String(t.number || i + 1),
            question: String(t.question).trim(),
            weightPercent: Number.isFinite(Number(t.weightPercent)) && Number(t.weightPercent) > 0 ? Number(t.weightPercent) : undefined,
            category: typeof t.category === 'string' ? t.category : undefined,
            targetNodes: Array.isArray(t.targetNodes) ? t.targetNodes.map(String) : undefined,
            targetMembers: Array.isArray(t.targetMembers) ? t.targetMembers.map(String) : undefined,
            profileMentions: Array.isArray(t.profileMentions) ? t.profileMentions.map(String) : undefined,
          }))
      : undefined;

    const extractedMaterialNotes = Array.isArray(data.materialNotes)
      ? data.materialNotes.map(String).filter((s: string) => s.trim())
      : undefined;
    const extractedExtraNotes = Array.isArray(data.extraNotes)
      ? data.extraNotes.map(String).filter((s: string) => s.trim())
      : undefined;
    const extractedCombo =
      typeof data.loadCombinationFormula === 'string' && data.loadCombinationFormula.trim()
        ? data.loadCombinationFormula.trim()
        : undefined;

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
        sourceImageDataUrl: sourceImage,
        requestedTasks:
          extractedTasks && extractedTasks.length > 0
            ? extractedTasks
            : model.requestedTasks,
        materialNotes:
          extractedMaterialNotes && extractedMaterialNotes.length > 0
            ? extractedMaterialNotes
            : model.materialNotes,
        extraNotes:
          extractedExtraNotes && extractedExtraNotes.length > 0
            ? extractedExtraNotes
            : model.extraNotes,
        loadCombinationFormula: extractedCombo || model.loadCombinationFormula,
        taskAnswers: undefined,
      });
      setAiClassifiedBadge(true);
      return true;
    }

    setClarification(
      data.clarificationNeeded ||
        'Foto soal belum menampilkan simpul dan bentang secara lengkap. Pastikan angka dimensi dan tumpuan terlihat jelas.'
    );
    return false;
  };

  const handleCorrectWithAi = async (customText?: string) => {
    const prompt = (customText ?? correctionInput).trim();
    if (!prompt || isCorrecting || isRecognizing) return;
    if (model.nodes.length < 2 || model.members.length < 1) {
      setCorrectionError('Unggah foto soal atau muat model struktur terlebih dahulu sebelum mengoreksi.');
      return;
    }

    const userMsg = { id: `u_${Date.now()}`, role: 'user' as const, text: prompt };
    const nextHistory = [...correctionMessages, userMsg];
    setCorrectionMessages(nextHistory);
    setCorrectionInput('');
    setCorrectionError(null);
    setIsCorrecting(true);

    try {
      const res = await fetch('/api/ai/correct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedback: prompt,
          currentModel: {
            title: model.title,
            structureType: model.structureType,
            materialName: model.materialName,
            problemText: displayedDescription || model.problemText,
            assumptions: model.assumptions,
            nodes: model.nodes,
            members: model.members,
            loads: model.loads,
          },
          imageBase64: uploadedPreview || undefined,
          mimeType: uploadedPreview ? uploadedMime : undefined,
          history: correctionMessages.slice(-4).map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const rawText = await res.text();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any;
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(rawText.trim() || `Server mengembalikan respons tidak valid (${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'Gagal memproses koreksi model di server AI.'
        );
      }

      const applied = applyApiPayloadToModel(
        data,
        uploadedPreview || model.sourceImageDataUrl,
        displayedDescription || model.problemText
      );
      const summary =
        (typeof data.correctionSummary === 'string' && data.correctionSummary.trim()) ||
        (applied
          ? 'Model struktur telah diperbarui sesuai koreksi Anda.'
          : 'Koreksi diterima, silakan periksa kembali detail simpul dan batang.');
      setCorrectionMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', text: summary },
      ]);
    } catch (err: unknown) {
      setCorrectionError(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat mengoreksi model.'
      );
    } finally {
      setIsCorrecting(false);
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

  const topologyHealth = useMemo(() => {
    const degreeMap = new Map<string, number>();
    for (const n of model.nodes) {
      degreeMap.set(n.id, 0);
    }
    const adj = new Map<string, string[]>();
    for (const n of model.nodes) adj.set(n.id, []);
    for (const m of model.members) {
      if (degreeMap.has(m.startNodeId) && degreeMap.has(m.endNodeId)) {
        degreeMap.set(m.startNodeId, (degreeMap.get(m.startNodeId) ?? 0) + 1);
        degreeMap.set(m.endNodeId, (degreeMap.get(m.endNodeId) ?? 0) + 1);
        adj.get(m.startNodeId)?.push(m.endNodeId);
        adj.get(m.endNodeId)?.push(m.startNodeId);
      }
    }
    const isolatedNodes = model.nodes.filter((n) => (degreeMap.get(n.id) ?? 0) === 0);

    const visited = new Set<string>();
    let componentCount = 0;
    for (const n of model.nodes) {
      if (visited.has(n.id)) continue;
      componentCount += 1;
      const queue = [n.id];
      visited.add(n.id);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) || []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }

    const previewSolve = solveStructure(model);
    const issues: string[] = [];
    if (isolatedNodes.length > 0) {
      const sampleLabels = isolatedNodes
        .slice(0, 6)
        .map((n) => n.label)
        .join(', ');
      issues.push(
        `Ditemukan ${isolatedNodes.length} simpul yang belum terhubung ke elemen batang (${sampleLabels}${isolatedNodes.length > 6 ? ', ...' : ''}).`
      );
    }
    if (componentCount > 1 && isolatedNodes.length === 0) {
      issues.push(
        `Struktur terpecah menjadi ${componentCount} bagian terpisah sehingga gaya tidak dapat mengalir ke seluruh tumpuan.`
      );
    }
    if (!previewSolve.valid) {
      const solverMsg =
        previewSolve.instability?.reasons?.[0] ||
        previewSolve.error ||
        'Model struktur belum stabil secara kinematis (matriks kekakuan singular).';
      issues.push(solverMsg);
    }
    for (const w of serverAuditWarnings) {
      if (!issues.some((existing) => existing === w)) {
        issues.push(w);
      }
    }

    return {
      degreeMap,
      isolatedNodes,
      componentCount,
      previewSolve,
      issues,
      hasBlockingIssue:
        isolatedNodes.length > 0 || componentCount > 1 || !previewSolve.valid,
    };
  }, [model, serverAuditWarnings]);

  const wireframeGeometry = useMemo(() => {
    const W = 640;
    const H = 270;
    const padX = 56;
    const padTop = 44;
    const padBottom = 46;
    if (model.nodes.length === 0) {
      return { W, H, nodes: [], members: [], toX: () => W / 2, toY: () => H / 2, isDense: false };
    }
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(0.01, maxX - minX);
    const spanY = maxY - minY;
    const availW = W - padX * 2;
    const availH = H - padTop - padBottom;
    const scale =
      spanY < 0.01 ? availW / spanX : Math.min(availW / spanX, availH / spanY);
    const drawnW = spanX * scale;
    const drawnH = spanY * scale;
    const offsetX = padX + (availW - drawnW) / 2;
    const offsetY = padTop + (availH - drawnH) / 2;
    const toX = (x: number) => offsetX + (x - minX) * scale;
    const toY = (y: number) =>
      spanY < 0.01 ? H / 2 : offsetY + (maxY - y) * scale;
    return {
      W,
      H,
      toX,
      toY,
      isDense: model.nodes.length > 14 || model.members.length > 20,
    };
  }, [model]);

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
                  <div className="relative overflow-hidden py-6 px-4 rounded-lg bg-slate-100 dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-300">
                    Dokumen PDF soal siap diproses AI OCR
                    {isRecognizing && (
                      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-cyan-400 shadow-[0_0_14px_rgba(34,211,238,0.9)] animate-scan-vertical" />
                    )}
                  </div>
                ) : (
                  <div className="relative inline-block mx-auto rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                    <img
                      src={uploadedPreview}
                      alt="Pratinjau gambar soal struktur"
                      referrerPolicy="no-referrer"
                      className={`max-h-52 mx-auto object-contain transition-opacity duration-200 ${
                        isRecognizing ? 'opacity-80' : 'opacity-100'
                      }`}
                    />
                    {isRecognizing && (
                      <div className="pointer-events-none absolute inset-0">
                        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_16px_rgba(34,211,238,0.95)] animate-scan-vertical" />
                        <span className="absolute top-1.5 left-1.5 w-3.5 h-3.5 border-t-2 border-l-2 border-cyan-400" />
                        <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 border-t-2 border-r-2 border-cyan-400" />
                        <span className="absolute bottom-1.5 left-1.5 w-3.5 h-3.5 border-b-2 border-l-2 border-cyan-400" />
                        <span className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 border-b-2 border-r-2 border-cyan-400" />
                      </div>
                    )}
                  </div>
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
                    onClick={() => runAiRecognition(uploadedPreview, uploadedMime, '', true)}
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
                      setServerAuditWarnings([]);
                      setAiError(null);
                      setCorrectionMessages([]);
                      setCorrectionError(null);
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
                  <span>
                    {recognitionHint ||
                      'AI sedang membaca teks, dimensi, tumpuan, dan beban dari foto soal Anda...'}
                  </span>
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
                      setServerAuditWarnings([]);
                      setAiError(null);
                      setCorrectionMessages([]);
                      setCorrectionError(null);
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
            <div className="flex-1 flex flex-col items-center justify-center py-14 px-6 rounded-xl border border-cyan-500/35 bg-cyan-500/5 text-center space-y-3 relative overflow-hidden">
              <div className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-cyan-400/15 to-transparent animate-scan-sweep" />
              <Loader2 className="w-8 h-8 text-cyan-500 animate-spin" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Merekonstruksi Model Struktur Secara Otomatis...
              </p>
              <p className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                {elapsedSec < 3.5
                  ? `Tahap 1/2 · Memindai simpul, dimensi & beban (${elapsedSec.toFixed(1)}d)`
                  : `Tahap 2/2 · Memverifikasi kestabilan & keseimbangan CAD (${elapsedSec.toFixed(1)}d)`}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                {recognitionHint ||
                  'AI sedang mengekstrak judul soal, jenis struktur, koordinat simpul, jenis tumpuan, panjang bentang, dan seluruh pembebanan langsung dari foto.'}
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

              {/* Topology / Stability Audit Alert */}
              {topologyHealth.issues.length > 0 && (
                <div className="p-3.5 rounded-xl border border-amber-500/45 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                      <div>
                        <p className="font-semibold">
                          Peringatan Verifikasi Geometri &amp; Kestabilan Model
                        </p>
                        <ul className="mt-1 space-y-0.5 list-disc list-inside text-[11px] opacity-90">
                          {topologyHealth.issues.map((issue, idx) => (
                            <li key={idx}>{issue}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    {uploadedPreview && (
                      <button
                        type="button"
                        onClick={() => runAiRecognition(uploadedPreview, uploadedMime, '', true)}
                        disabled={isRecognizing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Baca Ulang &amp; Lengkapi Model
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Live CAD Wireframe Schematic Preview for Direct Photo Comparison */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Pratinjau Skema CAD Hasil Pembacaan (Bandingkan dengan Foto)
                  </span>
                  <div className="flex items-center gap-3 text-[11px] font-mono">
                    <span className="text-cyan-600 dark:text-cyan-400">
                      {model.members.length} batang
                    </span>
                    {topologyHealth.isolatedNodes.length > 0 && (
                      <span className="text-rose-500 font-semibold">
                        {topologyHealth.isolatedNodes.length} simpul lepas
                      </span>
                    )}
                  </div>
                </div>

                <svg
                  viewBox={`0 0 ${wireframeGeometry.W} ${wireframeGeometry.H}`}
                  className="w-full h-[230px] rounded-lg bg-white dark:bg-[#050912] border border-slate-200/70 dark:border-slate-800/80"
                  role="img"
                  aria-label="Pratinjau skema CAD model struktur hasil pembacaan AI"
                >
                  <defs>
                    <marker
                      id="cad-arrow-load"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
                    </marker>
                    <marker
                      id="cad-arrow-moment"
                      viewBox="0 0 10 10"
                      refX="7"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
                    </marker>
                  </defs>

                  {/* Members */}
                  {model.members.map((m) => {
                    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                    if (!n1 || !n2) return null;
                    return (
                      <line
                        key={`cad-m-${m.id}`}
                        x1={wireframeGeometry.toX(n1.x)}
                        y1={wireframeGeometry.toY(n1.y)}
                        x2={wireframeGeometry.toX(n2.x)}
                        y2={wireframeGeometry.toY(n2.y)}
                        stroke={m.memberType === 'truss' ? '#38bdf8' : '#22d3ee'}
                        strokeWidth={wireframeGeometry.isDense ? 2 : 3}
                        strokeLinecap="round"
                      />
                    );
                  })}

                  {/* Loads */}
                  {model.loads.map((load) => {
                    if (load.type === 'nodal') {
                      const n = model.nodes.find((nd) => nd.id === load.nodeId);
                      if (!n) return null;
                      const mag = Math.hypot(load.fx, load.fy);
                      if (mag < 1e-6) return null;
                      const sx = wireframeGeometry.toX(n.x);
                      const sy = wireframeGeometry.toY(n.y);
                      const ux = load.fx / mag;
                      const uy = -load.fy / mag; // SVG +Y is downward
                      const tailX = sx - ux * 28;
                      const tailY = sy - uy * 28;
                      const lblX = sx - ux * 36;
                      const lblY = sy - uy * 36;
                      return (
                        <g key={`cad-l-${load.id}`}>
                          <line
                            x1={tailX}
                            y1={tailY}
                            x2={sx - ux * 4}
                            y2={sy - uy * 4}
                            stroke="#f43f5e"
                            strokeWidth={1.7}
                            className="animate-force-flow"
                            markerEnd="url(#cad-arrow-load)"
                          />
                          <text
                            x={lblX}
                            y={lblY + 3}
                            textAnchor={ux > 0.35 ? 'end' : ux < -0.35 ? 'start' : 'middle'}
                            fontSize={8.5}
                            fontWeight={700}
                            fill="#f43f5e"
                          >
                            {Math.round(mag * 10) / 10}kN
                          </text>
                        </g>
                      );
                    }
                    if (load.type === 'point') {
                      const mem = model.members.find((m) => m.id === load.memberId);
                      const n1 = mem && model.nodes.find((n) => n.id === mem.startNodeId);
                      const n2 = mem && model.nodes.find((n) => n.id === mem.endNodeId);
                      if (!n1 || !n2) return null;
                      const px = n1.x + (n2.x - n1.x) * load.positionRatio;
                      const py = n1.y + (n2.y - n1.y) * load.positionRatio;
                      const sx = wireframeGeometry.toX(px);
                      const sy = wireframeGeometry.toY(py);
                      const effAngle = angleDegFromDirection(load.direction) ?? load.angleDeg;
                      const { ux, uy } = resolvePointLoadVector(load.magnitude, effAngle);
                      const svgUx = ux;
                      const svgUy = -uy;
                      const tailX = sx - svgUx * 28;
                      const tailY = sy - svgUy * 28;
                      return (
                        <g key={`cad-l-${load.id}`}>
                          <line
                            x1={tailX}
                            y1={tailY}
                            x2={sx - svgUx * 3}
                            y2={sy - svgUy * 3}
                            stroke="#f43f5e"
                            strokeWidth={1.7}
                            className="animate-force-flow"
                            markerEnd="url(#cad-arrow-load)"
                          />
                          <text
                            x={tailX - svgUx * 6}
                            y={tailY - svgUy * 6 + 3}
                            textAnchor="middle"
                            fontSize={8.5}
                            fontWeight={700}
                            fill="#f43f5e"
                          >
                            {Math.abs(load.magnitude)}kN
                          </text>
                        </g>
                      );
                    }
                    if (load.type === 'distributed') {
                      const mem = model.members.find((m) => m.id === load.memberId);
                      const n1 = mem && model.nodes.find((n) => n.id === mem.startNodeId);
                      const n2 = mem && model.nodes.find((n) => n.id === mem.endNodeId);
                      if (!n1 || !n2) return null;
                      const len = Math.hypot(n2.x - n1.x, n2.y - n1.y);
                      if (len < 1e-6) return null;
                      const cosM = (n2.x - n1.x) / len;
                      const sinM = (n2.y - n1.y) / len;
                      const ax1 = n1.x + (n2.x - n1.x) * load.startRatio;
                      const ay1 = n1.y + (n2.y - n1.y) * load.startRatio;
                      const ax2 = n1.x + (n2.x - n1.x) * load.endRatio;
                      const ay2 = n1.y + (n2.y - n1.y) * load.endRatio;
                      const sx1 = wireframeGeometry.toX(ax1);
                      const sy1 = wireframeGeometry.toY(ay1);
                      const sx2 = wireframeGeometry.toX(ax2);
                      const sy2 = wireframeGeometry.toY(ay2);
                      const { dirX, dirY } = getDistributedArrowVector(
                        load.direction,
                        (load.startMag + load.endMag) / 2 || 1,
                        cosM,
                        sinM
                      );
                      const svgUx = dirX;
                      const svgUy = -dirY;
                      const maxQ = Math.max(Math.abs(load.startMag), Math.abs(load.endMag), 1);
                      const h1 = 10 + (Math.abs(load.startMag) / maxQ) * 18;
                      const h2 = 10 + (Math.abs(load.endMag) / maxQ) * 18;
                      return (
                        <g key={`cad-l-${load.id}`}>
                          <polygon
                            points={`${sx1},${sy1} ${sx1 - svgUx * h1},${sy1 - svgUy * h1} ${sx2 - svgUx * h2},${sy2 - svgUy * h2} ${sx2},${sy2}`}
                            fill="rgba(245, 158, 11, 0.18)"
                            stroke="#f59e0b"
                            strokeWidth={1.2}
                          />
                          {[0.15, 0.5, 0.85].map((r, idx) => {
                            const ix = sx1 + (sx2 - sx1) * r;
                            const iy = sy1 + (sy2 - sy1) * r;
                            const ih = h1 + (h2 - h1) * r;
                            return (
                              <line
                                key={idx}
                                x1={ix - svgUx * ih}
                                y1={iy - svgUy * ih}
                                x2={ix - svgUx * 2}
                                y2={iy - svgUy * 2}
                                stroke="#f59e0b"
                                strokeWidth={1.2}
                                className="animate-force-flow"
                                markerEnd="url(#cad-arrow-load)"
                              />
                            );
                          })}
                        </g>
                      );
                    }
                    if (load.type === 'moment') {
                      const mem = model.members.find((m) => m.id === load.memberId);
                      const n1 = mem && model.nodes.find((n) => n.id === mem.startNodeId);
                      const n2 = mem && model.nodes.find((n) => n.id === mem.endNodeId);
                      if (!n1 || !n2) return null;
                      const px = n1.x + (n2.x - n1.x) * load.positionRatio;
                      const py = n1.y + (n2.y - n1.y) * load.positionRatio;
                      const sx = wireframeGeometry.toX(px);
                      const sy = wireframeGeometry.toY(py);
                      const r = 13;
                      const ccw = load.magnitude >= 0;
                      const dPath = ccw
                        ? `M ${sx - r} ${sy} A ${r} ${r} 0 1 0 ${sx} ${sy - r}`
                        : `M ${sx + r} ${sy} A ${r} ${r} 0 1 1 ${sx} ${sy - r}`;
                      return (
                        <g key={`cad-l-${load.id}`}>
                          <path
                            d={dPath}
                            fill="none"
                            stroke="#3b82f6"
                            strokeWidth={1.6}
                            markerEnd="url(#cad-arrow-moment)"
                          />
                          <text
                            x={sx}
                            y={sy - r - 6}
                            textAnchor="middle"
                            fontSize={8.5}
                            fontWeight={700}
                            fill="#3b82f6"
                          >
                            {Math.abs(load.magnitude)}kNm
                          </text>
                        </g>
                      );
                    }
                    return null;
                  })}

                  {/* Nodes, Supports & Isolated Node Alert Rings */}
                  {(() => {
                    const placedLabels: Array<{ x: number; y: number }> = [];
                    return model.nodes.map((n) => {
                      const sx = wireframeGeometry.toX(n.x);
                      const sy = wireframeGeometry.toY(n.y);
                      const deg = topologyHealth.degreeMap.get(n.id) ?? 0;
                      const isIsolated = deg === 0;
                      const lblY = n.support !== 'none' ? sy - 9 : sy - 7;
                      const showLbl =
                        isIsolated ||
                        !wireframeGeometry.isDense ||
                        !placedLabels.some((p) => Math.abs(p.x - sx) < 22 && Math.abs(p.y - lblY) < 11);
                      if (showLbl) placedLabels.push({ x: sx, y: lblY });

                      return (
                        <g key={`cad-n-${n.id}`}>
                          {n.support === 'pin' && (
                            <polygon
                              points={`${sx},${sy} ${sx - 7},${sy + 12} ${sx + 7},${sy + 12}`}
                              className="fill-slate-300 dark:fill-slate-700 stroke-slate-700 dark:stroke-slate-200"
                              strokeWidth={1.3}
                            />
                          )}
                          {(n.support === 'roller' || n.support === 'roller_x') && (
                            <g>
                              <circle
                                cx={sx}
                                cy={sy + 6}
                                r={5}
                                className="fill-slate-300 dark:fill-slate-700 stroke-slate-700 dark:stroke-slate-200"
                                strokeWidth={1.3}
                              />
                              <line
                                x1={sx - 8}
                                y1={sy + 12}
                                x2={sx + 8}
                                y2={sy + 12}
                                className="stroke-slate-700 dark:stroke-slate-200"
                                strokeWidth={1.3}
                              />
                            </g>
                          )}
                          {n.support === 'fixed' && (
                            <rect
                              x={sx - 3.5}
                              y={sy - 11}
                              width={7}
                              height={22}
                              className="fill-slate-600 dark:fill-slate-300"
                            />
                          )}
                          {isIsolated && (
                            <circle
                              cx={sx}
                              cy={sy}
                              r={8.5}
                              fill="rgba(244, 63, 94, 0.14)"
                              stroke="#f43f5e"
                              strokeWidth={1.5}
                              strokeDasharray="3 2"
                            />
                          )}
                          <circle
                            cx={sx}
                            cy={sy}
                            r={isIsolated ? 3.8 : wireframeGeometry.isDense ? 2.6 : 3.4}
                            fill={isIsolated ? '#f43f5e' : '#0f172a'}
                            stroke={isIsolated ? '#fecdd3' : '#38bdf8'}
                            strokeWidth={1.2}
                          />
                          {showLbl && (
                            <text
                              x={sx}
                              y={lblY}
                              textAnchor="middle"
                              fontSize={wireframeGeometry.isDense ? 8 : 10}
                              fontWeight={700}
                              fill={isIsolated ? '#f43f5e' : '#94a3b8'}
                            >
                              {n.label}
                            </text>
                          )}
                        </g>
                      );
                    });
                  })()}
                </svg>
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
                <div className="overflow-x-auto max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left">Simpul</th>
                        <th className="px-3 py-2 text-right">X (m)</th>
                        <th className="px-3 py-2 text-right">Y (m)</th>
                        <th className="px-3 py-2 text-left">Tumpuan Otomatis</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {model.nodes.map((node) => {
                        const isIsolated = (topologyHealth.degreeMap.get(node.id) ?? 0) === 0;
                        return (
                          <tr
                            key={node.id}
                            className={
                              isIsolated
                                ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                : 'text-slate-800 dark:text-slate-200'
                            }
                          >
                            <td className="px-3 py-2 font-mono font-semibold">
                              {node.label}
                              {isIsolated && (
                                <span className="ml-2 text-[10px] font-normal text-rose-500">
                                  (lepas)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{node.x.toFixed(2)}</td>
                            <td className="px-3 py-2 text-right font-mono">{node.y.toFixed(2)}</td>
                            <td className="px-3 py-2 font-medium text-cyan-700 dark:text-cyan-300">
                              {SUPPORT_LABELS[node.support] || node.support}
                            </td>
                          </tr>
                        );
                      })}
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

              {/* Detected Exam Sub-Questions & Notes Preview (Editable) */}
              {((model.requestedTasks && model.requestedTasks.length > 0) ||
                (model.materialNotes && model.materialNotes.length > 0) ||
                (model.extraNotes && model.extraNotes.length > 0) ||
                model.loadCombinationFormula) && (
                <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                      Daftar Pertanyaan Soal Terdeteksi ({model.requestedTasks?.length || 0})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const existing = model.requestedTasks || [];
                        onModelChange({
                          ...model,
                          requestedTasks: [
                            ...existing,
                            {
                              id: `task_manual_${Date.now()}`,
                              number: String(existing.length + 1),
                              question: 'Tulis pertanyaan tambahan yang ingin dijawab...',
                            },
                          ],
                          taskAnswers: undefined,
                        });
                      }}
                      className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                    >
                      + Tambah Pertanyaan
                    </button>
                  </div>

                  {model.requestedTasks && model.requestedTasks.length > 0 && (
                    <div className="space-y-1.5">
                      {model.requestedTasks.map((t, ti) => (
                        <div
                          key={t.id}
                          className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14] px-2.5 py-2"
                        >
                          <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400 pt-1 shrink-0">
                            {t.number}.
                          </span>
                          <input
                            type="text"
                            value={t.question}
                            onChange={(e) => {
                              const next = [...(model.requestedTasks || [])];
                              next[ti] = { ...t, question: e.target.value };
                              onModelChange({ ...model, requestedTasks: next, taskAnswers: undefined });
                            }}
                            aria-label={`Pertanyaan nomor ${t.number}`}
                            className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-cyan-500 rounded px-1 py-0.5"
                          />
                          {t.weightPercent !== undefined && (
                            <span className="font-mono text-[10px] text-slate-500 pt-1 shrink-0">
                              {t.weightPercent}%
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const next = (model.requestedTasks || []).filter((x) => x.id !== t.id);
                              onModelChange({ ...model, requestedTasks: next, taskAnswers: undefined });
                            }}
                            aria-label={`Hapus pertanyaan nomor ${t.number}`}
                            className="text-slate-400 hover:text-rose-500 text-xs font-bold px-1"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {((model.materialNotes && model.materialNotes.length > 0) ||
                    (model.extraNotes && model.extraNotes.length > 0) ||
                    model.loadCombinationFormula) && (
                    <div className="pt-1 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      {model.materialNotes && model.materialNotes.length > 0 && (
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">Material: </strong>
                          {model.materialNotes.join(' · ')}
                        </p>
                      )}
                      {model.extraNotes && model.extraNotes.length > 0 && (
                        <p>
                          <strong className="text-slate-800 dark:text-slate-100">Keterangan: </strong>
                          {model.extraNotes.join(' · ')}
                        </p>
                      )}
                      {model.loadCombinationFormula && (
                        <p className="font-mono text-cyan-700 dark:text-cyan-300">
                          <strong>Kombinasi Beban: </strong>
                          {model.loadCombinationFormula}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 mt-auto border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            {topologyHealth.hasBlockingIssue ? (
              <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Model belum terhubung lengkap atau belum stabil — periksa pratinjau di atas sebelum menghitung
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                Model siap diselesaikan dengan Direct Stiffness / FEM Solver
              </span>
            )}
            <span className="font-mono">
              {model.nodes.length} simpul · {model.members.length} elemen · {model.loads.length} beban
            </span>
          </div>
        </div>
      </div>

      {/* 03. AI Photo Correction Assistant (right below Photo Reader & Reconstruction) */}
      <section className="rounded-xl border border-cyan-500/30 bg-white dark:bg-[#0C1322] p-5 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-cyan-500" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                03. Asisten AI Koreksi Pembacaan Soal
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Ada hasil pembacaan yang keliru (misal di soal tumpuannya <strong>jepit</strong> tapi terbaca <strong>sendi</strong>, panjang bentang kurang tepat, atau beban terlewat)? Beritahu AI di bawah agar model &amp; diagram langsung diperbaiki.
              </p>
            </div>
          </div>

          {correctionMessages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCorrectionMessages([]);
                setCorrectionError(null);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Bersihkan Riwayat
            </button>
          )}
        </div>

        {/* Quick correction suggestions */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Contoh perintah cepat:
          </span>
          {[
            'Tumpuan di titik A seharusnya jepit (fixed), bukan sendi',
            'Tumpuan di titik B seharusnya rol, bukan jepit',
            'Tambahkan beban merata q = 10 kN/m ke bawah di batang AB',
          ].map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={isCorrecting || isRecognizing}
              onClick={() => {
                setCorrectionInput(sample);
                correctionInputRef.current?.focus();
              }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080D18] text-[11px] text-slate-700 dark:text-slate-300 hover:border-cyan-500/60 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors text-left"
            >
              {sample}
            </button>
          ))}
        </div>

        {/* Assistant dialogue history */}
        {correctionMessages.length > 0 && (
          <div className="max-h-56 overflow-y-auto space-y-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] p-3.5">
            {correctionMessages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-cyan-500/15 border border-cyan-500/35 text-slate-900 dark:text-cyan-100'
                      : 'bg-white dark:bg-[#0C1322] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <p className="font-semibold text-[10px] uppercase tracking-wider mb-1 text-slate-500 dark:text-slate-400">
                    {msg.role === 'user' ? 'Koreksi Anda' : 'Asisten AI Photo'}
                  </p>
                  <p>{msg.text}</p>
                </div>
              </div>
            ))}
            {isCorrecting && (
              <div className="flex justify-start">
                <div className="rounded-lg px-3.5 py-2.5 text-xs bg-white dark:bg-[#0C1322] border border-cyan-500/35 text-cyan-600 dark:text-cyan-300 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Memperbarui model struktur &amp; mengecek kestabilan...</span>
                </div>
              </div>
            )}
          </div>
        )}

        {correctionError && (
          <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{correctionError}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCorrectWithAi();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            ref={correctionInputRef}
            type="text"
            value={correctionInput}
            onChange={(e) => setCorrectionInput(e.target.value)}
            disabled={isCorrecting || isRecognizing}
            placeholder="Ketik kesalahan pembacaan (contoh: Tumpuan A harusnya jepit bukan sendi, atau panjang AB 6 m)..."
            className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500 disabled:opacity-60"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={isCorrecting || isRecognizing || !correctionInput.trim()}
              className="btn-sheen flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap"
            >
              {isCorrecting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Memperbaiki...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Perbaiki Model</span>
                </>
              )}
            </button>
            {correctionMessages.some((m) => m.role === 'assistant') && (
              <button
                type="button"
                onClick={onSolve}
                disabled={isCorrecting || isRecognizing || model.nodes.length < 2 || model.members.length < 1}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                <span>Lihat Diagram</span>
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
