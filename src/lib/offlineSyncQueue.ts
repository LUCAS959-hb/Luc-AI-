import { getUserScopedKey } from './localCache';
import type { CategoryId } from '../types/luc';

export type OfflineMutationType =
  | 'upsert_message'
  | 'rename_conversation'
  | 'patch_conversation'
  | 'delete_conversation';

export interface OfflineSyncMutation {
  mutationId: string;
  userId: string;
  type: OfflineMutationType;
  conversationId: string;
  createdAtMs: number;
  attempts: number;
  lastError?: string;
  payload: {
    title?: string;
    categoryId?: CategoryId;
    messageCount?: number;
    pinned?: boolean;
    archived?: boolean;
    message?: {
      id: string;
      role: 'user' | 'model';
      content: string;
      createdAtMs: number;
    };
  };
}

const DB_NAME = 'luc_ai_offline_sync_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pending_mutations';

const listeners = new Set<(uid: string) => void>();

function notifyQueueChange(uid: string): void {
  for (const cb of listeners) {
    try {
      cb(uid);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeOfflineSyncQueue(cb: (uid: string) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function fallbackStorageKey(uid: string): string {
  return getUserScopedKey(uid, 'offline_sync_queue');
}

function readFallbackList(uid: string): OfflineSyncMutation[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(fallbackStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OfflineSyncMutation[];
    return Array.isArray(parsed) ? parsed.filter((m) => m && m.userId === uid) : [];
  } catch {
    return [];
  }
}

function writeFallbackList(uid: string, items: OfflineSyncMutation[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(fallbackStorageKey(uid));
    } else {
      window.localStorage.setItem(fallbackStorageKey(uid), JSON.stringify(items));
    }
  } catch {
    // Ignore quota errors
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'mutationId' });
          store.createIndex('userId', 'userId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function makeMutationId(prefix: string): string {
  return `sync_${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function listPendingOfflineMutations(uid: string): Promise<OfflineSyncMutation[]> {
  if (!uid) return [];
  const fallback = readFallbackList(uid);
  const byId = new Map<string, OfflineSyncMutation>();
  for (const item of fallback) {
    byId.set(item.mutationId, item);
  }

  const db = await openDatabase();
  if (db) {
    try {
      const idbItems = await new Promise<OfflineSyncMutation[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const idx = tx.objectStore(STORE_NAME).index('userId');
        const req = idx.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as OfflineSyncMutation[]) : []);
        req.onerror = () => resolve([]);
      });
      for (const item of idbItems) {
        if (item && item.userId === uid && item.mutationId) {
          byId.set(item.mutationId, item);
        }
      }
    } catch {
      // Fallback already populated
    } finally {
      db.close();
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export function getPendingOfflineSnapshotSync(uid: string): {
  pendingCount: number;
  pendingConvIds: Set<string>;
  pendingMsgIds: Set<string>;
  deletedConvIds: Set<string>;
} {
  const list = readFallbackList(uid);
  const pendingConvIds = new Set<string>();
  const pendingMsgIds = new Set<string>();
  const deletedConvIds = new Set<string>();

  for (const item of list) {
    if (item.type === 'delete_conversation') {
      deletedConvIds.add(item.conversationId);
    } else {
      pendingConvIds.add(item.conversationId);
      if (item.type === 'upsert_message' && item.payload.message?.id) {
        pendingMsgIds.add(item.payload.message.id);
      }
    }
  }

  return {
    pendingCount: list.length,
    pendingConvIds,
    pendingMsgIds,
    deletedConvIds,
  };
}

export async function enqueueOfflineMutation(
  uid: string,
  input: Omit<OfflineSyncMutation, 'mutationId' | 'userId' | 'createdAtMs' | 'attempts'>
): Promise<OfflineSyncMutation> {
  const existing = await listPendingOfflineMutations(uid);

  // Deduplicate message mutations by message id, and delete cancels pending mutations on same conversation
  let filtered = existing;
  if (input.type === 'upsert_message' && input.payload.message?.id) {
    const msgId = input.payload.message.id;
    filtered = existing.filter(
      (m) => !(m.type === 'upsert_message' && m.payload.message?.id === msgId)
    );
  } else if (input.type === 'delete_conversation') {
    filtered = existing.filter((m) => m.conversationId !== input.conversationId);
  }

  const record: OfflineSyncMutation = {
    mutationId: makeMutationId(input.type),
    userId: uid,
    createdAtMs: Date.now(),
    attempts: 0,
    ...input,
  };

  const nextList = [...filtered, record];
  writeFallbackList(uid, nextList);

  const db = await openDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const old of existing) {
          if (!filtered.some((f) => f.mutationId === old.mutationId)) {
            store.delete(old.mutationId);
          }
        }
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Fallback already saved
    } finally {
      db.close();
    }
  }

  notifyQueueChange(uid);
  return record;
}

export async function removeOfflineMutation(uid: string, mutationId: string): Promise<void> {
  if (!uid || !mutationId) return;
  const nextList = readFallbackList(uid).filter((m) => m.mutationId !== mutationId);
  writeFallbackList(uid, nextList);

  const db = await openDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(mutationId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    } finally {
      db.close();
    }
  }

  notifyQueueChange(uid);
}

export async function markOfflineMutationAttempted(
  uid: string,
  mutationId: string,
  errorText?: string
): Promise<void> {
  const list = readFallbackList(uid);
  const updated = list.map((m) =>
    m.mutationId === mutationId
      ? { ...m, attempts: m.attempts + 1, lastError: errorText }
      : m
  );
  writeFallbackList(uid, updated);

  const target = updated.find((m) => m.mutationId === mutationId);
  if (target) {
    const db = await openDatabase();
    if (db) {
      try {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(target);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {
        // Ignore
      } finally {
        db.close();
      }
    }
  }
}

export async function clearUserOfflineSyncQueue(uid: string): Promise<void> {
  if (!uid) return;
  writeFallbackList(uid, []);
  const db = await openDatabase();
  if (db) {
    try {
      const items = await new Promise<OfflineSyncMutation[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).index('userId').getAll(IDBKeyRange.only(uid));
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as OfflineSyncMutation[]) : []);
        req.onerror = () => resolve([]);
      });
      if (items.length > 0) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const item of items) {
            store.delete(item.mutationId);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    } catch {
      // Ignore
    } finally {
      db.close();
    }
  }
  notifyQueueChange(uid);
}
