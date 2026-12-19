import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ImagePlus,
  KeyRound,
  LogIn,
  LogOut,
  MessageCircle,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  ADMIN_WHATSAPP_DISPLAY,
  ADMIN_WHATSAPP_NUMBER,
  BRI_ACCOUNT_NAME,
  BRI_ACCOUNT_NUMBER,
  BRI_BANK_NAME,
  LIFETIME_PRICE_IDR,
  computeUniqueCode,
  detectRestrictedInAppBrowser,
  formatFirestoreUserMessage,
  formatGoogleAuthError,
  listUserPaymentRequests,
  redeemActivationCode,
  signInWithGoogle,
  signOutUser,
  startOneHourTrial,
  submitDanaPaymentRequest,
  type DanaPaymentRequestRecord,
  type User,
  type UserSubscriptionRecord,
} from '../lib/firebase';

interface AccessGateModalProps {
  user: User | null;
  authReady: boolean;
  subscription: UserSubscriptionRecord | null;
  subscriptionLoading: boolean;
  isAdmin: boolean;
  isTrialExpired: boolean;
  trialRemainingLabel: string;
  isUpgradeModalOnly?: boolean;
  onCloseUpgradeModal?: () => void;
  externalAuthError?: string | null;
  onClearExternalAuthError?: () => void;
  onToast: (msg: string) => void;
}

export function AccessGateModal({
  user,
  authReady,
  subscription,
  subscriptionLoading,
  isAdmin,
  isTrialExpired,
  trialRemainingLabel,
  isUpgradeModalOnly = false,
  onCloseUpgradeModal,
  externalAuthError = null,
  onClearExternalAuthError,
  onToast,
}: AccessGateModalProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const visibleAuthError = authError || externalAuthError;
  const [startingTrial, setStartingTrial] = useState(false);

  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [submittedHandoff, setSubmittedHandoff] = useState<{
    req: DanaPaymentRequestRecord;
    fileName: string;
    file: File;
    previewUrl: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentRequests, setPaymentRequests] = useState<DanaPaymentRequestRecord[]>([]);

  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const handoffRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [voucherCode, setVoucherCode] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [slowLoading, setSlowLoading] = useState(false);
  const restrictedBrowser = detectRestrictedInAppBrowser();

  const uniqueCode = user ? computeUniqueCode(user.uid) : 0;
  const totalTransferAmount = LIFETIME_PRICE_IDR + uniqueCode;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!proofFile) {
      setProofPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(proofFile);
    setProofPreviewUrl(url);
    return () => {
      // Keep URL alive if the submitted handoff panel is still referencing the same file
      if (submittedHandoff?.previewUrl !== url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [proofFile, submittedHandoff?.previewUrl]);

  useEffect(() => {
    const handoffUrl = submittedHandoff?.previewUrl;
    return () => {
      if (handoffUrl) {
        URL.revokeObjectURL(handoffUrl);
      }
    };
  }, [submittedHandoff?.previewUrl]);

  useEffect(() => {
    if (!authReady || (user && subscriptionLoading && !isAdmin && !isUpgradeModalOnly)) {
      const id = window.setTimeout(() => setSlowLoading(true), 3500);
      return () => {
        window.clearTimeout(id);
        setSlowLoading(false);
      };
    }
    setSlowLoading(false);
    return undefined;
  }, [authReady, user, subscriptionLoading, isAdmin, isUpgradeModalOnly]);

  useEffect(() => {
    if (user) {
      setSenderName((prev) => prev || user.displayName || '');
      listUserPaymentRequests(user.uid)
        .then(setPaymentRequests)
        .catch(() => {});
    } else {
      setPaymentRequests([]);
      setSubmittedHandoff(null);
    }
  }, [user]);

  const buildWhatsAppMessage = (
    req: DanaPaymentRequestRecord,
    userEmail: string | null | undefined,
    fileName?: string
  ) => {
    const isLegacyDana = req.targetDanaNumber === '085242394989';
    const destination = isLegacyDana
      ? 'DANA 085242394989'
      : `Bank ${BRI_BANK_NAME} ${BRI_ACCOUNT_NUMBER} a.n. ${BRI_ACCOUNT_NAME}`;
    const lines = [
      `Halo Admin Surya, saya sudah transfer pembayaran SURYASTRUCT AI (Rp ${LIFETIME_PRICE_IDR.toLocaleString('id-ID')} Selamanya).`,
      `Tujuan: ${destination}`,
      `Email Google: ${userEmail || req.email}`,
      `Nominal Unik: Rp ${req.amount.toLocaleString('id-ID')}`,
      `Nama Pengirim: ${req.senderName}`,
      `No. WA / HP: ${req.senderPhone}`,
      `Bank / Ref / Jam: ${req.referenceNo || '-'}`,
    ];
    if (fileName) {
      lines.push(`File Bukti Transfer: ${fileName} (saya lampirkan fotonya di chat ini)`);
    } else {
      lines.push(`Saya lampirkan foto bukti transfer di chat ini.`);
    }
    return lines.join('\n');
  };

  const buildWhatsAppUrl = (message: string) =>
    `https://wa.me/${ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    onClearExternalAuthError?.();
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(formatGoogleAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleStartTrial = async () => {
    if (!user) return;
    setStartingTrial(true);
    setGateError(null);
    try {
      await startOneHourTrial(user);
      onToast('Trial gratis 1 jam berhasil diaktifkan!');
    } catch (err) {
      setGateError(
        formatFirestoreUserMessage(err, 'Gagal mengaktifkan trial 1 jam.')
      );
    } finally {
      setStartingTrial(false);
    }
  };

  const handleCopy = async (value: string, label: string, key?: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onToast(`${label} (${value}) disalin.`);
      if (key) {
        setCopiedKey(key);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1800);
      }
    } catch {
      onToast(`Salin manual: ${value}`);
    }
  };

  const handleProofChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setGateError('File bukti transaksi harus berupa foto/gambar (JPG, PNG, WEBP).');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setGateError('Ukuran foto bukti transaksi maksimal 10 MB.');
      e.target.value = '';
      return;
    }
    setGateError(null);
    setProofFile(file);
  };

  const handleRemoveProof = () => {
    setProofFile(null);
    if (proofInputRef.current) proofInputRef.current.value = '';
  };

  const canShareReceiptFile = (file: File | null | undefined): boolean => {
    if (!file || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
      return false;
    }
    try {
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  };

  const handleShareProofToWhatsApp = async (file: File, message: string) => {
    try {
      await navigator.share({
        files: [file],
        title: 'Bukti Transfer Bank BRI - SURYASTRUCT AI',
        text: message,
      });
      onToast('Silakan pilih WhatsApp lalu kirim ke kontak Surya.');
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name !== 'AbortError') {
        onToast('Gunakan tombol Buka WhatsApp Surya lalu lampirkan foto bukti secara manual.');
      }
    }
  };

  const handleSubmitBriPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (senderName.trim().length < 2 || senderPhone.trim().length < 6) {
      setGateError('Isi Nama Pengirim dan Nomor WA/HP Anda dengan benar (minimal 6 digit).');
      return;
    }
    if (!proofFile) {
      setGateError(
        'Wajib unggah foto bukti transfer BRI terlebih dahulu sebelum mengirim konfirmasi.'
      );
      return;
    }
    setSubmittingPayment(true);
    setGateError(null);
    try {
      const created = await submitDanaPaymentRequest(user, {
        senderName,
        senderPhone,
        referenceNo,
        amount: totalTransferAmount,
        uniqueCode,
      });
      const handoffPreviewUrl = URL.createObjectURL(proofFile);
      setPaymentRequests((prev) => [created, ...prev]);
      setSubmittedHandoff({
        req: created,
        fileName: proofFile.name,
        file: proofFile,
        previewUrl: handoffPreviewUrl,
      });
      setReferenceNo('');
      setProofFile(null);
      if (proofInputRef.current) proofInputRef.current.value = '';
      onToast(
        'Konfirmasi tersimpan! Ketuk tombol kirim di bawah untuk meneruskan foto bukti ke WhatsApp Surya.'
      );
      window.setTimeout(() => {
        handoffRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    } catch (err) {
      setGateError(
        formatFirestoreUserMessage(err, 'Gagal mengirim konfirmasi transfer Bank BRI.')
      );
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleRedeemCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !voucherCode.trim()) return;
    setRedeemingCode(true);
    setGateError(null);
    try {
      await redeemActivationCode(user, voucherCode);
      setVoucherCode('');
      onToast('Kode aktivasi valid! Akses SURYASTRUCT AI Selamanya aktif.');
      onCloseUpgradeModal?.();
    } catch (err) {
      setGateError(formatFirestoreUserMessage(err, 'Gagal menukarkan kode aktivasi.'));
    } finally {
      setRedeemingCode(false);
    }
  };

  if (!authReady || (user && subscriptionLoading && !isAdmin && !isUpgradeModalOnly)) {
    return (
      <div className="min-h-screen relative overflow-hidden flex items-center justify-center bg-[#070B14] text-slate-100 p-6">
        <div aria-hidden="true" className="cad-ambient-grid absolute -inset-12 opacity-60 pointer-events-none" />
        <div className="relative z-10 text-center space-y-4 max-w-sm">
          <div className="w-11 h-11 mx-auto rounded-full border-2 border-cyan-500 border-t-transparent animate-spin" />
          <p className="text-sm font-medium text-slate-200">
            Menghubungkan akun Google &amp; status langganan...
          </p>
          {slowLoading && (
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2 animate-panel-enter">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold"
              >
                Muat Ulang Status
              </button>
              {user && (
                <button
                  type="button"
                  onClick={() => signOutUser()}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium"
                >
                  Ganti Akun Google
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Step 1: Wajib Login Google dulu
  if (!user) {
    return (
      <div className="min-h-screen relative overflow-hidden flex items-center justify-center bg-[#070B14] text-slate-100 p-4 sm:p-6">
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="cad-ambient-grid absolute -inset-12 opacity-80" />
          <div className="animate-aurora absolute -top-32 left-[-8%] w-[480px] h-[480px] rounded-full bg-cyan-500/12 blur-3xl" />
          <div className="animate-aurora absolute -bottom-32 right-[-6%] w-[460px] h-[460px] rounded-full bg-blue-600/12 blur-3xl" />
        </div>

        <div className="relative z-10 w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl border border-slate-800/90 bg-[#0C1322]/95 backdrop-blur-md overflow-hidden shadow-2xl shadow-cyan-950/30 animate-panel-enter">
          <div className="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-between gap-6 border-b lg:border-b-0 lg:border-r border-slate-800">
            <div className="space-y-4">
              <div className="flex items-center gap-3.5">
                <img
                  src="/assets/aistudio/Logo_Futuristik_Surya_Struct_AI_d366e618.png"
                  alt="Logo SURYASTRUCT AI"
                  referrerPolicy="no-referrer"
                  className="h-14 sm:h-16 w-auto max-w-[140px] rounded-xl object-contain bg-black px-2 py-1 border border-cyan-500/40 shadow-lg shadow-cyan-500/15 shrink-0"
                />
                <div>
                  <p className="text-xs font-bold tracking-wider uppercase text-cyan-400">
                    SURYASTRUCT AI
                  </p>
                  <h1 className="text-xl sm:text-2xl font-display font-bold text-white leading-snug">
                    Laboratorium Analisis Struktur 2D/3D
                  </h1>
                </div>
              </div>

              <p className="text-sm text-slate-300 leading-relaxed">
                Masuk dengan akun Google Anda terlebih dahulu untuk mengakses AI Photo Solver, perhitungan Mekanika Teknik &amp; FEM presisi, serta menyimpan seluruh riwayat proyek Anda otomatis di cloud lintas perangkat.
              </p>

              <div className="space-y-2.5 text-xs text-slate-300 pt-1">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-white">Trial Gratis 1 Jam</strong> penuh untuk pengguna baru setelah login Google (keluar otomatis saat waktu habis).
                  </span>
                </div>
                <div className="flex items-start gap-2.5">
                  <CreditCard className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-white">Akses Selamanya Rp {LIFETIME_PRICE_IDR.toLocaleString('id-ID')}</strong> (sekali bayar via Bank {BRI_BANK_NAME}{' '}
                    <span className="font-mono text-emerald-300">{BRI_ACCOUNT_NUMBER}</span> a.n. {BRI_ACCOUNT_NAME}).
                  </span>
                </div>
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-white">Riwayat Tersimpan di Akun Google:</strong> Buka soal &amp; hasil analisis yang sama dari HP maupun laptop lain tanpa hilang.
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {restrictedBrowser && (
                <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200 space-y-2 leading-relaxed">
                  <p>
                    Anda membuka situs dari browser internal <strong>{restrictedBrowser}</strong>. Google sering memblokir login di dalam {restrictedBrowser} — disarankan buka link di Chrome atau Safari.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopy(window.location.href, 'Link situs')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px]"
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Link untuk Chrome / Safari
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="btn-sheen w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-all duration-200 hover:-translate-y-0.5 shadow-lg shadow-cyan-500/20"
              >
                <LogIn className="w-4 h-4" />
                <span>{signingIn ? 'Membuka Google Login...' : 'Masuk dengan Google (Wajib)'}</span>
              </button>

              {visibleAuthError && (
                <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200 space-y-2 leading-relaxed">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{visibleAuthError}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 pl-6">
                    <button
                      type="button"
                      onClick={() => handleCopy(window.location.href, 'Link web')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold text-[11px]"
                    >
                      <Copy className="w-3 h-3" /> Salin Link Web
                    </button>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-400 text-center">
                Butuh bantuan login atau aktivasi? Hubungi WhatsApp Surya:{' '}
                <a
                  href={`https://wa.me/${ADMIN_WHATSAPP_NUMBER}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:underline font-semibold"
                >
                  {ADMIN_WHATSAPP_DISPLAY}
                </a>
              </p>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[280px] bg-slate-950 overflow-hidden">
            <img
              src="/src/assets/images/suryastruct_hero_blueprint_1796912365190.jpg"
              alt="Finite element structural analysis"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-75 scale-105 animate-blueprint-drift"
            />
            <div className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent animate-scan-sweep" />
            {/* Animated Structural Force-Flow SVG Overlay */}
            <svg
              viewBox="0 0 420 220"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-80 animate-float-slow"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="gateWaveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.15" />
                  <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.25" />
                </linearGradient>
              </defs>
              <path
                d="M 24 115 L 110 65 L 210 115 L 310 65 L 396 115"
                fill="none"
                stroke="url(#gateWaveGrad)"
                strokeWidth="2.2"
                className="animate-force-flow"
              />
              <circle cx="110" cy="65" r="3.5" fill="#22d3ee" />
              <circle cx="210" cy="115" r="3.5" fill="#38bdf8" />
              <circle cx="310" cy="65" r="3.5" fill="#22d3ee" />
              <path
                d="M 24 132 Q 115 162 210 132 T 396 132"
                fill="none"
                stroke="#38bdf8"
                strokeOpacity="0.6"
                strokeWidth="1.6"
                className="animate-beam-harmonic"
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#070B14] via-[#070B14]/45 to-transparent flex flex-col justify-end p-6">
              <p className="text-xs font-mono text-cyan-400">DIRECT STIFFNESS &amp; FEM ENGINE</p>
              <p className="text-base font-semibold text-white mt-1">
                FBD · Gaya Normal (N) · Geser (Q) · Momen (M) · Deformasi 3D · Laporan Word &amp; Excel A4
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Step 2: Logged in -> Choose 1-Hour Trial OR Lifetime (or Upgrade modal)
  const latestReq = paymentRequests[0];

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#070B14]/95 backdrop-blur-sm text-slate-100 p-4 sm:p-6 flex items-start sm:items-center justify-center">
      <div className="w-full max-w-5xl rounded-2xl border border-slate-800 bg-[#0C1322] shadow-2xl overflow-hidden my-4">
        {/* Top bar */}
        <div className="px-6 py-4 border-b border-slate-800 bg-[#090E1A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/Logo_Futuristik_Surya_Struct_AI_d366e618.png"
              alt="Logo SURYASTRUCT AI"
              referrerPolicy="no-referrer"
              className="h-10 w-auto max-w-[100px] rounded-lg object-contain bg-black px-1.5 py-0.5 border border-cyan-500/40 shrink-0"
            />
            <div>
              <h2 className="text-base font-bold text-white">
                {isUpgradeModalOnly
                  ? `Upgrade ke Akses Selamanya (Rp ${LIFETIME_PRICE_IDR.toLocaleString('id-ID')})`
                  : isTrialExpired
                    ? 'Masa Trial 1 Jam Berakhir — Aktifkan Akses Selamanya'
                    : 'Pilih Paket Akses SURYASTRUCT AI'}
              </h2>
              <p className="text-xs text-slate-400">
                Login sebagai <span className="text-cyan-400 font-semibold">{user.email}</span>
                {isUpgradeModalOnly && subscription?.plan === 'trial'
                  ? ` · Sisa masa trial: ${trialRemainingLabel}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isUpgradeModalOnly && onCloseUpgradeModal && (
              <button
                type="button"
                onClick={onCloseUpgradeModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-medium hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" /> Tutup
              </button>
            )}
            <button
              type="button"
              onClick={() => signOutUser()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" /> Ganti Akun Google
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {gateError && (
            <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{gateError}</span>
            </div>
          )}

          {submittedHandoff && (() => {
            const waText = buildWhatsAppMessage(
              submittedHandoff.req,
              user.email,
              submittedHandoff.fileName
            );
            const waUrl = buildWhatsAppUrl(waText);
            const shareSupported = canShareReceiptFile(submittedHandoff.file);
            return (
              <div
                ref={handoffRef}
                className="p-4 sm:p-5 rounded-xl border-2 border-emerald-500/70 bg-emerald-500/10 text-xs space-y-3"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <img
                    src={submittedHandoff.previewUrl}
                    alt="Pratinjau bukti transfer BRI"
                    className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg object-cover border border-emerald-500/40 shrink-0 bg-slate-950"
                  />
                  <div className="flex-1 min-w-[200px] space-y-1">
                    <p className="text-sm font-bold text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Konfirmasi Tersimpan — Kirim Foto Bukti ke WhatsApp Surya
                    </p>
                    <p className="text-emerald-100/90 leading-relaxed">
                      Data transfer <strong className="font-mono">Rp {submittedHandoff.req.amount.toLocaleString('id-ID')}</strong> ke Bank {BRI_BANK_NAME}{' '}
                      <span className="font-mono">{BRI_ACCOUNT_NUMBER}</span> a.n. {BRI_ACCOUNT_NAME} telah tercatat. Lanjutkan kirim pesan &amp; foto bukti{' '}
                      <span className="font-mono text-white">{submittedHandoff.fileName}</span> ke WA Surya ({ADMIN_WHATSAPP_DISPLAY}) untuk verifikasi cepat.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {shareSupported && (
                    <button
                      type="button"
                      onClick={() => void handleShareProofToWhatsApp(submittedHandoff.file, waText)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition-colors"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Bagikan Foto Bukti + Pesan ke WhatsApp
                    </button>
                  )}
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg font-bold text-xs transition-colors ${
                      shareSupported
                        ? 'border border-emerald-400/60 bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-100'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    }`}
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Buka WhatsApp Surya (Pesan Otomatis)
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy(waText, 'Pesan konfirmasi WA', 'wa_msg')}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold text-xs"
                  >
                    {copiedKey === 'wa_msg' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Salin Pesan
                  </button>
                </div>

                <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                  Catatan: Karena pembatasan keamanan browser &amp; WhatsApp, file gambar tidak dapat terlampir diam-diam lewat tautan <span className="font-mono">wa.me</span>. Di HP gunakan tombol <strong>Bagikan Foto Bukti</strong>; di laptop/desktop buka chat WA lalu lampirkan foto bukti transfer Anda.
                </p>
              </div>
            );
          })()}

          {latestReq && latestReq.id !== submittedHandoff?.req.id && (
            <div
              className={`p-4 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 ${
                latestReq.status === 'approved'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : latestReq.status === 'rejected'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              }`}
            >
              <div className="space-y-1">
                <p className="font-bold">
                  Status Pembayaran {latestReq.targetDanaNumber === '085242394989' ? 'DANA' : `Bank ${BRI_BANK_NAME}`} Anda:{' '}
                  {latestReq.status === 'pending'
                    ? 'MENUNGGU VERIFIKASI (Otomatis terbuka begitu disetujui)'
                    : latestReq.status === 'approved'
                      ? 'DISETUJUI — SELAMANYA AKTIF'
                      : 'PERLU KONFIRMASI ULANG'}
                </p>
                <p className="opacity-90">
                  Nominal: Rp {latestReq.amount.toLocaleString('id-ID')} · Pengirim: {latestReq.senderName} ({latestReq.senderPhone})
                  {latestReq.adminNote ? ` · Catatan: ${latestReq.adminNote}` : ''}
                </p>
              </div>
              <a
                href={buildWhatsAppUrl(buildWhatsAppMessage(latestReq, user.email))}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Kirim Bukti ke WA Surya
              </a>
            </div>
          )}

          {isTrialExpired && !isUpgradeModalOnly && (
            <div className="p-4 rounded-xl border border-rose-500/50 bg-rose-500/12 text-xs text-rose-100 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-sm text-rose-200">
                  Waktu Trial 1 Jam Telah Habis — Sesi Anda Keluar Otomatis
                </p>
                <p className="leading-relaxed text-rose-100/90">
                  Masa percobaan gratis 1 jam untuk akun Google <span className="font-semibold text-white">{user.email}</span> sudah berakhir sehingga seluruh fitur AI &amp; analisis dikunci otomatis. Silakan selesaikan langganan sekali bayar <strong className="text-emerald-300">Rp {LIFETIME_PRICE_IDR.toLocaleString('id-ID')} selamanya</strong> di bawah ini untuk membuka kembali semua fitur tanpa batas waktu.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Option 1: 1-Hour Free Trial (hidden once expired so user focuses on one-time payment) */}
            {!isUpgradeModalOnly && !isTrialExpired && (
              <div className="lg:col-span-5 p-5 rounded-xl border border-slate-800 bg-[#080D18] flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                      OPSI 1 · COBA GRATIS
                    </span>
                    <Clock className="w-4 h-4 text-cyan-400" />
                  </div>
                  <h3 className="text-xl font-bold text-white">Trial Gratis 1 Jam</h3>
                  <p className="text-2xl font-mono font-bold text-cyan-400">
                    Rp 0 <span className="text-xs font-normal text-slate-400">/ 1 jam penuh (60 menit)</span>
                  </p>
                  <ul className="space-y-2 text-xs text-slate-300 pt-1">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      AI Photo Solver (baca foto soal otomatis)
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      Diagram FBD, N, Q, M &amp; Animasi FEM 3D
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      Ekspor Word (.DOCX) &amp; Excel (.XLSX) A4
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      Keluar otomatis setelah 1 jam &amp; lanjut langganan sekali bayar
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={handleStartTrial}
                  disabled={startingTrial}
                  className="w-full py-3 rounded-xl border border-cyan-500/60 bg-cyan-500/15 hover:bg-cyan-500 hover:text-slate-950 text-cyan-300 font-bold text-sm transition-colors disabled:opacity-60"
                >
                  {startingTrial ? 'Mengaktifkan Trial...' : 'Mulai Trial Gratis 1 Jam Sekarang'}
                </button>
              </div>
            )}

            {/* Option 2: Rp 20.000 Lifetime via Bank BRI 040301126463500 a.n. Suryadi */}
            <div
              className={`${
                isUpgradeModalOnly || isTrialExpired ? 'lg:col-span-12' : 'lg:col-span-7'
              } p-5 rounded-xl border-2 border-emerald-500/60 bg-[#080D18] space-y-4`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    OPSI 2 · AKSES PERMANEN (TRANSFER BANK {BRI_BANK_NAME})
                  </span>
                  <h3 className="text-xl font-bold text-white mt-0.5">
                    Langganan Selamanya — Bayar Sekali
                  </h3>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-mono font-bold text-emerald-400 tabular-nums">
                    Rp {LIFETIME_PRICE_IDR.toLocaleString('id-ID')}
                  </p>
                  <p className="text-[11px] text-slate-400">Aktif permanen selamanya</p>
                </div>
              </div>

              {/* Bank BRI Payment Box */}
              <div className="p-4 rounded-xl border border-slate-800 bg-[#0C1322] space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2 pb-2.5 border-b border-slate-800/80">
                    <p className="text-slate-400">Transfer ke No. Rekening Bank {BRI_BANK_NAME}:</p>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <span className="text-lg sm:text-xl font-mono font-bold tracking-wide text-white break-all">
                        {BRI_ACCOUNT_NUMBER}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(BRI_ACCOUNT_NUMBER, 'No. Rekening BRI', 'bri_no')}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-400 font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'bri_no' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === 'bri_no' ? 'Tersalin' : 'Salin'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-slate-400">Atas Nama:</p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-base font-bold text-white">{BRI_ACCOUNT_NAME}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(BRI_ACCOUNT_NAME, 'Atas Nama', 'bri_name')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-400 inline-flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'bri_name' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === 'bri_name' ? 'Tersalin' : 'Salin'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-slate-400">Nominal Unik Akun Anda:</p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-base sm:text-lg font-mono font-bold text-emerald-400">
                        Rp {totalTransferAmount.toLocaleString('id-ID')}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(String(totalTransferAmount), 'Nominal transfer', 'bri_amt')
                        }
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 inline-flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === 'bri_amt' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === 'bri_amt' ? 'Tersalin' : 'Salin'}
                      </button>
                    </div>
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">
                  Kode unik <span className="font-mono text-emerald-300">+{uniqueCode}</span> memudahkan pencocokan transfer ke akun Google{' '}
                  <span className="text-slate-200">{user.email}</span>. (Transfer tepat Rp {LIFETIME_PRICE_IDR.toLocaleString('id-ID')} juga tetap diterima).
                </p>
              </div>

              {/* Form Konfirmasi Transfer Bank BRI + Wajib Upload Foto Bukti */}
              <form onSubmit={handleSubmitBriPayment} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">Nama Pengirim</span>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="Nama pemilik rekening"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">No. WA / HP Anda</span>
                    <input
                      type="tel"
                      required
                      maxLength={32}
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      placeholder="08xxxxxxxxxx"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">Bank / Ref / Jam (Opsional)</span>
                    <input
                      type="text"
                      maxLength={80}
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="Misal: BRImo 14:25 WIB"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                </div>

                {/* Mandatory Transfer Receipt Photo Upload */}
                <div className="space-y-1.5">
                  <span className="text-slate-300 font-medium block">
                    Foto Bukti Hasil Transaksi <span className="text-rose-400">* (Wajib)</span>
                  </span>
                  <input
                    ref={proofInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleProofChange}
                    className="sr-only"
                    id="bri-receipt-upload"
                  />
                  {proofFile && proofPreviewUrl ? (
                    <div className="p-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={proofPreviewUrl}
                          alt="Foto bukti transfer BRI"
                          className="w-12 h-12 rounded-lg object-cover border border-emerald-500/30 shrink-0 bg-slate-950"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-emerald-200 truncate">{proofFile.name}</p>
                          <p className="text-[11px] text-emerald-100/75">
                            {(proofFile.size / 1024).toFixed(0)} KB · Siap dikirim ke WA Surya
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <label
                          htmlFor="bri-receipt-upload"
                          className="cursor-pointer px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold"
                        >
                          Ganti
                        </label>
                        <button
                          type="button"
                          onClick={handleRemoveProof}
                          aria-label="Hapus foto bukti"
                          className="p-1.5 rounded-lg border border-rose-500/40 text-rose-400 hover:bg-rose-500/15"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label
                      htmlFor="bri-receipt-upload"
                      className="cursor-pointer flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-xl border border-dashed border-slate-600 hover:border-emerald-400 bg-[#0C1322] hover:bg-emerald-500/5 text-slate-300 transition-colors"
                    >
                      <ImagePlus className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        <strong className="text-white">Pilih / Unggah Foto Struk Transfer BRI</strong>{' '}
                        <span className="text-slate-400">(JPG, PNG, WEBP — maks. 10 MB)</span>
                      </span>
                    </label>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-colors"
                >
                  {submittingPayment
                    ? 'Menyimpan Konfirmasi...'
                    : `Konfirmasi Transfer Rp ${totalTransferAmount.toLocaleString('id-ID')} & Kirim ke WA Surya`}
                </button>
              </form>

              {/* Redeem Instant Activation Code */}
              <form
                onSubmit={handleRedeemCode}
                className="pt-3 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs"
              >
                <div className="flex items-center gap-1.5 text-slate-300 font-medium">
                  <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                  <span>Punya Kode Aktivasi Instan?</span>
                </div>
                <input
                  type="text"
                  value={voucherCode}
                  onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                  placeholder="SURYA-XXXXXX"
                  className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-1.5 font-mono uppercase text-white"
                />
                <button
                  type="submit"
                  disabled={redeemingCode || !voucherCode.trim()}
                  className="px-4 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-bold"
                >
                  {redeemingCode ? 'Memeriksa...' : 'Aktifkan Otomatis'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
