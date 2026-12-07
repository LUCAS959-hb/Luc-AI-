import {
  LOCAL_AI_CACHE_NAME,
  LOCAL_AI_MODELS,
  TRANSFORMERS_CDN_ENTRY_URL,
  type LocalAiModelKey,
} from '../lib/localAiModels';

interface ProgressInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

interface InterruptableStoppingCriteriaInstance {
  interrupted: boolean;
  interrupt: () => void;
}

interface TextGenerationPipelineInstance {
  tokenizer: unknown;
  dispose: () => Promise<void>;
  (
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    options: Record<string, unknown>
  ): Promise<unknown>;
}

interface TransformersEnv {
  allowLocalModels: boolean;
  allowRemoteModels: boolean;
  useBrowserCache: boolean;
  useWasmCache: boolean;
  cacheKey: string;
  logLevel: number;
  backends?: {
    onnx?: {
      wasm?: {
        numThreads?: number;
        proxy?: boolean;
        wasmPaths?: string | { wasm?: string; mjs?: string };
      };
    };
  };
}

interface TransformersModule {
  env: TransformersEnv;
  LogLevel?: { ERROR?: number };
  InterruptableStoppingCriteria: new () => InterruptableStoppingCriteriaInstance;
  TextStreamer: new (
    tokenizer: unknown,
    options: {
      skip_prompt?: boolean;
      skip_special_tokens?: boolean;
      callback_function?: (tokenText: string) => void;
    }
  ) => unknown;
  pipeline: (
    task: 'text-generation',
    modelId: string,
    options: Record<string, unknown>
  ) => Promise<TextGenerationPipelineInstance>;
}

type WorkerRequest =
  | {
      type: 'download';
      requestId: string;
      modelKey: LocalAiModelKey;
      preferWebGpu: boolean;
    }
  | {
      type: 'generate';
      requestId: string;
      modelKey: LocalAiModelKey;
      preferWebGpu: boolean;
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      maxNewTokens?: number;
    }
  | {
      type: 'abort';
      requestId: string;
    }
  | {
      type: 'unload';
    };

let runtimeModulePromise: Promise<TransformersModule> | null = null;
let loadedRuntime: TransformersModule | null = null;
let activeGenerator: TextGenerationPipelineInstance | null = null;
let loadedModelKey: LocalAiModelKey | null = null;
let loadedBackend: 'webgpu' | 'wasm' | null = null;
let activeStoppingCriteria: InterruptableStoppingCriteriaInstance | null = null;
let activeRequestId: string | null = null;

function configureRuntimeEnv(mod: TransformersModule, allowRemoteModels: boolean): void {
  const { env } = mod;
  env.allowLocalModels = false;
  env.allowRemoteModels = allowRemoteModels;
  env.useBrowserCache = true;
  env.useWasmCache = true;
  env.cacheKey = LOCAL_AI_CACHE_NAME;
  env.logLevel = mod.LogLevel?.ERROR ?? 40;

  if (env.backends?.onnx?.wasm) {
    // Single-threaded WASM avoids COOP/COEP headers that break OAuth popups & iframes,
    // and keeps memory footprint bounded on Android WebView / low-RAM devices.
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
  }
}

async function importFromCachedOrRemoteUrl(allowDownload: boolean): Promise<TransformersModule> {
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(LOCAL_AI_CACHE_NAME);
    const cached = await cache.match(TRANSFORMERS_CDN_ENTRY_URL);
    if (cached) {
      const blob = await cached.blob();
      const blobUrl = URL.createObjectURL(
        new Blob([blob], { type: 'application/javascript' })
      );
      try {
        const mod = (await import(/* @vite-ignore */ blobUrl)) as TransformersModule;
        configureRuntimeEnv(mod, allowDownload);
        loadedRuntime = mod;
        return mod;
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    }

    if (!allowDownload) {
      throw new Error('MODEL_NOT_DOWNLOADED');
    }

    const res = await fetch(TRANSFORMERS_CDN_ENTRY_URL, { mode: 'cors' });
    if (!res.ok) {
      throw new Error(
        `Não foi possível transferir o motor de IA local (HTTP ${res.status}).`
      );
    }
    await cache.put(TRANSFORMERS_CDN_ENTRY_URL, res.clone());
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(
      new Blob([blob], { type: 'application/javascript' })
    );
    try {
      const mod = (await import(/* @vite-ignore */ blobUrl)) as TransformersModule;
      configureRuntimeEnv(mod, allowDownload);
      loadedRuntime = mod;
      return mod;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  if (!allowDownload) {
    throw new Error('MODEL_NOT_DOWNLOADED');
  }

  const mod = (await import(
    /* @vite-ignore */ TRANSFORMERS_CDN_ENTRY_URL
  )) as TransformersModule;
  configureRuntimeEnv(mod, allowDownload);
  loadedRuntime = mod;
  return mod;
}

async function getTransformersRuntime(allowDownload: boolean): Promise<TransformersModule> {
  if (loadedRuntime) {
    configureRuntimeEnv(loadedRuntime, allowDownload);
    return loadedRuntime;
  }
  if (!runtimeModulePromise) {
    runtimeModulePromise = importFromCachedOrRemoteUrl(allowDownload).catch((err) => {
      runtimeModulePromise = null;
      throw err;
    });
  }
  const mod = await runtimeModulePromise;
  configureRuntimeEnv(mod, allowDownload);
  return mod;
}

async function detectUsableWebGpu(preferWebGpu: boolean): Promise<boolean> {
  if (!preferWebGpu) return false;
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter?: () => Promise<unknown | null> };
      deviceMemory?: number;
    };
    if (!nav?.gpu?.requestAdapter) return false;
    // On Android devices with <4GB RAM, WASM q4 is more predictable than WebGPU buffer OOM
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) {
      return false;
    }
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function ensureWasmAssetsCached(mod: TransformersModule): Promise<void> {
  if (typeof caches === 'undefined') return;
  const wasmPaths = mod.env.backends?.onnx?.wasm?.wasmPaths;
  if (!wasmPaths || typeof wasmPaths !== 'object') return;

  try {
    const cache = await caches.open(LOCAL_AI_CACHE_NAME);
    const urls = [wasmPaths.mjs, wasmPaths.wasm].filter(
      (u): u is string => typeof u === 'string' && u.startsWith('https://')
    );
    for (const url of urls) {
      const existing = await cache.match(url);
      if (existing) continue;
      const resp = await fetch(url, { mode: 'cors' });
      if (resp.ok) {
        await cache.put(url, resp);
      }
    }
  } catch {
    // Non-blocking fallback (transformers' useWasmCache already caches on pipeline init)
  }
}

async function hasCachedModelFiles(modelId: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(LOCAL_AI_CACHE_NAME);
    const keys = await cache.keys();
    const encodedId = encodeURIComponent(modelId);
    let hasOnnx = false;
    let hasConfigOrTokenizer = false;
    let hasRuntime = false;

    for (const req of keys) {
      const url = req.url || '';
      if (url === TRANSFORMERS_CDN_ENTRY_URL || url.includes('transformers.web.min.js')) {
        hasRuntime = true;
      }
      if (!url.includes(modelId) && !url.includes(encodedId)) continue;
      if (url.includes('.onnx')) hasOnnx = true;
      if (url.includes('tokenizer') || url.includes('config.json')) {
        hasConfigOrTokenizer = true;
      }
    }
    return hasOnnx && hasConfigOrTokenizer && hasRuntime;
  } catch {
    return false;
  }
}

async function disposeActiveGenerator(): Promise<void> {
  if (!activeGenerator) return;
  try {
    await activeGenerator.dispose();
  } catch {
    // Ignore dispose errors
  }
  activeGenerator = null;
  loadedModelKey = null;
  loadedBackend = null;
}

async function loadPipeline(params: {
  modelKey: LocalAiModelKey;
  allowDownload: boolean;
  preferWebGpu: boolean;
  requestId: string;
}): Promise<{
  runtime: TransformersModule;
  generator: TextGenerationPipelineInstance;
  backend: 'webgpu' | 'wasm';
}> {
  const { modelKey, allowDownload, preferWebGpu, requestId } = params;
  const spec = LOCAL_AI_MODELS[modelKey];
  const runtime = await getTransformersRuntime(allowDownload);

  if (activeGenerator && loadedModelKey === modelKey && loadedBackend) {
    return { runtime, generator: activeGenerator, backend: loadedBackend };
  }

  if (activeGenerator && loadedModelKey !== modelKey) {
    await disposeActiveGenerator();
  }

  if (!allowDownload) {
    const cached = await hasCachedModelFiles(spec.modelId);
    if (!cached) {
      throw new Error('MODEL_NOT_DOWNLOADED');
    }
  }

  const canUseWebGpu = await detectUsableWebGpu(preferWebGpu);
  const candidateDevices: Array<'webgpu' | 'wasm'> = canUseWebGpu
    ? ['webgpu', 'wasm']
    : ['wasm'];

  let lastErr: unknown = null;

  for (const device of candidateDevices) {
    try {
      configureRuntimeEnv(runtime, allowDownload);

      const fileProgressMap = new Map<string, { loaded: number; total: number }>();

      const pipe = await runtime.pipeline('text-generation', spec.modelId, {
        dtype: spec.dtype,
        device,
        local_files_only: !allowDownload,
        progress_callback: (info: ProgressInfo) => {
          if (info.status === 'progress' && typeof info.file === 'string') {
            const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
            const total = typeof info.total === 'number' ? info.total : 0;
            fileProgressMap.set(info.file, { loaded, total });

            let sumLoaded = 0;
            let sumTotal = 0;
            for (const entry of fileProgressMap.values()) {
              sumLoaded += entry.loaded;
              sumTotal += entry.total;
            }
            const pct =
              sumTotal > 0
                ? Math.min(99, Math.max(1, Math.round((sumLoaded / sumTotal) * 100)))
                : typeof info.progress === 'number'
                  ? Math.min(99, Math.max(1, Math.round(info.progress)))
                  : 0;

            self.postMessage({
              type: 'progress',
              requestId,
              progress: pct,
              file: info.file,
              loadedBytes: sumLoaded,
              totalBytes: sumTotal,
            });
          } else if (info.status === 'initiate' || info.status === 'download') {
            self.postMessage({
              type: 'status',
              requestId,
              stage: info.status,
              file: info.file,
            });
          }
        },
      });

      if (allowDownload) {
        await ensureWasmAssetsCached(runtime);
      }

      activeGenerator = pipe;
      loadedModelKey = modelKey;
      loadedBackend = device;
      configureRuntimeEnv(runtime, false);

      return { runtime, generator: pipe, backend: device };
    } catch (err) {
      lastErr = err;
      configureRuntimeEnv(runtime, false);
      await disposeActiveGenerator();
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('Não foi possível inicializar o modelo local neste dispositivo.');
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'unload') {
    await disposeActiveGenerator();
    self.postMessage({ type: 'unloaded' });
    return;
  }

  if (data.type === 'abort') {
    if (activeRequestId === data.requestId && activeStoppingCriteria) {
      activeStoppingCriteria.interrupt();
    }
    return;
  }

  if (data.type === 'download') {
    activeRequestId = data.requestId;
    try {
      const { backend } = await loadPipeline({
        modelKey: data.modelKey,
        allowDownload: true,
        preferWebGpu: data.preferWebGpu,
        requestId: data.requestId,
      });
      self.postMessage({
        type: 'download_complete',
        requestId: data.requestId,
        modelKey: data.modelKey,
        backend,
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: data.requestId,
        error:
          err instanceof Error
            ? err.message
            : 'Falha ao transferir o modelo local para o dispositivo.',
      });
    } finally {
      if (loadedRuntime) {
        configureRuntimeEnv(loadedRuntime, false);
      }
      if (activeRequestId === data.requestId) activeRequestId = null;
    }
    return;
  }

  if (data.type === 'generate') {
    activeRequestId = data.requestId;
    let stopping: InterruptableStoppingCriteriaInstance | null = null;

    try {
      const { runtime, generator, backend } = await loadPipeline({
        modelKey: data.modelKey,
        allowDownload: false,
        preferWebGpu: data.preferWebGpu,
        requestId: data.requestId,
      });

      stopping = new runtime.InterruptableStoppingCriteria();
      activeStoppingCriteria = stopping;

      self.postMessage({
        type: 'generation_started',
        requestId: data.requestId,
        backend,
      });

      let fullGenerated = '';
      const streamer = new runtime.TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (tokenText: string) => {
          if (!tokenText) return;
          fullGenerated += tokenText;
          self.postMessage({
            type: 'token',
            requestId: data.requestId,
            delta: tokenText,
            text: fullGenerated,
          });
        },
      });

      const maxNewTokens = Math.min(280, Math.max(64, data.maxNewTokens ?? 220));
      const output = await generator(data.messages, {
        max_new_tokens: maxNewTokens,
        temperature: 0.45,
        top_p: 0.9,
        do_sample: true,
        repetition_penalty: 1.14,
        streamer,
        stopping_criteria: [stopping],
      });

      // Extract fallback final text if streamer didn't capture trailing spaces
      let finalText = fullGenerated.trim();
      if (!finalText && Array.isArray(output) && output[0]) {
        const gen: unknown = (output[0] as { generated_text?: unknown }).generated_text;
        if (Array.isArray(gen)) {
          const last = gen[gen.length - 1] as { content?: string } | undefined;
          if (last && typeof last.content === 'string') {
            finalText = last.content.trim();
          }
        } else if (typeof gen === 'string') {
          finalText = gen.trim();
        }
      }

      self.postMessage({
        type: 'generation_complete',
        requestId: data.requestId,
        text: finalText,
        aborted: stopping.interrupted,
        backend,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro na inferência local do modelo.';
      self.postMessage({
        type: 'error',
        requestId: data.requestId,
        error: message,
      });
    } finally {
      if (loadedRuntime) {
        configureRuntimeEnv(loadedRuntime, false);
      }
      if (stopping && activeStoppingCriteria === stopping) {
        activeStoppingCriteria = null;
      }
      if (activeRequestId === data.requestId) activeRequestId = null;
    }
  }
});
