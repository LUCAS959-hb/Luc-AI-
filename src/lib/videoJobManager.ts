import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import { adminStorage, configuredStorageBucket } from './firebase-admin.ts';
import {
  createVideoJobRecord,
  getVideoJobByIdForUser,
  listActiveVideoJobsForRecovery,
  listUserVideoJobs,
  updateVideoJobRecord,
  type VideoJobStatus,
} from '../db/videoJobs.ts';
import type { videoJobs } from '../db/schema.ts';
import {
  AI_VIDEO_MODEL,
  getDefaultVideoProviderId,
  getVideoProvider,
  type CanonicalVideoStatus,
  type VideoProviderStatusResult,
} from './videoProviders/index.ts';

export { AI_VIDEO_MODEL };
const INTERACTION_POLL_INTERVAL_MS = 3_500;
const INTERACTION_TOTAL_DEADLINE_MS = 8 * 60 * 1000;
const MAX_TRANSIENT_POLL_RETRIES = 4;
const MAX_LOCAL_VIDEO_BYTES = 150 * 1024 * 1024;

const MEDIA_VIDEOS_DIR = path.resolve(os.tmpdir(), 'luc-ai-media', 'videos');
try {
  fs.mkdirSync(MEDIA_VIDEOS_DIR, { recursive: true });
} catch {
  // Handled on write
}

export const STAGE_LABELS_PT: Record<VideoJobStatus, string> = {
  waiting: 'Aguardando',
  queued: 'Na fila',
  preparing: 'A preparar',
  generating: 'A gerar vídeo',
  processing: 'A processar',
  saving: 'A guardar',
  completed: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
};

export const STAGE_LABELS_EN: Record<VideoJobStatus, string> = {
  waiting: 'Waiting',
  queued: 'Queued',
  preparing: 'Preparing',
  generating: 'Generating video',
  processing: 'Processing',
  saving: 'Saving',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function getStageLabelForStatus(
  status: VideoJobStatus,
  preferredLanguage = 'pt'
): string {
  const isEn = preferredLanguage.toLowerCase().startsWith('en');
  return (isEn ? STAGE_LABELS_EN : STAGE_LABELS_PT)[status] ?? STAGE_LABELS_PT[status];
}

export type MappedVideoErrorCode =
  | 'quota'
  | 'billing'
  | 'safety'
  | 'timeout'
  | 'network'
  | 'auth'
  | 'validation'
  | 'storage'
  | 'server';

export interface MappedVideoError {
  status: number;
  errorCode: MappedVideoErrorCode;
  message: string;
  retryAfterSeconds?: number;
  canRetry: boolean;
}

interface ActiveJobRuntime {
  abortController: AbortController;
  referenceImage?: { mimeType: string; base64Data: string } | null;
}

const activeJobRuntimes = new Map<string, ActiveJobRuntime>();
const inFlightVideoRetries = new Set<string>();

function resolveConfinedVideoPath(fileName: string): string {
  const safeName = path.basename(fileName);
  if (!/^[a-zA-Z0-9_.-]+$/.test(safeName)) {
    throw new Error('INVALID_VIDEO_FILENAME');
  }
  const resolved = path.resolve(MEDIA_VIDEOS_DIR, safeName);
  if (!resolved.startsWith(MEDIA_VIDEOS_DIR + path.sep)) {
    throw new Error('INVALID_VIDEO_PATH');
  }
  return resolved;
}

function getErrMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string') return rec.message;
    if (typeof rec.error === 'string') return rec.error;
  }
  return String(err);
}

function extractNumericStatus(err: unknown): number | null {
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) {
      return rec.status;
    }
    if (typeof rec.code === 'number' && Number.isFinite(rec.code)) {
      return rec.code;
    }
    if (typeof rec.cause === 'object' && rec.cause !== null) {
      const causeRec = rec.cause as Record<string, unknown>;
      if (typeof causeRec.status === 'number' && Number.isFinite(causeRec.status)) {
        return causeRec.status;
      }
    }
  }
  const msg = getErrMsg(err);
  const httpMatch = /\b(400|401|402|403|404|408|409|422|429|500|502|503|504)\b/.exec(msg);
  return httpMatch ? Number(httpMatch[1]) : null;
}

function extractRetryAfterSeconds(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    const headers = rec.headers as Record<string, unknown> | undefined;
    const rawHeader =
      headers?.['retry-after'] ?? headers?.['Retry-After'] ?? rec.retryAfterSeconds;
    if (typeof rawHeader === 'number' && Number.isFinite(rawHeader) && rawHeader > 0) {
      return Math.min(3600, Math.ceil(rawHeader));
    }
    if (typeof rawHeader === 'string') {
      const parsed = Number.parseInt(rawHeader.trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.min(3600, parsed);
      }
    }
  }
  const msg = getErrMsg(err);
  const retryInSec = /retry\s+in\s+(\d+(?:\.\d+)?)s/i.exec(msg);
  if (retryInSec) {
    return Math.min(3600, Math.max(1, Math.ceil(Number(retryInSec[1]))));
  }
  return undefined;
}

export function isTransientVideoApiError(err: unknown): boolean {
  const status = extractNumericStatus(err);
  if (status !== null && [408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  const msg = getErrMsg(err).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('enotfound') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('temporarily unavailable')
  );
}

export function mapAiVideoErrorDetailed(
  err: unknown,
  preferredLanguage = 'pt'
): MappedVideoError {
  const isEn = preferredLanguage.toLowerCase().startsWith('en');
  const rawMessage = getErrMsg(err);
  const lower = rawMessage.toLowerCase();
  const numericStatus = extractNumericStatus(err);
  const retryAfterSeconds = extractRetryAfterSeconds(err);

  if (
    lower.includes('safety') ||
    lower.includes('prohibited') ||
    lower.includes('blocked') ||
    lower.includes('policy') ||
    lower.includes('rai')
  ) {
    return {
      status: 422,
      errorCode: 'safety',
      canRetry: false,
      message: isEn
        ? 'The video could not be generated because the prompt or reference frame triggered content safety policies. Adjust your description and try again.'
        : 'Não foi possível gerar este vídeo porque a descrição ou imagem acionou as políticas de segurança. Ajusta o pedido e tenta novamente.',
    };
  }

  if (
    numericStatus === 402 ||
    lower.includes('budget_exceeded') ||
    lower.includes('billing_not_active') ||
    lower.includes('billing account') ||
    lower.includes('billing must be enabled') ||
    lower.includes('enable billing') ||
    lower.includes('limit: 0') ||
    (lower.includes('free_tier') &&
      (lower.includes('limit: 0') ||
        lower.includes('not enabled') ||
        lower.includes('not available on free tier'))) ||
    (numericStatus !== 429 && lower.includes('paid'))
  ) {
    return {
      status: 402,
      errorCode: 'billing',
      canRetry: false,
      message: isEn
        ? 'Real AI video generation (gemini-omni-1.2-flash) requires a GEMINI_API_KEY with active billing enabled in Settings > Secrets.'
        : 'A geração real de vídeos por IA (gemini-omni-1.2-flash) requer uma chave GEMINI_API_KEY com faturação ativa em Settings > Secrets.',
    };
  }

  if (
    numericStatus === 401 ||
    numericStatus === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized')
  ) {
    const authStatus =
      numericStatus === 401
        ? 401
        : numericStatus === 403 || lower.includes('permission_denied')
          ? 403
          : 401;
    return {
      status: authStatus,
      errorCode: 'auth',
      canRetry: false,
      message: isEn
        ? 'The configured GEMINI_API_KEY does not have permission or is invalid for video generation. Check Settings > Secrets.'
        : 'A chave GEMINI_API_KEY configurada não tem permissão ou é inválida para geração de vídeos. Verifica Settings > Secrets.',
    };
  }

  if (
    numericStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests')
  ) {
    return {
      status: 429,
      errorCode: 'quota',
      retryAfterSeconds: retryAfterSeconds ?? 60,
      canRetry: true,
      message: isEn
        ? `Video generation API quota limit reached${retryAfterSeconds ? ` (retry in ~${retryAfterSeconds}s)` : ''}. Wait a moment or check your billing quota.`
        : `Limite de pedidos da API de vídeo atingido${retryAfterSeconds ? ` (tenta novamente em ~${retryAfterSeconds}s)` : ''}. Aguarda alguns instantes ou verifica o plano da tua chave API.`,
    };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline') ||
    numericStatus === 408 ||
    numericStatus === 504
  ) {
    return {
      status: 504,
      errorCode: 'timeout',
      canRetry: true,
      message: isEn
        ? 'Video generation timed out while waiting for the remote render. You can retry safely or choose 5s / 720p.'
        : 'A geração do vídeo excedeu o tempo máximo de espera. Podes tentar novamente ou usar 5s / 720p.',
    };
  }

  if (
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      status: 502,
      errorCode: 'network',
      canRetry: true,
      message: isEn
        ? 'Temporary network interruption while communicating with the video service. Click Retry to resume or regenerate.'
        : 'Ocorreu uma interrupção temporária de rede ao comunicar com o serviço de vídeo. Clica em Tentar novamente.',
    };
  }

  if (numericStatus === 404 || lower.includes('not_found')) {
    return {
      status: 404,
      errorCode: 'server',
      canRetry: true,
      message: isEn
        ? `The video model (${AI_VIDEO_MODEL}) or upstream interaction was not found on this API endpoint.`
        : `O modelo de vídeo (${AI_VIDEO_MODEL}) ou tarefa remota não foi encontrado neste endpoint da API.`,
    };
  }

  if (numericStatus === 400 || lower.includes('invalid_argument')) {
    return {
      status: 400,
      errorCode: 'validation',
      canRetry: false,
      message: isEn
        ? `Invalid video request parameters: ${rawMessage.slice(0, 220)}`
        : `Parâmetros inválidos no pedido de vídeo: ${rawMessage.slice(0, 220)}`,
    };
  }

  if (lower.includes('storage') || lower.includes('bucket')) {
    return {
      status: 500,
      errorCode: 'storage',
      canRetry: true,
      message: isEn
        ? 'The video was generated, but saving the MP4 file failed. Click Retry to recover.'
        : 'O vídeo foi gerado, mas falhou ao guardar o ficheiro MP4. Clica em Tentar novamente.',
    };
  }

  if (lower.includes('video_empty_output')) {
    return {
      status: 502,
      errorCode: 'server',
      canRetry: true,
      message: isEn
        ? 'The video service completed without returning a playable MP4 file. Please try again.'
        : 'O serviço de vídeo terminou sem devolver um ficheiro MP4 válido. Tenta novamente.',
    };
  }

  return {
    status: numericStatus && numericStatus >= 400 ? numericStatus : 500,
    errorCode: 'server',
    canRetry: true,
    message: isEn
      ? `Video generation interrupted: ${rawMessage.slice(0, 220)}`
      : `A geração do vídeo foi interrompida: ${rawMessage.slice(0, 220)}`,
  };
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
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

function mapJobStatusToCanonicalState(status: VideoJobStatus): CanonicalVideoStatus {
  if (status === 'waiting' || status === 'queued') return 'queued';
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';
  if (status === 'cancelled') return 'cancelled';
  return 'processing';
}

async function persistVideoFile(params: {
  jobId: string;
  userId: string;
  conversationId: string | null;
  mimeType: string;
  buffer: Buffer;
}): Promise<{
  storageProvider: 'firebase-storage' | 'server-disk';
  storageBucket: string | null;
  storagePath: string;
  downloadUrl: string | null;
}> {
  const ext = params.mimeType.includes('webm') ? 'webm' : 'mp4';
  const objectPath = `videos/${params.userId}/${params.jobId}.${ext}`;
  const proxyDownloadPath = `/api/ai-videos/${encodeURIComponent(params.jobId)}/content`;

  // Always write confined server cache copy first so Range streaming and offline proxy never fail
  fs.mkdirSync(MEDIA_VIDEOS_DIR, { recursive: true });
  const localFileName = `${params.jobId}.${ext}`;
  const localFilePath = resolveConfinedVideoPath(localFileName);
  fs.writeFileSync(localFilePath, params.buffer);

  // Persist to Firebase Cloud Storage bucket when provisioned and accessible
  if (configuredStorageBucket) {
    try {
      const bucket = adminStorage.bucket(configuredStorageBucket);
      const file = bucket.file(objectPath);
      await file.save(params.buffer, {
        resumable: false,
        contentType: params.mimeType || 'video/mp4',
        metadata: {
          contentType: params.mimeType || 'video/mp4',
          metadata: {
            userId: params.userId,
            jobId: params.jobId,
            conversationId: params.conversationId || '',
          },
        },
      });

      let signedOrProxyUrl: string | null = proxyDownloadPath;
      try {
        const [signedUrl] = await file.getSignedUrl({
          action: 'read',
          expires: Date.now() + 7 * 24 * 60 * 60 * 1000,
        });
        if (signedUrl) {
          signedOrProxyUrl = signedUrl;
        }
      } catch {
        // Fallback to authenticated backend streaming endpoint if IAM signing isn't available
        signedOrProxyUrl = proxyDownloadPath;
      }

      return {
        storageProvider: 'firebase-storage',
        storageBucket: configuredStorageBucket,
        storagePath: objectPath,
        downloadUrl: signedOrProxyUrl,
      };
    } catch (storageErr) {
      console.warn(
        '[LUC AI Video Storage Notice] Firebase Storage upload unavailable, using confined server file fallback:',
        storageErr instanceof Error ? storageErr.message : storageErr
      );
    }
  }

  return {
    storageProvider: 'server-disk',
    storageBucket: null,
    storagePath: localFileName,
    downloadUrl: proxyDownloadPath,
  };
}

export async function readStoredVideoStreamOrBuffer(
  row: typeof videoJobs.$inferSelect
): Promise<
  | { kind: 'buffer'; buffer: Buffer; mimeType: string; sizeBytes: number }
  | { kind: 'file'; filePath: string; mimeType: string; sizeBytes: number }
  | null
> {
  const mimeType = row.mimeType || 'video/mp4';

  // 1. Check confined local file first (fastest for HTTP Range playback)
  if (row.storageProvider === 'server-disk' && row.storagePath) {
    try {
      const resolved = resolveConfinedVideoPath(row.storagePath);
      if (fs.existsSync(resolved)) {
        const stat = fs.statSync(resolved);
        return { kind: 'file', filePath: resolved, mimeType, sizeBytes: stat.size };
      }
    } catch {
      // Continue to alternate lookup
    }
  }

  // Even when uploaded to Firebase Storage, check if local confined copy exists
  const ext = mimeType.includes('webm') ? 'webm' : 'mp4';
  try {
    const localCandidate = resolveConfinedVideoPath(`${row.jobId}.${ext}`);
    if (fs.existsSync(localCandidate)) {
      const stat = fs.statSync(localCandidate);
      return { kind: 'file', filePath: localCandidate, mimeType, sizeBytes: stat.size };
    }
  } catch {
    // Continue to Firebase Storage
  }

  // 2. Fallback to Firebase Cloud Storage object download
  if (row.storageProvider === 'firebase-storage' && row.storagePath) {
    const bucketName = row.storageBucket || configuredStorageBucket;
    if (bucketName) {
      try {
        const file = adminStorage.bucket(bucketName).file(row.storagePath);
        const [exists] = await file.exists();
        if (exists) {
          const [buffer] = await file.download();
          return {
            kind: 'buffer',
            buffer,
            mimeType,
            sizeBytes: buffer.length,
          };
        }
      } catch (err) {
        console.warn(
          '[LUC AI Video Storage Read Warning]',
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  return null;
}

export function serializeVideoJobRow(row: typeof videoJobs.$inferSelect) {
  const status = row.status as VideoJobStatus;
  return {
    jobId: row.jobId,
    userId: row.userId,
    conversationId: row.conversationId ?? null,
    idempotencyKey: row.idempotencyKey ?? null,
    provider: row.provider || getDefaultVideoProviderId(),
    prompt: row.prompt,
    aspectRatio: row.aspectRatio as '16:9' | '9:16',
    duration: row.duration as '5s' | '8s' | '10s' | '15s',
    resolution: row.resolution as '360p' | '720p' | '1080p',
    hasReferenceImage: Boolean(row.hasReferenceImage),
    status,
    canonicalState: mapJobStatusToCanonicalState(status),
    stageLabel: row.stageLabel || getStageLabelForStatus(status, row.preferredLanguage),
    progress: typeof row.progress === 'number' ? row.progress : null,
    externalInteractionId: row.externalInteractionId ?? null,
    modelUsed: row.modelUsed || AI_VIDEO_MODEL,
    mimeType: row.mimeType || 'video/mp4',
    sizeBytes: typeof row.sizeBytes === 'number' ? row.sizeBytes : null,
    estimatedCostUnits: typeof row.estimatedCostUnits === 'number' ? row.estimatedCostUnits : 10,
    storageProvider: row.storageProvider ?? null,
    storagePath: row.storagePath ?? null,
    downloadUrl:
      status === 'completed'
        ? row.downloadUrl || `/api/ai-videos/${encodeURIComponent(row.jobId)}/content`
        : null,
    downloadPath:
      status === 'completed'
        ? `/api/ai-videos/${encodeURIComponent(row.jobId)}/content`
        : undefined,
    errorCode: row.errorCode ?? null,
    error: row.errorMessage ?? null,
    retryCount: row.retryCount ?? 0,
    canCancel: Boolean(row.canCancel),
    canRetry: Boolean(row.canRetry),
    createdAt: row.createdAt ? row.createdAt.getTime() : Date.now(),
    updatedAt: row.updatedAt ? row.updatedAt.getTime() : Date.now(),
    completedAt: row.completedAt ? row.completedAt.getTime() : null,
  };
}

async function processVideoJobWorker(params: {
  jobId: string;
  userId: string;
  apiKey: string;
  getClient: (apiKey: string) => GoogleGenAI;
  preferredLanguage: string;
  referenceImage?: { mimeType: string; base64Data: string } | null;
}) {
  const { jobId, userId, apiKey, getClient, preferredLanguage } = params;
  const runtime: ActiveJobRuntime = {
    abortController: new AbortController(),
    referenceImage: params.referenceImage ?? null,
  };
  activeJobRuntimes.set(jobId, runtime);
  const { signal } = runtime.abortController;

  const setStage = async (
    status: VideoJobStatus,
    extraPatch: Parameters<typeof updateVideoJobRecord>[2] = {}
  ) => {
    return updateVideoJobRecord(jobId, userId, {
      status,
      stageLabel: extraPatch.stageLabel ?? getStageLabelForStatus(status, preferredLanguage),
      ...extraPatch,
    });
  };

  try {
    const initialRow = await getVideoJobByIdForUser(jobId, userId);
    if (!initialRow || initialRow.status === 'cancelled') {
      return;
    }

    const provider = getVideoProvider(initialRow.provider);
    const providerCtx = {
      apiKey,
      getGeminiClient: getClient,
      signal,
    };

    let externalJobId = initialRow.externalInteractionId ?? null;
    let statusResult: VideoProviderStatusResult | null = null;

    if (!externalJobId) {
      await setStage('queued', { canCancel: true, canRetry: false });
      if (signal.aborted) return;

      await setStage('preparing', { canCancel: true, canRetry: false });
      if (signal.aborted) return;

      const refImageToSend = runtime.referenceImage;
      runtime.referenceImage = null;

      const submitted = await provider.submitJob(
        {
          prompt: initialRow.prompt,
          aspectRatio: initialRow.aspectRatio as '16:9' | '9:16',
          duration: initialRow.duration as '5s' | '8s' | '10s' | '15s',
          resolution: initialRow.resolution as '360p' | '720p' | '1080p',
          referenceImage: refImageToSend,
        },
        providerCtx
      );

      if (signal.aborted) return;

      externalJobId = submitted.externalJobId;
      statusResult = submitted.statusResult;

      if (externalJobId) {
        await updateVideoJobRecord(jobId, userId, {
          externalInteractionId: externalJobId,
        });
      }
    } else {
      // Resuming an existing upstream job (idempotent read-only polling)
      await setStage('generating', {
        canCancel: true,
        canRetry: false,
        errorCode: null,
        errorMessage: null,
      });
    }

    const pollDeadline = Date.now() + INTERACTION_TOTAL_DEADLINE_MS;
    let consecutivePollErrors = 0;

    while (true) {
      if (signal.aborted) return;
      const latestDbRow = await getVideoJobByIdForUser(jobId, userId);
      if (!latestDbRow || latestDbRow.status === 'cancelled') {
        return;
      }

      const upstreamStatus = statusResult?.status;
      if (upstreamStatus === 'completed') {
        break;
      }
      if (upstreamStatus === 'failed') {
        const upstreamErr = new Error(
          statusResult?.errorMessage || 'Upstream video job failed'
        ) as Error & { status?: number; code?: string };
        if (statusResult?.errorStatus) upstreamErr.status = statusResult.errorStatus;
        if (statusResult?.errorCode) upstreamErr.code = statusResult.errorCode;
        throw upstreamErr;
      }
      if (upstreamStatus === 'cancelled') {
        await setStage('cancelled', { canCancel: false, canRetry: true });
        return;
      }

      if (!externalJobId) {
        throw new Error('VIDEO_MISSING_INTERACTION_ID');
      }

      if (Date.now() > pollDeadline) {
        throw new Error('Video generation deadline exceeded (timeout)');
      }

      const realProgress =
        typeof statusResult?.progress === 'number' && Number.isFinite(statusResult.progress)
          ? Math.max(0, Math.min(99, Math.round(statusResult.progress)))
          : null;

      await setStage('generating', {
        progress: realProgress,
        canCancel: true,
        canRetry: false,
      });

      await sleepWithAbort(INTERACTION_POLL_INTERVAL_MS, signal);
      if (signal.aborted) return;

      try {
        statusResult = await provider.getJobStatus(externalJobId, providerCtx);
        consecutivePollErrors = 0;
      } catch (pollErr) {
        if (signal.aborted) return;
        consecutivePollErrors += 1;
        if (
          consecutivePollErrors <= MAX_TRANSIENT_POLL_RETRIES &&
          isTransientVideoApiError(pollErr)
        ) {
          const retryAfter = extractRetryAfterSeconds(pollErr);
          const backoffMs = (retryAfter ?? Math.min(20, 2 ** consecutivePollErrors)) * 1000;
          await sleepWithAbort(backoffMs, signal);
          continue;
        }
        throw pollErr;
      }
    }

    if (signal.aborted) return;

    await setStage('processing', { canCancel: true, canRetry: false });

    const output = statusResult?.output;
    if (!output) {
      throw new Error('VIDEO_EMPTY_OUTPUT');
    }

    const downloaded = await provider.downloadOutput(output, providerCtx);
    const videoBuffer = downloaded.buffer;
    const mimeType = downloaded.mimeType || 'video/mp4';

    if (!videoBuffer || videoBuffer.length === 0) {
      throw new Error('VIDEO_EMPTY_OUTPUT');
    }
    if (videoBuffer.length > MAX_LOCAL_VIDEO_BYTES) {
      throw new Error('VIDEO_TOO_LARGE');
    }

    if (signal.aborted) return;

    await setStage('saving', {
      mimeType,
      sizeBytes: videoBuffer.length,
      canCancel: false,
      canRetry: false,
    });

    const persisted = await persistVideoFile({
      jobId,
      userId,
      conversationId: initialRow.conversationId ?? null,
      mimeType,
      buffer: videoBuffer,
    });

    await setStage('completed', {
      progress: 100,
      mimeType,
      sizeBytes: videoBuffer.length,
      storageProvider: persisted.storageProvider,
      storageBucket: persisted.storageBucket,
      storagePath: persisted.storagePath,
      downloadUrl: persisted.downloadUrl,
      errorCode: null,
      errorMessage: null,
      canCancel: false,
      canRetry: false,
      completedAt: new Date(),
    });
  } catch (err) {
    if (signal.aborted) {
      return;
    }
    const existing = await getVideoJobByIdForUser(jobId, userId).catch(() => null);
    if (existing?.status === 'cancelled') {
      return;
    }

    const mapped = mapAiVideoErrorDetailed(err, preferredLanguage);
    console.warn(
      `[LUC AI Video Job Failed] jobId=${jobId} code=${mapped.errorCode} status=${mapped.status}:`,
      err instanceof Error ? err.message : err
    );

    await updateVideoJobRecord(jobId, userId, {
      status: 'failed',
      stageLabel: getStageLabelForStatus('failed', preferredLanguage),
      errorCode: mapped.errorCode,
      errorMessage: mapped.message,
      canCancel: false,
      canRetry: mapped.canRetry,
    }).catch(() => {});
  } finally {
    activeJobRuntimes.delete(jobId);
  }
}

export async function enqueueNewVideoJob(params: {
  userId: string;
  userEmail: string;
  conversationId?: string | null;
  idempotencyKey?: string | null;
  provider?: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: '5s' | '8s' | '10s' | '15s';
  resolution: '360p' | '720p' | '1080p';
  preferredLanguage: string;
  referenceImage?: { mimeType: string; base64Data: string } | null;
  moderationPassed?: boolean;
  apiKey: string;
  getClient: (apiKey: string) => GoogleGenAI;
}) {
  const provider = getVideoProvider(params.provider);
  const providerCaps = provider.getCapabilities({
    apiKey: params.apiKey,
    getGeminiClient: params.getClient,
  });
  provider.validateRequest(
    {
      prompt: params.prompt,
      aspectRatio: params.aspectRatio,
      duration: params.duration,
      resolution: params.resolution,
      referenceImage: params.referenceImage,
    },
    { apiKey: params.apiKey, getGeminiClient: params.getClient }
  );

  const estimatedCostUnits = provider.estimateCostUnits({
    prompt: params.prompt,
    aspectRatio: params.aspectRatio,
    duration: params.duration,
    resolution: params.resolution,
    referenceImage: params.referenceImage,
  });

  const jobId = `vid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const row = await createVideoJobRecord({
    jobId,
    userId: params.userId,
    userEmail: params.userEmail,
    conversationId: params.conversationId ?? null,
    idempotencyKey: params.idempotencyKey ?? null,
    provider: provider.id,
    prompt: params.prompt,
    aspectRatio: params.aspectRatio,
    duration: params.duration,
    resolution: params.resolution,
    preferredLanguage: params.preferredLanguage,
    hasReferenceImage: Boolean(params.referenceImage),
    modelUsed: providerCaps.modelId || AI_VIDEO_MODEL,
    stageLabel: getStageLabelForStatus('waiting', params.preferredLanguage),
    moderationPassed: params.moderationPassed ?? true,
    estimatedCostUnits,
  });

  if (!row) {
    throw new Error('Failed to create video job record');
  }

  // Transition immediately to queued and launch asynchronous background worker
  const queuedRow =
    (await updateVideoJobRecord(jobId, params.userId, {
      status: 'queued',
      stageLabel: getStageLabelForStatus('queued', params.preferredLanguage),
      canCancel: true,
      canRetry: false,
    })) ?? row;

  queueMicrotask(() => {
    void processVideoJobWorker({
      jobId,
      userId: params.userId,
      apiKey: params.apiKey,
      getClient: params.getClient,
      preferredLanguage: params.preferredLanguage,
      referenceImage: params.referenceImage ?? null,
    });
  });

  return serializeVideoJobRow(queuedRow);
}

export async function retryOrResumeVideoJob(params: {
  jobId: string;
  userId: string;
  apiKey: string;
  getClient: (apiKey: string) => GoogleGenAI;
  preferredLanguage?: string;
}) {
  if (inFlightVideoRetries.has(params.jobId)) {
    const row = await getVideoJobByIdForUser(params.jobId, params.userId);
    if (!row) return { kind: 'not_found' as const };
    return { kind: 'still_running' as const, job: serializeVideoJobRow(row) };
  }

  inFlightVideoRetries.add(params.jobId);
  try {
    const row = await getVideoJobByIdForUser(params.jobId, params.userId);
    if (!row) return { kind: 'not_found' as const };

    if (row.status === 'completed') {
      return { kind: 'already_completed' as const, job: serializeVideoJobRow(row) };
    }

    if (
      row.status !== 'failed' &&
      row.status !== 'cancelled' &&
      !activeJobRuntimes.has(row.jobId)
    ) {
      // Active row without live worker (e.g. after server restart) -> resume!
    } else if (row.status !== 'failed' && row.status !== 'cancelled') {
      return { kind: 'still_running' as const, job: serializeVideoJobRow(row) };
    }

    if (row.hasReferenceImage && !row.externalInteractionId) {
      return {
        kind: 'needs_reference_reupload' as const,
        error:
          'Esta tarefa usava uma imagem inicial e ainda não tinha iniciado no servidor remoto. Reenvia a imagem para tentar novamente.',
      };
    }

    const lang = params.preferredLanguage || row.preferredLanguage || 'pt';
    const nextStatus: VideoJobStatus = row.externalInteractionId ? 'generating' : 'queued';
    const updated =
      (await updateVideoJobRecord(row.jobId, params.userId, {
        status: nextStatus,
        stageLabel: getStageLabelForStatus(nextStatus, lang),
        errorCode: null,
        errorMessage: null,
        retryCount: row.externalInteractionId ? row.retryCount : (row.retryCount ?? 0) + 1,
        canCancel: true,
        canRetry: false,
      })) ?? row;

    queueMicrotask(() => {
      void processVideoJobWorker({
        jobId: row.jobId,
        userId: params.userId,
        apiKey: params.apiKey,
        getClient: params.getClient,
        preferredLanguage: lang,
        referenceImage: null,
      });
    });

    return {
      kind: 'resumed' as const,
      consumedNewQuota: !row.externalInteractionId,
      job: serializeVideoJobRow(updated),
    };
  } finally {
    inFlightVideoRetries.delete(params.jobId);
  }
}

export async function cancelVideoJobForUser(params: {
  jobId: string;
  userId: string;
  apiKey: string | null;
  getClient: (apiKey: string) => GoogleGenAI;
  preferredLanguage?: string;
}) {
  const row = await getVideoJobByIdForUser(params.jobId, params.userId);
  if (!row) return { kind: 'not_found' as const };

  if (row.status === 'completed' || row.status === 'saving') {
    return {
      kind: 'cannot_cancel' as const,
      job: serializeVideoJobRow(row),
    };
  }

  const runtime = activeJobRuntimes.get(row.jobId);
  if (runtime) {
    runtime.abortController.abort();
    activeJobRuntimes.delete(row.jobId);
  }

  if (row.externalInteractionId && params.apiKey) {
    try {
      const provider = getVideoProvider(row.provider);
      await provider.cancelJob(row.externalInteractionId, {
        apiKey: params.apiKey,
        getGeminiClient: params.getClient,
      });
    } catch {
      // Upstream may already be terminal or unsupported; local state still transitions cleanly
    }
  }

  const lang = params.preferredLanguage || row.preferredLanguage || 'pt';
  const updated =
    (await updateVideoJobRecord(row.jobId, params.userId, {
      status: 'cancelled',
      stageLabel: getStageLabelForStatus('cancelled', lang),
      canCancel: false,
      canRetry: true,
    })) ?? row;

  return {
    kind: 'cancelled' as const,
    job: serializeVideoJobRow(updated),
  };
}

export async function recoverInterruptedVideoJobs(params: {
  apiKey: string | null;
  getClient: (apiKey: string) => GoogleGenAI;
}) {
  try {
    const activeRows = await listActiveVideoJobsForRecovery();
    for (const row of activeRows) {
      if (activeJobRuntimes.has(row.jobId)) continue;

      if (row.externalInteractionId && params.apiKey) {
        // Safe idempotent resume of remote interaction polling
        queueMicrotask(() => {
          void processVideoJobWorker({
            jobId: row.jobId,
            userId: row.userId,
            apiKey: params.apiKey!,
            getClient: params.getClient,
            preferredLanguage: row.preferredLanguage || 'pt',
          });
        });
      } else {
        // Never auto-recreate a possibly billable generation after a server crash
        await updateVideoJobRecord(row.jobId, row.userId, {
          status: 'failed',
          stageLabel: getStageLabelForStatus('failed', row.preferredLanguage || 'pt'),
          errorCode: 'network',
          errorMessage:
            'O processo do servidor reiniciou antes de confirmar a tarefa remota. Clica em Tentar novamente.',
          canCancel: false,
          canRetry: true,
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn(
      '[LUC AI Video Recovery Notice]',
      err instanceof Error ? err.message : err
    );
  }
}

export async function listSerializedVideoJobsForUser(
  userId: string,
  conversationId?: string
) {
  const rows = await listUserVideoJobs(userId, { conversationId, limitCount: 30 });
  return rows.map(serializeVideoJobRow);
}
