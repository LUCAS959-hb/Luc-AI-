import type { Timestamp } from 'firebase/firestore';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ChatMessage,
  type Conversation,
  type PreferredLanguage,
  type UserProfile,
} from '../types/luc';

const PREFIX = 'luc_cache_v2';
const LEGACY_ACTIVE_CONV_KEY = 'luc_ai_last_conversation_id';

interface SerializedTimestamp {
  __lucTs: true;
  millis: number;
}

export function getTimestampMillis(ts: Timestamp | null | undefined, fallback = 0): number {
  if (!ts) return fallback;
  if (typeof ts.toMillis === 'function') {
    const ms = ts.toMillis();
    return Number.isFinite(ms) ? ms : fallback;
  }
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) ? ms : fallback;
  }
  if (typeof ts === 'number') {
    return Number.isFinite(ts) ? ts : fallback;
  }
  if (typeof ts === 'object') {
    const obj = ts as {
      seconds?: number;
      nanoseconds?: number;
      _seconds?: number;
      _nanoseconds?: number;
    };
    const secs = typeof obj.seconds === 'number' ? obj.seconds : obj._seconds;
    const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : (obj._nanoseconds ?? 0);
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return secs * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return fallback;
}

export function makeTimestampFromMillis(millis: number): Timestamp {
  const safeMs = Number.isFinite(millis) ? Math.max(0, Math.round(millis)) : Date.now();
  return {
    seconds: Math.floor(safeMs / 1000),
    nanoseconds: (safeMs % 1000) * 1_000_000,
    toMillis: () => safeMs,
    toDate: () => new Date(safeMs),
    isEqual: () => false,
    valueOf: () => String(safeMs),
  } as unknown as Timestamp;
}

export function extractEmbeddedTimestampMsFromId(id: string): number {
  const match = /^[a-z]+_([0-9a-z]{9})_[0-9a-z]{4}_/i.exec(id);
  if (!match) return 0;
  const ms = Number.parseInt(match[1], 36);
  return Number.isFinite(ms) ? ms : 0;
}

export function compareChatMessagesChronologically(a: ChatMessage, b: ChatMessage): number {
  const aEmbedded = extractEmbeddedTimestampMsFromId(a.id);
  const bEmbedded = extractEmbeddedTimestampMsFromId(b.id);
  const aMs = getTimestampMillis(a.createdAt, aEmbedded);
  const bMs = getTimestampMillis(b.createdAt, bEmbedded);
  if (aMs !== bMs) return aMs - bMs;
  if (aEmbedded > 0 && bEmbedded > 0 && aEmbedded !== bEmbedded) {
    return aEmbedded - bEmbedded;
  }
  const cmp = a.id.localeCompare(b.id);
  if (cmp !== 0) return cmp;
  if (a.role !== b.role) return a.role === 'user' ? -1 : 1;
  return 0;
}

export function compareConversationsNewestFirst(a: Conversation, b: Conversation): number {
  if (Boolean(a.pinned) !== Boolean(b.pinned)) {
    return a.pinned ? -1 : 1;
  }
  const aMs = getTimestampMillis(
    a.updatedAt ?? a.createdAt,
    extractEmbeddedTimestampMsFromId(a.id)
  );
  const bMs = getTimestampMillis(
    b.updatedAt ?? b.createdAt,
    extractEmbeddedTimestampMsFromId(b.id)
  );
  if (bMs !== aMs) return bMs - aMs;
  return b.id.localeCompare(a.id);
}

function serializeTimestamp(ts: Timestamp | null | undefined): SerializedTimestamp | null {
  if (!ts) return null;
  if (typeof ts.toMillis === 'function') {
    return { __lucTs: true, millis: ts.toMillis() };
  }
  return null;
}

function deserializeTimestamp(raw: unknown): Timestamp | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { __lucTs?: boolean; millis?: number };
  if (obj.__lucTs && typeof obj.millis === 'number') {
    return makeTimestampFromMillis(obj.millis);
  }
  return null;
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function getUserScopedKey(uid: string, suffix: string): string {
  return `${PREFIX}::${uid}::${suffix}`;
}

export function getCachedLastActiveConversationId(uid: string): string | null {
  const scoped = safeGet(getUserScopedKey(uid, 'last_conv'));
  if (scoped) return scoped;
  // Only migrate old non-prefixed key if it matches a conversation cached for this exact uid
  const legacy = safeGet(LEGACY_ACTIVE_CONV_KEY);
  if (legacy) {
    safeRemove(LEGACY_ACTIVE_CONV_KEY);
    const ownConvs = getCachedConversations(uid);
    if (ownConvs.some((c) => c.id === legacy)) {
      safeSet(getUserScopedKey(uid, 'last_conv'), legacy);
      return legacy;
    }
  }
  return null;
}

export function setCachedLastActiveConversationId(uid: string, conversationId: string | null): void {
  const key = getUserScopedKey(uid, 'last_conv');
  if (conversationId) {
    safeSet(key, conversationId);
  } else {
    safeRemove(key);
  }
  safeRemove(LEGACY_ACTIVE_CONV_KEY);
}

export function getCachedProfile(uid: string): UserProfile | null {
  const raw = safeGet(getUserScopedKey(uid, 'profile'));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Omit<UserProfile, 'createdAt' | 'updatedAt'> & {
      createdAt: unknown;
      updatedAt: unknown;
    };
    if (!parsed || parsed.uid !== uid) return null;
    return {
      ...parsed,
      createdAt: deserializeTimestamp(parsed.createdAt),
      updatedAt: deserializeTimestamp(parsed.updatedAt),
    };
  } catch {
    return null;
  }
}

export function setCachedProfile(uid: string, profile: UserProfile): void {
  if (profile.uid !== uid) return;
  try {
    const payload = {
      ...profile,
      createdAt: serializeTimestamp(profile.createdAt),
      updatedAt: serializeTimestamp(profile.updatedAt),
    };
    safeSet(getUserScopedKey(uid, 'profile'), JSON.stringify(payload));
  } catch {
    // Ignore
  }
}

export function getCachedConversations(uid: string): Conversation[] {
  const raw = safeGet(getUserScopedKey(uid, 'conversations'));
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => c && c.userId === uid && typeof c.id === 'string')
      .map((c) => {
        const id = String(c.id);
        const embeddedMs = extractEmbeddedTimestampMsFromId(id);
        const createdAt =
          deserializeTimestamp(c.createdAt) ?? (embeddedMs > 0 ? makeTimestampFromMillis(embeddedMs) : null);
        const updatedAt = deserializeTimestamp(c.updatedAt) ?? createdAt;
        return {
          id,
          userId: String(c.userId),
          title: String(c.title || 'Conversa'),
          categoryId: (c.categoryId as Conversation['categoryId']) || 'general',
          messageCount: typeof c.messageCount === 'number' ? c.messageCount : 0,
          ...(typeof c.pinned === 'boolean' ? { pinned: c.pinned } : {}),
          ...(typeof c.archived === 'boolean' ? { archived: c.archived } : {}),
          createdAt,
          updatedAt,
        };
      })
      .sort(compareConversationsNewestFirst);
  } catch {
    return [];
  }
}

export function setCachedConversations(uid: string, conversations: Conversation[]): void {
  try {
    const sanitized = conversations
      .filter((c) => c.userId === uid)
      .slice(0, 60)
      .map((c) => ({
        ...c,
        createdAt: serializeTimestamp(c.createdAt),
        updatedAt: serializeTimestamp(c.updatedAt),
      }));
    safeSet(getUserScopedKey(uid, 'conversations'), JSON.stringify(sanitized));
  } catch {
    // Ignore
  }
}

export function upsertCachedConversation(uid: string, conversation: Conversation): void {
  if (conversation.userId !== uid) return;
  const current = getCachedConversations(uid);
  const idx = current.findIndex((c) => c.id === conversation.id);
  const next = [...current];
  if (idx >= 0) {
    next[idx] = conversation;
  } else {
    next.unshift(conversation);
  }
  next.sort(compareConversationsNewestFirst);
  setCachedConversations(uid, next);
}

export function removeCachedConversation(uid: string, conversationId: string): void {
  const current = getCachedConversations(uid).filter((c) => c.id !== conversationId);
  setCachedConversations(uid, current);
  safeRemove(getUserScopedKey(uid, `msgs::${conversationId}`));
}

export function getCachedMessages(uid: string, conversationId: string): ChatMessage[] {
  const raw = safeGet(getUserScopedKey(uid, `msgs::${conversationId}`));
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (m) =>
          m &&
          m.userId === uid &&
          m.conversationId === conversationId &&
          typeof m.id === 'string' &&
          typeof m.content === 'string'
      )
      .map((m) => {
        const id = String(m.id);
        const embeddedMs = extractEmbeddedTimestampMsFromId(id);
        const createdAt =
          deserializeTimestamp(m.createdAt) ?? (embeddedMs > 0 ? makeTimestampFromMillis(embeddedMs) : null);
        return {
          id,
          conversationId: String(m.conversationId),
          userId: String(m.userId),
          role: (m.role === 'user' ? 'user' : 'model') as 'user' | 'model',
          content: String(m.content),
          createdAt,
        };
      })
      .sort(compareChatMessagesChronologically);
  } catch {
    return [];
  }
}

export function setCachedMessages(
  uid: string,
  conversationId: string,
  messages: ChatMessage[]
): void {
  try {
    const deduped = new Map<string, ChatMessage>();
    for (const m of messages) {
      if (m && m.userId === uid && m.conversationId === conversationId && typeof m.id === 'string') {
        deduped.set(m.id, m);
      }
    }
    const sorted = Array.from(deduped.values())
      .sort(compareChatMessagesChronologically)
      .slice(-80)
      .map((m) => ({
        ...m,
        createdAt: serializeTimestamp(m.createdAt),
      }));
    safeSet(getUserScopedKey(uid, `msgs::${conversationId}`), JSON.stringify(sorted));
  } catch {
    // Ignore
  }
}

export function appendCachedMessage(
  uid: string,
  conversationId: string,
  message: ChatMessage
): void {
  if (message.userId !== uid || message.conversationId !== conversationId) return;
  const current = getCachedMessages(uid, conversationId);
  const existsIdx = current.findIndex((m) => m.id === message.id);
  if (existsIdx >= 0) {
    current[existsIdx] = message;
  } else {
    current.push(message);
  }
  setCachedMessages(uid, conversationId, current);
}

export function loadUserSettings(
  uid: string,
  fallbackLanguage: PreferredLanguage = 'pt'
): AppSettings {
  const raw = safeGet(getUserScopedKey(uid, 'settings'));
  if (!raw) {
    return {
      ...DEFAULT_APP_SETTINGS,
      appLanguage: fallbackLanguage,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      notifications: {
        ...DEFAULT_APP_SETTINGS.notifications,
        ...(parsed.notifications ?? {}),
      },
      accessibility: {
        ...DEFAULT_APP_SETTINGS.accessibility,
        ...(parsed.accessibility ?? {}),
      },
      voice: {
        ...DEFAULT_APP_SETTINGS.voice,
        ...(parsed.voice ?? {}),
      },
      privacy: {
        ...DEFAULT_APP_SETTINGS.privacy,
        ...(parsed.privacy ?? {}),
      },
    };
  } catch {
    return {
      ...DEFAULT_APP_SETTINGS,
      appLanguage: fallbackLanguage,
    };
  }
}

export function saveUserSettings(uid: string, settings: AppSettings): void {
  try {
    const bounded: AppSettings = {
      ...settings,
      customInstructions: settings.customInstructions.slice(0, 600),
      avatarDataUrl: settings.avatarDataUrl.slice(0, 90_000),
    };
    safeSet(getUserScopedKey(uid, 'settings'), JSON.stringify(bounded));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Purges all private cached conversations, messages, profiles, and session pointers
 * for a user on sign-out, preserving zero stale private data across accounts.
 */
export function clearUserPrivateCache(uid: string, includeSettings = false): void {
  try {
    const userPrefix = `${PREFIX}::${uid}::`;
    const settingsKey = getUserScopedKey(uid, 'settings');
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k.startsWith(userPrefix)) {
        if (!includeSettings && k === settingsKey) continue;
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.localStorage.removeItem(k);
    }
    window.localStorage.removeItem(LEGACY_ACTIVE_CONV_KEY);
  } catch {
    // Ignore
  }
}

export function clearUserConversationCaches(uid: string): void {
  try {
    const userPrefix = `${PREFIX}::${uid}::`;
    const msgsPrefix = `${userPrefix}msgs::`;
    const convsKey = `${userPrefix}conversations`;
    const lastConvKey = `${userPrefix}last_conv`;
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k === convsKey || k === lastConvKey || k.startsWith(msgsPrefix)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore
  }
}

export function getUserCacheStats(uid: string): {
  cachedConversations: number;
  cachedMessages: number;
  bytesUsed: number;
} {
  let cachedMessages = 0;
  let bytesUsed = 0;
  const cachedConversations = getCachedConversations(uid).length;
  try {
    const userPrefix = `${PREFIX}::${uid}::`;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(userPrefix)) continue;
      const val = window.localStorage.getItem(k) ?? '';
      bytesUsed += (k.length + val.length) * 2;
      if (k.startsWith(`${userPrefix}msgs::`)) {
        try {
          const parsed = JSON.parse(val) as unknown[];
          if (Array.isArray(parsed)) cachedMessages += parsed.length;
        } catch {
          // Ignore
        }
      }
    }
  } catch {
    // Ignore
  }
  return { cachedConversations, cachedMessages, bytesUsed };
}

export function exportUserCacheAsJson(uid: string, activeMessages: Record<string, ChatMessage[]>): string {
  const convs = getCachedConversations(uid);
  const exported = convs.map((c) => {
    const msgs = activeMessages[c.id] ?? getCachedMessages(uid, c.id);
    return {
      id: c.id,
      title: c.title,
      categoryId: c.categoryId,
      messageCount: c.messageCount,
      updatedAt: c.updatedAt?.toDate?.()?.toISOString?.() ?? null,
      messages: msgs.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt?.toDate?.()?.toISOString?.() ?? null,
      })),
    };
  });
  return JSON.stringify(
    {
      app: 'LUC AI',
      exportedAt: new Date().toISOString(),
      conversationsCount: exported.length,
      conversations: exported,
    },
    null,
    2
  );
}
