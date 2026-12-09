import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { 
  initializeFirestore, 
  getFirestore, 
  memoryLocalCache,
  Firestore,
  doc,
  getDocFromServer,
  disableNetwork,
  enableNetwork
} from 'firebase/firestore';
import * as firebaseConfigRaw from '../firebase-applet-config.json';

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const firebaseConfig = (firebaseConfigRaw as any).default || firebaseConfigRaw;

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

let firestoreDb: Firestore;
try {
  firestoreDb = initializeFirestore(app, {
    experimentalForceLongPolling: true,
    localCache: memoryLocalCache()
  }, firebaseConfig.firestoreDatabaseId);
} catch {
  firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = firestoreDb;
export const dbDefault = firestoreDb;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

const QUOTA_BLOCK_STORAGE_KEY = 'kaguci_firestore_quota_blocked_pacific_date';

function getPacificDateKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

let quotaBlockedInSession = (() => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(QUOTA_BLOCK_STORAGE_KEY) === getPacificDateKey();
    }
  } catch {
    // ignore storage access issues
  }
  return false;
})();

if (quotaBlockedInSession) {
  disableNetwork(firestoreDb).catch(() => {});
}

export function isFirestoreQuotaBlocked(): boolean {
  if (quotaBlockedInSession) return true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(QUOTA_BLOCK_STORAGE_KEY);
      if (stored === getPacificDateKey()) {
        quotaBlockedInSession = true;
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export function markFirestoreQuotaBlocked(abortPendingStreams: boolean = false): void {
  quotaBlockedInSession = true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(QUOTA_BLOCK_STORAGE_KEY, getPacificDateKey());
    }
  } catch {
    // ignore
  }
  if (abortPendingStreams) {
    // Stop SDK WriteStream exponential backoff retries immediately when live write hits quota
    disableNetwork(firestoreDb).catch(() => {});
  }
}

export async function clearFirestoreQuotaBlock(): Promise<void> {
  quotaBlockedInSession = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(QUOTA_BLOCK_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  await enableNetwork(firestoreDb).catch(() => {});
}

export function isQuotaError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return msg.includes('quota') || msg.includes('resource-exhausted');
}

export const QUOTA_EXCEEDED_SAVE_MESSAGE =
  'Gangguan penyimpanan cloud: kuota harian database habis. Data tersimpan sementara di perangkat ini (jangan hapus cache browser) dan akan normal kembali setelah kuota di-reset otomatis (±14.00–15.00 WIB).';

export function notifyQuotaExceeded(detail?: unknown): void {
  const obj = (detail && typeof detail === 'object') ? (detail as Record<string, unknown>) : {};
  const reason = obj.reason ? String(obj.reason) : '';
  const fromUserAction = obj.fromUserAction !== undefined ? Boolean(obj.fromUserAction) : true;
  const shouldAbortStreams = reason !== 'check';
  markFirestoreQuotaBlocked(shouldAbortStreams);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('firestore-quota-exceeded', {
      detail: { ...obj, reason: reason || 'quota', fromUserAction }
    }));
  }
}

export async function testConnection() {
  if (isFirestoreQuotaBlocked()) return;
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (msg.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    } else if (isQuotaError(error)) {
      // Mark blocked silently during startup check without popping alerts or retrying streams
      markFirestoreQuotaBlocked(true);
    }
  }
}
testConnection();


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
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errorMessage = error instanceof Error ? error.message : String(error);
  
  // Ignore harmless transient errors like database closing/hidden when tab transitions or is backgrounded
  if (
    errorMessage.toLowerCase().includes('closing') ||
    errorMessage.toLowerCase().includes('hidden') ||
    errorMessage.toLowerCase().includes('invalidstateerror')
  ) {
    console.warn('Firestore transient notice (database closing/hidden):', errorMessage);
    return;
  }

  const errInfo: FirestoreErrorInfo = {
    error: errorMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };

  // Detect quota exhausted: pause Firestore network retries and avoid console.error spam
  if (isQuotaError(error)) {
    const isWriteOp =
      operationType === OperationType.WRITE ||
      operationType === OperationType.CREATE ||
      operationType === OperationType.UPDATE ||
      operationType === OperationType.DELETE;
    console.warn('Firestore Quota Exhausted Notice:', JSON.stringify(errInfo));
    markFirestoreQuotaBlocked(true);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('firestore-quota-exceeded', {
        detail: { ...errInfo, fromUserAction: isWriteOp }
      }));
    }
    return;
  }

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  
  if (errorMessage.toLowerCase().includes('permission') || errorMessage.toLowerCase().includes('missing or insufficient')) {
    throw new Error(JSON.stringify(errInfo));
  }
}
