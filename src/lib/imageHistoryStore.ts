import type { GeneratedAiImageBatch, GeneratedAiImageItem } from '../types/luc';

const DB_NAME = 'luc_ai_images_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'batches';
const MAX_BATCHES_PER_USER = 60;

const memoryBatches = new Map<string, GeneratedAiImageBatch>();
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

export function subscribeAiImageHistory(listener: (uid: string) => void): () => void {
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
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'batchId' });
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

export async function saveAiImageBatch(batch: GeneratedAiImageBatch): Promise<void> {
  if (!batch.userId || !batch.batchId) return;
  memoryBatches.set(`${batch.userId}::${batch.batchId}`, batch);

  const db = await openDatabase();
  if (!db) {
    notifyHistoryChange(batch.userId);
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(batch);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Trim oldest batches for this user if above cap
    const allForUser = await listUserAiImageBatches(batch.userId);
    if (allForUser.length > MAX_BATCHES_PER_USER) {
      const toRemove = allForUser.slice(MAX_BATCHES_PER_USER);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const item of toRemove) {
          store.delete(item.batchId);
          memoryBatches.delete(`${batch.userId}::${item.batchId}`);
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

  notifyHistoryChange(batch.userId);
}

export async function listUserAiImageBatches(uid: string): Promise<GeneratedAiImageBatch[]> {
  if (!uid) return [];
  const db = await openDatabase();
  const byId = new Map<string, GeneratedAiImageBatch>();

  for (const [, item] of memoryBatches) {
    if (item.userId === uid) {
      byId.set(item.batchId, item);
    }
  }

  if (db) {
    try {
      const stored = await new Promise<GeneratedAiImageBatch[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const index = store.index('userId');
        const req = index.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () => {
          resolve(Array.isArray(req.result) ? (req.result as GeneratedAiImageBatch[]) : []);
        };
        req.onerror = () => resolve([]);
      });
      for (const batch of stored) {
        if (batch && batch.userId === uid && batch.batchId) {
          byId.set(batch.batchId, batch);
          memoryBatches.set(`${uid}::${batch.batchId}`, batch);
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

export async function getAiImageBatchById(
  uid: string,
  batchId: string
): Promise<GeneratedAiImageBatch | null> {
  if (!uid || !batchId) return null;
  const mem = memoryBatches.get(`${uid}::${batchId}`);
  if (mem && mem.userId === uid) return mem;

  const db = await openDatabase();
  if (!db) return null;
  try {
    const found = await new Promise<GeneratedAiImageBatch | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(batchId);
      req.onsuccess = () => {
        const res = req.result as GeneratedAiImageBatch | undefined;
        resolve(res && res.userId === uid ? res : null);
      };
      req.onerror = () => resolve(null);
    });
    if (found) {
      memoryBatches.set(`${uid}::${batchId}`, found);
    }
    return found;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteAiImageBatch(uid: string, batchId: string): Promise<void> {
  if (!uid || !batchId) return;
  memoryBatches.delete(`${uid}::${batchId}`);
  const db = await openDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(batchId);
        getReq.onsuccess = () => {
          const existing = getReq.result as GeneratedAiImageBatch | undefined;
          if (existing && existing.userId === uid) {
            store.delete(batchId);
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

export async function clearUserAiImageHistory(uid: string): Promise<void> {
  if (!uid) return;
  for (const key of Array.from(memoryBatches.keys())) {
    if (key.startsWith(`${uid}::`)) {
      memoryBatches.delete(key);
    }
  }

  const db = await openDatabase();
  if (db) {
    try {
      const batches = await new Promise<GeneratedAiImageBatch[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const index = tx.objectStore(STORE_NAME).index('userId');
        const req = index.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as GeneratedAiImageBatch[]) : []);
        req.onerror = () => resolve([]);
      });
      if (batches.length > 0) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const b of batches) {
            store.delete(b.batchId);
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

export function slugifyImageFilename(prompt: string, suffix = ''): string {
  const clean = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `${clean || 'luc-ai-imagem'}${suffix}`;
}

export function base64ToBlob(base64Data: string, mimeType: string): Blob {
  const binary = window.atob(base64Data);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/png' });
}

export async function resolveImageBlob(
  item: GeneratedAiImageItem,
  getToken?: (forceRefresh?: boolean) => Promise<string | null>
): Promise<Blob> {
  if (item.base64Data) {
    return base64ToBlob(item.base64Data, item.mimeType);
  }
  if (item.url) {
    const isLocalApi = item.url.startsWith('/api/');
    let res = await fetch(item.url);
    if ((res.status === 401 || res.status === 403) && getToken && isLocalApi) {
      const token = await getToken(false).catch(() => null);
      if (token) {
        res = await fetch(item.url, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      if (res.status === 401) {
        const refreshedToken = await getToken(true).catch(() => null);
        if (refreshedToken) {
          res = await fetch(item.url, {
            headers: { Authorization: `Bearer ${refreshedToken}` },
          });
        }
      }
    }
    if (!res.ok) {
      throw new Error('Não foi possível obter os dados da imagem.');
    }
    return await res.blob();
  }
  throw new Error('Imagem indisponível.');
}

export async function downloadGeneratedImage(
  item: GeneratedAiImageItem,
  promptTitle: string,
  getToken?: (forceRefresh?: boolean) => Promise<string | null>
): Promise<void> {
  const blob = await resolveImageBlob(item, getToken);
  const mime = blob.type || item.mimeType || 'image/png';
  const ext = mime.includes('jpeg') || mime.includes('jpg')
    ? 'jpg'
    : mime.includes('webp')
      ? 'webp'
      : 'png';
  const filename = `${slugifyImageFilename(promptTitle, `-${item.index + 1}`)}.${ext}`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareGeneratedImage(
  item: GeneratedAiImageItem,
  promptTitle: string,
  getToken?: (forceRefresh?: boolean) => Promise<string | null>
): Promise<'shared' | 'copied' | 'downloaded'> {
  const blob = await resolveImageBlob(item, getToken);
  const mime = blob.type || item.mimeType || 'image/png';
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'png';
  const filename = `${slugifyImageFilename(promptTitle, `-${item.index + 1}`)}.${ext}`;
  const file = new File([blob], filename, { type: mime });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      title: 'Imagem gerada no LUC AI',
      text: promptTitle.slice(0, 200),
      files: [file],
    });
    return 'shared';
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ [mime]: blob }),
      ]);
      return 'copied';
    } catch {
      // Fallback below
    }
  }

  await downloadGeneratedImage(item, promptTitle, getToken);
  return 'downloaded';
}
