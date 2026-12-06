import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { videoJobs } from './schema.ts';
import { getOrCreateUser } from './users.ts';

export type VideoJobStatus =
  | 'waiting'
  | 'queued'
  | 'preparing'
  | 'generating'
  | 'processing'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled';

export const ACTIVE_VIDEO_JOB_STATUSES: VideoJobStatus[] = [
  'waiting',
  'queued',
  'preparing',
  'generating',
  'processing',
  'saving',
];

export interface CreateVideoJobInput {
  jobId: string;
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
  hasReferenceImage: boolean;
  modelUsed: string;
  stageLabel: string;
  moderationPassed?: boolean;
  estimatedCostUnits?: number;
}

export async function createVideoJobRecord(input: CreateVideoJobInput) {
  await getOrCreateUser(input.userId, input.userEmail);
  const now = new Date();
  const rows = await db
    .insert(videoJobs)
    .values({
      jobId: input.jobId.slice(0, 128),
      userId: input.userId,
      conversationId: input.conversationId?.slice(0, 128) ?? null,
      idempotencyKey: input.idempotencyKey?.slice(0, 128) ?? null,
      provider: (input.provider || 'gemini-omni').slice(0, 40),
      prompt: input.prompt.slice(0, 1000),
      aspectRatio: input.aspectRatio,
      duration: input.duration,
      resolution: input.resolution,
      preferredLanguage: input.preferredLanguage.slice(0, 16) || 'pt',
      hasReferenceImage: input.hasReferenceImage,
      status: 'waiting',
      stageLabel: input.stageLabel.slice(0, 160),
      progress: null,
      modelUsed: input.modelUsed.slice(0, 80),
      mimeType: 'video/mp4',
      moderationPassed: input.moderationPassed ?? true,
      estimatedCostUnits: Math.max(0, Math.round(input.estimatedCostUnits ?? 10)),
      retryCount: 0,
      canCancel: true,
      canRetry: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return rows[0] ?? null;
}

export async function updateVideoJobRecord(
  jobId: string,
  userId: string,
  patch: Partial<{
    status: VideoJobStatus;
    stageLabel: string;
    progress: number | null;
    externalInteractionId: string | null;
    modelUsed: string;
    mimeType: string;
    sizeBytes: number | null;
    storageProvider: string | null;
    storageBucket: string | null;
    storagePath: string | null;
    downloadUrl: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    retryCount: number;
    canCancel: boolean;
    canRetry: boolean;
    completedAt: Date | null;
  }>
) {
  const safePatch: Partial<typeof videoJobs.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (patch.status !== undefined) safePatch.status = patch.status;
  if (patch.stageLabel !== undefined) safePatch.stageLabel = patch.stageLabel.slice(0, 160);
  if (patch.progress !== undefined) safePatch.progress = patch.progress;
  if (patch.externalInteractionId !== undefined) {
    safePatch.externalInteractionId = patch.externalInteractionId?.slice(0, 256) ?? null;
  }
  if (patch.modelUsed !== undefined) safePatch.modelUsed = patch.modelUsed.slice(0, 80);
  if (patch.mimeType !== undefined) safePatch.mimeType = patch.mimeType.slice(0, 64);
  if (patch.sizeBytes !== undefined) safePatch.sizeBytes = patch.sizeBytes;
  if (patch.storageProvider !== undefined) {
    safePatch.storageProvider = patch.storageProvider?.slice(0, 40) ?? null;
  }
  if (patch.storageBucket !== undefined) {
    safePatch.storageBucket = patch.storageBucket?.slice(0, 160) ?? null;
  }
  if (patch.storagePath !== undefined) {
    safePatch.storagePath = patch.storagePath?.slice(0, 320) ?? null;
  }
  if (patch.downloadUrl !== undefined) {
    safePatch.downloadUrl = patch.downloadUrl?.slice(0, 1024) ?? null;
  }
  if (patch.errorCode !== undefined) {
    safePatch.errorCode = patch.errorCode?.slice(0, 40) ?? null;
  }
  if (patch.errorMessage !== undefined) {
    safePatch.errorMessage = patch.errorMessage?.slice(0, 800) ?? null;
  }
  if (patch.retryCount !== undefined) safePatch.retryCount = patch.retryCount;
  if (patch.canCancel !== undefined) safePatch.canCancel = patch.canCancel;
  if (patch.canRetry !== undefined) safePatch.canRetry = patch.canRetry;
  if (patch.completedAt !== undefined) safePatch.completedAt = patch.completedAt;

  const rows = await db
    .update(videoJobs)
    .set(safePatch)
    .where(and(eq(videoJobs.jobId, jobId), eq(videoJobs.userId, userId)))
    .returning();
  return rows[0] ?? null;
}

export async function getVideoJobByIdForUser(jobId: string, userId: string) {
  const rows = await db
    .select()
    .from(videoJobs)
    .where(and(eq(videoJobs.jobId, jobId), eq(videoJobs.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listUserVideoJobs(
  userId: string,
  options?: { conversationId?: string; limitCount?: number }
) {
  const limitCount = Math.max(1, Math.min(50, options?.limitCount ?? 25));
  if (options?.conversationId) {
    return db
      .select()
      .from(videoJobs)
      .where(
        and(
          eq(videoJobs.userId, userId),
          eq(videoJobs.conversationId, options.conversationId)
        )
      )
      .orderBy(desc(videoJobs.createdAt))
      .limit(limitCount);
  }
  return db
    .select()
    .from(videoJobs)
    .where(eq(videoJobs.userId, userId))
    .orderBy(desc(videoJobs.createdAt))
    .limit(limitCount);
}

export async function listActiveVideoJobsForRecovery() {
  return db
    .select()
    .from(videoJobs)
    .where(inArray(videoJobs.status, ACTIVE_VIDEO_JOB_STATUSES))
    .orderBy(desc(videoJobs.createdAt))
    .limit(30);
}

export async function deleteVideoJobForUser(jobId: string, userId: string) {
  const rows = await db
    .delete(videoJobs)
    .where(and(eq(videoJobs.jobId, jobId), eq(videoJobs.userId, userId)))
    .returning();
  return rows[0] ?? null;
}

export async function findVideoJobByIdempotencyKey(userId: string, idempotencyKey: string) {
  const clean = idempotencyKey.trim().slice(0, 128);
  if (!clean) return null;
  const rows = await db
    .select()
    .from(videoJobs)
    .where(and(eq(videoJobs.userId, userId), eq(videoJobs.idempotencyKey, clean)))
    .orderBy(desc(videoJobs.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function getUserVideoQuotaStatsFromDb(
  userId: string,
  hourlyLimit: number,
  dailyLimit: number,
  dailyCostBudgetUnits: number
) {
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
  const countableStatuses: VideoJobStatus[] = [
    'waiting',
    'queued',
    'preparing',
    'generating',
    'processing',
    'saving',
    'completed',
  ];

  const [hourlyRows, dailyRows] = await Promise.all([
    db
      .select({
        countSum: sql<number>`count(*)::int`,
        oldestAt: sql<Date | null>`min(${videoJobs.createdAt})`,
      })
      .from(videoJobs)
      .where(
        and(
          eq(videoJobs.userId, userId),
          gte(videoJobs.createdAt, oneHourAgo),
          inArray(videoJobs.status, countableStatuses)
        )
      ),
    db
      .select({
        countSum: sql<number>`count(*)::int`,
        costSum: sql<number>`coalesce(sum(${videoJobs.estimatedCostUnits}), 0)::int`,
      })
      .from(videoJobs)
      .where(
        and(
          eq(videoJobs.userId, userId),
          gte(videoJobs.createdAt, oneDayAgo),
          inArray(videoJobs.status, countableStatuses)
        )
      ),
  ]);

  const hourlyUsed = Number(hourlyRows[0]?.countSum ?? 0);
  const oldestAt = hourlyRows[0]?.oldestAt ? new Date(hourlyRows[0].oldestAt).getTime() : null;
  const resetAt = oldestAt ? oldestAt + 60 * 60 * 1000 : now + 60 * 60 * 1000;
  const dailyUsed = Number(dailyRows[0]?.countSum ?? 0);
  const dailyCostUnitsUsed = Number(dailyRows[0]?.costSum ?? 0);

  return {
    hourlyUsed,
    hourlyLimit,
    dailyUsed,
    dailyLimit,
    dailyCostUnitsUsed,
    dailyCostBudgetUnits,
    resetAt,
  };
}

