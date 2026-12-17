import { useState } from 'react';
import { Send, Sparkles, BookOpen, MessageSquare } from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';

interface TutorChatPanelProps {
  model: StructuralModel;
  result: AnalysisResult;
}

interface TutorAnalogyData {
  analogyTitle: string;
  realWorldExample: string;
  whyReactionsOccur: string;
  whyShearChanges: string;
  whyMomentPeaks: string;
  loadShearMomentRelation: string;
}

export function TutorChatPanel({ model, result }: TutorChatPanelProps) {
  const [plankLoadPos, setPlankLoadPos] = useState(0.5);
  const [plankLoadMag, setPlankLoadMag] = useState(20);

  const [analogy, setAnalogy] = useState<TutorAnalogyData | null>(null);
  const [loadingAnalogy, setLoadingAnalogy] = useState(false);
  const [analogyError, setAnalogyError] = useState<string | null>(null);

  const [messages, setMessages] = useState<
    Array<{ role: 'user' | 'assistant'; text: string }>
  >([
    {
      role: 'assistant',
      text: `Halo! Saya asisten dosen struktur SURYASTRUCT AI. Saya sudah membaca hasil perhitungan "${model.title}". Silakan tanya apa saja — misalnya mengapa reaksi tumpuan A lebih besar, di mana letak momen lentur maksimum, atau arti fisik diagram geser.`,
    },
  ]);
  const [inputMsg, setInputMsg] = useState('');
  const [sending, setSending] = useState(false);

  const buildContextStrings = () => {
    const modelSummary = `${model.title} (${model.structureType}), Material: ${model.materialName}, Simpul: ${model.nodes
      .map((n) => `${n.label}(${n.x},${n.y},${n.support})`)
      .join(', ')}`;
    const solverContext = result.valid
      ? `Reaksi: ${result.reactions
          .map((r) => `${r.label}: Rx=${r.Rx.toFixed(2)} kN, Ry=${r.Ry.toFixed(2)} kN, Mz=${r.Mz.toFixed(2)} kNm`)
          .join('; ')}. Ekstrem: M_max(+)=${result.extrema.maxM.toFixed(2)} kNm, M_min(-)=${result.extrema.minM.toFixed(2)} kNm, Q_max=${result.extrema.maxQ.toFixed(2)} kN, Q_min=${result.extrema.minQ.toFixed(2)} kN, delta_max=${result.extrema.maxDeflectionMM.toFixed(3)} mm, sigma_max=${result.extrema.maxStressMPa.toFixed(2)} MPa.`
      : `Struktur belum valid: ${result.error}`;
    return { modelSummary, solverContext };
  };

  const generateAiAnalogy = async () => {
    setLoadingAnalogy(true);
    setAnalogyError(null);
    try {
      const { modelSummary, solverContext } = buildContextStrings();
      const postAnalogy = async () => {
        const res = await fetch('/api/ai/tutor-analogy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ modelSummary, solverContext }),
        });
        const raw = await res.text();
        return { res, raw };
      };
      let { res, raw } = await postAnalogy();
      if ([429, 503, 504].includes(res.status)) {
        await new Promise((r) => setTimeout(r, 1400));
        ({ res, raw } = await postAnalogy());
      }
      let data: TutorAnalogyData & { error?: string };
      try {
        data = JSON.parse(raw);
      } catch {
        const trimmed = raw.trim();
        throw new Error(
          res.status === 404
            ? 'Layanan AI Tutor (/api/ai/tutor-analogy) tidak ditemukan (404).'
            : trimmed.includes('FUNCTION_INVOCATION_FAILED') || trimmed.includes('FUNCTION_INVOCATION_TIMEOUT')
              ? `Fungsi server AI Tutor gagal dijalankan di hosting (${res.status}). Periksa GEMINI_API_KEY di Environment Variables.`
              : `Respons server tidak valid (${res.status}).`
        );
      }
      if (!res.ok) throw new Error(data.error || 'Gagal membuat analogi AI.');
      setAnalogy(data);
    } catch (err: unknown) {
      setAnalogyError(err instanceof Error ? err.message : 'Gagal terhubung ke AI Tutor.');
    } finally {
      setLoadingAnalogy(false);
    }
  };

  const sendChat = async (question?: string) => {
    const q = (question ?? inputMsg).trim();
    if (!q || sending) return;
    if (!question) setInputMsg('');

    const nextHistory = [...messages, { role: 'user' as const, text: q }];
    setMessages(nextHistory);
    setSending(true);

    try {
      const { modelSummary, solverContext } = buildContextStrings();
      const postChat = async () => {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: q,
            history: nextHistory,
            modelSummary,
            solverContext,
          }),
        });
        const raw = await res.text();
        return { res, raw };
      };
      let { res, raw } = await postChat();
      if ([429, 503, 504].includes(res.status)) {
        await new Promise((r) => setTimeout(r, 1400));
        ({ res, raw } = await postChat());
      }
      let data: { reply?: string; error?: string };
      try {
        data = JSON.parse(raw);
      } catch {
        const trimmed = raw.trim();
        throw new Error(
          res.status === 404
            ? 'Layanan AI Chat (/api/ai/chat) tidak ditemukan (404).'
            : trimmed.includes('FUNCTION_INVOCATION_FAILED') || trimmed.includes('FUNCTION_INVOCATION_TIMEOUT')
              ? `Fungsi server AI Chat gagal dijalankan di hosting (${res.status}). Periksa GEMINI_API_KEY di Environment Variables.`
              : `Respons server tidak valid (${res.status}).`
        );
      }
      if (!res.ok) throw new Error(data.error || 'Chat gagal.');
      setMessages((prev) => [...prev, { role: 'assistant', text: data.reply || '' }]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi AI Tutor.';
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `Catatan: ${msg}` },
      ]);
    } finally {
      setSending(false);
    }
  };

  // Interactive plank analogy math (L = 6m equivalent)
  const plankL = 6;
  const a = plankLoadPos * plankL;
  const b = plankL - a;
  const raPlank = (plankLoadMag * b) / plankL;
  const rbPlank = (plankLoadMag * a) / plankL;
  const mPeakPlank = (plankLoadMag * a * b) / plankL;
  const bendPx = Math.min(28, (mPeakPlank / 45) * 24);

  const quickQuestions = [
    'Mengapa reaksi tumpuan A dan B nilainya seperti itu?',
    'Mengapa momen lentur maksimum terjadi pada titik tersebut?',
    'Apa perbedaan antara gaya normal (N), geser (Q), dan momen (M)?',
    'Bagaimana hubungan antara beban q, diagram Q, dan diagram M?',
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
      {/* Left: Engineering Visual Tutor & Interactive Analogy */}
      <div className="xl:col-span-7 flex flex-col gap-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-cyan-500" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Engineering Visual Tutor
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pahami intuisi fisik gaya, reaksi tumpuan, geser, dan momen lentur melalui analogi visual interaktif.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={generateAiAnalogy}
            disabled={loadingAnalogy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {loadingAnalogy ? 'Menyusun Analogi...' : 'Buat Analogi Khusus Soal Ini'}
          </button>
        </div>

        {/* Interactive Plank Analogy Sandbox */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Simulasi Intuisi Papan Jembatan (L = 6 m)
            </span>
            <span className="font-mono text-cyan-600 dark:text-cyan-400">
              RA = {raPlank.toFixed(1)} kN · RB = {rbPlank.toFixed(1)} kN · M_puncak = {mPeakPlank.toFixed(1)} kNm
            </span>
          </div>

          <svg viewBox="0 0 600 175" className="w-full h-44">
            {/* Supports */}
            <polygon points="60,110 46,135 74,135" className="fill-slate-400 dark:fill-slate-600" />
            <circle cx={540} cy={122} r={12} className="fill-slate-400 dark:fill-slate-600" />
            <line x1={30} y1={136} x2={570} y2={136} className="stroke-slate-400 dark:stroke-slate-700" strokeWidth={2} />

            {/* Curved bending plank path */}
            <path
              d={`M 60 105 Q ${60 + plankLoadPos * 480} ${105 + bendPx * 1.9} 540 105`}
              fill="none"
              stroke="#06B6D4"
              strokeWidth={10}
              strokeLinecap="round"
            />

            {/* Moving Load Weight Block */}
            <g transform={`translate(${60 + plankLoadPos * 480}, ${42 + bendPx * 0.8})`}>
              <rect x={-22} y={0} width={44} height={26} rx={4} fill="#EF4444" />
              <text x={0} y={17} textAnchor="middle" fontSize={11} fontWeight={700} fill="#FFFFFF" className="font-mono">
                {plankLoadMag} kN
              </text>
              <line x1={0} y1={28} x2={0} y2={52} stroke="#EF4444" strokeWidth={2.5} />
              <polygon points="0,56 -5,47 5,47" fill="#EF4444" />
            </g>

            {/* Reaction arrows proportional to RA and RB */}
            <line
              x1={60}
              y1={142 + Math.max(12, raPlank * 0.9)}
              x2={60}
              y2={140}
              stroke="#10B981"
              strokeWidth={3}
            />
            <text x={60} y={168} textAnchor="middle" fontSize={11} className="fill-emerald-500 font-mono font-semibold">
              RA={raPlank.toFixed(1)} kN
            </text>

            <line
              x1={540}
              y1={142 + Math.max(12, rbPlank * 0.9)}
              x2={540}
              y2={140}
              stroke="#10B981"
              strokeWidth={3}
            />
            <text x={540} y={168} textAnchor="middle" fontSize={11} className="fill-emerald-500 font-mono font-semibold">
              RB={rbPlank.toFixed(1)} kN
            </text>
          </svg>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <div className="flex justify-between">
                <span>Posisi Beban di Papan</span>
                <span className="font-mono">{(plankLoadPos * 6).toFixed(2)} m dari A</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.95}
                step={0.05}
                value={plankLoadPos}
                onChange={(e) => setPlankLoadPos(Number(e.target.value))}
                className="w-full accent-cyan-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between">
                <span>Besar Beban (P)</span>
                <span className="font-mono">{plankLoadMag} kN</span>
              </div>
              <input
                type="range"
                min={5}
                max={50}
                step={5}
                value={plankLoadMag}
                onChange={(e) => setPlankLoadMag(Number(e.target.value))}
                className="w-full accent-rose-500"
              />
            </label>
          </div>
        </div>

        {/* Visual Lab Reference Image */}
        <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950">
          <img
            src="/src/assets/images/tutor_beam_analogy_1796912366328.jpg"
            alt="Ilustrasi pengujian balok baja di laboratorium teknik sipil"
            referrerPolicy="no-referrer"
            className="w-full h-44 object-cover"
          />
        </div>

        {analogyError && (
          <p className="text-xs text-rose-500">{analogyError}</p>
        )}

        {/* Conceptual Explanations (Dynamic from AI or grounded mechanics default) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              {analogy ? analogy.analogyTitle : 'Mengapa Timbul Reaksi Tumpuan?'}
            </h4>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {analogy
                ? analogy.whyReactionsOccur
                : 'Tumpuan melawan kecenderungan struktur untuk jatuh atau bergeser. Semakin dekat beban ke salah satu tumpuan, semakin besar bagian gaya yang harus dipikul tumpuan tersebut agar ΣM = 0.'}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Mengapa Momen Lentur Puncak di Q = 0?
            </h4>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {analogy
                ? analogy.whyMomentPeaks
                : 'Secara kalkulus, laju perubahan momen adalah gaya geser (dM/dx = Q). Titik di mana gaya geser berbalik tanda (Q = 0) adalah lokasi kelengkungan dan tegangan lentur paling besar.'}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Perubahan Gaya Geser (Q)
            </h4>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {analogy
                ? analogy.whyShearChanges
                : 'Beban terpusat menyebabkan loncatan vertikal mendadak pada diagram Q, sedangkan beban merata q menurunkan nilai Q secara linier sepanjang bentang.'}
            </p>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D18]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Hubungan Beban → Geser → Momen
            </h4>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {analogy
                ? analogy.loadShearMomentRelation
                : 'Luas di bawah kurva beban menghasilkan perubahan gaya geser (ΔQ = -∫q dx), dan luas di bawah kurva geser menghasilkan perubahan momen lentur (ΔM = ∫Q dx).'}
            </p>
          </div>
        </div>
      </div>

      {/* Right: Context-Aware AI Engineering Chat */}
      <div className="xl:col-span-5 flex flex-col p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] h-[680px]">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <MessageSquare className="w-5 h-5 text-cyan-500" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Engineering Chat
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tanya jawab interaktif berbasis hasil solver soal aktif
            </p>
          </div>
        </div>

        {/* Chat Messages */}
        <div className="flex-1 overflow-y-auto py-4 space-y-3 pr-1">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))}
          {sending && (
            <div className="text-xs text-slate-500 font-mono">
              SURYASTRUCT AI sedang menganalisis pertanyaan...
            </div>
          )}
        </div>

        {/* Quick Questions */}
        <div className="flex flex-wrap gap-1.5 py-2 border-t border-slate-200 dark:border-slate-800">
          {quickQuestions.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => sendChat(q)}
              className="px-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-cyan-500 hover:text-cyan-500 transition-colors text-left"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendChat();
          }}
          className="flex items-center gap-2 pt-2"
        >
          <input
            type="text"
            value={inputMsg}
            onChange={(e) => setInputMsg(e.target.value)}
            placeholder="Tulis pertanyaan teknik sipil Anda..."
            aria-label="Pertanyaan untuk AI Engineering Chat"
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
          <button
            type="submit"
            disabled={sending || !inputMsg.trim()}
            aria-label="Kirim pesan"
            className="p-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
