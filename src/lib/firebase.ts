import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type User } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const configuredFirestoreDatabaseId = (
  firebaseConfig as { firestoreDatabaseId?: string }
).firestoreDatabaseId;

function createResilientFirestore(): Firestore {
  try {
    // Use experimentalForceLongPolling + memoryLocalCache so WebChannel chunked
    // streaming doesn't fail with [code=unavailable] behind Cloud Run / mobile /
    // buffering proxies, and IndexedDB SharedClientState never collides on Target IDs.
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        localCache: memoryLocalCache(),
      },
      configuredFirestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        { experimentalForceLongPolling: true },
        configuredFirestoreDatabaseId
      );
    } catch {
      return configuredFirestoreDatabaseId
        ? getFirestore(app, configuredFirestoreDatabaseId)
        : getFirestore(app);
    }
  }
}

export const db = createResilientFirestore();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export type NetworkPauseReason = 'quota' | 'offline';
const pauseReasons = new Set<NetworkPauseReason>();
let networkPaused = false;

export async function pauseFirestoreNetwork(reason: NetworkPauseReason = 'quota'): Promise<void> {
  pauseReasons.add(reason);
  if (networkPaused) return;
  networkPaused = true;
  try {
    await disableNetwork(db);
  } catch {
    // Ignore SDK network toggle errors
  }
}

export async function resumeFirestoreNetwork(
  force = false,
  reason: NetworkPauseReason | 'all' = 'all'
): Promise<void> {
  if (reason === 'all') {
    pauseReasons.clear();
  } else {
    pauseReasons.delete(reason);
  }
  if (pauseReasons.size > 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const wasPaused = networkPaused;
  networkPaused = false;
  if (!wasPaused && !force) return;
  try {
    await enableNetwork(db);
  } catch {
    // Ignore SDK network toggle errors
  }
}

export function isOfflineOrUnavailableError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('network-request-failed') ||
    msg.includes('the client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('fetching auth token failed') ||
    msg.includes('auth/network-request-failed')
  );
}

export async function warmAuthToken(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await user.getIdToken(false);
    return true;
  } catch (err) {
    if (!isOfflineOrUnavailableError(err)) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 650));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }
    try {
      await user.getIdToken(false);
      return true;
    } catch {
      return false;
    }
  }
}

if (typeof window !== 'undefined') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    void pauseFirestoreNetwork('offline');
  }
  window.addEventListener('offline', () => {
    void pauseFirestoreNetwork('offline');
  });
  window.addEventListener('online', () => {
    setTimeout(() => {
      void warmAuthToken(auth.currentUser).finally(() => {
        void resumeFirestoreNetwork(false, 'offline');
      });
    }, 350);
  });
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

export async function testFirestoreConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (networkPaused) {
    return false;
  }
  try {
    if (auth.currentUser) {
      await warmAuthToken(auth.currentUser);
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (isOfflineOrUnavailableError(error)) {
      try {
        await new Promise((resolve) => setTimeout(resolve, 650));
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return false;
        }
        if (auth.currentUser) {
          await warmAuthToken(auth.currentUser);
        }
        await getDocFromServer(doc(db, 'test', 'connection'));
        return true;
      } catch (retryError) {
        if (isOfflineOrUnavailableError(retryError)) {
          console.warn(
            'Firestore backend temporarily unreachable; operating with local cache until connection recovers.'
          );
          return false;
        }
        return true;
      }
    }
    return true;
  }
}
