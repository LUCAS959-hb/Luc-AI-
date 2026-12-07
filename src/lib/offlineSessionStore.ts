import { getUserScopedKey } from './localCache';

export const MAX_OFFLINE_QUESTIONS = 5;

export interface OfflineSessionState {
  sessionId: string;
  usedCount: number;
  maxCount: number;
  startedAt: number;
  limitReachedAt: number | null;
  activeOffline: boolean;
}

const sessionSubscribers = new Set<(uid: string) => void>();

function notifySessionChange(uid: string): void {
  for (const cb of sessionSubscribers) {
    try {
      cb(uid);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeOfflineSession(cb: (uid: string) => void): () => void {
  sessionSubscribers.add(cb);
  return () => {
    sessionSubscribers.delete(cb);
  };
}

function makeSessionId(): string {
  return `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createFreshOfflineSession(activeOffline = false): OfflineSessionState {
  return {
    sessionId: makeSessionId(),
    usedCount: 0,
    maxCount: MAX_OFFLINE_QUESTIONS,
    startedAt: Date.now(),
    limitReachedAt: null,
    activeOffline,
  };
}

function storageKey(uid: string): string {
  return getUserScopedKey(uid, 'offline_session');
}

export function loadOfflineSessionState(uid: string): OfflineSessionState {
  if (!uid || typeof window === 'undefined') {
    return createFreshOfflineSession(false);
  }
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) {
      return createFreshOfflineSession(false);
    }
    const parsed = JSON.parse(raw) as Partial<OfflineSessionState>;
    const used =
      typeof parsed.usedCount === 'number' && Number.isFinite(parsed.usedCount)
        ? Math.min(MAX_OFFLINE_QUESTIONS, Math.max(0, Math.trunc(parsed.usedCount)))
        : 0;
    return {
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : makeSessionId(),
      usedCount: used,
      maxCount: MAX_OFFLINE_QUESTIONS,
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      limitReachedAt:
        used >= MAX_OFFLINE_QUESTIONS
          ? (typeof parsed.limitReachedAt === 'number' ? parsed.limitReachedAt : Date.now())
          : null,
      activeOffline: Boolean(parsed.activeOffline),
    };
  } catch {
    return createFreshOfflineSession(false);
  }
}

function saveOfflineSessionState(uid: string, state: OfflineSessionState): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
  notifySessionChange(uid);
}

/**
 * Ensures an offline session is active when connectivity drops.
 * If the user refreshes while still offline, existing usedCount persists.
 */
export function ensureOfflineSessionStarted(uid: string): OfflineSessionState {
  const current = loadOfflineSessionState(uid);
  if (current.activeOffline) {
    return current;
  }
  const next: OfflineSessionState = current.usedCount > 0
    ? { ...current, activeOffline: true }
    : createFreshOfflineSession(true);
  saveOfflineSessionState(uid, next);
  return next;
}

/**
 * Consumes exactly 1 question out of the 5 allowed in this offline session.
 * Should only be called after a local AI question is sent and processed successfully.
 */
export function consumeOfflineQuestion(uid: string): OfflineSessionState {
  const current = ensureOfflineSessionStarted(uid);
  const nextUsed = Math.min(MAX_OFFLINE_QUESTIONS, current.usedCount + 1);
  const next: OfflineSessionState = {
    ...current,
    usedCount: nextUsed,
    activeOffline: true,
    limitReachedAt: nextUsed >= MAX_OFFLINE_QUESTIONS ? Date.now() : null,
  };
  saveOfflineSessionState(uid, next);
  return next;
}

/**
 * Resets the offline session quota cleanly once genuine Online connectivity returns,
 * so the next time the device loses Internet, a fresh 5-question session begins.
 */
export function resetOfflineSessionOnReconnect(uid: string): OfflineSessionState {
  const fresh = createFreshOfflineSession(false);
  saveOfflineSessionState(uid, fresh);
  return fresh;
}

export function getOfflineRemainingQuestions(state: OfflineSessionState): number {
  return Math.max(0, MAX_OFFLINE_QUESTIONS - state.usedCount);
}

export function isOfflineQuestionLimitReached(state: OfflineSessionState): boolean {
  return state.usedCount >= MAX_OFFLINE_QUESTIONS;
}
