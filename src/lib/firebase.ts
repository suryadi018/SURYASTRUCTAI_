import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { StructuralModel, AnalysisSummary, StudentIdentity } from '../engine/types';

export const ADMIN_EMAIL = 'storyysuryaaaa12@gmail.com';
export const BRI_BANK_NAME = 'BRI';
export const BRI_ACCOUNT_NUMBER = '040301126463500';
export const BRI_ACCOUNT_NAME = 'Suryadi';
export const ADMIN_WHATSAPP_NUMBER = '6285823404991';
export const ADMIN_WHATSAPP_DISPLAY = '0858-2340-4991';
export const LIFETIME_PRICE_IDR = 15000;
export const TRIAL_DURATION_MINUTES = 60;
export const TRIAL_DURATION_MS = TRIAL_DURATION_MINUTES * 60 * 1000;

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const REDIRECT_PENDING_KEY = 'suryastruct_google_redirect_pending';

// Configure persistent auth once at startup so click-triggered signInWithPopup
// executes synchronously within the browser's user-activation window.
if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase Firestore client appears offline.');
      return false;
    }
    return true;
  }
}

export function isUserAdmin(user: User | null | undefined): boolean {
  return Boolean(
    user?.email && user.email.toLowerCase() === ADMIN_EMAIL && (user.emailVerified ?? true)
  );
}

export function detectRestrictedInAppBrowser(): string | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) return 'TikTok';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/\bLine\//i.test(ua)) return 'LINE';
  return null;
}

export function formatFirestoreUserMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  let parsedError = raw;
  try {
    const start = raw.indexOf('{');
    if (start !== -1) {
      const obj = JSON.parse(raw.slice(start)) as { error?: string; operationType?: string };
      if (obj?.error) parsedError = obj.error;
    }
  } catch {
    // keep raw
  }
  const lower = parsedError.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return 'Akses ditolak oleh aturan keamanan atau status akun sudah berubah. Coba muat ulang halaman atau hubungi Admin Surya.';
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
    return 'Koneksi ke server database sedang terganggu/offline. Periksa internet Anda lalu coba lagi.';
  }
  return parsedError || fallback;
}

export function formatGoogleAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'domain-ini';
  const webViewApp = detectRestrictedInAppBrowser();

  if (code === 'auth/redirect-state-lost') {
    return 'Sesi Login Google tidak terbaca setelah kembali ke halaman ini karena browser memblokir cookie lintas situs. Ketuk "Masuk dengan Google" lagi (izinkan jendela pop-up), atau buka web di Google Chrome / Safari mode normal.';
  }
  if (
    webViewApp &&
    (code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/popup-blocked' ||
      code === 'auth/internal-error' ||
      msg.toLowerCase().includes('disallowed_useragent'))
  ) {
    return `Browser bawaan ${webViewApp} membatasi Login Google. Ketuk tombol "Salin Link Web" di bawah lalu buka langsung di Google Chrome atau Safari.`;
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain "${host}" belum diizinkan di Firebase Authentication. Buka Firebase Console → Authentication → Settings → Authorized domains, lalu tambahkan "${host}".`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Jendela pop-up login Google diblokir oleh browser. Izinkan pop-up untuk situs ini atau buka di Chrome/Safari lalu klik "Masuk dengan Google" lagi.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Jendela login Google ditutup sebelum proses selesai. Klik "Masuk dengan Google" lalu pilih akun Google Anda.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Login Google belum diaktifkan di Firebase Console (Authentication → Sign-in method → Google).';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Email Google ini sudah terdaftar dengan metode masuk berbeda. Gunakan akun Google yang sesuai.';
  }
  if (code === 'auth/user-disabled') {
    return 'Akun Google ini dinonaktifkan oleh administrator.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Terlalu banyak percobaan login dalam waktu singkat. Tunggu 1 menit lalu coba lagi.';
  }
  if (code === 'auth/web-storage-unsupported') {
    return 'Browser ini memblokir penyimpanan/cookie yang dibutuhkan Login Google. Aktifkan cookie atau buka di Chrome/Safari mode normal (bukan Incognito).';
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return 'Lingkungan browser ini tidak mendukung pop-up Login Google. Buka link situs di Google Chrome atau Safari mode normal.';
  }
  if (code === 'auth/network-request-failed' || code === 'auth/internal-error') {
    return 'Koneksi ke server Google Login terputus atau diblokir ekstensi/AdBlock. Periksa internet Anda atau buka di Chrome/Safari lalu coba lagi.';
  }
  return `Gagal login Google${code ? ` (${code})` : ''}: ${msg}`;
}

let googleSignInInFlight: Promise<unknown> | null = null;

export function signInWithGoogle(): Promise<unknown> {
  if (googleSignInInFlight) {
    return googleSignInInFlight;
  }
  // Call signInWithPopup SYNCHRONOUSLY before any await so Safari/Chrome preserve user gesture activation!
  const popupPromise = signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
  const run = popupPromise
    .catch(async (err) => {
      const code = (err as { code?: string })?.code || '';
      const isTopWindow = typeof window !== 'undefined' && window.self === window.top;
      const isAiStudioPreviewHost =
        typeof window !== 'undefined' && /\.run\.app$/i.test(window.location.hostname);
      let alreadyTriedRedirect = false;
      try {
        alreadyTriedRedirect = sessionStorage.getItem('suryastruct_redirect_attempted') === '1';
      } catch {
        // ignore storage errors
      }
      // Try redirect at most once per tab if popup was blocked; never loop silently back into redirect!
      if (code === 'auth/popup-blocked' && isTopWindow && !isAiStudioPreviewHost && !alreadyTriedRedirect) {
        try {
          sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
          sessionStorage.setItem('suryastruct_redirect_attempted', '1');
        } catch {
          // ignore
        }
        await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
        return null;
      }
      throw err;
    })
    .finally(() => {
      googleSignInInFlight = null;
    });
  googleSignInInFlight = run;
  return run;
}

export async function completeGoogleRedirectSignIn(): Promise<void> {
  let pendingRedirect = false;
  try {
    pendingRedirect = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    // ignore
  }
  try {
    const result = await getRedirectResult(auth, browserPopupRedirectResolver);
    if (pendingRedirect) {
      try {
        sessionStorage.removeItem(REDIRECT_PENDING_KEY);
      } catch {
        // ignore
      }
      if (!result && !auth.currentUser) {
        const lostErr = new Error('Cross-origin redirect state lost') as Error & { code?: string };
        lostErr.code = 'auth/redirect-state-lost';
        throw lostErr;
      }
    }
  } catch (err) {
    try {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    } catch {
      // ignore
    }
    const code = (err as { code?: string })?.code || '';
    if (code && code !== 'auth/null-user') {
      throw err;
    }
  }
}

export const signOutUser = () => signOut(auth);
export { onAuthStateChanged, type User };

export interface SavedProjectRecord {
  id: string;
  ownerId: string;
  title: string;
  course: string;
  structureType: StructuralModel['structureType'];
  problemText: string;
  model: StructuralModel;
  summary?: AnalysisSummary;
  status: 'draft' | 'solved' | 'reported';
  createdAt: string;
  updatedAt: string;
}

export interface SavedReportRecord {
  id: string;
  ownerId: string;
  projectId: string;
  assignmentTitle: string;
  studentName: string;
  nim: string;
  course: string;
  university: string;
  format: 'docx' | 'pdf';
  createdAt: string;
}

export interface UserSubscriptionRecord {
  uid: string;
  email: string;
  plan: 'trial' | 'lifetime';
  trialStartedAtMs?: number;
  trialExpiresAtMs?: number;
  trialMinutes?: number;
  trialDays?: number;
  lifetimeActivatedAt?: string;
  danaNumberPaid?: string;
  activationCode?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export function formatTrialRemaining(expiresAtMs: number | undefined, nowMs: number): string {
  if (!expiresAtMs) return '00:00';
  const remainingSec = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (hours > 0) {
    return `${hours}j ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}d`;
  }
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}d`;
}

export interface DanaPaymentRequestRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  targetDanaNumber: string;
  amount: number;
  uniqueCode: number;
  senderName: string;
  senderPhone: string;
  referenceNo?: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivationCodeRecord {
  code: string;
  used: boolean;
  createdBy: string;
  redeemedBy?: string;
  redeemedEmail?: string;
  note?: string;
  createdAt: string;
  redeemedAt?: string;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120) || 'item_1';
}

export function toScopedProjectId(uid: string, rawProjectId: string): string {
  const clean = sanitizeId(rawProjectId);
  if (clean.startsWith(`${uid}_`)) return clean.slice(0, 120);
  return sanitizeId(`${uid}_${clean}`);
}

function formatTs(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function toMillis(val: unknown): number | undefined {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

export function computeUniqueCode(uid: string): number {
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) {
    hash = (hash * 31 + uid.charCodeAt(i)) % 899;
  }
  return 101 + hash; // 101..999 -> Rp 15.101 .. Rp 15.999
}

export async function syncUserProfileOnLogin(user: User): Promise<Partial<StudentIdentity> | null> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const safeEmail = (user.email || 'user@example.com').trim().slice(0, 256) || 'user@example.com';
    const safeDisplayName =
      (user.displayName || 'Engineering Student').trim().slice(0, 120) || 'Engineering Student';
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        studentName: '',
        nim: '',
        course: '',
        lecturer: '',
        department: '',
        faculty: '',
        university: '',
        academicYear: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return null;
    }

    const d = snap.data();
    await setDoc(
      ref,
      {
        uid: user.uid,
        email: (user.email || d.email || 'user@example.com').trim().slice(0, 256) || 'user@example.com',
        displayName:
          (user.displayName || d.displayName || 'Engineering Student').trim().slice(0, 120) ||
          'Engineering Student',
        createdAt: d.createdAt instanceof Timestamp ? d.createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return {
      studentName: d.studentName || '',
      nim: d.nim || '',
      course: d.course || '',
      lecturer: d.lecturer || '',
      department: d.department || '',
      faculty: d.faculty || '',
      university: d.university || '',
      academicYear: d.academicYear || '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertUserProfile(
  user: User,
  identity?: Partial<StudentIdentity>
): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const existingData = snap.exists() ? snap.data() : {};
    const baseData = {
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 256),
      displayName: (user.displayName || identity?.studentName || 'Engineering Student').slice(0, 120),
      studentName: (identity?.studentName ?? existingData.studentName ?? '').slice(0, 120),
      nim: (identity?.nim ?? existingData.nim ?? '').slice(0, 40),
      course: (identity?.course ?? existingData.course ?? '').slice(0, 120),
      lecturer: (identity?.lecturer ?? existingData.lecturer ?? '').slice(0, 120),
      department: (identity?.department ?? existingData.department ?? '').slice(0, 120),
      faculty: (identity?.faculty ?? existingData.faculty ?? '').slice(0, 120),
      university: (identity?.university ?? existingData.university ?? '').slice(0, 160),
      academicYear: (identity?.academicYear ?? existingData.academicYear ?? '').slice(0, 40),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ...baseData,
        createdAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          ...baseData,
          createdAt: existingData.createdAt instanceof Timestamp ? existingData.createdAt : serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchUserIdentity(uid: string): Promise<Partial<StudentIdentity> | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      studentName: d.studentName || '',
      nim: d.nim || '',
      course: d.course || '',
      lecturer: d.lecturer || '',
      department: d.department || '',
      faculty: d.faculty || '',
      university: d.university || '',
      academicYear: d.academicYear || '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listUserProjects(uid: string): Promise<SavedProjectRecord[]> {
  const path = 'projects';
  try {
    const q = query(
      collection(db, 'projects'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: data.ownerId,
        title: data.title,
        course: data.course || 'Analisis Struktur',
        structureType: data.structureType,
        problemText: data.problemText || '',
        model: data.model as StructuralModel,
        summary: data.summary as AnalysisSummary | undefined,
        status: data.status,
        createdAt: formatTs(data.createdAt),
        updatedAt: formatTs(data.updatedAt),
      } as SavedProjectRecord;
    });
    return list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserProject(
  uid: string,
  project: Omit<SavedProjectRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<SavedProjectRecord> {
  const safeId = toScopedProjectId(uid, project.id);
  const path = `projects/${safeId}`;
  try {
    const ref = doc(db, 'projects', safeId);
    const existing = await getDoc(ref);
    const modelClone = JSON.parse(JSON.stringify(project.model)) as StructuralModel & {
      sourceImageDataUrl?: string;
    };
    // Keep project documents well below Firestore 1 MiB limit by trimming huge base64 snapshots if needed
    if (
      typeof modelClone.sourceImageDataUrl === 'string' &&
      modelClone.sourceImageDataUrl.length > 350_000
    ) {
      delete modelClone.sourceImageDataUrl;
    }
    const cleanSummary = project.summary ? JSON.parse(JSON.stringify(project.summary)) : undefined;

    const payload: Record<string, unknown> = {
      ownerId: uid,
      title: (project.title || 'Untitled Structure').slice(0, 200),
      course: (project.course || 'Analisis Struktur').slice(0, 120),
      structureType: project.structureType,
      problemText: (project.problemText || '').slice(0, 5000),
      model: modelClone,
      status: project.status,
      updatedAt: serverTimestamp(),
      createdAt:
        existing.exists() && existing.data().createdAt instanceof Timestamp
          ? existing.data().createdAt
          : serverTimestamp(),
    };
    if (cleanSummary) {
      payload.summary = cleanSummary;
    }

    await setDoc(ref, payload);
    const nowIso = new Date().toISOString();
    return {
      ...project,
      id: safeId,
      ownerId: uid,
      model: modelClone,
      createdAt: existing.exists() ? formatTs(existing.data().createdAt) : nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserProject(projectId: string): Promise<void> {
  const safeId = sanitizeId(projectId);
  const path = `projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listUserReports(uid: string): Promise<SavedReportRecord[]> {
  const path = 'reports';
  try {
    const q = query(
      collection(db, 'reports'),
      where('ownerId', '==', uid),
      limit(40)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: data.ownerId,
        projectId: data.projectId,
        assignmentTitle: data.assignmentTitle,
        studentName: data.studentName,
        nim: data.nim || '',
        course: data.course || '',
        university: data.university || '',
        format: data.format,
        createdAt: formatTs(data.createdAt),
      } as SavedReportRecord;
    });
    return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordUserReport(
  uid: string,
  report: Omit<SavedReportRecord, 'ownerId' | 'createdAt'>
): Promise<void> {
  const safeId = sanitizeId(report.id);
  const safeProjId = toScopedProjectId(uid, report.projectId);
  const path = `reports/${safeId}`;
  try {
    await setDoc(doc(db, 'reports', safeId), {
      ownerId: uid,
      projectId: safeProjId,
      assignmentTitle: (report.assignmentTitle || 'Laporan Tugas Struktur').slice(0, 200),
      studentName: (report.studentName || 'Mahasiswa').slice(0, 120),
      nim: (report.nim || '').slice(0, 40),
      course: (report.course || '').slice(0, 120),
      university: (report.university || '').slice(0, 160),
      format: report.format,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function mapSubscriptionSnap(
  uid: string,
  data: Record<string, unknown>
): UserSubscriptionRecord {
  const trialStartedAtMs = toMillis(data.trialStartedAt);
  const trialMinutes =
    typeof data.trialMinutes === 'number'
      ? Math.max(1, Math.min(data.trialMinutes, TRIAL_DURATION_MINUTES))
      : TRIAL_DURATION_MINUTES;
  const trialDays = typeof data.trialDays === 'number' ? data.trialDays : undefined;
  const trialExpiresAtMs = trialStartedAtMs
    ? trialStartedAtMs + trialMinutes * 60 * 1000
    : undefined;
  return {
    uid,
    email: String(data.email || ''),
    plan: data.plan === 'lifetime' ? 'lifetime' : 'trial',
    trialStartedAtMs,
    trialExpiresAtMs,
    trialMinutes,
    trialDays,
    lifetimeActivatedAt: data.lifetimeActivatedAt ? formatTs(data.lifetimeActivatedAt) : undefined,
    danaNumberPaid: data.danaNumberPaid ? String(data.danaNumberPaid) : undefined,
    activationCode: data.activationCode ? String(data.activationCode) : undefined,
    approvedBy: data.approvedBy ? String(data.approvedBy) : undefined,
    createdAt: formatTs(data.createdAt),
    updatedAt: formatTs(data.updatedAt),
  };
}

export function subscribeUserSubscription(
  uid: string,
  onUpdate: (sub: UserSubscriptionRecord | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `subscriptions/${uid}`;
  const ref = doc(db, 'subscriptions', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
      } else {
        onUpdate(mapSubscriptionSnap(uid, snap.data()));
      }
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  );
}

export async function startOneHourTrial(user: User): Promise<UserSubscriptionRecord> {
  const path = `subscriptions/${user.uid}`;
  try {
    const ref = doc(db, 'subscriptions', user.uid);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return mapSubscriptionSnap(user.uid, existing.data());
    }
    await setDoc(ref, {
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 256),
      plan: 'trial',
      trialStartedAt: serverTimestamp(),
      trialMinutes: TRIAL_DURATION_MINUTES,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const fresh = await getDocFromServer(ref);
    if (fresh.exists()) {
      return mapSubscriptionSnap(user.uid, fresh.data());
    }
    const now = Date.now();
    return {
      uid: user.uid,
      email: user.email || '',
      plan: 'trial',
      trialStartedAtMs: now,
      trialExpiresAtMs: now + TRIAL_DURATION_MS,
      trialMinutes: TRIAL_DURATION_MINUTES,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function submitDanaPaymentRequest(
  user: User,
  input: {
    senderName: string;
    senderPhone: string;
    referenceNo?: string;
    amount: number;
    uniqueCode: number;
  }
): Promise<DanaPaymentRequestRecord> {
  const reqId = `pay_${user.uid.slice(0, 16)}_${Date.now()}`;
  const path = `payment_requests/${reqId}`;
  try {
    const payload: Record<string, unknown> = {
      id: reqId,
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 256),
      displayName: (user.displayName || input.senderName || 'Pengguna').slice(0, 120),
      targetDanaNumber: BRI_ACCOUNT_NUMBER,
      amount: Math.max(LIFETIME_PRICE_IDR, Math.min(20000, Math.round(input.amount))),
      uniqueCode: Math.max(0, Math.min(999, Math.round(input.uniqueCode))),
      senderName: input.senderName.trim().slice(0, 120),
      senderPhone: input.senderPhone.trim().slice(0, 32),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.referenceNo && input.referenceNo.trim()) {
      payload.referenceNo = input.referenceNo.trim().slice(0, 80);
    }
    await setDoc(doc(db, 'payment_requests', reqId), payload);
    const nowIso = new Date().toISOString();
    return {
      id: reqId,
      uid: user.uid,
      email: String(payload.email),
      displayName: String(payload.displayName),
      targetDanaNumber: BRI_ACCOUNT_NUMBER,
      amount: Number(payload.amount),
      uniqueCode: Number(payload.uniqueCode),
      senderName: String(payload.senderName),
      senderPhone: String(payload.senderPhone),
      referenceNo: payload.referenceNo ? String(payload.referenceNo) : undefined,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listUserPaymentRequests(uid: string): Promise<DanaPaymentRequestRecord[]> {
  const path = 'payment_requests';
  try {
    const q = query(
      collection(db, 'payment_requests'),
      where('uid', '==', uid),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: data.uid,
          email: data.email,
          displayName: data.displayName,
          targetDanaNumber: data.targetDanaNumber,
          amount: Number(data.amount),
          uniqueCode: Number(data.uniqueCode),
          senderName: data.senderName,
          senderPhone: data.senderPhone,
          referenceNo: data.referenceNo,
          status: data.status,
          adminNote: data.adminNote,
          createdAt: formatTs(data.createdAt),
          updatedAt: formatTs(data.updatedAt),
        } as DanaPaymentRequestRecord;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function redeemActivationCode(user: User, rawCode: string): Promise<void> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9_\-]{6,64}$/.test(code)) {
    throw new Error('Format kode aktivasi tidak valid (minimal 6 karakter huruf/angka).');
  }
  const codeRef = doc(db, 'activation_codes', code);
  const subRef = doc(db, 'subscriptions', user.uid);
  const codeSnap = await getDoc(codeRef);
  if (!codeSnap.exists()) {
    throw new Error('Kode aktivasi tidak ditemukan. Periksa kembali kode dari Admin Surya.');
  }
  if (codeSnap.data().used) {
    throw new Error('Kode aktivasi ini sudah pernah digunakan.');
  }

  const subSnap = await getDoc(subRef);
  if (subSnap.exists() && subSnap.data().plan === 'lifetime') {
    throw new Error('Akun Google Anda sudah berstatus Akses Selamanya.');
  }
  const batch = writeBatch(db);
  batch.update(codeRef, {
    used: true,
    redeemedBy: user.uid,
    redeemedEmail: (user.email || '').slice(0, 256),
    redeemedAt: serverTimestamp(),
  });

  if (subSnap.exists()) {
    batch.update(subRef, {
      plan: 'lifetime',
      lifetimeActivatedAt: serverTimestamp(),
      activationCode: code,
      danaNumberPaid: BRI_ACCOUNT_NUMBER,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(subRef, {
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 256),
      plan: 'lifetime',
      lifetimeActivatedAt: serverTimestamp(),
      activationCode: code,
      danaNumberPaid: BRI_ACCOUNT_NUMBER,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `activation_codes/${code}`);
  }
}

export async function adminListPaymentRequests(): Promise<DanaPaymentRequestRecord[]> {
  const path = 'payment_requests';
  try {
    const snap = await getDocs(query(collection(db, 'payment_requests'), limit(80)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: data.uid,
          email: data.email,
          displayName: data.displayName,
          targetDanaNumber: data.targetDanaNumber,
          amount: Number(data.amount),
          uniqueCode: Number(data.uniqueCode),
          senderName: data.senderName,
          senderPhone: data.senderPhone,
          referenceNo: data.referenceNo,
          status: data.status,
          adminNote: data.adminNote,
          createdAt: formatTs(data.createdAt),
          updatedAt: formatTs(data.updatedAt),
        } as DanaPaymentRequestRecord;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminApprovePaymentRequest(
  adminUser: User,
  req: DanaPaymentRequestRecord,
  adminNote = 'Pembayaran Bank BRI Rp 15.000 terverifikasi'
): Promise<void> {
  const reqRef = doc(db, 'payment_requests', req.id);
  const subRef = doc(db, 'subscriptions', req.uid);
  const subSnap = await getDoc(subRef);

  const batch = writeBatch(db);
  batch.update(reqRef, {
    status: 'approved',
    adminNote: adminNote.slice(0, 250),
    updatedAt: serverTimestamp(),
  });

  if (subSnap.exists()) {
    const existingData = subSnap.data();
    batch.set(subRef, {
      ...existingData,
      uid: req.uid,
      email: (req.email || existingData.email || 'user@example.com').slice(0, 256),
      plan: 'lifetime',
      lifetimeActivatedAt: serverTimestamp(),
      danaNumberPaid: req.targetDanaNumber || BRI_ACCOUNT_NUMBER,
      approvedBy: (adminUser.email || ADMIN_EMAIL).slice(0, 256),
      createdAt: existingData.createdAt,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(subRef, {
      uid: req.uid,
      email: (req.email || 'user@example.com').slice(0, 256),
      plan: 'lifetime',
      lifetimeActivatedAt: serverTimestamp(),
      danaNumberPaid: req.targetDanaNumber || BRI_ACCOUNT_NUMBER,
      approvedBy: (adminUser.email || ADMIN_EMAIL).slice(0, 256),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `payment_requests/${req.id}`);
  }
}

export async function adminRejectPaymentRequest(
  reqId: string,
  reason = 'Bukti/nominal transfer BRI belum sesuai. Silakan kirim ulang.'
): Promise<void> {
  const path = `payment_requests/${reqId}`;
  try {
    await updateDoc(doc(db, 'payment_requests', reqId), {
      status: 'rejected',
      adminNote: reason.slice(0, 250),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminListActivationCodes(): Promise<ActivationCodeRecord[]> {
  const path = 'activation_codes';
  try {
    const snap = await getDocs(query(collection(db, 'activation_codes'), limit(50)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          code: d.id,
          used: Boolean(data.used),
          createdBy: String(data.createdBy || ''),
          redeemedBy: data.redeemedBy ? String(data.redeemedBy) : undefined,
          redeemedEmail: data.redeemedEmail ? String(data.redeemedEmail) : undefined,
          note: data.note ? String(data.note) : undefined,
          createdAt: formatTs(data.createdAt),
          redeemedAt: data.redeemedAt ? formatTs(data.redeemedAt) : undefined,
        } as ActivationCodeRecord;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminCreateActivationCode(
  adminUser: User,
  note = 'Voucher Selamanya BRI 15K'
): Promise<ActivationCodeRecord> {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const code = `SURYA-${rand}`;
  const path = `activation_codes/${code}`;
  try {
    await setDoc(doc(db, 'activation_codes', code), {
      code,
      used: false,
      createdBy: (adminUser.email || ADMIN_EMAIL).slice(0, 256),
      note: note.trim().slice(0, 120),
      createdAt: serverTimestamp(),
    });
    return {
      code,
      used: false,
      createdBy: adminUser.email || ADMIN_EMAIL,
      note,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminListSubscriptions(): Promise<UserSubscriptionRecord[]> {
  const path = 'subscriptions';
  try {
    const snap = await getDocs(query(collection(db, 'subscriptions'), limit(80)));
    return snap.docs
      .map((d) => mapSubscriptionSnap(d.id, d.data()))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
