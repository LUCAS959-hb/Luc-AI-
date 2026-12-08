import crypto from 'node:crypto';

export const GPT_IMAGE_CANDIDATES = [
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.6',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'gpt-image-1.5',
  'gpt-image-1',
  'dall-e-3',
] as const;

export const TARGET_GPT_IMAGE_26_IDS = [
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.6',
];

export interface OpenAiImageAccountStatus {
  configured: boolean;
  checkedAt: number;
  checkSucceeded: boolean;
  checkError?: string;
  gptImage26Available: boolean;
  gptImage26Models: string[];
  availableGptImageModels: string[];
  allImageModels: string[];
  preferredModel: string | null;
  supportsImageEditing: boolean;
}

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const accountModelCache = new Map<
  string,
  { expiresAt: number; status: OpenAiImageAccountStatus }
>();

function hashKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
}

export function isGptImageModel(modelId: string): boolean {
  return modelId.startsWith('gpt-image');
}

export async function inspectOpenAiImageAccount(
  openAiKey: string | null,
  options?: { forceRefresh?: boolean }
): Promise<OpenAiImageAccountStatus> {
  if (!openAiKey) {
    return {
      configured: false,
      checkedAt: Date.now(),
      checkSucceeded: false,
      gptImage26Available: false,
      gptImage26Models: [],
      availableGptImageModels: [],
      allImageModels: [],
      preferredModel: null,
      supportsImageEditing: false,
    };
  }

  const cacheKey = hashKey(openAiKey);
  const now = Date.now();
  const cached = accountModelCache.get(cacheKey);
  if (!options?.forceRefresh && cached && cached.expiresAt > now) {
    return cached.status;
  }

  try {
    const resp = await fetch('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${openAiKey}`,
      },
      signal: AbortSignal.timeout(8_000),
    });

    const data = (await resp.json()) as {
      data?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!resp.ok || !Array.isArray(data.data)) {
      const errorMsg = data.error?.message || `OPENAI_MODELS_HTTP_${resp.status}`;
      const status: OpenAiImageAccountStatus = {
        configured: true,
        checkedAt: now,
        checkSucceeded: false,
        checkError: errorMsg,
        gptImage26Available: false,
        gptImage26Models: [],
        availableGptImageModels: [],
        allImageModels: [],
        preferredModel: null,
        supportsImageEditing: false,
      };
      accountModelCache.set(cacheKey, { expiresAt: now + 45_000, status });
      return status;
    }

    const ids = new Set(
      data.data.map((m) => String(m?.id ?? '').trim()).filter(Boolean)
    );

    const allImageModels = Array.from(ids).filter(
      (id) => id.startsWith('gpt-image') || id.startsWith('dall-e')
    );
    const gptImage26Models = allImageModels.filter((id) =>
      id.startsWith('gpt-image-2.6')
    );
    const availableGptImageModels = allImageModels.filter((id) =>
      id.startsWith('gpt-image')
    );

    const preferredModel =
      GPT_IMAGE_CANDIDATES.find((candidate) => ids.has(candidate)) ??
      availableGptImageModels[0] ??
      allImageModels[0] ??
      null;

    const status: OpenAiImageAccountStatus = {
      configured: true,
      checkedAt: now,
      checkSucceeded: true,
      gptImage26Available: gptImage26Models.length > 0,
      gptImage26Models,
      availableGptImageModels,
      allImageModels,
      preferredModel,
      supportsImageEditing: availableGptImageModels.length > 0,
    };

    accountModelCache.set(cacheKey, {
      expiresAt: now + MODEL_CACHE_TTL_MS,
      status,
    });
    return status;
  } catch (err) {
    const status: OpenAiImageAccountStatus = {
      configured: true,
      checkedAt: now,
      checkSucceeded: false,
      checkError: err instanceof Error ? err.message : 'Network error checking OpenAI models',
      gptImage26Available: false,
      gptImage26Models: [],
      availableGptImageModels: [],
      allImageModels: [],
      preferredModel: null,
      supportsImageEditing: false,
    };
    accountModelCache.set(cacheKey, { expiresAt: now + 30_000, status });
    return status;
  }
}

export function estimateImageCostUnits(params: {
  provider: string;
  modelUsed: string;
  resolution: string;
  count: number;
  hasReferenceImage: boolean;
}): number {
  const count = Math.max(1, params.count);
  const resMultiplier =
    params.resolution === '4K'
      ? 3
      : params.resolution === '2K'
        ? 2
        : params.resolution === '1K'
          ? 2
          : 1;
  const editMultiplier = params.hasReferenceImage ? 1 : 0;
  const baseUnit =
    params.provider === 'openai' || params.provider === 'dall-e-3'
      ? isGptImageModel(params.modelUsed)
        ? 3
        : 2
      : 1;
  return (baseUnit * resMultiplier + editMultiplier) * count;
}

function mapSizeForOpenAiModel(
  modelId: string,
  aspectRatio: '1:1' | '9:16' | '16:9'
): string {
  if (isGptImageModel(modelId)) {
    if (aspectRatio === '9:16') return '1024x1536';
    if (aspectRatio === '16:9') return '1536x1024';
    return '1024x1024';
  }
  // dall-e-3 sizes
  if (aspectRatio === '9:16') return '1024x1792';
  if (aspectRatio === '16:9') return '1792x1024';
  return '1024x1024';
}

function mapQualityForOpenAiModel(
  modelId: string,
  resolution: string,
  highQuality: boolean
): string {
  if (isGptImageModel(modelId)) {
    if (resolution === '4K' || resolution === '2K') return 'high';
    if (resolution === '1K' || highQuality) return 'medium';
    return 'medium';
  }
  return resolution === '2K' || resolution === '4K' || highQuality ? 'hd' : 'standard';
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOpenAiWithRetry(
  url: string,
  buildInit: () => RequestInit,
  maxRetries = 1
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const resp = await fetch(url, buildInit());
      if (
        attempt < maxRetries &&
        (resp.status === 429 || resp.status === 500 || resp.status === 502 || resp.status === 503 || resp.status === 504)
      ) {
        const raRaw = resp.headers.get('retry-after');
        const raSec = raRaw ? Number.parseInt(raRaw, 10) : NaN;
        const waitMs = Number.isFinite(raSec) && raSec > 0 ? Math.min(3500, raSec * 1000) : 1200 * (attempt + 1);
        await sleepMs(waitMs);
        continue;
      }
      return resp;
    } catch (err) {
      lastErr = err;
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const transient =
        msg.includes('econnreset') ||
        msg.includes('etimedout') ||
        msg.includes('socket hang up') ||
        msg.includes('fetch failed') ||
        msg.includes('network');
      if (attempt < maxRetries && transient) {
        await sleepMs(1000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr ?? new Error('OPENAI_REQUEST_FAILED');
}

export async function generateOrEditWithOpenAi(params: {
  openAiKey: string;
  prompt: string;
  aspectRatio: '1:1' | '9:16' | '16:9';
  resolution: 'standard' | '1K' | '2K' | '4K';
  highQuality: boolean;
  count: number;
  referenceImage?: { mimeType: string; base64Data: string } | null;
  requestedModel?: string | null;
  timeoutMs?: number;
  buildPromptForIndex: (idx: number) => string;
}): Promise<{
  modelUsed: string;
  accountStatus: OpenAiImageAccountStatus;
  images: Array<{ index: number; mimeType: string; base64Data: string; modelUsed: string }>;
}> {
  const accountStatus = await inspectOpenAiImageAccount(params.openAiKey);

  if (!accountStatus.checkSucceeded && !accountStatus.preferredModel) {
    throw new Error(
      accountStatus.checkError || 'OPENAI_ACCOUNT_CHECK_FAILED'
    );
  }

  const orderedCandidates: string[] = [];
  const pushUnique = (id?: string | null) => {
    const clean = id?.trim();
    if (!clean) return;
    if (params.referenceImage && !isGptImageModel(clean)) return;
    if (!orderedCandidates.includes(clean)) {
      orderedCandidates.push(clean);
    }
  };

  pushUnique(params.requestedModel);
  pushUnique(accountStatus.preferredModel);
  for (const m of accountStatus.availableGptImageModels) pushUnique(m);
  if (!params.referenceImage) {
    for (const m of accountStatus.allImageModels) pushUnique(m);
    pushUnique('gpt-image-1.5');
    pushUnique('dall-e-3');
  }

  if (orderedCandidates.length === 0) {
    throw new Error(
      params.referenceImage
        ? 'OPENAI_EDIT_UNSUPPORTED_MODEL: A conta OpenAI configurada não possui um modelo GPT Image ativo para edição de imagens.'
        : 'OPENAI_NO_IMAGE_MODEL: Nenhum modelo OpenAI de geração de imagem disponível na conta configurada.'
    );
  }

  const timeoutMs = params.timeoutMs ?? 60_000;

  const isNonRetryableSafetyOrAuth = (msg: string): boolean => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('safety') ||
      lower.includes('moderation') ||
      lower.includes('policy') ||
      lower.includes('prohibited') ||
      lower.includes('invalid_api_key') ||
      lower.includes('unauthorized') ||
      lower.includes('insufficient_quota') ||
      lower.includes('billing')
    );
  };

  const runForModel = async (selectedModel: string) => {
    const size = mapSizeForOpenAiModel(selectedModel, params.aspectRatio);
    const quality = mapQualityForOpenAiModel(
      selectedModel,
      params.resolution,
      params.highQuality
    );

    if (params.referenceImage) {
      const refBuf = Buffer.from(params.referenceImage.base64Data, 'base64');
      const ext = params.referenceImage.mimeType.includes('jpeg')
        ? 'jpg'
        : params.referenceImage.mimeType.includes('webp')
          ? 'webp'
          : 'png';

      const editSingle = async (idx: number) => {
        const resp = await fetchOpenAiWithRetry(
          'https://api.openai.com/v1/images/edits',
          () => {
            const form = new FormData();
            form.append('model', selectedModel);
            form.append('prompt', params.buildPromptForIndex(idx).slice(0, 32000));
            form.append(
              'image',
              new Blob([refBuf], { type: params.referenceImage!.mimeType }),
              `reference.${ext}`
            );
            form.append('size', size);
            form.append('quality', quality);
            if (isGptImageModel(selectedModel)) {
              form.append('output_format', 'png');
            }
            return {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${params.openAiKey}`,
              },
              signal: AbortSignal.timeout(timeoutMs),
              body: form,
            };
          },
          1
        );

        const data = (await resp.json()) as {
          data?: Array<{ b64_json?: string; url?: string }>;
          error?: { message?: string; code?: string; type?: string };
        };
        const b64 = data.data?.[0]?.b64_json;
        if (!resp.ok || !b64) {
          throw new Error(
            data.error?.message || `OPENAI_IMAGE_EDIT_HTTP_${resp.status}`
          );
        }
        return {
          index: idx,
          mimeType: 'image/png',
          base64Data: b64,
          modelUsed: selectedModel,
        };
      };

      const settled = await Promise.allSettled(
        Array.from({ length: params.count }, (_, idx) => editSingle(idx))
      );
      const images: Array<{
        index: number;
        mimeType: string;
        base64Data: string;
        modelUsed: string;
      }> = [];
      let firstError: unknown = null;
      for (const item of settled) {
        if (item.status === 'fulfilled') images.push(item.value);
        else if (!firstError) firstError = item.reason;
      }
      if (images.length === 0) {
        throw firstError ?? new Error('OPENAI_EDIT_EMPTY_RESPONSE');
      }
      return { modelUsed: selectedModel, accountStatus, images };
    }

    if (isGptImageModel(selectedModel)) {
      const resp = await fetchOpenAiWithRetry(
        'https://api.openai.com/v1/images/generations',
        () => ({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.openAiKey}`,
          },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model: selectedModel,
            prompt: params.buildPromptForIndex(0).slice(0, 32000),
            n: params.count,
            size,
            quality,
            output_format: 'png',
          }),
        }),
        1
      );

      const data = (await resp.json()) as {
        data?: Array<{ b64_json?: string }>;
        error?: { message?: string; code?: string; type?: string };
      };
      if (!resp.ok || !Array.isArray(data.data) || data.data.length === 0) {
        throw new Error(
          data.error?.message || `OPENAI_IMAGE_HTTP_${resp.status}`
        );
      }

      const images = data.data
        .map((entry, idx) =>
          entry.b64_json
            ? {
                index: idx,
                mimeType: 'image/png',
                base64Data: entry.b64_json,
                modelUsed: selectedModel,
              }
            : null
        )
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (images.length === 0) {
        throw new Error('OPENAI_EMPTY_IMAGE_RESPONSE');
      }
      return { modelUsed: selectedModel, accountStatus, images };
    }

    const genDallE = async (idx: number) => {
      const resp = await fetchOpenAiWithRetry(
        'https://api.openai.com/v1/images/generations',
        () => ({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.openAiKey}`,
          },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model: selectedModel,
            prompt: params.buildPromptForIndex(idx).slice(0, 3900),
            n: 1,
            size,
            quality,
            response_format: 'b64_json',
          }),
        }),
        1
      );
      const data = (await resp.json()) as {
        data?: Array<{ b64_json?: string }>;
        error?: { message?: string };
      };
      if (!resp.ok || !data.data?.[0]?.b64_json) {
        throw new Error(data.error?.message || `OPENAI_IMAGE_HTTP_${resp.status}`);
      }
      return {
        index: idx,
        mimeType: 'image/png',
        base64Data: data.data[0].b64_json,
        modelUsed: selectedModel,
      };
    };

    const settled = await Promise.allSettled(
      Array.from({ length: params.count }, (_, idx) => genDallE(idx))
    );
    const images: Array<{
      index: number;
      mimeType: string;
      base64Data: string;
      modelUsed: string;
    }> = [];
    let firstError: unknown = null;
    for (const item of settled) {
      if (item.status === 'fulfilled') images.push(item.value);
      else if (!firstError) firstError = item.reason;
    }
    if (images.length === 0) {
      throw firstError ?? new Error('OPENAI_EMPTY_IMAGE_RESPONSE');
    }
    return { modelUsed: selectedModel, accountStatus, images };
  };

  let lastErr: unknown = null;
  for (let idx = 0; idx < orderedCandidates.length; idx += 1) {
    const candidate = orderedCandidates[idx];
    try {
      return await runForModel(candidate);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isNonRetryableSafetyOrAuth(msg) || idx + 1 >= orderedCandidates.length) {
        throw err;
      }
    }
  }
  throw lastErr ?? new Error('OPENAI_IMAGE_FAILED');
}
