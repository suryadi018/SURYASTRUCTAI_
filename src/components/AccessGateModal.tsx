import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  KeyRound,
  LogIn,
  LogOut,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  DANA_NUMBER,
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
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentRequests, setPaymentRequests] = useState<DanaPaymentRequestRecord[]>([]);

  const [voucherCode, setVoucherCode] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [slowLoading, setSlowLoading] = useState(false);
  const restrictedBrowser = detectRestrictedInAppBrowser();

  const uniqueCode = user ? computeUniqueCode(user.uid) : 0;
  const totalTransferAmount = LIFETIME_PRICE_IDR + uniqueCode;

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
    }
  }, [user]);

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

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onToast(`${label} (${value}) disalin.`);
    } catch {
      onToast(`Salin manual: ${value}`);
    }
  };

  const handleSubmitDana = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (senderName.trim().length < 2 || senderPhone.trim().length < 6) {
      setGateError('Isi Nama Pengirim DANA dan Nomor HP DANA Anda dengan benar.');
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
      setPaymentRequests((prev) => [created, ...prev]);
      setReferenceNo('');
      onToast('Konfirmasi transfer DANA terkirim! Akun otomatis terbuka setelah diverifikasi.');
    } catch (err) {
      setGateError(
        formatFirestoreUserMessage(err, 'Gagal mengirim konfirmasi transfer DANA.')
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
                    <strong className="text-white">Akses Selamanya Rp 15.000</strong> (sekali bayar via DANA{' '}
                    <span className="font-mono text-emerald-300">{DANA_NUMBER}</span>).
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
                  href="https://wa.me/6285823404991"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:underline font-semibold"
                >
                  0858-2340-4991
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

  // Step 2: Logged in -> Choose 5-Day Trial OR Rp 15.000 Lifetime (or Upgrade modal)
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
                  ? 'Upgrade ke Akses Selamanya (Rp 15.000)'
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

          {latestReq && (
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
                  Status Pembayaran DANA Anda:{' '}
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
                href={`https://wa.me/6285823404991?text=${encodeURIComponent(
                  `Halo Admin Surya, saya sudah bayar langganan SURYASTRUCT AI ke DANA ${DANA_NUMBER}.\nEmail Google: ${user.email}\nNominal Unik: Rp ${latestReq.amount.toLocaleString('id-ID')}\nPengirim: ${latestReq.senderName} (${latestReq.senderPhone})\nRef: ${latestReq.referenceNo || '-'}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Konfirmasi Cepat via WA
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
                  Masa percobaan gratis 1 jam untuk akun Google <span className="font-semibold text-white">{user.email}</span> sudah berakhir sehingga seluruh fitur AI &amp; analisis dikunci otomatis. Silakan selesaikan langganan sekali bayar <strong className="text-emerald-300">Rp 15.000 selamanya</strong> di bawah ini untuk membuka kembali semua fitur tanpa batas waktu.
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

            {/* Option 2: Rp 15.000 Lifetime via DANA 085242394989 */}
            <div
              className={`${
                isUpgradeModalOnly || isTrialExpired ? 'lg:col-span-12' : 'lg:col-span-7'
              } p-5 rounded-xl border-2 border-emerald-500/60 bg-[#080D18] space-y-4`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    OPSI 2 · AKSES PERMANEN (BEST VALUE)
                  </span>
                  <h3 className="text-xl font-bold text-white mt-0.5">
                    Langganan Selamanya — Bayar Sekali
                  </h3>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-mono font-bold text-emerald-400">Rp 15.000</p>
                  <p className="text-[11px] text-slate-400">Aktif permanen selamanya</p>
                </div>
              </div>

              {/* DANA Payment Box */}
              <div className="p-4 rounded-xl border border-slate-800 bg-[#0C1322] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-slate-400">Transfer ke Nomor DANA:</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-lg font-mono font-bold text-white">{DANA_NUMBER}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(DANA_NUMBER, 'Nomor DANA')}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-400 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> Salin
                    </button>
                  </div>
                </div>
                <div>
                  <p className="text-slate-400">Nominal Unik Akun Anda:</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-lg font-mono font-bold text-emerald-400">
                      Rp {totalTransferAmount.toLocaleString('id-ID')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(String(totalTransferAmount), 'Nominal transfer')}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> Salin
                    </button>
                  </div>
                </div>
                <p className="sm:col-span-2 text-[11px] text-slate-400">
                  Kode unik <span className="font-mono text-emerald-300">+{uniqueCode}</span> memudahkan pencocokan otomatis transfer ke akun Google{' '}
                  <span className="text-slate-200">{user.email}</span>. (Transfer tepat Rp 15.000 juga tetap diterima).
                </p>
              </div>

              {/* Form Konfirmasi DANA */}
              <form onSubmit={handleSubmitDana} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">Nama Pengirim DANA</span>
                    <input
                      type="text"
                      required
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="Nama di akun DANA"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">No. HP / DANA Anda</span>
                    <input
                      type="text"
                      required
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      placeholder="08xxxxxxxxxx"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-medium">ID Transaksi / Jam (Opsional)</span>
                    <input
                      type="text"
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="Contoh: 14:25 WIB"
                      className="w-full rounded-lg border border-slate-700 bg-[#0C1322] px-3 py-2 text-white"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-colors"
                >
                  {submittingPayment
                    ? 'Mengirim Konfirmasi...'
                    : `Saya Sudah Transfer Rp ${totalTransferAmount.toLocaleString('id-ID')} ke DANA ${DANA_NUMBER}`}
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
