import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  BRI_ACCOUNT_NAME,
  BRI_ACCOUNT_NUMBER,
  BRI_BANK_NAME,
  LIFETIME_PRICE_IDR,
  adminApprovePaymentRequest,
  adminCreateActivationCode,
  adminListActivationCodes,
  adminListPaymentRequests,
  adminListSubscriptions,
  adminRejectPaymentRequest,
  formatTrialRemaining,
  type ActivationCodeRecord,
  type DanaPaymentRequestRecord,
  type User,
  type UserSubscriptionRecord,
} from '../lib/firebase';

interface AdminBillingPanelProps {
  adminUser: User;
  onToast: (msg: string) => void;
}

export function AdminBillingPanel({ adminUser, onToast }: AdminBillingPanelProps) {
  const [requests, setRequests] = useState<DanaPaymentRequestRecord[]>([]);
  const [codes, setCodes] = useState<ActivationCodeRecord[]>([]);
  const [subs, setSubs] = useState<UserSubscriptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState('Lunas BRI 20K');

  const refreshAll = async () => {
    setLoading(true);
    try {
      const [reqs, cList, sList] = await Promise.all([
        adminListPaymentRequests(),
        adminListActivationCodes(),
        adminListSubscriptions(),
      ]);
      setRequests(reqs);
      setCodes(cList);
      setSubs(sList);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat data admin BRI.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshAll();
  }, []);

  const handleApprove = async (req: DanaPaymentRequestRecord) => {
    setBusyId(req.id);
    try {
      await adminApprovePaymentRequest(adminUser, req);
      onToast(`Akun ${req.email} berhasil diaktifkan SELAMANYA!`);
      await refreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyetujui pembayaran.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (req: DanaPaymentRequestRecord) => {
    setBusyId(req.id);
    try {
      await adminRejectPaymentRequest(req.id);
      onToast(`Permintaan ${req.email} ditandai perlu konfirmasi ulang.`);
      await refreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menolak permintaan.');
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateCode = async () => {
    setBusyId('new-code');
    try {
      const created = await adminCreateActivationCode(adminUser, codeNote);
      setCodes((prev) => [created, ...prev]);
      onToast(`Kode aktivasi ${created.code} berhasil dibuat.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat kode aktivasi.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const lifetimeCount = subs.filter((s) => s.plan === 'lifetime').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-500">
            PANEL ADMIN {BRI_BANK_NAME} · {BRI_ACCOUNT_NUMBER} a.n. {BRI_ACCOUNT_NAME}
          </p>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Verifikasi Pembayaran Rp {LIFETIME_PRICE_IDR.toLocaleString('id-ID')} &amp; Kode Aktivasi Selamanya
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang Data
        </button>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <p className="text-xs text-slate-500">Menunggu Verifikasi BRI</p>
          <p className="text-2xl font-mono font-bold text-amber-500 mt-1">{pendingCount}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <p className="text-xs text-slate-500">Pengguna Selamanya (Lunas)</p>
          <p className="text-2xl font-mono font-bold text-emerald-500 mt-1">{lifetimeCount}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
          <p className="text-xs text-slate-500">Total Akun Terdaftar (Trial + Lunas)</p>
          <p className="text-2xl font-mono font-bold text-cyan-500 mt-1">{subs.length}</p>
        </div>
      </div>

      {/* Payment Requests */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <h3 className="text-sm font-semibold">Konfirmasi Transfer Bank BRI ({requests.length})</h3>
        </div>
        {requests.length === 0 ? (
          <p className="p-5 text-xs text-slate-500">Belum ada konfirmasi transfer Bank BRI yang masuk.</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {requests.map((r) => (
              <div
                key={r.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{r.email}</span>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                        r.status === 'approved'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : r.status === 'rejected'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Nominal: <strong className="font-mono text-emerald-500 tabular-nums">Rp {r.amount.toLocaleString('id-ID')}</strong>
                    {r.amount < LIFETIME_PRICE_IDR ? ' (Tarif Lama)' : ''} · Pengirim: <strong>{r.senderName}</strong> ({r.senderPhone}) · Ref: {r.referenceNo || '-'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Tujuan: {r.targetDanaNumber === '085242394989' ? 'DANA (Lama) 085242394989' : `${BRI_BANK_NAME} ${r.targetDanaNumber}`} · {new Date(r.createdAt).toLocaleString('id-ID')}
                  </p>
                </div>

                {r.status !== 'approved' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleApprove(r)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Setujui &amp; Aktifkan Selamanya
                    </button>
                    {r.status === 'pending' && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleReject(r)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 font-semibold disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Tolak
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Activation Voucher Codes */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-semibold">Buat Kode Aktivasi Otomatis (1x Pakai)</h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <input
              type="text"
              value={codeNote}
              onChange={(e) => setCodeNote(e.target.value)}
              placeholder="Catatan voucher"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-1.5"
            />
            <button
              type="button"
              disabled={busyId === 'new-code'}
              onClick={() => void handleGenerateCode()}
              className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold"
            >
              Buat Kode Baru
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {codes.slice(0, 12).map((c) => (
            <div
              key={c.code}
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18] flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="font-mono font-bold text-slate-900 dark:text-white">{c.code}</p>
                <p className="text-[11px] text-slate-500 truncate">
                  {c.used ? `Dipakai: ${c.redeemedEmail || c.redeemedBy}` : c.note || 'Tersedia'}
                </p>
              </div>
              {!c.used && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(c.code);
                    onToast(`Kode ${c.code} disalin.`);
                  }}
                  className="p-1.5 rounded bg-slate-200 dark:bg-slate-800 text-cyan-500 shrink-0"
                  aria-label={`Salin ${c.code}`}
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Subscriptions list */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] flex items-center gap-2">
          <Users className="w-4 h-4 text-cyan-500" />
          <h3 className="text-sm font-semibold">Daftar Akun Google &amp; Paket Akses ({subs.length})</h3>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
          {subs.map((s) => (
            <div key={s.uid} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-800 dark:text-slate-200">{s.email}</span>
              <span
                className={`font-mono font-bold uppercase ${
                  s.plan === 'lifetime' ? 'text-emerald-500' : 'text-cyan-500'
                }`}
              >
                {s.plan === 'lifetime'
                  ? 'SELAMANYA'
                  : s.trialExpiresAtMs && s.trialExpiresAtMs > Date.now()
                    ? `TRIAL (${formatTrialRemaining(s.trialExpiresAtMs, Date.now())} sisa)`
                    : 'TRIAL HABIS'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
