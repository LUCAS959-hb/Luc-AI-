import {
  buildLocalSystemPrompt,
  getDefaultRecommendedModelKey,
  getDeviceLocalAiCapabilities,
  LOCAL_AI_CACHE_NAME,
  LOCAL_AI_MODELS,
  loadLocalModelConsentRecord,
  saveLocalModelConsentRecord,
  TRANSFORMERS_CDN_ENTRY_URL,
  type LocalAiModelKey,
  type LocalModelConsentRecord,
} from './localAiModels';
import type { PreferredLanguage } from '../types/luc';

export type LocalAiRuntimeStatus =
  | 'not_downloaded'
  | 'downloading'
  | 'ready'
  | 'generating'
  | 'error';

export interface LocalAiSnapshot {
  status: LocalAiRuntimeStatus;
  selectedModelKey: LocalAiModelKey;
  downloadedModelKey: LocalAiModelKey | null;
  downloadProgress: number | null;
  downloadDetail: string | null;
  backend: 'webgpu' | 'wasm' | null;
  lastError: string | null;
}

const stateSubscribers = new Set<() => void>();

let workerInstance: Worker | null = null;
let activeDownloadRequestId: string | null = null;

function createInitialSnapshot(): LocalAiSnapshot {
  const record = loadLocalModelConsentRecord();
  const defaultKey = record?.modelKey ?? getDefaultRecommendedModelKey();
  return {
    status: record?.downloaded ? 'ready' : 'not_downloaded',
    selectedModelKey: defaultKey,
    downloadedModelKey: record?.downloaded ? record.modelKey : null,
    downloadProgress: null,
    downloadDetail: null,
    backend: record?.backendUsed ?? null,
    lastError: null,
  };
}

let currentSnapshot: LocalAiSnapshot = createInitialSnapshot();

function updateSnapshot(patch: Partial<LocalAiSnapshot>): void {
  currentSnapshot = { ...currentSnapshot, ...patch };
  for (const cb of stateSubscribers) {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getLocalAiSnapshot(): LocalAiSnapshot {
  return currentSnapshot;
}

export function subscribeLocalAiStatus(cb: () => void): () => void {
  stateSubscribers.add(cb);
  return () => {
    stateSubscribers.delete(cb);
  };
}

function getOrCreateWorker(): Worker {
  if (workerInstance) return workerInstance;
  workerInstance = new Worker(
    new URL('../workers/localAiWorker.ts', import.meta.url),
    { type: 'module' }
  );
  return workerInstance;
}

export async function verifyLocalModelCacheIntegrity(): Promise<boolean> {
  const record = loadLocalModelConsentRecord();
  if (!record || !record.downloaded || typeof caches === 'undefined') {
    return false;
  }
  try {
    const cache = await caches.open(LOCAL_AI_CACHE_NAME);
    const keys = await cache.keys();
    const spec = LOCAL_AI_MODELS[record.modelKey];
    const encodedId = encodeURIComponent(spec.modelId);
    const hasWeights = keys.some((req) => {
      const u = req.url || '';
      return (u.includes(spec.modelId) || u.includes(encodedId)) && u.includes('.onnx');
    });
    let hasRuntime = keys.some((req) => {
      const u = req.url || '';
      return u === TRANSFORMERS_CDN_ENTRY_URL || u.includes('transformers.web.min.js');
    });

    // If migrating from an older cached session that already stored .onnx weights,
    // opportunistically warm the small runtime JS into CacheStorage while online.
    if (hasWeights && !hasRuntime && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const res = await fetch(TRANSFORMERS_CDN_ENTRY_URL, { mode: 'cors' });
        if (res.ok) {
          await cache.put(TRANSFORMERS_CDN_ENTRY_URL, res);
          hasRuntime = true;
        }
      } catch {
        // Leave hasRuntime false if fetch failed
      }
    }

    if (!hasWeights || !hasRuntime) {
      saveLocalModelConsentRecord({
        ...record,
        downloaded: false,
      });
      updateSnapshot({
        status: 'not_downloaded',
        downloadedModelKey: null,
      });
      return false;
    }
    return true;
  } catch {
    return record.downloaded;
  }
}

export async function checkLocalStorageSpaceForModel(modelKey: LocalAiModelKey): Promise<{
  ok: boolean;
  availableMb: number | null;
  requiredMb: number;
}> {
  const spec = LOCAL_AI_MODELS[modelKey];
  const requiredMb = spec.approxDownloadMb + 80;
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { ok: true, availableMb: null, requiredMb };
  }
  try {
    const est = await navigator.storage.estimate();
    if (typeof est.quota === 'number' && typeof est.usage === 'number') {
      const availableMb = Math.max(0, Math.round((est.quota - est.usage) / (1024 * 1024)));
      return {
        ok: availableMb >= requiredMb,
        availableMb,
        requiredMb,
      };
    }
  } catch {
    // Ignore storage estimate failure
  }
  return { ok: true, availableMb: null, requiredMb };
}

/**
 * Downloads and caches the local AI model weights ONLY when explicitly called
 * by a user confirmation action.
 */
export async function authorizeAndDownloadLocalModel(
  modelKey: LocalAiModelKey
): Promise<{ backend: 'webgpu' | 'wasm' }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('É necessária ligação à Internet para transferir o modelo offline pela primeira vez.');
  }
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
    throw new Error('Este navegador não suporta execução de IA local em WebAssembly.');
  }
  if (activeDownloadRequestId) {
    throw new Error('Já existe uma transferência de modelo local em curso.');
  }

  const space = await checkLocalStorageSpaceForModel(modelKey);
  if (!space.ok) {
    throw new Error(
      `Espaço insuficiente no dispositivo (~${space.availableMb ?? 0} MB livres; são necessários ~${space.requiredMb} MB).`
    );
  }

  const spec = LOCAL_AI_MODELS[modelKey];
  const caps = getDeviceLocalAiCapabilities();
  const requestId = `dl_${Date.now().toString(36)}`;
  activeDownloadRequestId = requestId;

  saveLocalModelConsentRecord({
    modelKey,
    modelId: spec.modelId,
    authorized: true,
    downloaded: false,
    downloadedAt: null,
    backendUsed: null,
  });

  updateSnapshot({
    status: 'downloading',
    selectedModelKey: modelKey,
    downloadProgress: 0,
    downloadDetail: `A preparar ${spec.shortLabel}...`,
    lastError: null,
  });

  const worker = getOrCreateWorker();

  return new Promise<{ backend: 'webgpu' | 'wasm' }>((resolve, reject) => {
    const onMessage = (event: MessageEvent<Record<string, unknown>>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId) return;

      if (msg.type === 'progress') {
        const pct = typeof msg.progress === 'number' ? msg.progress : 0;
        const loadedMb =
          typeof msg.loadedBytes === 'number'
            ? (msg.loadedBytes / (1024 * 1024)).toFixed(0)
            : null;
        const totalMb =
          typeof msg.totalBytes === 'number' && msg.totalBytes > 0
            ? (msg.totalBytes / (1024 * 1024)).toFixed(0)
            : null;
        updateSnapshot({
          status: 'downloading',
          downloadProgress: pct,
          downloadDetail:
            loadedMb && totalMb
              ? `${loadedMb} MB / ${totalMb} MB`
              : `${pct}% transferido`,
        });
      } else if (msg.type === 'download_complete') {
        cleanup();
        const backend: 'webgpu' | 'wasm' =
          msg.backend === 'webgpu' ? 'webgpu' : 'wasm';
        const record: LocalModelConsentRecord = {
          modelKey,
          modelId: spec.modelId,
          authorized: true,
          downloaded: true,
          downloadedAt: Date.now(),
          backendUsed: backend,
        };
        saveLocalModelConsentRecord(record);
        updateSnapshot({
          status: 'ready',
          selectedModelKey: modelKey,
          downloadedModelKey: modelKey,
          downloadProgress: 100,
          downloadDetail: null,
          backend,
          lastError: null,
        });
        resolve({ backend });
      } else if (msg.type === 'error') {
        cleanup();
        const rawErr =
          typeof msg.error === 'string'
            ? msg.error
            : 'Não foi possível transferir o modelo offline.';
        updateSnapshot({
          status: currentSnapshot.downloadedModelKey ? 'ready' : 'error',
          downloadProgress: null,
          downloadDetail: null,
          lastError: rawErr,
        });
        reject(new Error(rawErr));
      }
    };

    const onError = () => {
      cleanup();
      const errText = 'Erro inesperado no motor local ao transferir o modelo.';
      updateSnapshot({
        status: 'error',
        downloadProgress: null,
        downloadDetail: null,
        lastError: errText,
      });
      reject(new Error(errText));
    };

    const cleanup = () => {
      activeDownloadRequestId = null;
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);

    worker.postMessage({
      type: 'download',
      requestId,
      modelKey,
      preferWebGpu: caps.hasWebGpuHint && (caps.deviceMemoryGb ?? 4) >= 4,
    });
  });
}

export async function removeDownloadedLocalModels(): Promise<void> {
  if (workerInstance) {
    try {
      workerInstance.postMessage({ type: 'unload' });
      workerInstance.terminate();
    } catch {
      // Ignore
    }
    workerInstance = null;
  }
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(LOCAL_AI_CACHE_NAME);
    } catch {
      // Ignore cache delete errors
    }
  }
  saveLocalModelConsentRecord(null);
  updateSnapshot({
    status: 'not_downloaded',
    downloadedModelKey: null,
    downloadProgress: null,
    downloadDetail: null,
    backend: null,
    lastError: null,
  });
}

export function generateLocalOfflineResponse(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'model'; content: string }>;
  preferredLanguage: PreferredLanguage;
  onToken?: (partialText: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; modelLabel: string; backend: 'webgpu' | 'wasm' }> {
  const consent = loadLocalModelConsentRecord();
  const modelKey = consent?.downloaded ? consent.modelKey : currentSnapshot.downloadedModelKey;

  if (!modelKey || !consent?.downloaded) {
    return Promise.reject(new Error('MODEL_NOT_DOWNLOADED'));
  }

  if (params.signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  const spec = LOCAL_AI_MODELS[modelKey];
  const caps = getDeviceLocalAiCapabilities();
  const requestId = `gen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const trimmedHistory = params.history
    .slice(-4)
    .map((m) => ({
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.content.slice(0, 480),
    }));

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: buildLocalSystemPrompt(params.preferredLanguage) },
    ...trimmedHistory,
    { role: 'user', content: params.prompt.slice(0, 900) },
  ];

  updateSnapshot({ status: 'generating', lastError: null });
  const worker = getOrCreateWorker();

  return new Promise((resolve, reject) => {
    let settled = false;
    let latestPartial = '';

    const onAbortSignal = () => {
      worker.postMessage({ type: 'abort', requestId });
    };

    const onMessage = (event: MessageEvent<Record<string, unknown>>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId) return;

      if (msg.type === 'token') {
        const text = typeof msg.text === 'string' ? msg.text : '';
        latestPartial = text;
        params.onToken?.(text);
      } else if (msg.type === 'generation_started') {
        const backend = msg.backend === 'webgpu' ? 'webgpu' : 'wasm';
        updateSnapshot({ backend });
      } else if (msg.type === 'generation_complete') {
        cleanup();
        updateSnapshot({ status: 'ready' });
        const finalText =
          typeof msg.text === 'string' && msg.text.trim()
            ? msg.text.trim()
            : latestPartial.trim();
        if (msg.aborted && !finalText) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        if (!finalText) {
          reject(new Error('O modelo local não gerou texto para esta pergunta.'));
          return;
        }
        resolve({
          text: finalText,
          modelLabel: spec.shortLabel,
          backend: msg.backend === 'webgpu' ? 'webgpu' : 'wasm',
        });
      } else if (msg.type === 'error') {
        cleanup();
        const rawErr =
          typeof msg.error === 'string'
            ? msg.error
            : 'Erro ao gerar resposta com o modelo local.';
        if (rawErr === 'MODEL_NOT_DOWNLOADED') {
          saveLocalModelConsentRecord({
            modelKey,
            modelId: spec.modelId,
            authorized: consent.authorized,
            downloaded: false,
            downloadedAt: null,
            backendUsed: null,
          });
          updateSnapshot({
            status: 'not_downloaded',
            downloadedModelKey: null,
            lastError: null,
          });
        } else {
          updateSnapshot({ status: 'ready', lastError: rawErr });
        }
        reject(new Error(rawErr));
      }
    };

    const onWorkerError = () => {
      cleanup();
      const errMsg = 'O motor de IA local encontrou um erro de memória ou execução.';
      updateSnapshot({ status: 'ready', lastError: errMsg });
      reject(new Error(errMsg));
    };

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      worker.postMessage({ type: 'abort', requestId });
      cleanup();
      updateSnapshot({ status: 'ready' });
      if (latestPartial.trim().length > 0) {
        resolve({
          text: latestPartial.trim(),
          modelLabel: spec.shortLabel,
          backend: currentSnapshot.backend ?? 'wasm',
        });
      } else {
        reject(new Error('O modelo local demorou demasiado tempo a responder neste dispositivo.'));
      }
    }, 65_000);

    const cleanup = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      params.signal?.removeEventListener('abort', onAbortSignal);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onWorkerError);
    };

    if (params.signal) {
      params.signal.addEventListener('abort', onAbortSignal, { once: true });
    }
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onWorkerError);

    worker.postMessage({
      type: 'generate',
      requestId,
      modelKey,
      preferWebGpu: caps.hasWebGpuHint && (caps.deviceMemoryGb ?? 4) >= 4,
      messages,
      maxNewTokens: caps.isAndroid && (caps.deviceMemoryGb ?? 4) < 4 ? 160 : 220,
    });
  });
}
