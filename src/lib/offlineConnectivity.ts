import { useEffect, useState } from 'react';

export type ConnectivityMode = 'online' | 'offline';

export interface ConnectivitySnapshot {
  mode: ConnectivityMode;
  isOnline: boolean;
  isChecking: boolean;
  offlineSince: number | null;
  lastCheckedAt: number | null;
}

const listeners = new Set<() => void>();
let initialized = false;
let probeInFlight: Promise<boolean> | null = null;
let backgroundProbeTimer: number | null = null;

let state: ConnectivitySnapshot = {
  mode:
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? 'offline'
      : 'online',
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  isChecking: false,
  offlineSince:
    typeof navigator !== 'undefined' && navigator.onLine === false ? Date.now() : null,
  lastCheckedAt: null,
};

function notify(): void {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function setMode(nextMode: ConnectivityMode, checking = false): void {
  const prevMode = state.mode;
  const now = Date.now();
  const nextIsOnline = nextMode === 'online';
  const changed =
    prevMode !== nextMode || state.isChecking !== checking || state.isOnline !== nextIsOnline;

  state = {
    mode: nextMode,
    isOnline: nextIsOnline,
    isChecking: checking,
    offlineSince:
      nextMode === 'offline' ? (state.offlineSince ?? now) : null,
    lastCheckedAt: checking ? state.lastCheckedAt : now,
  };

  if (changed) {
    notify();
  }
}

function setChecking(checking: boolean): void {
  if (state.isChecking === checking) return;
  state = { ...state, isChecking: checking };
  notify();
}

export function getConnectivitySnapshot(): ConnectivitySnapshot {
  return state;
}

export async function probeServerReachability(timeoutMs = 4200): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setMode('offline', false);
    return false;
  }

  if (probeInFlight) {
    return probeInFlight;
  }

  setChecking(true);

  probeInFlight = (async () => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`/api/health?_t=${Date.now()}`, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        // Any valid HTTP response from our server proves real Internet/server connectivity
        if (res.status > 0) {
          setMode('online', false);
          return true;
        }
        setMode('offline', false);
        return false;
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      setMode('offline', false);
      return false;
    } finally {
      probeInFlight = null;
    }
  })();

  return probeInFlight;
}

export function reportNetworkFailure(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setMode('offline', false);
    return;
  }
  void probeServerReachability(3500);
}

export function reportNetworkSuccess(): void {
  if (state.mode !== 'online' || state.isChecking) {
    setMode('online', false);
  }
}

export function isLikelyNetworkDisconnectError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('err_network_changed') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('err_connection') ||
    msg.includes('load failed')
  );
}

function scheduleBackgroundRecoveryCheck(): void {
  if (typeof window === 'undefined') return;
  if (backgroundProbeTimer !== null) {
    window.clearInterval(backgroundProbeTimer);
    backgroundProbeTimer = null;
  }
  // While offline, occasionally check if browser navigator.onLine flipped silently (common in Android WebView)
  backgroundProbeTimer = window.setInterval(() => {
    if (state.mode === 'offline' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      void probeServerReachability(3500);
    }
  }, 8000);
}

export function initConnectivityMonitor(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const handleOfflineEvent = () => {
    setMode('offline', false);
  };

  const handleOnlineEvent = () => {
    // Verify actual server/Internet reachability before switching out of offline mode
    void probeServerReachability(4200);
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode('offline', false);
      } else if (state.mode === 'offline') {
        void probeServerReachability(4000);
      }
    }
  };

  window.addEventListener('offline', handleOfflineEvent);
  window.addEventListener('online', handleOnlineEvent);
  window.addEventListener('focus', handleVisibilityChange);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  scheduleBackgroundRecoveryCheck();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setMode('offline', false);
  } else {
    void probeServerReachability(4200);
  }
}

export function subscribeConnectivity(listener: () => void): () => void {
  initConnectivityMonitor();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useConnectivityStatus(): ConnectivitySnapshot & {
  recheckNow: () => Promise<boolean>;
} {
  const [snapshot, setSnapshot] = useState<ConnectivitySnapshot>(() => {
    initConnectivityMonitor();
    return getConnectivitySnapshot();
  });

  useEffect(() => {
    const sync = () => {
      setSnapshot(getConnectivitySnapshot());
    };
    sync();
    return subscribeConnectivity(sync);
  }, []);

  return {
    ...snapshot,
    recheckNow: () => probeServerReachability(4200),
  };
}
