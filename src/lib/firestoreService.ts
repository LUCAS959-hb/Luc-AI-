import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  BLUEPRINT_LIMITS,
  type AiImageAspectRatio,
  type AiImageResolution,
  type CategoryId,
  type ChatMessage,
  type Conversation,
  type FirestoreGeneratedImageRecord,
  type FirestoreMetrics,
  type FirestoreQuotaStatus,
  type PreferredLanguage,
  type UserProfile,
} from '../types/luc';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  pauseFirestoreNetwork,
  resumeFirestoreNetwork,
} from './firebase';
import {
  appendCachedMessage,
  clearUserConversationCaches,
  clearUserPrivateCache,
  compareChatMessagesChronologically,
  compareConversationsNewestFirst,
  extractEmbeddedTimestampMsFromId,
  getCachedConversations,
  getCachedMessages,
  getCachedProfile,
  getTimestampMillis,
  getUserScopedKey,
  makeTimestampFromMillis,
  removeCachedConversation,
  setCachedConversations,
  setCachedMessages,
  setCachedProfile,
  upsertCachedConversation,
} from './localCache';
import { getConnectivitySnapshot } from './offlineConnectivity';
import {
  clearUserOfflineSyncQueue,
  enqueueOfflineMutation,
  getPendingOfflineSnapshotSync,
  listPendingOfflineMutations,
  markOfflineMutationAttempted,
  removeOfflineMutation,
} from './offlineSyncQueue';

export const CONVERSATIONS_PAGE_SIZE = 25;
export const INITIAL_MESSAGES_LIMIT = 25;
export const OLDER_MESSAGES_PAGE_SIZE = 25;

const LEGACY_QUOTA_STORAGE_KEY = 'luc_fs_quota_block_v1';
const QUOTA_STORAGE_KEY = 'luc_fs_quota_block_v2';
const INITIAL_QUOTA_COOLDOWN_MS = 20 * 60_000;
const MAX_QUOTA_COOLDOWN_MS = 60 * 60_000;

interface PersistedQuotaState {
  readBlockedUntil: number;
  writeBlockedUntil: number;
  readCooldownMs: number;
  writeCooldownMs: number;
  reason: 'read' | 'write' | 'unknown' | null;
  dayKey: string;
}

function getQuotaDayKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function createEmptyQuotaState(): PersistedQuotaState {
  return {
    readBlockedUntil: 0,
    writeBlockedUntil: 0,
    readCooldownMs: INITIAL_QUOTA_COOLDOWN_MS,
    writeCooldownMs: INITIAL_QUOTA_COOLDOWN_MS,
    reason: null,
    dayKey: getQuotaDayKey(),
  };
}

function loadQuotaState(): PersistedQuotaState {
  const todayKey = getQuotaDayKey();
  try {
    window.localStorage.removeItem(LEGACY_QUOTA_STORAGE_KEY);
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return createEmptyQuotaState();
    const parsed = JSON.parse(raw) as Partial<PersistedQuotaState>;
    if (!parsed || parsed.dayKey !== todayKey) {
      window.localStorage.removeItem(QUOTA_STORAGE_KEY);
      return createEmptyQuotaState();
    }
    const now = Date.now();
    const readBlockedUntil =
      typeof parsed.readBlockedUntil === 'number' && parsed.readBlockedUntil > now
        ? parsed.readBlockedUntil
        : 0;
    const writeBlockedUntil =
      typeof parsed.writeBlockedUntil === 'number' && parsed.writeBlockedUntil > now
        ? parsed.writeBlockedUntil
        : 0;
    return {
      readBlockedUntil,
      writeBlockedUntil,
      readCooldownMs:
        typeof parsed.readCooldownMs === 'number' && parsed.readCooldownMs > 0
          ? parsed.readCooldownMs
          : INITIAL_QUOTA_COOLDOWN_MS,
      writeCooldownMs:
        typeof parsed.writeCooldownMs === 'number' && parsed.writeCooldownMs > 0
          ? parsed.writeCooldownMs
          : INITIAL_QUOTA_COOLDOWN_MS,
      reason:
        readBlockedUntil > 0 || writeBlockedUntil > 0
          ? parsed.reason === 'read' || parsed.reason === 'write' || parsed.reason === 'unknown'
            ? parsed.reason
            : writeBlockedUntil > 0
              ? 'write'
              : 'read'
          : null,
      dayKey: todayKey,
    };
  } catch {
    return createEmptyQuotaState();
  }
}

function persistQuotaState(state: PersistedQuotaState): void {
  try {
    if (state.readBlockedUntil === 0 && state.writeBlockedUntil === 0) {
      window.localStorage.removeItem(QUOTA_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

let quotaState: PersistedQuotaState =
  typeof window !== 'undefined' ? loadQuotaState() : createEmptyQuotaState();

const statusListeners = new Set<(status: FirestoreQuotaStatus) => void>();

const CONV_NO_INDEX_KEY = 'luc_fs_conv_no_index_v1';
const MSG_NO_INDEX_KEY = 'luc_fs_msg_no_index_v1';

function readSessionFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeSessionFlag(key: string, value: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (value) {
      window.sessionStorage.setItem(key, '1');
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

let conversationsIndexUnavailable = readSessionFlag(CONV_NO_INDEX_KEY);
let messagesIndexUnavailable = readSessionFlag(MSG_NO_INDEX_KEY);

const activeProfileUnsubs = new Map<string, Unsubscribe>();
const activeConvUnsubs = new Map<string, Unsubscribe>();
const activeMessageUnsubs = new Map<string, Unsubscribe>();
const activeGeneratedImagesUnsubs = new Map<string, Unsubscribe>();
const confirmedRemoteProfileUids = new Set<string>();
const confirmedRemoteConversationIds = new Set<string>();

const metrics: FirestoreMetrics = {
  readsSavedByCache: 0,
  writesAvoided: 0,
  liveListenersActive: 0,
};

function updateActiveListenersCount() {
  metrics.liveListenersActive =
    activeProfileUnsubs.size +
    activeConvUnsubs.size +
    activeMessageUnsubs.size +
    activeGeneratedImagesUnsubs.size;
}

export function cleanupAllFirestoreListeners(clearConfirmations = false): void {
  for (const [k, unsub] of activeProfileUnsubs.entries()) {
    try {
      unsub();
    } catch {
      // Ignore unsubscribe errors
    }
    activeProfileUnsubs.delete(k);
  }
  for (const [k, unsub] of activeConvUnsubs.entries()) {
    try {
      unsub();
    } catch {
      // Ignore
    }
    activeConvUnsubs.delete(k);
  }
  for (const [k, unsub] of activeMessageUnsubs.entries()) {
    try {
      unsub();
    } catch {
      // Ignore
    }
    activeMessageUnsubs.delete(k);
  }
  for (const [k, unsub] of activeGeneratedImagesUnsubs.entries()) {
    try {
      unsub();
    } catch {
      // Ignore
    }
    activeGeneratedImagesUnsubs.delete(k);
  }
  if (clearConfirmations) {
    confirmedRemoteProfileUids.clear();
    confirmedRemoteConversationIds.clear();
  }
  updateActiveListenersCount();
}

export function getFirestoreMetrics(): FirestoreMetrics {
  return { ...metrics };
}

export function recordWriteAvoided(count = 1): void {
  metrics.writesAvoided += count;
}

export function isTargetIdConflictError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return (
    code === 'already-exists' ||
    lower.includes('target id already exists') ||
    lower.includes('already-exists')
  );
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return (
    code.includes('resource-exhausted') ||
    lower.includes('resource-exhausted') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('free daily read units') ||
    lower.includes('free daily write units')
  );
}

export function isMissingIndexError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return (
    (code.includes('failed-precondition') || lower.includes('failed-precondition')) &&
    lower.includes('index')
  );
}

export function isPermissionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return (
    code.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission_denied')
  );
}

function isNotFoundError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return code.includes('not-found') || lower.includes('no document to update');
}

function isTransientNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';
  return (
    lower.includes('firestore-operation-timeout') ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network-request-failed') ||
    lower.includes('client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('fetching auth token failed') ||
    lower.includes('auth/network-request-failed')
  );
}

function refreshQuotaDayAndExpiry(): boolean {
  const todayKey = getQuotaDayKey();
  const now = Date.now();
  let changed = false;

  if (quotaState.dayKey !== todayKey) {
    const hadBlock = quotaState.readBlockedUntil > 0 || quotaState.writeBlockedUntil > 0;
    quotaState = createEmptyQuotaState();
    if (hadBlock) {
      persistQuotaState(quotaState);
      void resumeFirestoreNetwork(false, 'quota');
      changed = true;
    }
    return changed;
  }

  if (quotaState.readBlockedUntil > 0 && now >= quotaState.readBlockedUntil) {
    quotaState.readBlockedUntil = 0;
    changed = true;
  }
  if (quotaState.writeBlockedUntil > 0 && now >= quotaState.writeBlockedUntil) {
    quotaState.writeBlockedUntil = 0;
    void resumeFirestoreNetwork(false, 'quota');
    changed = true;
  }
  if (changed) {
    if (quotaState.readBlockedUntil === 0 && quotaState.writeBlockedUntil === 0) {
      quotaState.reason = null;
    } else if (quotaState.writeBlockedUntil > 0) {
      quotaState.reason = 'write';
    } else if (quotaState.readBlockedUntil > 0) {
      quotaState.reason = 'read';
    }
    persistQuotaState(quotaState);
  }
  return changed;
}

function buildQuotaStatus(): FirestoreQuotaStatus {
  refreshQuotaDayAndExpiry();
  const now = Date.now();
  const readBlocked = now < quotaState.readBlockedUntil;
  const writeBlocked = now < quotaState.writeBlockedUntil;
  const exhausted = readBlocked || writeBlocked;
  const reason: 'read' | 'write' | 'unknown' | null = exhausted
    ? writeBlocked && readBlocked
      ? quotaState.reason ?? 'unknown'
      : writeBlocked
        ? 'write'
        : 'read'
    : null;
  const blockedUntil = Math.max(quotaState.readBlockedUntil, quotaState.writeBlockedUntil);

  let message: string | null = null;
  if (exhausted) {
    if (reason === 'write') {
      message =
        'O limite diário gratuito de gravações na nuvem (Firestore) foi atingido por hoje e será reposto amanhã. Podes continuar a conversar e gerar imagens normalmente — tudo fica guardado no cache local deste dispositivo.';
    } else if (reason === 'read') {
      message =
        'O limite diário gratuito de leituras na nuvem (Firestore) foi atingido por hoje e será reposto amanhã. As tuas conversas guardadas em cache local continuam disponíveis.';
    } else {
      message =
        'O armazenamento na nuvem atingiu temporariamente o limite diário gratuito e será reposto amanhã. As tuas conversas guardadas em cache local continuam disponíveis.';
    }
  }

  return {
    exhausted,
    reason,
    blockedUntil,
    message,
  };
}

function notifyQuotaListeners(): void {
  const status = buildQuotaStatus();
  for (const cb of statusListeners) {
    try {
      cb(status);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function markFirestoreQuotaExceeded(
  error: unknown,
  fallbackKind: 'read' | 'write' | 'unknown' = 'unknown'
): void {
  const raw = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const detectedReason: 'read' | 'write' | 'unknown' = raw.includes('write units')
    ? 'write'
    : raw.includes('read units')
      ? 'read'
      : fallbackKind;

  const todayKey = getQuotaDayKey();
  if (quotaState.dayKey !== todayKey) {
    quotaState = createEmptyQuotaState();
  }

  const now = Date.now();
  if (detectedReason === 'write' || detectedReason === 'unknown') {
    quotaState.writeBlockedUntil = now + quotaState.writeCooldownMs;
    quotaState.writeCooldownMs = Math.min(
      MAX_QUOTA_COOLDOWN_MS,
      Math.round(quotaState.writeCooldownMs * 1.5)
    );
    void pauseFirestoreNetwork('quota');
  }
  if (detectedReason === 'read' || detectedReason === 'unknown') {
    quotaState.readBlockedUntil = now + quotaState.readCooldownMs;
    quotaState.readCooldownMs = Math.min(
      MAX_QUOTA_COOLDOWN_MS,
      Math.round(quotaState.readCooldownMs * 1.5)
    );
  }
  quotaState.reason =
    quotaState.writeBlockedUntil > now && quotaState.readBlockedUntil > now
      ? detectedReason
      : quotaState.writeBlockedUntil > now
        ? 'write'
        : 'read';

  persistQuotaState(quotaState);
  notifyQuotaListeners();
}

export function clearFirestoreQuotaExceeded(
  scope: 'read' | 'write' | 'all' = 'all',
  manualRetry = false
): void {
  let changed = false;

  if (scope === 'all' || manualRetry) {
    const wasBlocked =
      quotaState.readBlockedUntil > 0 || quotaState.writeBlockedUntil > 0;
    quotaState = createEmptyQuotaState();
    persistQuotaState(quotaState);
    if (manualRetry) {
      void resumeFirestoreNetwork(true, 'quota');
    }
    if (wasBlocked) changed = true;
  } else if (scope === 'read') {
    if (quotaState.readBlockedUntil > 0) {
      quotaState.readBlockedUntil = 0;
      quotaState.readCooldownMs = INITIAL_QUOTA_COOLDOWN_MS;
      quotaState.reason = quotaState.writeBlockedUntil > Date.now() ? 'write' : null;
      persistQuotaState(quotaState);
      changed = true;
    }
  } else if (scope === 'write') {
    if (quotaState.writeBlockedUntil > 0) {
      quotaState.writeBlockedUntil = 0;
      quotaState.writeCooldownMs = INITIAL_QUOTA_COOLDOWN_MS;
      quotaState.reason = quotaState.readBlockedUntil > Date.now() ? 'read' : null;
      persistQuotaState(quotaState);
      changed = true;
    }
  }

  if (changed) {
    notifyQuotaListeners();
  }
}

export function isFirestoreQuotaBlocked(kind: 'read' | 'write' | 'any' = 'any'): boolean {
  const expired = refreshQuotaDayAndExpiry();
  if (expired) {
    notifyQuotaListeners();
  }
  const now = Date.now();
  if (kind === 'read') return now < quotaState.readBlockedUntil;
  if (kind === 'write') return now < quotaState.writeBlockedUntil;
  return now < quotaState.readBlockedUntil || now < quotaState.writeBlockedUntil;
}

export function getFirestoreQuotaStatus(): FirestoreQuotaStatus {
  return buildQuotaStatus();
}

export function subscribeFirestoreStatus(
  cb: (status: FirestoreQuotaStatus) => void
): () => void {
  statusListeners.add(cb);
  cb(buildQuotaStatus());
  return () => {
    statusListeners.delete(cb);
  };
}

async function withFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 8000,
  kind: 'read' | 'write' = 'read'
): Promise<T> {
  // Attach background observer so delayed SDK rejections (e.g. resource-exhausted after backoff)
  // never become unhandled rejections and always trip the circuit breaker.
  void promise.catch((underlyingErr) => {
    if (isFirestoreQuotaError(underlyingErr)) {
      markFirestoreQuotaExceeded(underlyingErr, kind);
    }
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('firestore-operation-timeout'));
        }, Math.max(timeoutMs, kind === 'write' ? 9500 : 7500));
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

let monotonicIdSeq = 0;

function generateValidId(prefix: string): string {
  monotonicIdSeq = (monotonicIdSeq + 1) % (36 ** 4);
  const timeTag = Date.now().toString(36).padStart(9, '0');
  const seqTag = monotonicIdSeq.toString(36).padStart(4, '0');
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 10);
  const candidate = `${prefix}_${timeTag}_${seqTag}_${randomPart}`.slice(0, BLUEPRINT_LIMITS.ID_MAX);
  return candidate.replace(/[^a-zA-Z0-9_-]/g, '_');
}

const conversationWriteQueues = new Map<string, Promise<unknown>>();

function enqueueConversationWrite<T>(
  uid: string,
  conversationId: string,
  task: () => Promise<T>
): Promise<T> {
  const key = `${uid}:${conversationId}`;
  const prev = conversationWriteQueues.get(key) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(task);
  const cleanupPromise = next.finally(() => {
    if (conversationWriteQueues.get(key) === cleanupPromise) {
      conversationWriteQueues.delete(key);
    }
  });
  conversationWriteQueues.set(key, cleanupPromise);
  return next;
}

function normalizeRemoteConversation(
  raw: Conversation,
  fallbackMap?: Map<string, Conversation>
): Conversation {
  const cached = fallbackMap?.get(raw.id);
  const embeddedMs = extractEmbeddedTimestampMsFromId(raw.id);
  const fallbackMs =
    getTimestampMillis(cached?.updatedAt ?? cached?.createdAt, 0) ||
    embeddedMs ||
    Date.now();
  const createdAt =
    raw.createdAt && typeof raw.createdAt.toMillis === 'function'
      ? raw.createdAt
      : cached?.createdAt ?? makeTimestampFromMillis(fallbackMs);
  const updatedAt =
    raw.updatedAt && typeof raw.updatedAt.toMillis === 'function'
      ? raw.updatedAt
      : cached?.updatedAt ?? createdAt;
  return {
    ...raw,
    createdAt,
    updatedAt,
  };
}

function normalizeRemoteMessage(
  raw: ChatMessage,
  fallbackMap?: Map<string, ChatMessage>
): ChatMessage {
  const cached = fallbackMap?.get(raw.id);
  const embeddedMs = extractEmbeddedTimestampMsFromId(raw.id);
  const fallbackMs = getTimestampMillis(cached?.createdAt, 0) || embeddedMs || Date.now();
  const createdAt =
    raw.createdAt && typeof raw.createdAt.toMillis === 'function'
      ? raw.createdAt
      : cached?.createdAt ?? makeTimestampFromMillis(fallbackMs);
  return {
    ...raw,
    createdAt,
  };
}

function normalizeRemoteGeneratedImage(
  raw: FirestoreGeneratedImageRecord,
  fallbackMap?: Map<string, FirestoreGeneratedImageRecord>
): FirestoreGeneratedImageRecord {
  const cached = fallbackMap?.get(raw.id);
  const fallbackMs = getTimestampMillis(cached?.createdAt, 0) || Date.now();
  const createdAt =
    raw.createdAt && typeof raw.createdAt.toMillis === 'function'
      ? raw.createdAt
      : cached?.createdAt ?? makeTimestampFromMillis(fallbackMs);
  return {
    ...raw,
    createdAt,
  };
}

async function syncConversationSql(
  path: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: Record<string, unknown>
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  if (!getConnectivitySnapshot().isOnline) return false;
  try {
    const token = await user.getIdToken();
    const res = await fetch(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return res.ok;
  } catch {
    // Best-effort secondary PostgreSQL persistence
    return false;
  }
}

export async function fetchSqlConversationsFallback(uid: string): Promise<Conversation[]> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid || !user.emailVerified) return [];
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/conversations', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      conversations?: Array<{
        id: string;
        userId: string;
        title: string;
        categoryId: CategoryId;
        messageCount: number;
        pinned?: boolean;
        archived?: boolean;
        createdAtMs: number;
        updatedAtMs: number;
      }>;
    };
    if (!Array.isArray(data.conversations)) return [];
    return data.conversations.map((c) => ({
      id: c.id,
      userId: c.userId,
      title: c.title,
      categoryId: c.categoryId || 'general',
      messageCount: c.messageCount ?? 0,
      ...(c.pinned ? { pinned: true } : {}),
      ...(c.archived ? { archived: true } : {}),
      createdAt: makeTimestampFromMillis(c.createdAtMs || Date.now()),
      updatedAt: makeTimestampFromMillis(c.updatedAtMs || Date.now()),
    }));
  } catch {
    return [];
  }
}

export async function fetchSqlMessagesFallback(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid || !user.emailVerified) return [];
  try {
    const token = await user.getIdToken();
    const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      messages?: Array<{
        id: string;
        conversationId: string;
        userId: string;
        role: 'user' | 'model';
        content: string;
        clientTimestampMs?: number | null;
        createdAtMs: number;
      }>;
    };
    if (!Array.isArray(data.messages)) return [];
    return data.messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      userId: m.userId,
      role: m.role === 'user' ? 'user' : 'model',
      content: m.content,
      createdAt: makeTimestampFromMillis(m.clientTimestampMs || m.createdAtMs || Date.now()),
    }));
  } catch {
    return [];
  }
}

function sanitizeString(value: string, maxLength: number, fallback: string): string {
  const trimmed = value.trim().slice(0, maxLength);
  return trimmed.length > 0 ? trimmed : fallback;
}

export function buildConversationTitleFromPrompt(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'Nova conversa';
  if (singleLine.length <= 54) return singleLine;
  return `${singleLine.slice(0, 51).trim()}...`;
}

async function ensureRemoteUserProfileDoc(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (confirmedRemoteProfileUids.has(user.uid)) return true;
  if (isFirestoreQuotaBlocked('read')) return false;

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await withFirestoreTimeout(getDocFromServer(userRef), 6000, 'read');
    if (snap.exists()) {
      const data = snap.data({ serverTimestamps: 'estimate' }) as UserProfile;
      setCachedProfile(user.uid, data);
      confirmedRemoteProfileUids.add(user.uid);
      clearFirestoreQuotaExceeded('read');
      return true;
    }

    const cached = getCachedProfile(user.uid);
    const email = sanitizeString(
      user.email ?? cached?.email ?? 'utilizador@luc.ai',
      BLUEPRINT_LIMITS.EMAIL_MAX,
      'utilizador@luc.ai'
    );
    const fallbackName = email.split('@')[0] || 'Utilizador';
    const displayName = sanitizeString(
      cached?.displayName || user.displayName || fallbackName,
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
      'Utilizador'
    );
    const preferredLanguage: PreferredLanguage = cached?.preferredLanguage ?? 'pt';
    const lastActiveConversationId = cached?.lastActiveConversationId ?? '';

    const localProfile: UserProfile = {
      uid: user.uid,
      email,
      displayName,
      preferredLanguage,
      lastActiveConversationId,
      createdAt: cached?.createdAt ?? Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    setCachedProfile(user.uid, localProfile);

    if (isFirestoreQuotaBlocked('write')) {
      recordWriteAvoided(1);
      return false;
    }

    await withFirestoreTimeout(
      setDoc(userRef, {
        uid: user.uid,
        email,
        displayName,
        preferredLanguage,
        lastActiveConversationId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      8000,
      'write'
    );
    confirmedRemoteProfileUids.add(user.uid);
    clearFirestoreQuotaExceeded('write');
    return true;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'write');
      return false;
    }
    if (isTransientNetworkError(error)) {
      return false;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
    return false;
  }
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const cached = getCachedProfile(user.uid);
  if (cached) {
    metrics.readsSavedByCache += 1;
    if (!confirmedRemoteProfileUids.has(user.uid)) {
      void ensureRemoteUserProfileDoc(user).catch(() => false);
    }
    return;
  }
  await ensureRemoteUserProfileDoc(user);
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const existingUnsub = activeProfileUnsubs.get(uid);
  if (existingUnsub) {
    existingUnsub();
    activeProfileUnsubs.delete(uid);
  }

  const cached = getCachedProfile(uid);
  if (cached) {
    metrics.readsSavedByCache += 1;
    onData(cached);
  }

  if (isFirestoreQuotaBlocked('read')) {
    updateActiveListenersCount();
    return () => {};
  }

  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const unsub = onSnapshot(
    ref,
    (snap) => {
      if (!snap.metadata.fromCache) {
        clearFirestoreQuotaExceeded('read');
      }
      if (!snap.exists()) {
        onData(cached ?? null);
        return;
      }
      if (!snap.metadata.fromCache) {
        confirmedRemoteProfileUids.add(uid);
      }
      const data = snap.data({ serverTimestamps: 'estimate' }) as UserProfile;
      setCachedProfile(uid, data);
      onData(data);
    },
    (error) => {
      if (isFirestoreQuotaError(error)) {
        markFirestoreQuotaExceeded(error, 'read');
        unsub();
        activeProfileUnsubs.delete(uid);
        updateActiveListenersCount();
        return;
      }
      if (isPermissionError(error)) {
        try {
          handleFirestoreError(error, OperationType.GET, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
        return;
      }
      if (isTransientNetworkError(error)) {
        return;
      }
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  );

  activeProfileUnsubs.set(uid, unsub);
  updateActiveListenersCount();

  return () => {
    const current = activeProfileUnsubs.get(uid);
    if (current === unsub) {
      activeProfileUnsubs.delete(uid);
    }
    unsub();
    updateActiveListenersCount();
  };
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<{
    displayName: string;
    preferredLanguage: PreferredLanguage;
    lastActiveConversationId: string;
  }>
): Promise<void> {
  const cached = getCachedProfile(uid);
  const normalizedDisplayName =
    updates.displayName !== undefined
      ? sanitizeString(updates.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Utilizador')
      : undefined;
  const normalizedConvId =
    updates.lastActiveConversationId !== undefined
      ? (() => {
          const cleanId = updates.lastActiveConversationId.slice(0, BLUEPRINT_LIMITS.ID_MAX);
          return cleanId && BLUEPRINT_LIMITS.ID_REGEX.test(cleanId) ? cleanId : '';
        })()
      : undefined;

  if (cached) {
    const nothingChanged =
      (normalizedDisplayName === undefined || normalizedDisplayName === cached.displayName) &&
      (updates.preferredLanguage === undefined ||
        updates.preferredLanguage === cached.preferredLanguage) &&
      (normalizedConvId === undefined || normalizedConvId === cached.lastActiveConversationId);
    if (nothingChanged) {
      recordWriteAvoided(1);
      return;
    }

    setCachedProfile(uid, {
      ...cached,
      ...(normalizedDisplayName !== undefined ? { displayName: normalizedDisplayName } : {}),
      ...(updates.preferredLanguage !== undefined ? { preferredLanguage: updates.preferredLanguage } : {}),
      ...(normalizedConvId !== undefined ? { lastActiveConversationId: normalizedConvId } : {}),
      updatedAt: Timestamp.now(),
    });
  }

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  const path = `users/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (normalizedDisplayName !== undefined) {
    payload.displayName = normalizedDisplayName;
  }
  if (updates.preferredLanguage !== undefined) {
    payload.preferredLanguage = updates.preferredLanguage;
  }
  if (normalizedConvId !== undefined) {
    payload.lastActiveConversationId = normalizedConvId;
  }

  try {
    if (!confirmedRemoteProfileUids.has(uid) && auth.currentUser?.uid === uid) {
      const ready = await ensureRemoteUserProfileDoc(auth.currentUser);
      if (!ready) return;
    }
    await withFirestoreTimeout(updateDoc(doc(db, 'users', uid), payload), 8000, 'write');
    confirmedRemoteProfileUids.add(uid);
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if ((isPermissionError(error) || isNotFoundError(error)) && auth.currentUser?.uid === uid) {
      confirmedRemoteProfileUids.delete(uid);
      const healed = await ensureRemoteUserProfileDoc(auth.currentUser);
      if (healed) {
        try {
          await withFirestoreTimeout(updateDoc(doc(db, 'users', uid), payload), 8000, 'write');
          return;
        } catch {
          return;
        }
      }
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    throw error;
  }
}

export function subscribeConversations(
  uid: string,
  pageLimit: number,
  onData: (result: {
    conversations: Conversation[];
    hasMore: boolean;
    fromCache: boolean;
  }) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const existingUnsub = activeConvUnsubs.get(uid);
  if (existingUnsub) {
    existingUnsub();
    activeConvUnsubs.delete(uid);
  }

  const cachedList = getCachedConversations(uid);
  if (cachedList.length > 0) {
    metrics.readsSavedByCache += cachedList.length;
    onData({
      conversations: cachedList.slice(0, pageLimit),
      hasMore: cachedList.length > pageLimit,
      fromCache: true,
    });
  }

  if (isFirestoreQuotaBlocked('read')) {
    if (cachedList.length === 0) {
      onData({ conversations: [], hasMore: false, fromCache: true });
    }
    updateActiveListenersCount();
    return () => {};
  }

  let disposed = false;
  let innerUnsub: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let targetConflictRetries = 0;

  const detachInner = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (innerUnsub) {
      if (activeConvUnsubs.get(uid) === innerUnsub) {
        activeConvUnsubs.delete(uid);
      }
      try {
        innerUnsub();
      } catch {
        // Ignore
      }
      innerUnsub = null;
    }
    updateActiveListenersCount();
  };

  const attachListener = (useFallbackQuery: boolean) => {
    if (disposed) return;
    detachInner();

    const q = useFallbackQuery
      ? query(
          collection(db, 'conversations'),
          where('userId', '==', uid),
          limit(300)
        )
      : query(
          collection(db, 'conversations'),
          where('userId', '==', uid),
          orderBy('updatedAt', 'desc'),
          limit(pageLimit + 1)
        );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        if (disposed) return;
        targetConflictRetries = 0;
        const isFromCache = Boolean(snapshot.metadata.fromCache);
        if (!isFromCache) {
          clearFirestoreQuotaExceeded('read');
          for (const d of snapshot.docs) {
            confirmedRemoteConversationIds.add(`${uid}:${d.id}`);
          }
        }
        const prevCached = getCachedConversations(uid);
        const prevCachedMap = new Map(prevCached.map((c) => [c.id, c]));
        const docs = snapshot.docs.map((d) =>
          normalizeRemoteConversation(
            d.data({ serverTimestamps: 'estimate' }) as Conversation,
            prevCachedMap
          )
        );
        if (useFallbackQuery) {
          docs.sort(compareConversationsNewestFirst);
        }

        // Deduplicate by id and merge locally cached & pending-offline conversations
        const nowMs = Date.now();
        const pendingSync = getPendingOfflineSnapshotSync(uid);
        const filteredPrevCached = prevCached.filter((c) => !pendingSync.deletedConvIds.has(c.id));

        if ((isFromCache || !getConnectivitySnapshot().isOnline) && docs.length === 0 && filteredPrevCached.length > 0) {
          onData({
            conversations: filteredPrevCached.slice(0, pageLimit),
            hasMore: filteredPrevCached.length > pageLimit,
            fromCache: true,
          });
          return;
        }

        const mergedMap = new Map<string, Conversation>();
        const remotePage = useFallbackQuery ? docs : docs.slice(0, pageLimit);
        for (const conv of remotePage) {
          if (conv && conv.id && conv.userId === uid && !pendingSync.deletedConvIds.has(conv.id)) {
            mergedMap.set(conv.id, conv);
          }
        }
        const allowOlderPagesFromCache = !useFallbackQuery && docs.length > pageLimit;
        for (const cachedConv of filteredPrevCached) {
          if (!cachedConv || cachedConv.userId !== uid) continue;
          if (!mergedMap.has(cachedConv.id)) {
            const updatedAtMs = getTimestampMillis(cachedConv.updatedAt, 0);
            const keepCachedConv =
              pendingSync.pendingConvIds.has(cachedConv.id) ||
              nowMs - updatedAtMs < 30_000 ||
              ((isFromCache || allowOlderPagesFromCache) && cachedConv.messageCount > 0);
            if (keepCachedConv) {
              mergedMap.set(cachedConv.id, cachedConv);
            }
          }
        }

        const merged = Array.from(mergedMap.values()).sort(compareConversationsNewestFirst);

        setCachedConversations(uid, useFallbackQuery ? (docs.length > 0 ? merged : filteredPrevCached) : merged);
        const hasMore = useFallbackQuery
          ? merged.length > pageLimit
          : docs.length > pageLimit || merged.length > pageLimit;

        onData({
          conversations: merged.slice(0, pageLimit),
          hasMore,
          fromCache: isFromCache,
        });
      },
      (error) => {
        if (disposed) return;
        if (!useFallbackQuery && isMissingIndexError(error)) {
          conversationsIndexUnavailable = true;
          writeSessionFlag(CONV_NO_INDEX_KEY, true);
          attachListener(true);
          return;
        }
        if (isTargetIdConflictError(error) && targetConflictRetries < 2) {
          targetConflictRetries += 1;
          detachInner();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!disposed) {
              attachListener(conversationsIndexUnavailable);
            }
          }, 260 * targetConflictRetries);
          return;
        }
        if (isFirestoreQuotaError(error)) {
          markFirestoreQuotaExceeded(error, 'read');
          detachInner();
          if (cachedList.length === 0) {
            onData({ conversations: [], hasMore: false, fromCache: true });
          }
          return;
        }
        if (isPermissionError(error)) {
          try {
            handleFirestoreError(error, OperationType.LIST, 'conversations');
          } catch (wrapped) {
            onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
          return;
        }
        if (isTransientNetworkError(error)) {
          if (cachedList.length === 0) {
            onData({ conversations: [], hasMore: false, fromCache: true });
          }
          return;
        }
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    );

    innerUnsub = unsub;
    activeConvUnsubs.set(uid, unsub);
    updateActiveListenersCount();
  };

  attachListener(conversationsIndexUnavailable);

  return () => {
    disposed = true;
    detachInner();
  };
}

export function subscribeLatestMessages(
  uid: string,
  conversationId: string,
  onData: (result: {
    messages: ChatMessage[];
    hasMoreOlder: boolean;
    oldestCursor: QueryDocumentSnapshot<DocumentData> | null;
    fromCache: boolean;
  }) => void,
  onError: (err: Error) => void
): Unsubscribe {
  // Always ensure no duplicate message listeners remain open
  for (const [key, unsub] of activeMessageUnsubs.entries()) {
    try {
      unsub();
    } catch {
      // Ignore
    }
    activeMessageUnsubs.delete(key);
  }

  const cachedMsgs = getCachedMessages(uid, conversationId);
  if (cachedMsgs.length > 0) {
    metrics.readsSavedByCache += cachedMsgs.length;
    onData({
      messages: cachedMsgs.slice(-INITIAL_MESSAGES_LIMIT),
      hasMoreOlder: cachedMsgs.length > INITIAL_MESSAGES_LIMIT,
      oldestCursor: null,
      fromCache: true,
    });
  }

  if (isFirestoreQuotaBlocked('read')) {
    if (cachedMsgs.length === 0) {
      onData({
        messages: [],
        hasMoreOlder: false,
        oldestCursor: null,
        fromCache: true,
      });
    }
    updateActiveListenersCount();
    return () => {};
  }

  const listenerKey = `${uid}::${conversationId}`;
  let disposed = false;
  let innerUnsub: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let targetConflictRetries = 0;

  const detachInner = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (innerUnsub) {
      if (activeMessageUnsubs.get(listenerKey) === innerUnsub) {
        activeMessageUnsubs.delete(listenerKey);
      }
      try {
        innerUnsub();
      } catch {
        // Ignore
      }
      innerUnsub = null;
    }
    updateActiveListenersCount();
  };

  const attachListener = (useFallbackQuery: boolean) => {
    if (disposed) return;
    detachInner();

    const q = useFallbackQuery
      ? query(
          collection(db, 'conversations', conversationId, 'messages'),
          where('userId', '==', uid),
          limit(1000)
        )
      : query(
          collection(db, 'conversations', conversationId, 'messages'),
          where('userId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(INITIAL_MESSAGES_LIMIT + 1)
        );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        if (disposed) return;
        targetConflictRetries = 0;
        const isFromCache = Boolean(snapshot.metadata.fromCache);
        if (!isFromCache) {
          clearFirestoreQuotaExceeded('read');
        }

        const prevCached = getCachedMessages(uid, conversationId);
        const prevCachedMap = new Map(prevCached.map((m) => [m.id, m]));
        const nowMs = Date.now();

        if (useFallbackQuery) {
          const allDocs = snapshot.docs.map((d) =>
            normalizeRemoteMessage(
              d.data({ serverTimestamps: 'estimate' }) as ChatMessage,
              prevCachedMap
            )
          );
          if (isFromCache && allDocs.length === 0 && prevCached.length > 0) {
            onData({
              messages: prevCached.slice(-INITIAL_MESSAGES_LIMIT),
              hasMoreOlder: prevCached.length > INITIAL_MESSAGES_LIMIT,
              oldestCursor: null,
              fromCache: true,
            });
            return;
          }

          // Merge authoritative remote docs with locally cached & pending-offline messages
          const pendingSync = getPendingOfflineSnapshotSync(uid);
          const mergedMap = new Map<string, ChatMessage>();
          for (const remoteMsg of allDocs) {
            if (remoteMsg && remoteMsg.id && remoteMsg.userId === uid) {
              mergedMap.set(remoteMsg.id, remoteMsg);
            }
          }
          for (const cachedMsg of prevCached) {
            if (!cachedMsg || cachedMsg.userId !== uid) continue;
            if (!mergedMap.has(cachedMsg.id)) {
              const msgMs = getTimestampMillis(cachedMsg.createdAt, 0);
              const isRecentlyWritten = nowMs - msgMs < 30_000;
              const isPendingOffline =
                pendingSync.pendingMsgIds.has(cachedMsg.id) ||
                pendingSync.pendingConvIds.has(conversationId);
              const parentNotYetSynced =
                allDocs.length === 0 && !confirmedRemoteConversationIds.has(`${uid}:${conversationId}`);
              if (isRecentlyWritten || isPendingOffline || parentNotYetSynced) {
                mergedMap.set(cachedMsg.id, cachedMsg);
              }
            }
          }

          const effectiveDocs = Array.from(mergedMap.values()).sort(compareChatMessagesChronologically);

          setCachedMessages(uid, conversationId, effectiveDocs);
          const sliced = effectiveDocs.slice(-INITIAL_MESSAGES_LIMIT);
          onData({
            messages: sliced,
            hasMoreOlder: effectiveDocs.length > INITIAL_MESSAGES_LIMIT,
            oldestCursor: null,
            fromCache: isFromCache,
          });
          return;
        }

        if ((isFromCache || !getConnectivitySnapshot().isOnline) && snapshot.docs.length === 0 && prevCached.length > 0) {
          onData({
            messages: prevCached.slice(-INITIAL_MESSAGES_LIMIT),
            hasMoreOlder: prevCached.length > INITIAL_MESSAGES_LIMIT,
            oldestCursor: null,
            fromCache: true,
          });
          return;
        }

        const hasMoreOlder = snapshot.docs.length > INITIAL_MESSAGES_LIMIT;
        const pageDesc = snapshot.docs.slice(0, INITIAL_MESSAGES_LIMIT);
        const oldestCursor = pageDesc.length > 0 ? pageDesc[pageDesc.length - 1] : null;
        const chronological = [...pageDesc]
          .reverse()
          .map((d) =>
            normalizeRemoteMessage(
              d.data({ serverTimestamps: 'estimate' }) as ChatMessage,
              prevCachedMap
            )
          );

        // Preserve older already-cached messages + pending-offline messages + newest live messages
        const pendingSync = getPendingOfflineSnapshotSync(uid);
        const mergedMap = new Map<string, ChatMessage>();
        for (const m of prevCached) {
          if (m && m.id && m.userId === uid) mergedMap.set(m.id, m);
        }
        for (const m of chronological) {
          if (m && m.id && m.userId === uid) mergedMap.set(m.id, m);
        }
        const merged = Array.from(mergedMap.values()).sort(compareChatMessagesChronologically);
        setCachedMessages(uid, conversationId, merged);

        const visibleMap = new Map<string, ChatMessage>();
        for (const m of chronological) {
          if (m && m.id && m.userId === uid) visibleMap.set(m.id, m);
        }
        for (const cachedMsg of prevCached) {
          if (!cachedMsg || cachedMsg.userId !== uid) continue;
          if (!visibleMap.has(cachedMsg.id)) {
            const msgMs = getTimestampMillis(cachedMsg.createdAt, 0);
            const isPendingOffline =
              pendingSync.pendingMsgIds.has(cachedMsg.id) ||
              pendingSync.pendingConvIds.has(conversationId);
            if (
              nowMs - msgMs < 30_000 ||
              isPendingOffline ||
              (chronological.length === 0 && !confirmedRemoteConversationIds.has(`${uid}:${conversationId}`))
            ) {
              visibleMap.set(cachedMsg.id, cachedMsg);
            }
          }
        }
        const visibleLatest = Array.from(visibleMap.values())
          .sort(compareChatMessagesChronologically)
          .slice(-INITIAL_MESSAGES_LIMIT);

        onData({
          messages: visibleLatest,
          hasMoreOlder:
            hasMoreOlder ||
            (chronological.length === 0 && prevCached.length > INITIAL_MESSAGES_LIMIT),
          oldestCursor,
          fromCache: isFromCache,
        });
      },
      (error) => {
        if (disposed) return;
        if (!useFallbackQuery && isMissingIndexError(error)) {
          messagesIndexUnavailable = true;
          writeSessionFlag(MSG_NO_INDEX_KEY, true);
          attachListener(true);
          return;
        }
        if (isTargetIdConflictError(error) && targetConflictRetries < 2) {
          targetConflictRetries += 1;
          detachInner();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!disposed) {
              attachListener(messagesIndexUnavailable);
            }
          }, 260 * targetConflictRetries);
          return;
        }
        if (isFirestoreQuotaError(error)) {
          markFirestoreQuotaExceeded(error, 'read');
          detachInner();
          if (cachedMsgs.length === 0) {
            onData({
              messages: [],
              hasMoreOlder: false,
              oldestCursor: null,
              fromCache: true,
            });
          }
          return;
        }
        if (isPermissionError(error)) {
          try {
            handleFirestoreError(
              error,
              OperationType.LIST,
              `conversations/${conversationId}/messages`
            );
          } catch (wrapped) {
            onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
          return;
        }
        if (isTransientNetworkError(error)) {
          if (cachedMsgs.length === 0) {
            onData({
              messages: [],
              hasMoreOlder: false,
              oldestCursor: null,
              fromCache: true,
            });
          }
          return;
        }
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    );

    innerUnsub = unsub;
    activeMessageUnsubs.set(listenerKey, unsub);
    updateActiveListenersCount();
  };

  attachListener(messagesIndexUnavailable);

  return () => {
    disposed = true;
    detachInner();
  };
}

export async function loadOlderMessages(params: {
  uid: string;
  conversationId: string;
  oldestCursor: QueryDocumentSnapshot<DocumentData> | null;
  currentlyLoadedIds: Set<string>;
  currentlyLoadedCount: number;
}): Promise<{
  olderMessages: ChatMessage[];
  hasMoreOlder: boolean;
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
}> {
  const { uid, conversationId, oldestCursor, currentlyLoadedIds, currentlyLoadedCount } = params;

  // Check local cache first so previously fetched older messages cost 0 Firestore reads
  const cachedAll = getCachedMessages(uid, conversationId);
  const olderInCache = cachedAll.filter((m) => !currentlyLoadedIds.has(m.id));
  if (olderInCache.length > 0 && (!oldestCursor || messagesIndexUnavailable)) {
    metrics.readsSavedByCache += olderInCache.length;
    const slice = olderInCache.slice(-OLDER_MESSAGES_PAGE_SIZE);
    return {
      olderMessages: slice,
      hasMoreOlder: olderInCache.length > slice.length,
      nextCursor: oldestCursor,
    };
  }

  if (isFirestoreQuotaBlocked('read')) {
    const remainingLocal = cachedAll.slice(
      0,
      Math.max(0, cachedAll.length - currentlyLoadedCount)
    );
    const slice = remainingLocal.slice(-OLDER_MESSAGES_PAGE_SIZE);
    return {
      olderMessages: slice,
      hasMoreOlder: remainingLocal.length > slice.length,
      nextCursor: oldestCursor,
    };
  }

  if (!oldestCursor || messagesIndexUnavailable) {
    try {
      const fallbackSnap = await withFirestoreTimeout(
        getDocs(
          query(
            collection(db, 'conversations', conversationId, 'messages'),
            where('userId', '==', uid),
            limit(1000)
          )
        ),
        9000,
        'read'
      );
      const cachedMap = new Map(cachedAll.map((m) => [m.id, m]));
      const allSorted = fallbackSnap.docs
        .map((d) =>
          normalizeRemoteMessage(
            d.data({ serverTimestamps: 'estimate' }) as ChatMessage,
            cachedMap
          )
        )
        .sort(compareChatMessagesChronologically);
      setCachedMessages(uid, conversationId, allSorted);
      const remaining = allSorted.filter((m) => !currentlyLoadedIds.has(m.id));
      const slice = remaining.slice(-OLDER_MESSAGES_PAGE_SIZE);
      return {
        olderMessages: slice,
        hasMoreOlder: remaining.length > slice.length,
        nextCursor: null,
      };
    } catch {
      const remainingLocal = cachedAll.slice(
        0,
        Math.max(0, cachedAll.length - currentlyLoadedCount)
      );
      const slice = remainingLocal.slice(-OLDER_MESSAGES_PAGE_SIZE);
      return {
        olderMessages: slice,
        hasMoreOlder: remainingLocal.length > slice.length,
        nextCursor: oldestCursor,
      };
    }
  }

  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      startAfter(oldestCursor),
      limit(OLDER_MESSAGES_PAGE_SIZE + 1)
    );
    const snap = await withFirestoreTimeout(getDocs(q), 9000, 'read');
    clearFirestoreQuotaExceeded('read');

    const cachedMap = new Map(cachedAll.map((m) => [m.id, m]));
    const hasMoreOlder = snap.docs.length > OLDER_MESSAGES_PAGE_SIZE;
    const pageDesc = snap.docs.slice(0, OLDER_MESSAGES_PAGE_SIZE);
    const nextCursor = pageDesc.length > 0 ? pageDesc[pageDesc.length - 1] : null;
    const chronological = [...pageDesc]
      .reverse()
      .map((d) =>
        normalizeRemoteMessage(
          d.data({ serverTimestamps: 'estimate' }) as ChatMessage,
          cachedMap
        )
      )
      .filter((m) => !currentlyLoadedIds.has(m.id));

    if (chronological.length > 0) {
      const mergedMap = new Map<string, ChatMessage>();
      for (const m of chronological) mergedMap.set(m.id, m);
      for (const m of cachedAll) mergedMap.set(m.id, m);
      const merged = Array.from(mergedMap.values()).sort(compareChatMessagesChronologically);
      setCachedMessages(uid, conversationId, merged);
    }

    return {
      olderMessages: chronological,
      hasMoreOlder,
      nextCursor,
    };
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'read');
      return { olderMessages: [], hasMoreOlder: false, nextCursor: oldestCursor };
    }
    if (isMissingIndexError(error)) {
      messagesIndexUnavailable = true;
      writeSessionFlag(MSG_NO_INDEX_KEY, true);
      return { olderMessages: [], hasMoreOlder: false, nextCursor: oldestCursor };
    }
    if (isPermissionError(error)) {
      handleFirestoreError(
        error,
        OperationType.LIST,
        `conversations/${conversationId}/messages`
      );
    }
    throw error;
  }
}

async function checkParentConversationExistsOnServer(
  uid: string,
  conversationId: string,
  forceServerCheck = false
): Promise<'exists' | 'missing' | 'offline'> {
  const key = `${uid}:${conversationId}`;
  if (!forceServerCheck && confirmedRemoteConversationIds.has(key)) {
    return 'exists';
  }
  if (isFirestoreQuotaBlocked('read')) {
    return 'offline';
  }

  try {
    const serverSnap = await withFirestoreTimeout(
      getDocFromServer(doc(db, 'conversations', conversationId)),
      6500,
      'read'
    );
    clearFirestoreQuotaExceeded('read');
    if (serverSnap.exists()) {
      const data = serverSnap.data() as Partial<Conversation> | undefined;
      if (!data?.userId || data.userId === uid) {
        confirmedRemoteConversationIds.add(key);
        return 'exists';
      }
      return 'offline';
    }
    confirmedRemoteConversationIds.delete(key);
    return 'missing';
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'read');
      return 'offline';
    }
    if (isTransientNetworkError(error)) {
      return 'offline';
    }
    return 'offline';
  }
}

const VALID_CATEGORY_IDS: ReadonlySet<string> = new Set([
  'general',
  'math',
  'physics',
  'chemistry',
  'programming',
  'writing',
  'business',
  'ebooks',
  'studies',
]);

async function createParentConversationOnServer(params: {
  uid: string;
  conversationId: string;
  title: string;
  categoryId: CategoryId;
  initialMessageCount: number;
}): Promise<boolean> {
  const { uid, conversationId, title, categoryId, initialMessageCount } = params;
  const safeCategoryId: CategoryId = VALID_CATEGORY_IDS.has(categoryId) ? categoryId : 'general';
  const convRef = doc(db, 'conversations', conversationId);
  const clampedCount = Math.max(0, Math.min(1, initialMessageCount));
  await withFirestoreTimeout(
    setDoc(convRef, {
      id: conversationId,
      userId: uid,
      title: sanitizeString(title, BLUEPRINT_LIMITS.TITLE_MAX, 'Nova conversa'),
      categoryId: safeCategoryId,
      messageCount: clampedCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
    8000,
    'write'
  );
  confirmedRemoteConversationIds.add(`${uid}:${conversationId}`);
  return true;
}

export async function createConversationWithId(
  uid: string,
  conversationId: string,
  categoryId: CategoryId,
  initialTitle = 'Nova conversa'
): Promise<string> {
  const path = `conversations/${conversationId}`;
  const cleanTitle = sanitizeString(initialTitle, BLUEPRINT_LIMITS.TITLE_MAX, 'Nova conversa');
  const existingCached = getCachedConversations(uid);
  const maxExistingMs = existingCached.reduce(
    (max, c) => Math.max(max, getTimestampMillis(c.updatedAt ?? c.createdAt, 0)),
    0
  );
  const nowMs = Math.max(Date.now(), maxExistingMs + 1);
  const nowTs = makeTimestampFromMillis(nowMs);

  upsertCachedConversation(uid, {
    id: conversationId,
    userId: uid,
    title: cleanTitle,
    categoryId,
    messageCount: 0,
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  void syncConversationSql('/api/conversations/sync', 'POST', {
    conversation: {
      id: conversationId,
      title: cleanTitle,
      categoryId,
      messageCount: 0,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  });

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return conversationId;
  }

  try {
    await createParentConversationOnServer({
      uid,
      conversationId,
      title: cleanTitle,
      categoryId,
      initialMessageCount: 0,
    });
    clearFirestoreQuotaExceeded('write');
    return conversationId;
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return conversationId;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    throw error;
  }
}

async function ensureCachedConversationOnServerAndRetryUpdate(
  uid: string,
  conversationId: string,
  updatePayload: Record<string, unknown>,
  fallbackCategoryId: CategoryId = 'general'
): Promise<boolean> {
  const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId, true);
  if (serverStatus === 'offline') return false;
  if (serverStatus === 'missing') {
    const cached = getCachedConversations(uid).find((c) => c.id === conversationId);
    await createParentConversationOnServer({
      uid,
      conversationId,
      title: cached?.title || 'Nova conversa',
      categoryId: cached?.categoryId ?? fallbackCategoryId,
      initialMessageCount: Math.min(cached?.messageCount ?? 0, 1),
    });
  }
  await withFirestoreTimeout(
    updateDoc(doc(db, 'conversations', conversationId), updatePayload),
    8000,
    'write'
  );
  return true;
}

export async function updateConversationCategory(
  uid: string,
  conversationId: string,
  categoryId: CategoryId
): Promise<void> {
  const existing = getCachedConversations(uid).find((c) => c.id === conversationId);
  if (existing) {
    if (existing.categoryId === categoryId) {
      recordWriteAvoided(1);
      return;
    }
    upsertCachedConversation(uid, {
      ...existing,
      categoryId,
      updatedAt: Timestamp.now(),
    });
  }

  void syncConversationSql(`/api/conversations/${encodeURIComponent(conversationId)}`, 'PATCH', {
    categoryId,
  });

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  const path = `conversations/${conversationId}`;
  const payload = {
    categoryId,
    updatedAt: serverTimestamp(),
  };
  try {
    const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId);
    if (serverStatus === 'offline') return;
    if (serverStatus === 'missing') {
      await createParentConversationOnServer({
        uid,
        conversationId,
        title: existing?.title || 'Nova conversa',
        categoryId,
        initialMessageCount: Math.min(existing?.messageCount ?? 0, 1),
      });
      clearFirestoreQuotaExceeded('write');
      return;
    }

    await withFirestoreTimeout(
      updateDoc(doc(db, 'conversations', conversationId), payload),
      8000,
      'write'
    );
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error) || isNotFoundError(error)) {
      try {
        await ensureCachedConversationOnServerAndRetryUpdate(
          uid,
          conversationId,
          payload,
          categoryId
        );
        return;
      } catch (healErr) {
        if (isPermissionError(healErr)) {
          handleFirestoreError(healErr, OperationType.UPDATE, path);
        }
        return;
      }
    }
  }
}

export async function renameConversation(
  uid: string,
  conversationId: string,
  newTitle: string
): Promise<void> {
  const cleanTitle = sanitizeString(newTitle, BLUEPRINT_LIMITS.TITLE_MAX, 'Conversa sem título');
  const existing = getCachedConversations(uid).find((c) => c.id === conversationId);
  if (existing) {
    if (existing.title === cleanTitle) {
      recordWriteAvoided(1);
      return;
    }
    upsertCachedConversation(uid, {
      ...existing,
      title: cleanTitle,
      updatedAt: Timestamp.now(),
    });
  }

  if (!getConnectivitySnapshot().isOnline || isFirestoreQuotaBlocked('write')) {
    await enqueueOfflineMutation(uid, {
      type: 'rename_conversation',
      conversationId,
      payload: { title: cleanTitle },
    });
    if (isFirestoreQuotaBlocked('write')) recordWriteAvoided(1);
    return;
  }

  void syncConversationSql(`/api/conversations/${encodeURIComponent(conversationId)}`, 'PATCH', {
    title: cleanTitle,
  });

  const path = `conversations/${conversationId}`;
  const payload = {
    title: cleanTitle,
    updatedAt: serverTimestamp(),
  };
  try {
    const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId);
    if (serverStatus === 'offline') {
      await enqueueOfflineMutation(uid, {
        type: 'rename_conversation',
        conversationId,
        payload: { title: cleanTitle },
      });
      return;
    }
    if (serverStatus === 'missing') {
      await createParentConversationOnServer({
        uid,
        conversationId,
        title: cleanTitle,
        categoryId: existing?.categoryId ?? 'general',
        initialMessageCount: Math.min(existing?.messageCount ?? 0, 1),
      });
      clearFirestoreQuotaExceeded('write');
      return;
    }

    await withFirestoreTimeout(
      updateDoc(doc(db, 'conversations', conversationId), payload),
      8000,
      'write'
    );
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      await enqueueOfflineMutation(uid, {
        type: 'rename_conversation',
        conversationId,
        payload: { title: cleanTitle },
      });
      return;
    }
    if (isPermissionError(error) || isNotFoundError(error)) {
      try {
        await ensureCachedConversationOnServerAndRetryUpdate(uid, conversationId, payload);
        return;
      } catch (healErr) {
        if (isPermissionError(healErr)) {
          handleFirestoreError(healErr, OperationType.UPDATE, path);
        }
        return;
      }
    }
    throw error;
  }
}

export async function deleteConversation(uid: string, conversationId: string): Promise<void> {
  removeCachedConversation(uid, conversationId);

  if (!getConnectivitySnapshot().isOnline || isFirestoreQuotaBlocked('write') || isFirestoreQuotaBlocked('read')) {
    await enqueueOfflineMutation(uid, {
      type: 'delete_conversation',
      conversationId,
      payload: {},
    });
    if (isFirestoreQuotaBlocked('write')) recordWriteAvoided(1);
    return;
  }

  void syncConversationSql(`/api/conversations/${encodeURIComponent(conversationId)}`, 'DELETE');

  const path = `conversations/${conversationId}`;
  try {
    const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId);
    if (serverStatus === 'offline') {
      await enqueueOfflineMutation(uid, {
        type: 'delete_conversation',
        conversationId,
        payload: {},
      });
      return;
    }
    if (serverStatus === 'missing') {
      confirmedRemoteConversationIds.delete(`${uid}:${conversationId}`);
      return;
    }

    const messagesQuery = query(
      collection(db, 'conversations', conversationId, 'messages'),
      where('userId', '==', uid)
    );
    const messagesSnap = await withFirestoreTimeout(getDocs(messagesQuery), 8000, 'read');

    const docs = messagesSnap.docs;
    const chunkSize = 400;
    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const msgDoc of docs.slice(i, i + chunkSize)) {
        batch.delete(msgDoc.ref);
      }
      await withFirestoreTimeout(batch.commit(), 8500, 'write');
    }

    const finalBatch = writeBatch(db);
    finalBatch.delete(doc(db, 'conversations', conversationId));
    await withFirestoreTimeout(finalBatch.commit(), 8500, 'write');
    confirmedRemoteConversationIds.delete(`${uid}:${conversationId}`);
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      await enqueueOfflineMutation(uid, {
        type: 'delete_conversation',
        conversationId,
        payload: {},
      });
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    throw error;
  }
}

export async function deleteAllUserConversations(uid: string): Promise<void> {
  clearUserConversationCaches(uid);
  await clearUserOfflineSyncQueue(uid);
  if (!getConnectivitySnapshot().isOnline || isFirestoreQuotaBlocked('write') || isFirestoreQuotaBlocked('read')) {
    return;
  }

  try {
    const convsSnap = await withFirestoreTimeout(
      getDocs(query(collection(db, 'conversations'), where('userId', '==', uid), limit(50))),
      6000,
      'read'
    );
    for (const convDoc of convsSnap.docs) {
      if (isFirestoreQuotaBlocked('write')) break;
      await deleteConversation(uid, convDoc.id);
    }
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.DELETE, 'conversations');
    }
  }
}

export async function deleteUserFirestoreAccountData(uid: string): Promise<void> {
  await deleteAllUserConversations(uid);
  clearUserPrivateCache(uid, true);

  if (isFirestoreQuotaBlocked('write')) return;

  try {
    await withFirestoreTimeout(deleteDoc(doc(db, 'users', uid)), 5000, 'write');
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
    }
  }
}

export async function saveMessageToConversation(params: {
  uid: string;
  conversationId: string;
  conversationExists: boolean;
  isBrandNewConversation?: boolean;
  categoryId: CategoryId;
  role: 'user' | 'model';
  content: string;
  currentMessageCount: number;
  titleIfNewOrFirst?: string;
  saveToCloud?: boolean;
  messageId?: string;
}): Promise<string> {
  const {
    uid,
    conversationId,
    conversationExists,
    isBrandNewConversation = false,
    categoryId,
    role,
    content,
    currentMessageCount,
    titleIfNewOrFirst,
    saveToCloud = true,
    messageId: providedMessageId,
  } = params;

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('A tua sessão não está ativa. Inicia sessão novamente para guardar mensagens.');
  }

  const messageId = providedMessageId || generateValidId('msg');
  const cleanContent = sanitizeString(content, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX, '...');
  const nextCount = Math.min(currentMessageCount + 1, BLUEPRINT_LIMITS.MESSAGE_COUNT_MAX);

  // Monotonic timestamp strictly greater than any existing message in this conversation
  const existingMsgs = getCachedMessages(uid, conversationId);
  const latestExistingMsgMs = existingMsgs.reduce(
    (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
    0
  );
  const embeddedMsgMs = extractEmbeddedTimestampMsFromId(messageId);
  const monotonicMsgMs = Math.max(Date.now(), embeddedMsgMs, latestExistingMsgMs + 1);
  const msgTs = makeTimestampFromMillis(monotonicMsgMs);

  // Always update user-isolated local cache immediately
  const cachedConv = getCachedConversations(uid).find((c) => c.id === conversationId);
  const resolvedTitle = sanitizeString(
    titleIfNewOrFirst || cachedConv?.title || 'Nova conversa',
    BLUEPRINT_LIMITS.TITLE_MAX,
    'Nova conversa'
  );
  const convUpdatedMs = Math.max(
    monotonicMsgMs,
    getTimestampMillis(cachedConv?.updatedAt, 0) + 1
  );
  const convUpdatedTs = makeTimestampFromMillis(convUpdatedMs);

  upsertCachedConversation(uid, {
    id: conversationId,
    userId: uid,
    title: resolvedTitle,
    categoryId: cachedConv?.categoryId ?? categoryId,
    messageCount: nextCount,
    ...(cachedConv?.pinned !== undefined ? { pinned: cachedConv.pinned } : {}),
    ...(cachedConv?.archived !== undefined ? { archived: cachedConv.archived } : {}),
    createdAt: cachedConv?.createdAt ?? msgTs,
    updatedAt: convUpdatedTs,
  });

  appendCachedMessage(uid, conversationId, {
    id: messageId,
    conversationId,
    userId: uid,
    role,
    content: cleanContent,
    createdAt: msgTs,
  });

  const queuePendingMessage = async () => {
    if (!saveToCloud || !currentUser.emailVerified) return;
    await enqueueOfflineMutation(uid, {
      type: 'upsert_message',
      conversationId,
      payload: {
        title: resolvedTitle,
        categoryId: cachedConv?.categoryId ?? categoryId,
        messageCount: nextCount,
        message: {
          id: messageId,
          role,
          content: cleanContent,
          createdAtMs: monotonicMsgMs,
        },
      },
    });
  };

  if (!saveToCloud || !currentUser.emailVerified) {
    recordWriteAvoided(2);
    return messageId;
  }

  if (!getConnectivitySnapshot().isOnline || isFirestoreQuotaBlocked('write')) {
    await queuePendingMessage();
    recordWriteAvoided(2);
    return messageId;
  }

  void syncConversationSql('/api/conversations/sync', 'POST', {
    conversation: {
      id: conversationId,
      title: resolvedTitle,
      categoryId: cachedConv?.categoryId ?? categoryId,
      messageCount: nextCount,
      pinned: cachedConv?.pinned,
      archived: cachedConv?.archived,
      createdAtMs: getTimestampMillis(cachedConv?.createdAt, monotonicMsgMs),
      updatedAtMs: convUpdatedMs,
    },
    message: {
      id: messageId,
      role,
      content: cleanContent,
      clientTimestampMs: monotonicMsgMs,
    },
  });

  return enqueueConversationWrite(uid, conversationId, async () => {
    const convRef = doc(db, 'conversations', conversationId);
    const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);
    const cacheKey = `${uid}:${conversationId}`;

    const writeParentAndMessages = async (forceCheckParent: boolean): Promise<void> => {
      let parentStatus: 'exists' | 'missing' | 'offline';
      if (!forceCheckParent && isBrandNewConversation && !conversationExists && !confirmedRemoteConversationIds.has(cacheKey)) {
        parentStatus = 'missing';
      } else {
        parentStatus = await checkParentConversationExistsOnServer(
          uid,
          conversationId,
          forceCheckParent
        );
      }

      if (parentStatus === 'offline') {
        await queuePendingMessage();
        return;
      }

      if (parentStatus === 'missing') {
        const cachedPriorMsgs = getCachedMessages(uid, conversationId)
          .filter(
            (m) =>
              m.id !== messageId &&
              BLUEPRINT_LIMITS.ID_REGEX.test(m.id) &&
              (m.role === 'user' || m.role === 'model')
          )
          .slice(-12);

        const initialConvCount =
          cachedPriorMsgs.length === 0 && nextCount <= 1 ? nextCount : 1;

        await createParentConversationOnServer({
          uid,
          conversationId,
          title: resolvedTitle,
          categoryId: cachedConv?.categoryId ?? categoryId,
          initialMessageCount: initialConvCount,
        });

        if (isFirestoreQuotaBlocked('write')) {
          recordWriteAvoided(1);
          return;
        }

        if (cachedPriorMsgs.length === 0 && nextCount <= 1) {
          await withFirestoreTimeout(
            setDoc(msgRef, {
              id: messageId,
              conversationId,
              userId: uid,
              role,
              content: cleanContent,
              createdAt: serverTimestamp(),
            }),
            8000,
            'write'
          );
          clearFirestoreQuotaExceeded('write');
          return;
        }

        const existingRemoteIds = new Set<string>();
        if (cachedPriorMsgs.length > 0) {
          const existingSnap = await withFirestoreTimeout(
            getDocs(
              query(
                collection(db, 'conversations', conversationId, 'messages'),
                where('userId', '==', uid),
                limit(200)
              )
            ),
            5000,
            'read'
          ).catch(() => null);
          if (existingSnap) {
            for (const d of existingSnap.docs) existingRemoteIds.add(d.id);
          }
        }

        const missingPriors = cachedPriorMsgs.filter((p) => !existingRemoteIds.has(p.id));
        const healBatch = writeBatch(db);
        const totalSyncedCount = Math.min(
          Math.max(nextCount, existingRemoteIds.size + missingPriors.length + (existingRemoteIds.has(messageId) ? 0 : 1)),
          BLUEPRINT_LIMITS.MESSAGE_COUNT_MAX
        );
        healBatch.update(convRef, {
          messageCount: totalSyncedCount,
          updatedAt: serverTimestamp(),
        });
        for (const prior of missingPriors) {
          healBatch.set(doc(db, 'conversations', conversationId, 'messages', prior.id), {
            id: prior.id,
            conversationId,
            userId: uid,
            role: prior.role,
            content: sanitizeString(prior.content, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX, '...'),
            createdAt: serverTimestamp(),
          });
        }
        if (!existingRemoteIds.has(messageId)) {
          healBatch.set(msgRef, {
            id: messageId,
            conversationId,
            userId: uid,
            role,
            content: cleanContent,
            createdAt: serverTimestamp(),
          });
        }
        await withFirestoreTimeout(healBatch.commit(), 8500, 'write');
        clearFirestoreQuotaExceeded('write');
        return;
      }

      const batch = writeBatch(db);
      const updatePayload: Record<string, unknown> = {
        messageCount: nextCount,
        updatedAt: serverTimestamp(),
      };
      if (titleIfNewOrFirst) {
        updatePayload.title = resolvedTitle;
      }
      batch.update(convRef, updatePayload);

      batch.set(msgRef, {
        id: messageId,
        conversationId,
        userId: uid,
        role,
        content: cleanContent,
        createdAt: serverTimestamp(),
      });

      await withFirestoreTimeout(batch.commit(), 8500, 'write');
      clearFirestoreQuotaExceeded('write');
    };

    try {
      await writeParentAndMessages(false);
      return messageId;
    } catch (error) {
      if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
        if (isFirestoreQuotaError(error)) {
          markFirestoreQuotaExceeded(error, 'write');
        }
        await queuePendingMessage();
        return messageId;
      }

      if (isPermissionError(error) || isNotFoundError(error)) {
        confirmedRemoteConversationIds.delete(cacheKey);
        try {
          const msgAlreadyOnServer = await withFirestoreTimeout(getDocFromServer(msgRef), 5000, 'read').catch(() => null);
          if (msgAlreadyOnServer?.exists()) {
            return messageId;
          }
          await writeParentAndMessages(true);
          return messageId;
        } catch (retryError) {
          if (isFirestoreQuotaError(retryError) || isTransientNetworkError(retryError)) {
            if (isFirestoreQuotaError(retryError)) markFirestoreQuotaExceeded(retryError, 'write');
            return messageId;
          }
          if (isPermissionError(retryError)) {
            handleFirestoreError(
              retryError,
              OperationType.WRITE,
              `conversations/${conversationId}/messages/${messageId}`
            );
          }
        }
      }
      return messageId;
    }
  });
}

export async function toggleConversationPinned(
  uid: string,
  conversationId: string,
  pinned: boolean
): Promise<void> {
  const existing = getCachedConversations(uid).find((c) => c.id === conversationId);
  if (existing) {
    upsertCachedConversation(uid, {
      ...existing,
      pinned,
      updatedAt: Timestamp.now(),
    });
  }

  void syncConversationSql(`/api/conversations/${encodeURIComponent(conversationId)}`, 'PATCH', {
    pinned,
  });

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  const path = `conversations/${conversationId}`;
  const payload = {
    pinned,
    updatedAt: serverTimestamp(),
  };
  try {
    const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId);
    if (serverStatus === 'offline') return;
    if (serverStatus === 'missing') {
      await ensureCachedConversationOnServerAndRetryUpdate(uid, conversationId, payload);
      clearFirestoreQuotaExceeded('write');
      return;
    }

    await withFirestoreTimeout(
      updateDoc(doc(db, 'conversations', conversationId), payload),
      8000,
      'write'
    );
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error) || isNotFoundError(error)) {
      try {
        await ensureCachedConversationOnServerAndRetryUpdate(uid, conversationId, payload);
        return;
      } catch (healErr) {
        if (isPermissionError(healErr)) {
          handleFirestoreError(healErr, OperationType.UPDATE, path);
        }
        return;
      }
    }
  }
}

export async function toggleConversationArchived(
  uid: string,
  conversationId: string,
  archived: boolean
): Promise<void> {
  const existing = getCachedConversations(uid).find((c) => c.id === conversationId);
  if (existing) {
    upsertCachedConversation(uid, {
      ...existing,
      archived,
      ...(archived ? { pinned: false } : {}),
      updatedAt: Timestamp.now(),
    });
  }

  void syncConversationSql(`/api/conversations/${encodeURIComponent(conversationId)}`, 'PATCH', {
    archived,
    ...(archived ? { pinned: false } : {}),
  });

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  const path = `conversations/${conversationId}`;
  const payload = {
    archived,
    ...(archived ? { pinned: false } : {}),
    updatedAt: serverTimestamp(),
  };
  try {
    const serverStatus = await checkParentConversationExistsOnServer(uid, conversationId);
    if (serverStatus === 'offline') return;
    if (serverStatus === 'missing') {
      await ensureCachedConversationOnServerAndRetryUpdate(uid, conversationId, payload);
      clearFirestoreQuotaExceeded('write');
      return;
    }

    await withFirestoreTimeout(
      updateDoc(doc(db, 'conversations', conversationId), payload),
      8000,
      'write'
    );
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error) || isTransientNetworkError(error)) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error) || isNotFoundError(error)) {
      try {
        await ensureCachedConversationOnServerAndRetryUpdate(uid, conversationId, payload);
        return;
      } catch (healErr) {
        if (isPermissionError(healErr)) {
          handleFirestoreError(healErr, OperationType.UPDATE, path);
        }
        return;
      }
    }
  }
}

interface SerializedGeneratedImageCacheEntry {
  id: string;
  userId: string;
  conversationId?: string;
  prompt: string;
  style: string;
  aspectRatio: AiImageAspectRatio;
  resolution?: AiImageResolution;
  provider?: string;
  modelUsed: string;
  hasReferenceImage?: boolean;
  imageUrls: string[];
  createdAtMs: number;
}

function makeShimTimestamp(millis: number): Timestamp {
  return {
    seconds: Math.floor(millis / 1000),
    nanoseconds: (millis % 1000) * 1_000_000,
    toMillis: () => millis,
    toDate: () => new Date(millis),
    isEqual: () => false,
    valueOf: () => String(millis),
  } as unknown as Timestamp;
}

function getCachedGeneratedImages(uid: string): FirestoreGeneratedImageRecord[] {
  try {
    const raw = window.localStorage.getItem(getUserScopedKey(uid, 'gen_images'));
    if (!raw) return [];
    const list = JSON.parse(raw) as SerializedGeneratedImageCacheEntry[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && item.userId === uid && typeof item.id === 'string' && Array.isArray(item.imageUrls))
      .map((item) => ({
        id: item.id,
        userId: item.userId,
        ...(item.conversationId ? { conversationId: item.conversationId } : {}),
        prompt: item.prompt,
        style: item.style,
        aspectRatio: item.aspectRatio,
        ...(item.resolution ? { resolution: item.resolution } : {}),
        ...(item.provider ? { provider: item.provider } : {}),
        modelUsed: item.modelUsed,
        hasReferenceImage: Boolean(item.hasReferenceImage),
        imageUrls: item.imageUrls,
        createdAt: makeShimTimestamp(item.createdAtMs || Date.now()),
      }));
  } catch {
    return [];
  }
}

function setCachedGeneratedImages(uid: string, items: FirestoreGeneratedImageRecord[]): void {
  try {
    const serialized: SerializedGeneratedImageCacheEntry[] = items
      .filter((item) => item.userId === uid)
      .slice(0, 50)
      .map((item) => ({
        id: item.id,
        userId: item.userId,
        ...(item.conversationId ? { conversationId: item.conversationId } : {}),
        prompt: item.prompt,
        style: item.style,
        aspectRatio: item.aspectRatio,
        ...(item.resolution ? { resolution: item.resolution } : {}),
        ...(item.provider ? { provider: item.provider } : {}),
        modelUsed: item.modelUsed,
        hasReferenceImage: Boolean(item.hasReferenceImage),
        imageUrls: item.imageUrls,
        createdAtMs: item.createdAt?.toMillis?.() ?? Date.now(),
      }));
    window.localStorage.setItem(getUserScopedKey(uid, 'gen_images'), JSON.stringify(serialized));
  } catch {
    // Ignore storage quota errors
  }
}

export async function saveGeneratedImageReference(
  uid: string,
  params: {
    batchId: string;
    conversationId?: string;
    prompt: string;
    style: string;
    aspectRatio: AiImageAspectRatio;
    resolution?: AiImageResolution;
    provider?: string;
    modelUsed: string;
    hasReferenceImage?: boolean;
    imageUrls: string[];
  }
): Promise<void> {
  const cleanId = params.batchId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.ID_MAX);
  const validUrls = params.imageUrls
    .filter((u): u is string => typeof u === 'string' && u.trim().length > 0 && u.length <= 1024)
    .slice(0, 4);
  if (!cleanId || validUrls.length === 0) return;

  const cleanPrompt = sanitizeString(params.prompt, 1000, 'Imagem gerada com IA');
  const cleanStyle = sanitizeString(params.style, 40, 'photorealistic');
  const cleanAspect: AiImageAspectRatio =
    params.aspectRatio === '9:16' || params.aspectRatio === '16:9' ? params.aspectRatio : '1:1';
  const cleanResolution: AiImageResolution =
    params.resolution === '1K' || params.resolution === '2K' || params.resolution === '4K'
      ? params.resolution
      : 'standard';
  const cleanProvider = sanitizeString(params.provider || 'gemini', 40, 'gemini');
  const cleanModel = sanitizeString(params.modelUsed, 80, 'gemini-3.1-flash-lite-image');
  const cleanConvId =
    params.conversationId && BLUEPRINT_LIMITS.ID_REGEX.test(params.conversationId)
      ? params.conversationId.slice(0, BLUEPRINT_LIMITS.ID_MAX)
      : undefined;

  const localRecord: FirestoreGeneratedImageRecord = {
    id: cleanId,
    userId: uid,
    ...(cleanConvId ? { conversationId: cleanConvId } : {}),
    prompt: cleanPrompt,
    style: cleanStyle,
    aspectRatio: cleanAspect,
    resolution: cleanResolution,
    provider: cleanProvider,
    modelUsed: cleanModel,
    hasReferenceImage: Boolean(params.hasReferenceImage),
    imageUrls: validUrls,
    createdAt: Timestamp.now(),
  };

  const existingLocal = getCachedGeneratedImages(uid).filter((r) => r.id !== cleanId);
  setCachedGeneratedImages(uid, [localRecord, ...existingLocal]);

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid || !currentUser.emailVerified) return;
  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  const docPath = `generatedImages/${cleanId}`;
  try {
    const payload: Record<string, unknown> = {
      id: cleanId,
      userId: uid,
      ...(cleanConvId ? { conversationId: cleanConvId } : {}),
      prompt: cleanPrompt,
      style: cleanStyle,
      aspectRatio: cleanAspect,
      resolution: cleanResolution,
      provider: cleanProvider,
      modelUsed: cleanModel,
      hasReferenceImage: Boolean(params.hasReferenceImage),
      imageUrls: validUrls,
      createdAt: serverTimestamp(),
    };
    await withFirestoreTimeout(setDoc(doc(db, 'generatedImages', cleanId), payload), 5000, 'write');
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (
      isFirestoreQuotaError(error) ||
      (error instanceof Error && error.message === 'firestore-operation-timeout')
    ) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }
}

export function subscribeUserGeneratedImages(
  uid: string,
  onData: (records: FirestoreGeneratedImageRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const existing = activeGeneratedImagesUnsubs.get(uid);
  if (existing) {
    existing();
    activeGeneratedImagesUnsubs.delete(uid);
  }

  const cached = getCachedGeneratedImages(uid);
  if (cached.length > 0) {
    metrics.readsSavedByCache += cached.length;
    onData(cached);
  }

  if (isFirestoreQuotaBlocked('read')) {
    if (cached.length === 0) onData([]);
    updateActiveListenersCount();
    return () => {};
  }

  let disposed = false;
  let innerUnsub: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let conflictRetries = 0;

  const detachInner = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (innerUnsub) {
      if (activeGeneratedImagesUnsubs.get(uid) === innerUnsub) {
        activeGeneratedImagesUnsubs.delete(uid);
      }
      try {
        innerUnsub();
      } catch {
        // Ignore
      }
      innerUnsub = null;
    }
    updateActiveListenersCount();
  };

  const attach = () => {
    if (disposed) return;
    detachInner();

    const q = query(
      collection(db, 'generatedImages'),
      where('userId', '==', uid),
      limit(40)
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        if (disposed) return;
        conflictRetries = 0;
        if (!snapshot.metadata.fromCache) {
          clearFirestoreQuotaExceeded('read');
        }
        const cachedList = getCachedGeneratedImages(uid);
        const cachedMap = new Map(cachedList.map((r) => [r.id, r]));
        const docs = snapshot.docs
          .map((d) =>
            normalizeRemoteGeneratedImage(
              d.data({ serverTimestamps: 'estimate' }) as FirestoreGeneratedImageRecord,
              cachedMap
            )
          )
          .sort((a, b) => {
            const aMs = getTimestampMillis(a.createdAt, 0);
            const bMs = getTimestampMillis(b.createdAt, 0);
            return bMs - aMs;
          });

        const localOnly = cachedList.filter(
          (c) => !docs.some((remote) => remote.id === c.id)
        );
        const mergedMap = new Map<string, FirestoreGeneratedImageRecord>();
        for (const r of [...docs, ...localOnly]) {
          if (r && r.id && r.userId === uid) mergedMap.set(r.id, r);
        }
        const merged = Array.from(mergedMap.values()).sort((a, b) => {
          const aMs = getTimestampMillis(a.createdAt, 0);
          const bMs = getTimestampMillis(b.createdAt, 0);
          return bMs - aMs;
        });
        setCachedGeneratedImages(uid, merged);
        onData(merged);
      },
      (error) => {
        if (disposed) return;
        if (isTargetIdConflictError(error) && conflictRetries < 2) {
          conflictRetries += 1;
          detachInner();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!disposed) attach();
          }, 260 * conflictRetries);
          return;
        }
        if (isFirestoreQuotaError(error)) {
          markFirestoreQuotaExceeded(error, 'read');
          detachInner();
          return;
        }
        if (isPermissionError(error)) {
          try {
            handleFirestoreError(error, OperationType.LIST, 'generatedImages');
          } catch (wrapped) {
            onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
          return;
        }
        if (isTransientNetworkError(error)) {
          return;
        }
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    );

    innerUnsub = unsub;
    activeGeneratedImagesUnsubs.set(uid, unsub);
    updateActiveListenersCount();
  };

  attach();

  return () => {
    disposed = true;
    detachInner();
  };
}

export async function deleteGeneratedImageReference(
  uid: string,
  batchId: string
): Promise<void> {
  const cleanId = batchId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.ID_MAX);
  const filtered = getCachedGeneratedImages(uid).filter((r) => r.id !== cleanId);
  setCachedGeneratedImages(uid, filtered);

  if (isFirestoreQuotaBlocked('write')) {
    recordWriteAvoided(1);
    return;
  }

  try {
    await withFirestoreTimeout(deleteDoc(doc(db, 'generatedImages', cleanId)), 4500, 'write');
    clearFirestoreQuotaExceeded('write');
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded(error, 'write');
      return;
    }
    if (isPermissionError(error)) {
      handleFirestoreError(error, OperationType.DELETE, `generatedImages/${cleanId}`);
    }
  }
}

export function createNewConversationId(): string {
  return generateValidId('conv');
}

export function createNewMessageId(): string {
  return generateValidId('msg');
}

const activeOfflineSyncRuns = new Map<string, Promise<{ syncedCount: number; remainingCount: number }>>();

/**
 * Flushes any conversations, messages, renames, or deletions recorded offline
 * to Firestore and PostgreSQL once genuine Internet connectivity returns.
 */
export async function syncPendingOfflineData(
  uid: string
): Promise<{ syncedCount: number; remainingCount: number }> {
  const existingRun = activeOfflineSyncRuns.get(uid);
  if (existingRun) {
    return existingRun;
  }

  const run = (async () => {
    const currentUser = auth.currentUser;
    if (
      !currentUser ||
      currentUser.uid !== uid ||
      !currentUser.emailVerified ||
      !getConnectivitySnapshot().isOnline
    ) {
      const pending = await listPendingOfflineMutations(uid);
      return { syncedCount: 0, remainingCount: pending.length };
    }

    const mutations = await listPendingOfflineMutations(uid);
    if (mutations.length === 0) {
      return { syncedCount: 0, remainingCount: 0 };
    }

    let syncedCount = 0;

    for (const mut of mutations) {
      if (!getConnectivitySnapshot().isOnline) break;

      try {
        if (mut.type === 'upsert_message' && mut.payload.message) {
          const msg = mut.payload.message;
          const cachedConv = getCachedConversations(uid).find(
            (c) => c.id === mut.conversationId
          );
          const resolvedTitle = sanitizeString(
            mut.payload.title || cachedConv?.title || 'Nova conversa',
            BLUEPRINT_LIMITS.TITLE_MAX,
            'Nova conversa'
          );
          const resolvedCategory: CategoryId =
            mut.payload.categoryId ?? cachedConv?.categoryId ?? 'general';

          const sqlOk = await syncConversationSql('/api/conversations/sync', 'POST', {
            conversation: {
              id: mut.conversationId,
              title: resolvedTitle,
              categoryId: resolvedCategory,
              messageCount: mut.payload.messageCount ?? cachedConv?.messageCount ?? 1,
              pinned: cachedConv?.pinned,
              archived: cachedConv?.archived,
              createdAtMs: getTimestampMillis(cachedConv?.createdAt, msg.createdAtMs),
              updatedAtMs: getTimestampMillis(cachedConv?.updatedAt, msg.createdAtMs),
            },
            message: {
              id: msg.id,
              role: msg.role,
              content: msg.content,
              clientTimestampMs: msg.createdAtMs,
            },
          });

          let firestoreOk = false;
          if (!isFirestoreQuotaBlocked('write')) {
            await enqueueConversationWrite(uid, mut.conversationId, async () => {
              const serverStatus = await checkParentConversationExistsOnServer(
                uid,
                mut.conversationId,
                false
              );
              if (serverStatus === 'offline') {
                throw new Error('offline');
              }
              if (serverStatus === 'missing') {
                await createParentConversationOnServer({
                  uid,
                  conversationId: mut.conversationId,
                  title: resolvedTitle,
                  categoryId: resolvedCategory,
                  initialMessageCount: 1,
                });
              }
              const convRef = doc(db, 'conversations', mut.conversationId);
              const msgRef = doc(db, 'conversations', mut.conversationId, 'messages', msg.id);
              const batch = writeBatch(db);
              batch.update(convRef, {
                title: resolvedTitle,
                messageCount: Math.min(
                  Math.max(mut.payload.messageCount ?? 1, cachedConv?.messageCount ?? 1),
                  BLUEPRINT_LIMITS.MESSAGE_COUNT_MAX
                ),
                updatedAt: serverTimestamp(),
              });
              batch.set(msgRef, {
                id: msg.id,
                conversationId: mut.conversationId,
                userId: uid,
                role: msg.role,
                content: sanitizeString(msg.content, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX, '...'),
                createdAt: serverTimestamp(),
              });
              await withFirestoreTimeout(batch.commit(), 8500, 'write');
              firestoreOk = true;
            });
          }

          if (firestoreOk || (isFirestoreQuotaBlocked('write') && sqlOk)) {
            await removeOfflineMutation(uid, mut.mutationId);
            syncedCount += 1;
          }
        } else if (mut.type === 'rename_conversation' && mut.payload.title) {
          const sqlOk = await syncConversationSql(
            `/api/conversations/${encodeURIComponent(mut.conversationId)}`,
            'PATCH',
            { title: mut.payload.title }
          );
          let firestoreOk = false;
          if (!isFirestoreQuotaBlocked('write')) {
            const status = await checkParentConversationExistsOnServer(uid, mut.conversationId);
            if (status === 'exists') {
              await withFirestoreTimeout(
                updateDoc(doc(db, 'conversations', mut.conversationId), {
                  title: mut.payload.title,
                  updatedAt: serverTimestamp(),
                }),
                8000,
                'write'
              );
              firestoreOk = true;
            } else if (status === 'missing') {
              firestoreOk = true;
            }
          }
          if (firestoreOk || (isFirestoreQuotaBlocked('write') && sqlOk)) {
            await removeOfflineMutation(uid, mut.mutationId);
            syncedCount += 1;
          }
        } else if (mut.type === 'delete_conversation') {
          const sqlOk = await syncConversationSql(
            `/api/conversations/${encodeURIComponent(mut.conversationId)}`,
            'DELETE'
          );
          let firestoreOk = false;
          if (!isFirestoreQuotaBlocked('write') && !isFirestoreQuotaBlocked('read')) {
            await deleteConversation(uid, mut.conversationId);
            firestoreOk = true;
          }
          if (firestoreOk || (isFirestoreQuotaBlocked('write') && sqlOk)) {
            await removeOfflineMutation(uid, mut.mutationId);
            syncedCount += 1;
          }
        } else {
          await removeOfflineMutation(uid, mut.mutationId);
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await markOfflineMutationAttempted(uid, mut.mutationId, errMsg);
        if (isTransientNetworkError(err) || errMsg === 'offline') {
          break;
        }
      }
    }

    const remaining = await listPendingOfflineMutations(uid);
    return { syncedCount, remainingCount: remaining.length };
  })().finally(() => {
    if (activeOfflineSyncRuns.get(uid) === run) {
      activeOfflineSyncRuns.delete(uid);
    }
  });

  activeOfflineSyncRuns.set(uid, run);
  return run;
}
