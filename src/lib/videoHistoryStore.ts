import type { GeneratedAiVideoRecord } from '../types/luc';

const DB_NAME = 'luc_ai_videos_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'videos';
const MAX_VIDEOS_PER_USER = 25;

const memoryVideos = new Map<string, GeneratedAiVideoRecord>();
const historyListeners = new Set<(uid: string) => void>();

function notifyHistoryChange(uid: string): void {
  for (const listener of historyListeners) {
    try {
      listener(uid);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeAiVideoHistory(listener: (uid: string) => void): () => void {
  historyListeners.add(listener);
  return () => {
    historyListeners.delete(listener);
  };
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'videoId' });
          store.createIndex('userId', 'userId', { unique: false });
          store.createIndex('userCreated', ['userId', 'createdAt'], { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveAiVideo(record: GeneratedAiVideoRecord): Promise<void> {
  if (!record.userId || !record.videoId) return;
  memoryVideos.set(`${record.userId}::${record.videoId}`, record);

  const db = await openDatabase();
  if (!db) {
    notifyHistoryChange(record.userId);
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const allForUser = await listUserAiVideos(record.userId);
    if (allForUser.length > MAX_VIDEOS_PER_USER) {
      const toRemove = allForUser.slice(MAX_VIDEOS_PER_USER);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const item of toRemove) {
          store.delete(item.videoId);
          memoryVideos.delete(`${record.userId}::${item.videoId}`);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Keep memory copy even if IndexedDB write fails
  } finally {
    db.close();
  }

  notifyHistoryChange(record.userId);
}

export async function listUserAiVideos(uid: string): Promise<GeneratedAiVideoRecord[]> {
  if (!uid) return [];
  const db = await openDatabase();
  const byId = new Map<string, GeneratedAiVideoRecord>();

  for (const [, item] of memoryVideos) {
    if (item.userId === uid) {
      byId.set(item.videoId, item);
    }
  }

  if (db) {
    try {
      const stored = await new Promise<GeneratedAiVideoRecord[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const index = tx.objectStore(STORE_NAME).index('userId');
        const req = index.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () => {
          resolve(Array.isArray(req.result) ? (req.result as GeneratedAiVideoRecord[]) : []);
        };
        req.onerror = () => resolve([]);
      });
      for (const vid of stored) {
        if (vid && vid.userId === uid && vid.videoId) {
          byId.set(vid.videoId, vid);
          memoryVideos.set(`${uid}::${vid.videoId}`, vid);
        }
      }
    } catch {
      // Fallback to memory cache
    } finally {
      db.close();
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getAiVideoById(
  uid: string,
  videoId: string
): Promise<GeneratedAiVideoRecord | null> {
  if (!uid || !videoId) return null;
  const mem = memoryVideos.get(`${uid}::${videoId}`);
  if (mem && mem.userId === uid) return mem;

  const db = await openDatabase();
  if (!db) return null;
  try {
    const found = await new Promise<GeneratedAiVideoRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(videoId);
      req.onsuccess = () => {
        const res = req.result as GeneratedAiVideoRecord | undefined;
        resolve(res && res.userId === uid ? res : null);
      };
      req.onerror = () => resolve(null);
    });
    if (found) {
      memoryVideos.set(`${uid}::${videoId}`, found);
    }
    return found;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteAiVideo(uid: string, videoId: string): Promise<void> {
  if (!uid || !videoId) return;
  memoryVideos.delete(`${uid}::${videoId}`);
  const db = await openDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(videoId);
        getReq.onsuccess = () => {
          const existing = getReq.result as GeneratedAiVideoRecord | undefined;
          if (existing && existing.userId === uid) {
            store.delete(videoId);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    } finally {
      db.close();
    }
  }
  notifyHistoryChange(uid);
}

export async function clearUserAiVideoHistory(uid: string): Promise<void> {
  if (!uid) return;
  for (const key of Array.from(memoryVideos.keys())) {
    if (key.startsWith(`${uid}::`)) {
      memoryVideos.delete(key);
    }
  }

  const db = await openDatabase();
  if (db) {
    try {
      const items = await new Promise<GeneratedAiVideoRecord[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const index = tx.objectStore(STORE_NAME).index('userId');
        const req = index.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as GeneratedAiVideoRecord[]) : []);
        req.onerror = () => resolve([]);
      });
      if (items.length > 0) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const v of items) {
            store.delete(v.videoId);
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

  notifyHistoryChange(uid);
}

export function slugifyVideoFilename(prompt: string): string {
  const clean = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `${clean || 'luc-ai-video'}.mp4`;
}

export function downloadGeneratedVideo(record: GeneratedAiVideoRecord): void {
  if (!record.videoBlob) return;
  const url = URL.createObjectURL(record.videoBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = slugifyVideoFilename(record.prompt);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareGeneratedVideo(
  record: GeneratedAiVideoRecord
): Promise<'shared' | 'downloaded'> {
  if (!record.videoBlob) {
    throw new Error('VIDEO_BLOB_UNAVAILABLE');
  }
  const filename = slugifyVideoFilename(record.prompt);
  const file = new File([record.videoBlob], filename, {
    type: record.mimeType || 'video/mp4',
  });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      title: 'Vídeo gerado no LUC AI',
      text: record.prompt.slice(0, 200),
      files: [file],
    });
    return 'shared';
  }

  downloadGeneratedVideo(record);
  return 'downloaded';
}
