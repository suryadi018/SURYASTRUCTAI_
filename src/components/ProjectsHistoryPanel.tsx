import { FolderOpen, Trash2, Plus, FileText, Clock } from 'lucide-react';
import type { SavedProjectRecord, SavedReportRecord } from '../lib/firebase';

interface ProjectsHistoryPanelProps {
  projects: SavedProjectRecord[];
  reports: SavedReportRecord[];
  activeProjectId: string;
  onSaveCurrent: () => void;
  onOpenProject: (proj: SavedProjectRecord) => void;
  onDeleteProject: (id: string) => void;
  onNewProject: () => void;
}

export function ProjectsHistoryPanel({
  projects,
  reports,
  activeProjectId,
  onSaveCurrent,
  onOpenProject,
  onDeleteProject,
  onNewProject,
}: ProjectsHistoryPanelProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            My Projects & Riwayat Analisis
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Simpan model struktur, lanjutkan perhitungan kapan saja, atau unduh kembali laporan tugas Anda.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onNewProject}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Proyek Baru
          </button>
          <button
            type="button"
            onClick={onSaveCurrent}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors"
          >
            Simpan Proyek Aktif
          </button>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
          <FolderOpen className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Belum ada proyek tersimpan.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Klik &quot;Simpan Proyek Aktif&quot; untuk menyimpan soal dan hasil analisis saat ini.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {projects.map((p) => (
            <div
              key={p.id}
              className={`p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                p.id === activeProjectId
                  ? 'border-cyan-500 bg-cyan-500/5'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322]'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {p.title}
                  </h3>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(p.id)}
                    aria-label={`Hapus proyek ${p.title}`}
                    className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                  <span>{p.course}</span>
                  <span>·</span>
                  <span>{p.structureType}</span>
                  <span>·</span>
                  <span className="font-mono">{p.status}</span>
                </div>
                {p.summary && (
                  <p className="text-xs font-mono text-cyan-600 dark:text-cyan-400 pt-1">
                    M_max: {p.summary.maxM.toFixed(1)} kNm · δ_max: {p.summary.maxDeflectionMM.toFixed(2)} mm
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {new Date(p.updatedAt).toLocaleDateString('id-ID')}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenProject(p)}
                  className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium hover:bg-slate-700 transition-colors"
                >
                  Buka Proyek
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Report History */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A] flex items-center gap-2">
          <FileText className="w-4 h-4 text-cyan-500" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Riwayat Laporan Word & PDF
          </h3>
        </div>
        {reports.length === 0 ? (
          <p className="p-4 text-xs text-slate-500">
            Belum ada laporan yang diunduh pada sesi ini. Buat laporan di menu Report Generator.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {reports.map((r) => (
              <div key={r.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">{r.assignmentTitle}</p>
                  <p className="text-slate-500">
                    {r.studentName} ({r.nim}) · {r.course}
                  </p>
                </div>
                <span className="font-mono text-cyan-600 dark:text-cyan-400 uppercase">
                  .{r.format} · {new Date(r.createdAt).toLocaleString('id-ID')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
