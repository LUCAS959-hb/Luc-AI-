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
    msg.includes('network')
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractVideoPartFromInteraction(interaction: any): VideoProviderOutput | null {
  const direct = interaction?.output_video as
    | { data?: string; uri?: string; mime_type?: string }
    | undefined;
  if (direct && (direct.data || direct.uri)) {
    return {
      dataBase64: direct.data,
      uri: direct.uri,
      mimeType: direct.mime_type || 'video/mp4',
    };
  }

  if (Array.isArray(interaction?.outputs)) {
    for (const out of interaction.outputs) {
      if (out?.type === 'video' && (out?.data || out?.uri)) {
        return {
          dataBase64: out.data,
          uri: out.uri,
          mimeType: out.mime_type || 'video/mp4',
        };
      }
    }
  }

  if (Array.isArray(interaction?.steps)) {
    for (const step of interaction.steps) {
      const contentArr = Array.isArray(step?.content) ? step.content : [];
      for (const item of contentArr) {
        if (item?.type === 'video' && (item?.data || item?.uri)) {
          return {
            dataBase64: item.data,
            uri: item.uri,
            mimeType: item.mime_type || 'video/mp4',
          };
        }
      }
    }
  }

  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapInteractionToStatusResult(interaction: any): VideoProviderStatusResult {
  const rawStatus = String(interaction?.status ?? '').toLowerCase();
  let status: CanonicalVideoStatus = 'processing';
  if (rawStatus === 'completed') status = 'completed';
  else if (rawStatus === 'failed') status = 'failed';
  else if (rawStatus === 'cancelled' || rawStatus === 'canceled') status = 'cancelled';
  else if (rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'waiting') {
    status = 'queued';
  }

  const progress =
    typeof interaction?.progress === 'number' && Number.isFinite(interaction.progress)
      ? Math.max(0, Math.min(status === 'completed' ? 100 : 99, Math.round(interaction.progress)))
      : null;

  const output = status === 'completed' ? extractVideoPartFromInteraction(interaction) : null;
  const errorMessage =
    status === 'failed'
      ? String(
          interaction?.error?.message ||
            interaction?.error ||
            'Upstream video interaction failed'
        )
      : undefined;

  return {
    status,
    progress,
    output,
    errorMessage,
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

    // NON-IDEMPOTENT / POTENTIALLY BILLABLE CALL:
    // Never auto-retry interactions.create on failure to prevent duplicate billing.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const interaction = await (ai.interactions as any).create(
      {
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
      },
      {
        timeout: INTERACTION_CREATE_TIMEOUT_MS,
        signal: ctx.signal,
      }
    );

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
    // Read-only polling endpoint
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const interaction = await (ai.interactions as any).get(externalJobId, {
      timeout: INTERACTION_POLL_TIMEOUT_MS,
      signal: ctx.signal,
    });
    return mapInteractionToStatusResult(interaction);
  }

  async cancelJob(externalJobId: string, ctx: VideoProviderContext): Promise<void> {
    if (!ctx.apiKey || !ctx.getGeminiClient) return;
    const ai = ctx.getGeminiClient(ctx.apiKey);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (ai.interactions as any).cancel(externalJobId);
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

    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_DOWNLOAD_RETRIES; attempt += 1) {
      if (ctx.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const resp = await fetch(parsedUrl.toString(), {
          headers: { 'x-goog-api-key': ctx.apiKey },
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
