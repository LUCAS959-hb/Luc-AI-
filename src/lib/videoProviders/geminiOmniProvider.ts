import type {
  CanonicalVideoStatus,
  VideoGenerationRequest,
  VideoProvider,
  VideoProviderCapabilities,
  VideoProviderContext,
  VideoProviderOutput,
  VideoProviderStatusResult,
} from './types.ts';

export const GEMINI_OMNI_VIDEO_PROVIDER_ID = 'gemini-omni';
export const AI_VIDEO_MODEL = 'gemini-omni-1.2-flash';

const INTERACTION_CREATE_TIMEOUT_MS = 90_000;
const INTERACTION_POLL_TIMEOUT_MS = 30_000;
const MAX_POLL_RPC_RETRIES = 2;
const MAX_DOWNLOAD_RETRIES = 2;
const MAX_LOCAL_VIDEO_BYTES = 150 * 1024 * 1024;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isTransientHttpOrNetError(err: unknown): boolean {
  const rec = (typeof err === 'object' && err !== null ? err : {}) as Record<string, unknown>;
  const status = typeof rec.status === 'number' ? rec.status : null;
  if (status !== null && [408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('temporarily unavailable')
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeVideoCandidate(node: any): VideoProviderOutput | null {
  if (!node || typeof node !== 'object') return null;
  const nested = node.video && typeof node.video === 'object' ? node.video : null;
  const dataBase64 =
    typeof node.data === 'string' && node.data
      ? node.data
      : typeof nested?.data === 'string' && nested.data
        ? nested.data
        : undefined;
  const uri =
    typeof node.uri === 'string' && node.uri
      ? node.uri
      : typeof node.file_uri === 'string' && node.file_uri
        ? node.file_uri
        : typeof node.url === 'string' && node.url
          ? node.url
          : typeof nested?.uri === 'string' && nested.uri
            ? nested.uri
            : typeof nested?.file_uri === 'string' && nested.file_uri
              ? nested.file_uri
              : undefined;
  const mimeType =
    typeof node.mime_type === 'string' && node.mime_type
      ? node.mime_type
      : typeof nested?.mime_type === 'string' && nested.mime_type
        ? nested.mime_type
        : 'video/mp4';

  const looksLikeVideo =
    node.type === 'video' ||
    Boolean(nested) ||
    mimeType.toLowerCase().startsWith('video/');

  if (looksLikeVideo && (dataBase64 || uri)) {
    return {
      dataBase64,
      uri,
      mimeType,
    };
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractVideoPartFromInteraction(interaction: any): VideoProviderOutput | null {
  if (interaction?.output_video) {
    const direct = normalizeVideoCandidate({
      type: 'video',
      ...interaction.output_video,
    });
    if (direct) return direct;
  }

  if (Array.isArray(interaction?.outputs)) {
    for (const out of interaction.outputs) {
      const candidate = normalizeVideoCandidate(out);
      if (candidate) return candidate;
    }
  }

  if (Array.isArray(interaction?.steps)) {
    for (const step of interaction.steps) {
      const contentArr = Array.isArray(step?.content) ? step.content : [];
      for (const item of contentArr) {
        const candidate = normalizeVideoCandidate(item);
        if (candidate) return candidate;
      }
    }
  }

  return null;
}

function mapCodeToHttpStatus(code?: string): number | undefined {
  if (!code) return undefined;
  const upper = code.toUpperCase();
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('RATE_LIMIT') || upper.includes('QUOTA')) {
    return 429;
  }
  if (upper.includes('BUDGET') || upper.includes('BILLING')) {
    return 402;
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('UNAUTHENTICATED') || upper.includes('API_KEY')) {
    return 403;
  }
  if (upper.includes('SAFETY') || upper.includes('PROHIBITED') || upper.includes('BLOCKED')) {
    return 422;
  }
  if (upper.includes('INVALID_ARGUMENT')) {
    return 400;
  }
  if (upper.includes('NOT_FOUND')) {
    return 404;
  }
  if (upper.includes('DEADLINE') || upper.includes('TIMEOUT')) {
    return 504;
  }
  if (upper.includes('UNAVAILABLE')) {
    return 503;
  }
  return undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractInteractionErrorDetails(interaction: any): {
  errorMessage?: string;
  errorStatus?: number;
  errorCode?: string;
} {
  const collected: string[] = [];
  let detectedCode: string | undefined;
  let detectedStatus: number | undefined;

  const pushCode = (rawCode: unknown) => {
    if (typeof rawCode === 'string' && rawCode.trim() && !detectedCode) {
      detectedCode = rawCode.trim();
    }
  };

  // @google/genai Interaction exposes `errors` array: Array<{ code?: string; message?: string }>
  if (Array.isArray(interaction?.errors)) {
    for (const entry of interaction.errors) {
      if (!entry) continue;
      if (typeof entry === 'string') {
        if (entry.trim()) collected.push(entry.trim());
      } else if (typeof entry === 'object') {
        const msg =
          typeof entry.message === 'string' && entry.message.trim()
            ? entry.message.trim()
            : typeof entry.detail === 'string' && entry.detail.trim()
              ? entry.detail.trim()
              : typeof entry.reason === 'string' && entry.reason.trim()
                ? entry.reason.trim()
                : '';
        const code =
          typeof entry.code === 'string' && entry.code.trim()
            ? entry.code.trim()
            : typeof entry.status === 'string' && entry.status.trim()
              ? entry.status.trim()
              : undefined;
        pushCode(code);
        if (typeof entry.status === 'number' && !detectedStatus) detectedStatus = entry.status;
        if (code && msg) collected.push(`${code}: ${msg}`);
        else if (msg) collected.push(msg);
        else if (code) collected.push(code);
      }
    }
  }

  if (interaction?.error) {
    if (typeof interaction.error === 'string' && interaction.error.trim()) {
      collected.push(interaction.error.trim());
    } else if (typeof interaction.error === 'object') {
      const msg =
        typeof interaction.error.message === 'string'
          ? interaction.error.message.trim()
          : typeof interaction.error.detail === 'string'
            ? interaction.error.detail.trim()
            : '';
      const code =
        typeof interaction.error.code === 'string' && interaction.error.code.trim()
          ? interaction.error.code.trim()
          : typeof interaction.error.status === 'string' && interaction.error.status.trim()
            ? interaction.error.status.trim()
            : undefined;
      pushCode(code);
      if (typeof interaction.error.status === 'number' && !detectedStatus) {
        detectedStatus = interaction.error.status;
      }
      if (code && msg) collected.push(`${code}: ${msg}`);
      else if (msg) collected.push(msg);
      else if (code) collected.push(code);
    }
  }

  for (const field of ['status_message', 'failure_reason', 'error_message', 'detail', 'message'] as const) {
    const val = interaction?.[field];
    if (typeof val === 'string' && val.trim()) {
      collected.push(val.trim());
    }
  }

  if (Array.isArray(interaction?.outputs)) {
    for (const out of interaction.outputs) {
      if (!out || typeof out !== 'object') continue;
      if (out.error) {
        const em = typeof out.error === 'string' ? out.error : out.error?.message || out.error?.code;
        if (typeof em === 'string' && em.trim()) collected.push(em.trim());
      }
      if ((out.type === 'text' || out.type === 'thought') && typeof out.text === 'string' && out.text.trim()) {
        collected.push(out.text.trim());
      }
    }
  }

  if (Array.isArray(interaction?.steps)) {
    for (const step of interaction.steps) {
      const stepErr = step?.error?.message || step?.error;
      if (typeof stepErr === 'string' && stepErr.trim()) {
        collected.push(stepErr.trim());
      }
      if (Array.isArray(step?.content)) {
        for (const item of step.content) {
          if (item?.error) {
            const im = typeof item.error === 'string' ? item.error : item.error?.message || item.error?.code;
            if (typeof im === 'string' && im.trim()) collected.push(im.trim());
          }
          if ((item?.type === 'text' || item?.type === 'thought') && typeof item?.text === 'string' && item.text.trim()) {
            collected.push(item.text.trim());
          }
        }
      }
    }
  }

  if (!detectedStatus) {
    detectedStatus = mapCodeToHttpStatus(detectedCode);
  }
  if (!detectedStatus && collected.length > 0) {
    detectedStatus = mapCodeToHttpStatus(collected.join(' '));
  }

  const deduped = Array.from(new Set(collected.filter(Boolean)));
  return {
    errorMessage: deduped.length > 0 ? deduped.join(' | ').slice(0, 450) : undefined,
    errorStatus: detectedStatus,
    errorCode: detectedCode,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapInteractionToStatusResult(interaction: any): VideoProviderStatusResult {
  const rawStatus = String(interaction?.status ?? '').toLowerCase();
  const maybeOutput = extractVideoPartFromInteraction(interaction);
  const errDetails = extractInteractionErrorDetails(interaction);

  let status: CanonicalVideoStatus = 'processing';
  if (rawStatus === 'completed') {
    status = 'completed';
  } else if (rawStatus === 'incomplete') {
    status = maybeOutput ? 'completed' : 'failed';
  } else if (
    rawStatus === 'failed' ||
    rawStatus === 'budget_exceeded' ||
    rawStatus === 'requires_action' ||
    rawStatus === 'requires_continuation'
  ) {
    status = maybeOutput && rawStatus !== 'failed' ? 'completed' : 'failed';
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    status = 'cancelled';
  } else if (rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'waiting') {
    status = 'queued';
  }

  const progress =
    typeof interaction?.progress === 'number' && Number.isFinite(interaction.progress)
      ? Math.max(0, Math.min(status === 'completed' ? 100 : 99, Math.round(interaction.progress)))
      : null;

  const output = status === 'completed' ? maybeOutput : null;
  let errorMessage = errDetails.errorMessage;
  let errorStatus = errDetails.errorStatus;
  let errorCode = errDetails.errorCode;

  if (status === 'failed') {
    console.warn('[LUC AI Gemini Omni Diagnostic]', {
      interactionId: typeof interaction?.id === 'string' ? interaction.id : null,
      rawStatus,
      keys: interaction && typeof interaction === 'object' ? Object.keys(interaction) : [],
      errorCode: errorCode ?? null,
      errorStatus: errorStatus ?? null,
      errorMessagePreview: errorMessage ? errorMessage.slice(0, 220) : null,
      outputsCount: Array.isArray(interaction?.outputs) ? interaction.outputs.length : 0,
      stepsCount: Array.isArray(interaction?.steps) ? interaction.steps.length : 0,
    });
  }

  if (status === 'failed' && !errorMessage) {
    if (rawStatus === 'budget_exceeded') {
      errorStatus = errorStatus ?? 402;
      errorCode = errorCode ?? 'BUDGET_EXCEEDED';
      errorMessage = 'billing/budget_exceeded: O limite de orçamento da API Gemini foi excedido.';
    } else if (rawStatus === 'incomplete') {
      errorMessage = 'O processamento remoto terminou incompleto antes de gerar o vídeo.';
    } else if (rawStatus === 'requires_action' || rawStatus === 'requires_continuation') {
      errorMessage = `A tarefa remota de vídeo parou com o estado "${rawStatus}".`;
    } else {
      errorMessage = `Upstream video interaction failed (status=${rawStatus || 'unknown'})`;
    }
  }

  return {
    status,
    progress,
    output,
    errorMessage: status === 'failed' ? errorMessage : undefined,
    errorStatus: status === 'failed' ? errorStatus : undefined,
    errorCode: status === 'failed' ? errorCode : undefined,
  };
}

export class GeminiOmniVideoProvider implements VideoProvider {
  readonly id = GEMINI_OMNI_VIDEO_PROVIDER_ID;

  getCapabilities(ctx: VideoProviderContext): VideoProviderCapabilities {
    return {
      id: this.id,
      label: 'Gemini Video Engine',
      modelId: AI_VIDEO_MODEL,
      configured: Boolean(ctx.apiKey),
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      supportedAspectRatios: ['16:9', '9:16'],
      supportedDurations: ['5s', '8s', '10s', '15s'],
      supportedResolutions: ['360p', '720p', '1080p'],
      supportsCancel: true,
      supportsProgress: true,
      note: 'Processamento assíncrono via Interactions API (texto para vídeo e imagem para vídeo).',
    };
  }

  validateRequest(req: VideoGenerationRequest, ctx: VideoProviderContext): void {
    const caps = this.getCapabilities(ctx);
    if (!caps.configured) {
      throw new Error('VIDEO_PROVIDER_NOT_CONFIGURED: GEMINI_API_KEY não configurada.');
    }
    if (req.referenceImage && !caps.supportsImageToVideo) {
      throw new Error('Este fornecedor de vídeo não suporta imagem inicial.');
    }
    if (!caps.supportedAspectRatios.includes(req.aspectRatio)) {
      throw new Error(`Proporção ${req.aspectRatio} não suportada pelo fornecedor ${caps.label}.`);
    }
    if (!caps.supportedDurations.includes(req.duration)) {
      throw new Error(`Duração ${req.duration} não suportada pelo fornecedor ${caps.label}.`);
    }
    if (!caps.supportedResolutions.includes(req.resolution)) {
      throw new Error(`Resolução ${req.resolution} não suportada pelo fornecedor ${caps.label}.`);
    }
  }

  estimateCostUnits(req: VideoGenerationRequest): number {
    const durationSec = Number.parseInt(req.duration, 10) || 8;
    const resFactor = req.resolution === '1080p' ? 3 : req.resolution === '720p' ? 2 : 1;
    const refBonus = req.referenceImage ? 2 : 0;
    return durationSec * resFactor + refBonus;
  }

  async submitJob(
    req: VideoGenerationRequest,
    ctx: VideoProviderContext
  ): Promise<{
    externalJobId: string | null;
    statusResult: VideoProviderStatusResult;
  }> {
    this.validateRequest(req, ctx);
    if (!ctx.apiKey || !ctx.getGeminiClient) {
      throw new Error('VIDEO_PROVIDER_CLIENT_UNAVAILABLE');
    }

    const ai = ctx.getGeminiClient(ctx.apiKey);
    const inputPayload = req.referenceImage
      ? [
          {
            type: 'image' as const,
            mime_type: req.referenceImage.mimeType,
            data: req.referenceImage.base64Data,
          },
          {
            type: 'text' as const,
            text: req.prompt,
          },
        ]
      : req.prompt;

    const createPayload = {
      model: AI_VIDEO_MODEL,
      input: inputPayload,
      background: true,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: req.aspectRatio,
        duration: req.duration,
        resolution: req.resolution,
      },
    };
    const createOptions = {
      timeout_ms: INTERACTION_CREATE_TIMEOUT_MS,
      timeout: INTERACTION_CREATE_TIMEOUT_MS,
      signal: ctx.signal,
    };

    // NON-IDEMPOTENT / POTENTIALLY BILLABLE CALL:
    // Never auto-retry interactions.create on failure to prevent duplicate billing,
    // except a route-not-found (404) API-version mismatch before any job exists.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let interaction: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      interaction = await (ai.interactions as any).create(createPayload, createOptions);
    } catch (err) {
      const rec = (typeof err === 'object' && err !== null ? err : {}) as Record<string, unknown>;
      const status = typeof rec.status === 'number' ? rec.status : undefined;
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (status === 404 || msg.includes('not found for api version')) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        interaction = await (ai.interactions as any).create(
          { ...createPayload, api_version: 'v1' },
          createOptions
        );
      } else {
        throw err;
      }
    }

    const externalJobId =
      typeof interaction?.id === 'string' && interaction.id ? interaction.id : null;
    return {
      externalJobId,
      statusResult: mapInteractionToStatusResult(interaction),
    };
  }

  async getJobStatus(
    externalJobId: string,
    ctx: VideoProviderContext
  ): Promise<VideoProviderStatusResult> {
    if (!ctx.apiKey || !ctx.getGeminiClient) {
      throw new Error('VIDEO_PROVIDER_CLIENT_UNAVAILABLE');
    }
    const ai = ctx.getGeminiClient(ctx.apiKey);
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_POLL_RPC_RETRIES; attempt += 1) {
      if (ctx.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        // Read-only polling endpoint: ai.interactions.get(id, params?, options?)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const interaction = await (ai.interactions as any).get(
          externalJobId,
          undefined,
          {
            timeout_ms: INTERACTION_POLL_TIMEOUT_MS,
            timeout: INTERACTION_POLL_TIMEOUT_MS,
            signal: ctx.signal,
          }
        );
        return mapInteractionToStatusResult(interaction);
      } catch (err) {
        lastError = err;
        if (ctx.signal?.aborted) throw err;
        if (attempt < MAX_POLL_RPC_RETRIES && isTransientHttpOrNetError(err)) {
          await sleepWithAbort(1200 * (attempt + 1), ctx.signal);
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  }

  async cancelJob(externalJobId: string, ctx: VideoProviderContext): Promise<void> {
    if (!ctx.apiKey || !ctx.getGeminiClient) return;
    const ai = ctx.getGeminiClient(ctx.apiKey);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (ai.interactions as any).cancel(externalJobId, undefined, {
      timeout_ms: 15_000,
      signal: ctx.signal,
    });
  }

  async downloadOutput(
    output: VideoProviderOutput,
    ctx: VideoProviderContext
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const mimeType = output.mimeType || 'video/mp4';
    if (output.dataBase64) {
      const buffer = Buffer.from(output.dataBase64, 'base64');
      if (buffer.length === 0) throw new Error('VIDEO_EMPTY_OUTPUT');
      if (buffer.length > MAX_LOCAL_VIDEO_BYTES) throw new Error('VIDEO_TOO_LARGE');
      return { buffer, mimeType };
    }

    if (!output.uri || !ctx.apiKey) {
      throw new Error('VIDEO_EMPTY_OUTPUT');
    }

    const parsedUrl = new URL(output.uri);
    if (parsedUrl.protocol !== 'https:') {
      throw new Error('INVALID_VIDEO_URI_PROTOCOL');
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (!host.endsWith('.googleapis.com') && !host.endsWith('.google.com')) {
      throw new Error('UNTRUSTED_VIDEO_URI_HOST');
    }

    const sendApiKeyHeader = !host.includes('storage.googleapis.com');
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_DOWNLOAD_RETRIES; attempt += 1) {
      if (ctx.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const resp = await fetch(parsedUrl.toString(), {
          headers: sendApiKeyHeader ? { 'x-goog-api-key': ctx.apiKey } : undefined,
          signal: ctx.signal,
        });
        if (!resp.ok) {
          const err = new Error(`VIDEO_DOWNLOAD_HTTP_${resp.status}`) as Error & {
            status?: number;
          };
          err.status = resp.status;
          throw err;
        }
        const arrBuf = await resp.arrayBuffer();
        const buffer = Buffer.from(arrBuf);
        if (buffer.length === 0) throw new Error('VIDEO_EMPTY_OUTPUT');
        if (buffer.length > MAX_LOCAL_VIDEO_BYTES) throw new Error('VIDEO_TOO_LARGE');
        return { buffer, mimeType };
      } catch (err) {
        lastError = err;
        if (ctx.signal?.aborted) throw err;
        if (attempt < MAX_DOWNLOAD_RETRIES && isTransientHttpOrNetError(err)) {
          await sleepWithAbort(Math.min(12_000, 2 ** (attempt + 1) * 1000), ctx.signal);
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  }
}
