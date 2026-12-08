import type { ChatUserImageMeta } from '../types/luc';

export interface StoredLocalChatImage {
  id: string;
  uid: string;
  name: string;
  mimeType: string;
  base64Data: string;
  width?: number;
  height?: number;
  serverUrl?: string;
  createdAt: number;
}

const DB_NAME = 'luc_ai_user_images_v1';
const DB_VERSION = 1;
const STORE_NAME = 'images';
const MAX_LOCAL_IMAGES_PER_USER = 80;

const memoryImages = new Map<string, StoredLocalChatImage>();

function memoryKey(uid: string, id: string): string {
  return `${uid || '_anon'}::${id}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'storageKey' });
          store.createIndex('uid', 'uid', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function getLocalChatImageSync(uid: string, id: string): string | null {
  if (!id) return null;
  const hit = memoryImages.get(memoryKey(uid, id)) ?? memoryImages.get(memoryKey('', id));
  if (!hit?.base64Data) return null;
  return `data:${hit.mimeType || 'image/png'};base64,${hit.base64Data}`;
}

export async function saveLocalChatImage(item: StoredLocalChatImage): Promise<void> {
  if (!item.id || !item.base64Data) return;
  const key = memoryKey(item.uid, item.id);
  memoryImages.set(key, item);

  const db = await openDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        ...item,
        storageKey: key,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    const allForUser = await new Promise<Array<StoredLocalChatImage & { storageKey: string }>>(
      (resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const idx = tx.objectStore(STORE_NAME).index('uid');
        const req = idx.getAll(IDBKeyRange.only(item.uid));
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      }
    );

    if (allForUser.length > MAX_LOCAL_IMAGES_PER_USER) {
      allForUser.sort((a, b) => b.createdAt - a.createdAt);
      const excess = allForUser.slice(MAX_LOCAL_IMAGES_PER_USER);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const old of excess) {
          store.delete(old.storageKey);
          memoryImages.delete(old.storageKey);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Keep memory copy if IndexedDB write is blocked
  } finally {
    db.close();
  }
}

export async function getLocalChatImage(uid: string, id: string): Promise<string | null> {
  const syncHit = getLocalChatImageSync(uid, id);
  if (syncHit) return syncHit;
  if (!id) return null;

  const db = await openDb();
  if (!db) return null;
  try {
    const key = memoryKey(uid, id);
    const found = await new Promise<StoredLocalChatImage | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredLocalChatImage | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (found?.base64Data) {
      memoryImages.set(key, found);
      return `data:${found.mimeType || 'image/png'};base64,${found.base64Data}`;
    }
    return null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function getLocalChatImageRecord(
  uid: string,
  id: string
): Promise<StoredLocalChatImage | null> {
  if (!id) return null;
  const key = memoryKey(uid, id);
  const mem = memoryImages.get(key);
  if (mem) return mem;

  const db = await openDb();
  if (!db) return null;
  try {
    const found = await new Promise<StoredLocalChatImage | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredLocalChatImage | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (found) {
      memoryImages.set(key, found);
    }
    return found;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export function serializeUserImagesBlock(images: ChatUserImageMeta[]): string {
  if (images.length === 0) return '';
  const compact = images.map((img) => ({
    id: img.id,
    ...(img.url ? { url: img.url } : {}),
    mimeType: img.mimeType,
    name: img.name.slice(0, 120),
    ...(img.width ? { width: img.width } : {}),
    ...(img.height ? { height: img.height } : {}),
  }));
  return `\`\`\`luc-user-images\n${JSON.stringify(compact)}\n\`\`\``;
}

export function parseUserMessageContent(rawContent: string): {
  images: ChatUserImageMeta[];
  legacyAttachments: Array<{ kind: 'image' | 'file'; name: string }>;
  body: string;
} {
  let working = rawContent;
  const images: ChatUserImageMeta[] = [];

  working = working.replace(
    /```luc-user-images\s*\n([\s\S]*?)```/gi,
    (_full, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as unknown;
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && typeof entry === 'object' && typeof (entry as ChatUserImageMeta).id === 'string') {
              const item = entry as ChatUserImageMeta;
              images.push({
                id: item.id,
                url: typeof item.url === 'string' ? item.url : undefined,
                mimeType: typeof item.mimeType === 'string' ? item.mimeType : 'image/png',
                name: typeof item.name === 'string' ? item.name : 'imagem.png',
                width: typeof item.width === 'number' ? item.width : undefined,
                height: typeof item.height === 'number' ? item.height : undefined,
              });
            }
          }
        }
      } catch {
        // Ignore malformed block
      }
      return '';
    }
  ).trim();

  const legacyAttachments: Array<{ kind: 'image' | 'file'; name: string }> = [];
  const legacyMatch = /^\[Anexos:\s*([^\]]+)\]\s*\n?([\s\S]*)$/i.exec(working);
  if (legacyMatch) {
    const items = legacyMatch[1]
      .split('|')
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((entry) => {
        if (entry.toLowerCase().startsWith('imagem:')) {
          return { kind: 'image' as const, name: entry.slice(7).trim() };
        }
        if (entry.toLowerCase().startsWith('ficheiro:')) {
          return { kind: 'file' as const, name: entry.slice(9).trim() };
        }
        return { kind: 'file' as const, name: entry };
      });
    legacyAttachments.push(...items);
    working = legacyMatch[2].trim();
  }

  return {
    images,
    legacyAttachments,
    body: working.trim(),
  };
}
