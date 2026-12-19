import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Camera,
  Calculator,
  Activity,
  Box,
  GraduationCap,
  FolderKanban,
  FileText,
  History,
  Settings,
  Sun,
  Moon,
  LogIn,
  LogOut,
  Menu,
  X,
  Upload,
  Play,
  Save,
  ExternalLink,
  Scissors,
  CheckCircle2,
  MessageCircle,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { SAMPLE_MODELS } from './engine/presets';
import { solveStructure } from './engine/solver';
import type { StructuralModel, StudentIdentity } from './engine/types';
import {
  auth,
  completeGoogleRedirectSignIn,
  deleteUserProject,
  formatGoogleAuthError,
  formatTrialRemaining,
  isUserAdmin,
  listUserProjects,
  listUserReports,
  onAuthStateChanged,
  recordUserReport,
  saveUserProject,
  signInWithGoogle,
  signOutUser,
  subscribeUserSubscription,
  syncUserProfileOnLogin,
  testConnection,
  toScopedProjectId,
  upsertUserProfile,
  type SavedProjectRecord,
  type SavedReportRecord,
  type User,
  type UserSubscriptionRecord,
} from './lib/firebase';
import { PhotoSolverPanel } from './components/PhotoSolverPanel';
import type { DiagramMode } from './components/SvgDiagramCanvas';
import { AnalysisLabDiagrams } from './components/AnalysisLabDiagrams';
import { ProblemAnswersPanel } from './components/ProblemAnswersPanel';
import { SolutionStepsPanel } from './components/SolutionStepsPanel';
import { SectionCutPanel } from './components/SectionCutPanel';
import { FemLabPanel } from './components/FemLabPanel';
import { TutorChatPanel } from './components/TutorChatPanel';
import { CalculatorPanel } from './components/CalculatorPanel';
import { ReportGeneratorPanel } from './components/ReportGeneratorPanel';
import { ProjectsHistoryPanel } from './components/ProjectsHistoryPanel';
import { SettingsAboutPanel } from './components/SettingsAboutPanel';
import { AccessGateModal } from './components/AccessGateModal';
import { AdminBillingPanel } from './components/AdminBillingPanel';

type NavSection =
  | 'dashboard'
  | 'photo_solver'
  | 'calculator'
  | 'analysis_lab'
  | 'fem_viewer'
  | 'tutor'
  | 'projects'
  | 'report'
  | 'history'
  | 'wa_report'
  | 'admin_billing'
  | 'settings';

type AnalysisSubTab = 'diagrams' | 'answers' | 'steps' | 'section_cut';

const LOCAL_PROJECTS_KEY = 'suryastruct_projects_v1';
const LOCAL_REPORTS_KEY = 'suryastruct_reports_v1';
const LOCAL_IDENTITY_KEY = 'suryastruct_identity_v1';

const DEFAULT_IDENTITY: StudentIdentity = {
  studentName: '',
  nim: '',
  assignmentTitle: 'Laporan Analisis Struktur',
  course: 'Mekanika Teknik & Analisis Struktur',
  lecturer: '',
  department: 'Teknik Sipil',
  faculty: 'Fakultas Teknik',
  university: '',
  academicYear: '2026/2027',
  submissionDate: new Date().toISOString().slice(0, 10),
};

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950 text-slate-100">
          <div className="max-w-md p-6 rounded-xl border border-rose-500/40 bg-slate-900 space-y-3">
            <h1 className="text-lg font-bold text-rose-400">Terjadi Kesalahan Aplikasi</h1>
            <p className="text-sm text-slate-300">{this.state.message}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-semibold"
              >
                Lanjutkan Sesi
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold"
              >
                Muat Ulang Halaman
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [analysisTab, setAnalysisTab] = useState<AnalysisSubTab>('diagrams');
  const [diagramMode, setDiagramMode] = useState<DiagramMode>('ALL');
  const [plotFocus, setPlotFocus] = useState<{
    taskId: string;
    members: string[];
    nodes: string[];
    annotation: string;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [model, setModel] = useState<StructuralModel>(SAMPLE_MODELS[0]);
  const [activeProjectId, setActiveProjectId] = useState<string>(SAMPLE_MODELS[0].id);

  const [forceUnit, setForceUnit] = useState<'kN' | 'N'>('kN');
  const [lengthUnit, setLengthUnit] = useState<'m' | 'mm'>('m');

  const [identity, setIdentity] = useState<StudentIdentity>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_IDENTITY_KEY);
      return saved ? { ...DEFAULT_IDENTITY, ...JSON.parse(saved) } : DEFAULT_IDENTITY;
    } catch {
      return DEFAULT_IDENTITY;
    }
  });

  const [projects, setProjects] = useState<SavedProjectRecord[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_PROJECTS_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    const now = new Date().toISOString();
    return SAMPLE_MODELS.slice(0, 3).map((m) => {
      const r = solveStructure(m);
      return {
        id: m.id,
        ownerId: 'local',
        title: m.title,
        course: m.course,
        structureType: m.structureType,
        problemText: m.problemText,
        model: m,
        summary: r.summary,
        status: 'solved',
        createdAt: now,
        updatedAt: now,
      };
    });
  });

  const [reports, setReports] = useState<SavedReportRecord[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_REPORTS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<UserSubscriptionRecord | null>(null);
  const [subscriptionLoading, setSubscriptionLoading] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const wasTrialActiveRef = React.useRef(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [waCategory, setWaCategory] = useState<string>('Kendala Teknis / Bug');
  const [waNote, setWaNote] = useState<string>('');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3200);
  };

  // Sync dark class on html element
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  // Support ?autostart=1 skipping directly to AI Photo Solver workspace if needed
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      setActiveNav('photo_solver');
    }
  }, []);

  // Firebase Auth, Cloud Profile & Cross-Device History Bootstrap
  useEffect(() => {
    let mounted = true;
    let redirectDone = false;
    let latestAuthResolved = false;
    let pendingUser: User | null = null;

    void testConnection();

    const applyAuthUser = async (u: User | null) => {
      if (!mounted) return;
      setUser(u);
      setAuthReady(true);
      if (u) {
        setAuthRedirectError(null);
        setSubscriptionLoading(true);
        // Ensure auth ID token is ready before initial Firestore operations on mobile/slow networks
        await u.getIdToken().catch(() => {});
        try {
          const remoteId = await syncUserProfileOnLogin(u);
          if (remoteId && mounted) {
            setIdentity((prev) => {
              const merged = {
                ...prev,
                ...Object.fromEntries(
                  Object.entries(remoteId).filter(([, v]) => Boolean(v && String(v).trim()))
                ),
              };
              try {
                localStorage.setItem(LOCAL_IDENTITY_KEY, JSON.stringify(merged));
              } catch {
                // ignore
              }
              return merged;
            });
          }
        } catch (err) {
          console.error('Sync profile warning:', err);
        }
        try {
          const [remoteProjs, remoteReports] = await Promise.all([
            listUserProjects(u.uid),
            listUserReports(u.uid),
          ]);
          if (!mounted) return;
          setProjects(remoteProjs);
          setReports(remoteReports);
          try {
            localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(remoteProjs));
            localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(remoteReports));
          } catch {
            // ignore
          }
        } catch (err) {
          console.error('Sync projects/reports warning:', err);
        }
      } else {
        setSubscription(null);
        setSubscriptionLoading(false);
        setShowUpgradeModal(false);
        setProjects([]);
        setReports([]);
      }
    };

    const redirectTimeout = window.setTimeout(() => {
      if (!redirectDone) {
        redirectDone = true;
        if (latestAuthResolved) {
          void applyAuthUser(pendingUser);
        }
      }
    }, 3500);

    void completeGoogleRedirectSignIn()
      .catch((err) => {
        if (!mounted) return;
        const msg = formatGoogleAuthError(err);
        setAuthRedirectError(msg);
        showToast(msg);
      })
      .finally(() => {
        window.clearTimeout(redirectTimeout);
        if (!redirectDone) {
          redirectDone = true;
          if (latestAuthResolved) {
            void applyAuthUser(pendingUser);
          }
        }
      });

    const unsub = onAuthStateChanged(auth, (u) => {
      latestAuthResolved = true;
      pendingUser = u;
      if (redirectDone || u !== null) {
        redirectDone = true;
        void applyAuthUser(u);
      }
    });

    return () => {
      mounted = false;
      window.clearTimeout(redirectTimeout);
      unsub();
    };
  }, []);

  // Live Subscription Listener (automatically unlocks the instant Admin approves BRI payment)
  useEffect(() => {
    if (!authReady || !user) return;
    setSubscriptionLoading(true);
    const safetyTimeoutId = window.setTimeout(() => {
      setSubscriptionLoading(false);
    }, 4500);
    const unsubSub = subscribeUserSubscription(
      user.uid,
      (sub) => {
        window.clearTimeout(safetyTimeoutId);
        setSubscription(sub);
        setSubscriptionLoading(false);
        if (sub?.plan === 'lifetime') {
          setShowUpgradeModal(false);
        }
      },
      (err) => {
        window.clearTimeout(safetyTimeoutId);
        console.error('Subscription listener error:', err);
        setSubscriptionLoading(false);
      }
    );
    return () => {
      window.clearTimeout(safetyTimeoutId);
      unsubSub();
    };
  }, [authReady, user]);

  // Live 1-hour trial ticker & wake-from-sleep expiry enforcement
  useEffect(() => {
    if (subscription?.plan !== 'trial' || !subscription.trialExpiresAtMs) return;
    const syncNow = () => setNowMs(Date.now());
    syncNow();
    const intervalId = window.setInterval(syncNow, 1000);
    const remainingMs = subscription.trialExpiresAtMs - Date.now();
    const expiryTimeoutId =
      remainingMs > 0
        ? window.setTimeout(syncNow, Math.min(remainingMs + 50, 2_147_483_647))
        : null;
    window.addEventListener('focus', syncNow);
    document.addEventListener('visibilitychange', syncNow);
    return () => {
      window.clearInterval(intervalId);
      if (expiryTimeoutId !== null) window.clearTimeout(expiryTimeoutId);
      window.removeEventListener('focus', syncNow);
      document.removeEventListener('visibilitychange', syncNow);
    };
  }, [subscription?.plan, subscription?.trialExpiresAtMs]);

  // Deterministic live computational solver
  const result = useMemo(() => solveStructure(model), [model]);

  const handleSaveIdentity = async (next: StudentIdentity) => {
    setIdentity(next);
    try {
      localStorage.setItem(LOCAL_IDENTITY_KEY, JSON.stringify(next));
    } catch {
      // ignore quota
    }
    if (user) {
      try {
        await upsertUserProfile(user, next);
      } catch (err) {
        console.error(err);
      }
    }
    showToast('Identitas mahasiswa tersimpan.');
  };

  const persistProjectToCloud = async (
    targetModel: StructuralModel,
    rawProjId: string,
    showFeedback: boolean
  ): Promise<string> => {
    const solved = solveStructure(targetModel);
    const now = new Date().toISOString();
    const scopedId = user ? toScopedProjectId(user.uid, rawProjId) : rawProjId;
    const record: SavedProjectRecord = {
      id: scopedId,
      ownerId: user?.uid || 'local',
      title: targetModel.title,
      course: targetModel.course || 'Analisis Struktur',
      structureType: targetModel.structureType,
      problemText: targetModel.problemText,
      model: targetModel,
      summary: solved.summary,
      status: solved.valid ? 'solved' : 'draft',
      createdAt: now,
      updatedAt: now,
    };

    setProjects((prev) => {
      const nextList = [record, ...prev.filter((p) => p.id !== record.id)];
      try {
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(nextList));
      } catch {
        // ignore
      }
      return nextList;
    });
    setActiveProjectId(record.id);

    if (user) {
      try {
        const saved = await saveUserProject(user.uid, record);
        if (showFeedback) {
          showToast(`Proyek "${targetModel.title}" tersimpan ke akun Google Anda.`);
        }
        return saved.id;
      } catch (err) {
        console.error('Auto-sync project warning:', err);
      }
    }
    if (showFeedback) {
      showToast(`Proyek "${targetModel.title}" berhasil disimpan.`);
    }
    return record.id;
  };

  const handleSaveCurrentProject = async () => {
    await persistProjectToCloud(model, activeProjectId || `proj_${Date.now()}`, true);
  };

  const handleDeleteProject = async (id: string) => {
    const nextList = projects.filter((p) => p.id !== id);
    setProjects(nextList);
    try {
      localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(nextList));
    } catch {
      // ignore
    }
    if (user) {
      try {
        await deleteUserProject(id);
      } catch (err) {
        console.error(err);
      }
    }
    showToast('Proyek dihapus.');
  };

  const handleOpenProject = (proj: SavedProjectRecord) => {
    setModel(proj.model);
    setActiveProjectId(proj.id);
    setActiveNav('analysis_lab');
    setAnalysisTab('diagrams');
  };

  const handleReportRecorded = async (format: 'docx' | 'pdf' | 'xlsx') => {
    if (format === 'xlsx') {
      showToast('File Excel (.XLSX) rumus link & plot A4 berhasil dibuat.');
      return;
    }
    const ensuredProjectId = await persistProjectToCloud(
      model,
      activeProjectId || model.id || `proj_${Date.now()}`,
      false
    );
    const rec: SavedReportRecord = {
      id: `rep_${Date.now()}`,
      ownerId: user?.uid || 'local',
      projectId: ensuredProjectId,
      assignmentTitle: identity.assignmentTitle || model.title,
      studentName: identity.studentName || 'Mahasiswa Teknik Sipil',
      nim: identity.nim || '-',
      course: identity.course || model.course,
      university: identity.university || '-',
      format,
      createdAt: new Date().toISOString(),
    };
    const next = [rec, ...reports];
    setReports(next);
    try {
      localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (user) {
      try {
        await recordUserReport(user.uid, rec);
      } catch (err) {
        console.error(err);
      }
    }
    showToast(`Laporan .${format.toUpperCase()} & riwayatnya tersimpan di akun Google.`);
  };

  const adminMode = isUserAdmin(user);
  const isTrialActive =
    subscription?.plan === 'trial' &&
    Boolean(subscription.trialExpiresAtMs && nowMs < subscription.trialExpiresAtMs);
  const isTrialExpired =
    subscription?.plan === 'trial' &&
    Boolean(subscription.trialExpiresAtMs && nowMs >= subscription.trialExpiresAtMs);
  const trialRemainingMs = subscription?.trialExpiresAtMs
    ? Math.max(0, subscription.trialExpiresAtMs - nowMs)
    : 0;
  const trialRemainingLabel =
    subscription?.plan === 'trial'
      ? formatTrialRemaining(subscription.trialExpiresAtMs, nowMs)
      : '00m 00d';
  const isLifetimeActive = adminMode || subscription?.plan === 'lifetime';
  const hasWorkspaceAccess = Boolean(user && (isLifetimeActive || isTrialActive));

  useEffect(() => {
    if (isTrialActive && !isLifetimeActive) {
      wasTrialActiveRef.current = true;
    } else if (isTrialExpired && !isLifetimeActive && wasTrialActiveRef.current) {
      wasTrialActiveRef.current = false;
      setMobileMenuOpen(false);
      setShowUpgradeModal(false);
      setActiveNav('dashboard');
      showToast('Masa trial 1 jam telah habis. Anda keluar otomatis — silakan bayar langganan sekali bayar Rp 20.000.');
    } else if (!user || isLifetimeActive) {
      wasTrialActiveRef.current = false;
    }
  }, [user, isTrialActive, isTrialExpired, isLifetimeActive]);

  const navItems: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'photo_solver', label: 'AI Photo Solver', icon: Camera },
    { id: 'calculator', label: 'Structural Calculator', icon: Calculator },
    { id: 'analysis_lab', label: 'Analysis Lab', icon: Activity },
    { id: 'fem_viewer', label: 'FEM Viewer', icon: Box },
    { id: 'tutor', label: 'Engineering Tutor', icon: GraduationCap },
    { id: 'projects', label: 'My Projects', icon: FolderKanban },
    { id: 'report', label: 'Report Generator', icon: FileText },
    { id: 'history', label: 'History', icon: History },
    { id: 'wa_report', label: 'Report / WA Surya', icon: MessageCircle },
    ...(adminMode ? [{ id: 'admin_billing' as NavSection, label: 'Admin BRI', icon: ShieldCheck }] : []),
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const activeNavLabel = navItems.find((n) => n.id === activeNav)?.label || 'Dashboard';

  if (!authReady || !hasWorkspaceAccess) {
    return (
      <AppErrorBoundary>
        <AccessGateModal
          user={user}
          authReady={authReady}
          subscription={subscription}
          subscriptionLoading={subscriptionLoading}
          isAdmin={adminMode}
          isTrialExpired={isTrialExpired}
          trialRemainingLabel={trialRemainingLabel}
          externalAuthError={authRedirectError}
          onClearExternalAuthError={() => setAuthRedirectError(null)}
          onToast={showToast}
        />
        {toastMsg && (
          <div className="fixed bottom-5 right-5 z-[60] px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 text-xs font-semibold shadow-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {toastMsg}
          </div>
        )}
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      {showUpgradeModal && (
        <AccessGateModal
          user={user}
          authReady={authReady}
          subscription={subscription}
          subscriptionLoading={subscriptionLoading}
          isAdmin={adminMode}
          isTrialExpired={isTrialExpired}
          trialRemainingLabel={trialRemainingLabel}
          isUpgradeModalOnly
          onCloseUpgradeModal={() => setShowUpgradeModal(false)}
          onToast={showToast}
        />
      )}
      <div className="min-h-screen flex bg-slate-50 dark:bg-[#070B14] text-slate-900 dark:text-slate-100 relative overflow-x-clip">
        {/* Ambient Moving CAD Blueprint Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden z-0 no-print"
        >
          <div className="cad-ambient-grid absolute -inset-12 opacity-60 dark:opacity-100" />
          <div className="animate-aurora absolute -top-40 right-[-10%] w-[520px] h-[520px] rounded-full bg-cyan-500/8 dark:bg-cyan-500/10 blur-3xl" />
          <div className="animate-aurora absolute bottom-[-140px] left-[15%] w-[460px] h-[460px] rounded-full bg-blue-600/8 dark:bg-blue-600/10 blur-3xl" />
        </div>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 z-20 border-r border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#090E1A]/95 backdrop-blur-md">
          <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <img
              src="/assets/aistudio/Logo_Futuristik_Surya_Struct_AI_d366e618.png"
              alt="Logo SURYASTRUCT AI"
              referrerPolicy="no-referrer"
              className="h-11 w-auto max-w-[115px] rounded-lg object-contain bg-black px-1.5 py-0.5 border border-cyan-500/35 shrink-0 transition-transform duration-300 hover:scale-105"
            />
            <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              SURYASTRUCT AI
            </span>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Menu Utama">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-r from-cyan-500/20 to-blue-500/10 text-cyan-600 dark:text-cyan-400 font-semibold border-l-2 border-cyan-400 translate-x-0.5'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 hover:translate-x-0.5'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact Auth & Plan Footer in Sidebar */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            {user ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-900">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{user.displayName || user.email}</p>
                    <p
                      className={`text-[11px] font-medium truncate ${
                        isLifetimeActive
                          ? 'text-emerald-500'
                          : trialRemainingMs <= 5 * 60 * 1000
                            ? 'text-amber-400 font-mono'
                            : 'text-cyan-500 font-mono'
                      }`}
                    >
                      {adminMode
                        ? 'Admin · Akses Selamanya'
                        : isLifetimeActive
                          ? 'Selamanya Aktif · Cloud Sync'
                          : `Trial: Sisa ${trialRemainingLabel}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => signOutUser()}
                    aria-label="Keluar akun Google"
                    className="p-1.5 rounded-md hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
                {!isLifetimeActive && (
                  <button
                    type="button"
                    onClick={() => setShowUpgradeModal(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Aktifkan Selamanya (Rp 15rb)
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() =>
                  signInWithGoogle().catch((err) => showToast(formatGoogleAuthError(err)))
                }
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 text-cyan-500" />
                Masuk dengan Google
              </button>
            )}
          </div>
        </aside>

        {/* Mobile Sidebar Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-950/70"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-[#090E1A] h-full flex flex-col border-r border-slate-200 dark:border-slate-800 z-10">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/assets/aistudio/Logo_Futuristik_Surya_Struct_AI_d366e618.png"
                    alt="Logo SURYASTRUCT AI"
                    referrerPolicy="no-referrer"
                    className="h-9 w-auto max-w-[92px] rounded-md object-contain bg-black px-1 py-0.5 border border-cyan-500/35 shrink-0"
                  />
                  <span className="font-display font-bold text-sm truncate">SURYASTRUCT AI</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup Menu"
                  className="p-1.5 rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto p-3 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        activeNav === item.id
                          ? 'bg-cyan-500/15 text-cyan-500 font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              {user && (
                <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-900">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{user.displayName || user.email}</p>
                      <p
                        className={`text-[11px] font-medium truncate ${
                          isLifetimeActive
                            ? 'text-emerald-500'
                            : trialRemainingMs <= 5 * 60 * 1000
                              ? 'text-amber-400 font-mono'
                              : 'text-cyan-500 font-mono'
                        }`}
                      >
                        {adminMode
                          ? 'Admin · Akses Selamanya'
                          : isLifetimeActive
                            ? 'Selamanya Aktif'
                            : `Trial: Sisa ${trialRemainingLabel}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => signOutUser()}
                      aria-label="Keluar akun Google"
                      className="p-1.5 rounded-md hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {!isLifetimeActive && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setShowUpgradeModal(true);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Aktifkan Selamanya (Rp 15rb)
                    </button>
                  )}
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Main Content Column */}
        <div className="relative z-10 flex-1 lg:pl-64 flex flex-col min-w-0">
          {/* Top Bar with Prominent Social Media & Report Shortcut */}
          <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#070B14]/90 backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Buka Menu Navigasi"
                  className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeNavLabel} · <span className="text-slate-500 font-normal">{model.title}</span>
                  </h1>
                </div>
              </div>

              {/* Prominent Social Media Links (Moved to Top Header, Larger & Clearer) + Quick Actions */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                <a
                  href="https://www.tiktok.com/@suryaacivilengginer"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold hover:border-cyan-500 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap"
                >
                  <span>TikTok @suryaacivilengginer</span>
                  <ExternalLink className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                </a>
                <a
                  href="https://www.instagram.com/ssuryadii__/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs sm:text-sm font-semibold hover:bg-blue-500/20 transition-colors whitespace-nowrap"
                >
                  <span>Instagram @ssuryadii__</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => setActiveNav('wa_report')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-semibold hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>WA 0858-2340-4991</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveCurrentProject}
                  className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5 text-cyan-500" />
                  Simpan
                </button>
                <button
                  type="button"
                  onClick={() => setIsDark((d) => !d)}
                  aria-label="Ganti Tema Terang atau Gelap"
                  className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                >
                  <span key={isDark ? 'theme-sun' : 'theme-moon'} className="inline-flex">
                    {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-600" />}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveNav('report')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Laporan Word/Excel
                </button>
              </div>
            </div>
          </header>

          {/* Toast Feedback */}
          {toastMsg && (
            <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 text-xs font-semibold shadow-lg flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              {toastMsg}
            </div>
          )}

          {/* Main Workspace Viewport */}
          <main key={activeNav} className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-6 animate-panel-enter">
            {/* 1. DASHBOARD */}
            {activeNav === 'dashboard' && (() => {
              const now = new Date();
              const dayOfYear = Math.floor(
                (now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86_400_000
              );
              const dailyPreset = SAMPLE_MODELS[dayOfYear % SAMPLE_MODELS.length];
              const dailyDateLabel = now.toLocaleDateString('id-ID', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              });

              return (
              <div className="space-y-6">
                {/* Hero Banner Split */}
                <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95 overflow-hidden shadow-lg shadow-cyan-950/10">
                  <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
                    <div className="space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                        SURYASTRUCT AI · Structural Engineering Laboratory
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
                        Welcome to SuryaStruct AI
                      </h2>
                      <p className="text-sm sm:text-base font-medium text-blue-600 dark:text-cyan-300">
                        Understand Structures. Visualize Forces. Master Engineering.
                      </p>
                      <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                        An intelligent structural engineering platform that transforms complex engineering problems into understandable calculations, interactive simulations, and professional academic reports.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveNav('photo_solver')}
                        className="btn-sheen inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold transition-all duration-200 hover:-translate-y-0.5 shadow-md shadow-cyan-500/20 whitespace-nowrap shrink-0"
                      >
                        <Upload className="w-4 h-4" /> Upload Your Problem
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveNav('photo_solver')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-cyan-500/50 transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap shrink-0"
                      >
                        <Camera className="w-4 h-4" /> Take a Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNav('analysis_lab');
                          setAnalysisTab('diagrams');
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-cyan-500/50 transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4 text-cyan-500" /> Start New Analysis
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-5 relative min-h-[250px] bg-slate-950 overflow-hidden">
                    <img
                      src="/src/assets/images/suryastruct_hero_blueprint_1796912365190.jpg"
                      alt="Isometric finite element analysis steel truss bridge"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-center scale-[1.09] lg:absolute lg:inset-0 animate-blueprint-drift opacity-85"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0C1322]/85 via-transparent to-[#0C1322]/35 hidden dark:block" />
                    <div className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent animate-scan-sweep" />
                    <svg
                      viewBox="0 0 420 240"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 w-full h-full animate-float-slow"
                    >
                      <polyline
                        points="35,175 110,95 195,175 280,95 365,175"
                        fill="none"
                        stroke="#22d3ee"
                        strokeWidth="2"
                        strokeOpacity="0.72"
                        className="animate-force-flow"
                      />
                      <line
                        x1="35"
                        y1="175"
                        x2="365"
                        y2="175"
                        stroke="#38bdf8"
                        strokeWidth="1.6"
                        strokeOpacity="0.6"
                        className="animate-force-flow"
                      />
                      <circle cx="110" cy="95" r="3.5" fill="#22d3ee" />
                      <circle cx="280" cy="95" r="3.5" fill="#38bdf8" />
                      <path
                        d="M 40 198 Q 205 228 370 198"
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="2"
                        strokeOpacity="0.75"
                        className="animate-beam-harmonic"
                      />
                    </svg>
                  </div>
                </div>

                {/* Daily Structural Case Spotlight */}
                <div className="interactive-card p-4 sm:p-5 rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-500/10 via-white to-blue-500/10 dark:from-cyan-500/10 dark:via-[#0C1322] dark:to-blue-500/10 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                      Studi Kasus Harian · {dailyDateLabel}
                    </p>
                    <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                      {dailyPreset.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {dailyPreset.course} · {dailyPreset.nodes.length} Simpul · {dailyPreset.members.length} Elemen
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setModel(dailyPreset);
                      setActiveProjectId(dailyPreset.id);
                      setActiveNav('analysis_lab');
                      setAnalysisTab('diagrams');
                    }}
                    className="btn-sheen inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 text-xs sm:text-sm font-bold transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Analisis Kasus Hari Ini
                  </button>
                </div>

                {/* Active Model Solver Telemetry Row */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="interactive-card animate-panel-enter stagger-1 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Klasifikasi Struktur</p>
                    <p className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {result.determinacy.classification}
                    </p>
                    <p className="text-xs font-mono text-cyan-600 dark:text-cyan-400 mt-1">
                      {result.equilibriumCheck.balanced ? 'ΣF=0 & ΣM=0 Valid' : 'Perlu Periksa'}
                    </p>
                  </div>
                  <div className="interactive-card animate-panel-enter stagger-2 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Momen Ekstrem |M|</p>
                    <p className="text-2xl font-mono font-bold text-rose-600 dark:text-rose-400 mt-1">
                      {Math.max(Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM)).toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-400">kNm</span>
                    </p>
                    <p className="text-xs font-mono text-slate-500 mt-1">
                      Q_max: {Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)).toFixed(2)} kN
                    </p>
                  </div>
                  <div className="interactive-card animate-panel-enter stagger-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Lendutan Maksimum</p>
                    <p className="text-2xl font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                      {result.extrema.maxDeflectionMM.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-400">mm</span>
                    </p>
                    <p className="text-xs font-mono text-slate-500 mt-1">
                      {result.femElements.length} Elemen FEM
                    </p>
                  </div>
                  <div className="interactive-card animate-panel-enter stagger-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Tegangan Maksimum</p>
                    <p className="text-2xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1">
                      {result.extrema.maxStressMPa.toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-400">MPa</span>
                    </p>
                    <p className="text-xs font-mono text-slate-500 mt-1">
                      {result.femNodes.length} Simpul FEM
                    </p>
                  </div>
                </div>

                {/* Quick Tools + Sample Cases */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                  <div className="xl:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C1322]/95 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Quick Tools &amp; Studi Kasus Teknik Sipil
                      </h3>
                      <span className="text-xs text-slate-500">Klik untuk muat &amp; hitung langsung</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {SAMPLE_MODELS.map((preset, idx) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setModel(preset);
                            setActiveProjectId(preset.id);
                            setActiveNav('analysis_lab');
                            setAnalysisTab('diagrams');
                          }}
                          className={`interactive-card p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-left bg-slate-50/70 dark:bg-[#080D18] ${
                            SAMPLE_MODELS.length % 2 === 1 && idx === SAMPLE_MODELS.length - 1
                              ? 'sm:col-span-2'
                              : ''
                          }`}
                        >
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {preset.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {preset.course} · {preset.nodes.length} Simpul · {preset.members.length} Elemen
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Recent Projects & Reports */}
                  <div className="xl:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Recent Projects &amp; Reports
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveNav('projects')}
                        className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        Lihat Semua
                      </button>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {projects.slice(0, 4).map((p) => (
                        <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {p.title}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {p.course} · {p.structureType}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenProject(p)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                          >
                            Buka
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNav('analysis_lab');
                          setAnalysisTab('section_cut');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs font-medium hover:text-cyan-500"
                      >
                        <Scissors className="w-3.5 h-3.5" /> Interactive Section Cut
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveNav('fem_viewer')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs font-medium hover:text-cyan-500"
                      >
                        <Box className="w-3.5 h-3.5" /> 3D FEM Lab
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveNav('report')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs font-medium hover:text-cyan-500"
                      >
                        <FileText className="w-3.5 h-3.5" /> Word Generator
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              );
            })()}

            {/* 2. AI PHOTO SOLVER */}
            {activeNav === 'photo_solver' && (
              <PhotoSolverPanel
                model={model}
                onModelChange={(next) => {
                  setModel(next);
                  const newId = `proj_${Date.now()}`;
                  setActiveProjectId(newId);
                  void persistProjectToCloud(next, newId, false);
                }}
                onSolve={() => {
                  setActiveNav('analysis_lab');
                  setAnalysisTab('diagrams');
                  void persistProjectToCloud(
                    model,
                    activeProjectId || `proj_${Date.now()}`,
                    false
                  );
                }}
              />
            )}

            {/* 3. STRUCTURAL CALCULATOR */}
            {activeNav === 'calculator' && (
              <CalculatorPanel
                model={model}
                result={result}
                onApplyAndSolve={(next) => {
                  setModel(next);
                  const projId = next.id || activeProjectId || `proj_${Date.now()}`;
                  setActiveProjectId(projId);
                  void persistProjectToCloud(next, projId, false);
                }}
              />
            )}

            {/* 4. ANALYSIS LAB (FBD/N/Q/M + Jawaban Soal + 17-Step LaTeX + Interactive Section Cut) */}
            {activeNav === 'analysis_lab' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={() => setAnalysisTab('diagrams')}
                      className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        analysisTab === 'diagrams'
                          ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Diagram FBD, N, Q, M
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnalysisTab('answers')}
                      className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        analysisTab === 'answers'
                          ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Jawaban Soal
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnalysisTab('steps')}
                      className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        analysisTab === 'steps'
                          ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Langkah Penyelesaian (17 Tahap)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnalysisTab('section_cut')}
                      className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        analysisTab === 'section_cut'
                          ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Interactive Section Cut
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveNav('photo_solver')}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Edit Model
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveNav('report')}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                    >
                      Ekspor ke Word (.DOCX)
                    </button>
                  </div>
                </div>

                {analysisTab === 'diagrams' && (
                  <div className="space-y-6">
                    <div id="analysis-lab-plot-anchor">
                      <AnalysisLabDiagrams
                        model={model}
                        result={result}
                        mode={diagramMode}
                        onModeChange={setDiagramMode}
                        forceUnit={forceUnit}
                        lengthUnit={lengthUnit}
                        isDark={isDark}
                        highlightMemberLabels={plotFocus?.members}
                        highlightNodeLabels={plotFocus?.nodes}
                        focusAnnotation={plotFocus?.annotation}
                        onClearFocus={() => setPlotFocus(null)}
                      />
                    </div>
                    <ProblemAnswersPanel
                      model={model}
                      result={result}
                      activeTaskId={plotFocus?.taskId}
                      onFocusOnPlot={(payload) => {
                        setDiagramMode(payload.mode);
                        setPlotFocus({
                          taskId: payload.taskId,
                          members: payload.members,
                          nodes: payload.nodes,
                          annotation: payload.annotation,
                        });
                        document
                          .getElementById('analysis-lab-plot-anchor')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      onSaveTaskAnswers={(answers) => {
                        const updated = { ...model, taskAnswers: answers };
                        setModel(updated);
                        void persistProjectToCloud(
                          updated,
                          activeProjectId || updated.id || `proj_${Date.now()}`,
                          false
                        );
                      }}
                    />
                    <SolutionStepsPanel model={model} result={result} identity={identity} />
                  </div>
                )}

                {analysisTab === 'answers' && (
                  <ProblemAnswersPanel
                    model={model}
                    result={result}
                    activeTaskId={plotFocus?.taskId}
                    onFocusOnPlot={(payload) => {
                      setDiagramMode(payload.mode);
                      setPlotFocus({
                        taskId: payload.taskId,
                        members: payload.members,
                        nodes: payload.nodes,
                        annotation: payload.annotation,
                      });
                      setAnalysisTab('diagrams');
                    }}
                    onSaveTaskAnswers={(answers) => {
                      const updated = { ...model, taskAnswers: answers };
                      setModel(updated);
                      void persistProjectToCloud(
                        updated,
                        activeProjectId || updated.id || `proj_${Date.now()}`,
                        false
                      );
                    }}
                  />
                )}

                {analysisTab === 'steps' && (
                  <SolutionStepsPanel model={model} result={result} identity={identity} />
                )}

                {analysisTab === 'section_cut' && (
                  <SectionCutPanel model={model} result={result} />
                )}
              </div>
            )}

            {/* 5. FEM VIEWER & STRUCTURAL ANIMATION */}
            {activeNav === 'fem_viewer' && (
              <FemLabPanel
                model={model}
                result={result}
                onMeshRefinementChange={(meshRefinement) =>
                  setModel({ ...model, meshRefinement })
                }
                isDark={isDark}
              />
            )}

            {/* 6. ENGINEERING VISUAL TUTOR & AI CHAT */}
            {activeNav === 'tutor' && <TutorChatPanel model={model} result={result} />}

            {/* 7 & 9. MY PROJECTS & HISTORY */}
            {(activeNav === 'projects' || activeNav === 'history') && (
              <ProjectsHistoryPanel
                projects={projects}
                reports={reports}
                activeProjectId={activeProjectId}
                onSaveCurrent={handleSaveCurrentProject}
                onOpenProject={handleOpenProject}
                onDeleteProject={handleDeleteProject}
                onNewProject={() => {
                  const blank: StructuralModel = {
                    ...SAMPLE_MODELS[0],
                    id: `proj_${Date.now()}`,
                    title: 'Proyek Struktur Baru',
                  };
                  setModel(blank);
                  setActiveProjectId(blank.id);
                  setActiveNav('photo_solver');
                }}
              />
            )}

            {/* 8. SURYA REPORT GENERATOR (.DOCX) */}
            {activeNav === 'report' && (
              <ReportGeneratorPanel
                identity={identity}
                onIdentityChange={setIdentity}
                onSaveIdentity={handleSaveIdentity}
                model={model}
                result={result}
                onReportRecorded={handleReportRecorded}
              />
            )}

            {/* 9B. WHATSAPP REPORT & KONTAK SURYA MENU */}
            {activeNav === 'wa_report' && (
              <div className="max-w-3xl space-y-6">
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        MENU REPORT &amp; BANTUAN LANGSUNG
                      </p>
                      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                        Laporkan Kendala atau Konsultasi via WhatsApp Surya
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                        Nomor WhatsApp Resmi: <span className="font-mono font-bold text-slate-900 dark:text-white">0858-2340-4991</span> (+62 858-2340-4991)
                      </p>
                    </div>
                    <a
                      href="https://wa.me/6285823404991"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors shrink-0"
                    >
                      <MessageCircle className="w-4 h-4" />
                      Chat Langsung WA
                    </a>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <label className="space-y-1.5">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">Kategori Laporan / Pesan</span>
                      <select
                        value={waCategory}
                        onChange={(e) => setWaCategory(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-sm"
                      >
                        <option value="Kendala Teknis / Bug">Kendala Teknis / Bug</option>
                        <option value="Verifikasi Soal & Perhitungan">Verifikasi Soal &amp; Perhitungan</option>
                        <option value="Laporan Word / Excel A4">Laporan Word / Excel A4</option>
                        <option value="Saran Fitur Baru">Saran Fitur Baru</option>
                      </select>
                    </label>
                    <div className="space-y-1.5">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">Konteks Model Saat Ini</span>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14] px-3 py-2 text-xs text-slate-600 dark:text-slate-400 truncate">
                        {model.title} ({model.structureType})
                      </div>
                    </div>
                  </div>

                  <label className="block space-y-1.5 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Detail Pesan / Laporan Anda</span>
                    <textarea
                      rows={4}
                      value={waNote}
                      onChange={(e) => setWaNote(e.target.value)}
                      placeholder="Tuliskan kendala aplikasi, tangkapan masalah soal, atau masukan fitur..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#070B14] px-3 py-2.5 text-sm"
                    />
                  </label>

                  <a
                    href={`https://wa.me/6285823404991?text=${encodeURIComponent(
                      `Halo Surya (SURYASTRUCT AI),\nKategori: ${waCategory}\nModel: ${model.title}\nPesan: ${waNote || 'Saya ingin melaporkan / menanyakan tentang hasil analisis struktur.'}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    Kirim Laporan via WhatsApp (0858-2340-4991)
                  </a>
                </div>
              </div>
            )}

            {/* 9C. ADMIN BRI VERIFICATION PANEL */}
            {activeNav === 'admin_billing' && adminMode && user && (
              <AdminBillingPanel adminUser={user} onToast={showToast} />
            )}

            {/* 10. SETTINGS & CREATOR ATTRIBUTION */}
            {activeNav === 'settings' && (
              <SettingsAboutPanel
                isDark={isDark}
                onToggleTheme={() => setIsDark((d) => !d)}
                forceUnit={forceUnit}
                lengthUnit={lengthUnit}
                onUnitsChange={(f, l) => {
                  setForceUnit(f);
                  setLengthUnit(l);
                }}
              />
            )}
          </main>

          {/* Clean Footer without social links (social links placed prominently in top header) */}
          <footer className="border-t border-slate-200 dark:border-slate-800 px-6 py-3.5 bg-white dark:bg-[#090E1A]">
            <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-200">SURYASTRUCT AI</span>
                {' · '}
                <span>Understand Structures. Visualize Forces. Master Engineering.</span>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Learn Engineering Smarter with Surya
              </span>
            </div>
          </footer>
        </div>
      </div>
    </AppErrorBoundary>
  );
}
