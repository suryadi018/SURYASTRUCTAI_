import { Sun, Moon, ExternalLink, ShieldAlert } from 'lucide-react';

interface SettingsAboutPanelProps {
  isDark: boolean;
  onToggleTheme: () => void;
  forceUnit: 'kN' | 'N';
  lengthUnit: 'm' | 'mm';
  onUnitsChange: (force: 'kN' | 'N', length: 'm' | 'mm') => void;
}

export function SettingsAboutPanel({
  isDark,
  onToggleTheme,
  forceUnit,
  lengthUnit,
  onUnitsChange,
}: SettingsAboutPanelProps) {
  return (
    <div className="space-y-6 max-w-4xl">
      {/* Application Preferences */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Pengaturan Tampilan & Satuan Default
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Tema Antarmuka</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pilih mode gelap teknik (Dark Navy) atau mode terang kertas akademik.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-600" />}
            {isDark ? 'Aktif: Dark Mode' : 'Aktif: Light Mode'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-2">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Satuan Diagram Utama</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mengatur satuan tampilan diagram FBD, N, Q, dan M secara real-time.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={forceUnit}
              aria-label="Satuan gaya default"
              onChange={(e) => onUnitsChange(e.target.value as 'kN' | 'N', lengthUnit)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-1.5 text-xs font-mono"
            >
              <option value="kN">kN</option>
              <option value="N">N</option>
            </select>
            <select
              value={lengthUnit}
              aria-label="Satuan panjang default"
              onChange={(e) => onUnitsChange(forceUnit, e.target.value as 'm' | 'mm')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-1.5 text-xs font-mono"
            >
              <option value="m">m</option>
              <option value="mm">mm</option>
            </select>
          </div>
        </div>
      </div>

      {/* Founder & Creator Attribution (SURYA) */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
              FOUNDER &amp; CREATOR
            </p>
            <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">SURYA</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
              &quot;SuryaStruct AI is developed to make civil engineering education more accessible through artificial intelligence, structural analysis, and interactive visualization.&quot;
            </p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#080D18] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Learn Engineering Smarter with Surya.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Explore more civil engineering knowledge, structural analysis, and educational content.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href="https://www.tiktok.com/@suryaacivilengginer"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold hover:bg-slate-700 transition-colors"
            >
              Follow on TikTok (@suryaacivilengginer)
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href="https://www.instagram.com/ssuryadii__/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 transition-colors"
            >
              Follow on Instagram (@ssuryadii__)
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href="https://wa.me/6285823404991"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 transition-colors"
            >
              WhatsApp Report (0858-2340-4991)
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Academic Disclaimer */}
      <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-400">
        <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-slate-800 dark:text-slate-200">Batasan Akademik:</strong> SURYASTRUCT AI merupakan platform pembelajaran analisis struktur dan mekanika teknik. Untuk desain konstruksi bangunan nyata, seluruh perhitungan tetap wajib diperiksa dan disahkan oleh insinyur struktur profesional berlisensi (SKA/STRA).
        </p>
      </div>
    </div>
  );
}
