import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { StructuralModel, AnalysisSummary, StudentIdentity } from '../engine/types';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();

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

export const signInWithGoogle = () => signInWithPopup(auth, googleProvider);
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

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120) || 'item_1';
}

function formatTs(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function upsertUserProfile(
  user: User,
  identity?: Partial<StudentIdentity>
): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const baseData = {
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 256),
      displayName: (user.displayName || identity?.studentName || 'Engineering Student').slice(0, 120),
      studentName: (identity?.studentName ?? '').slice(0, 120),
      nim: (identity?.nim ?? '').slice(0, 40),
      course: (identity?.course ?? '').slice(0, 120),
      lecturer: (identity?.lecturer ?? '').slice(0, 120),
      department: (identity?.department ?? '').slice(0, 120),
      faculty: (identity?.faculty ?? '').slice(0, 120),
      university: (identity?.university ?? '').slice(0, 160),
      academicYear: (identity?.academicYear ?? '').slice(0, 40),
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
          createdAt: snap.data().createdAt,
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
      orderBy('updatedAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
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
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserProject(
  uid: string,
  project: Omit<SavedProjectRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<SavedProjectRecord> {
  const safeId = sanitizeId(project.id);
  const path = `projects/${safeId}`;
  try {
    const ref = doc(db, 'projects', safeId);
    const existing = await getDoc(ref);
    const cleanModel = JSON.parse(JSON.stringify(project.model));
    const cleanSummary = project.summary ? JSON.parse(JSON.stringify(project.summary)) : undefined;

    const payload: Record<string, unknown> = {
      ownerId: uid,
      title: (project.title || 'Untitled Structure').slice(0, 200),
      course: (project.course || 'Analisis Struktur').slice(0, 120),
      structureType: project.structureType,
      problemText: (project.problemText || '').slice(0, 5000),
      model: cleanModel,
      status: project.status,
      updatedAt: serverTimestamp(),
      createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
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
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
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
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordUserReport(
  uid: string,
  report: Omit<SavedReportRecord, 'ownerId' | 'createdAt'>
): Promise<void> {
  const safeId = sanitizeId(report.id);
  const safeProjId = sanitizeId(report.projectId);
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
