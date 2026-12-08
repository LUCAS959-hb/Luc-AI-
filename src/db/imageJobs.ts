import { and, desc, eq, gte, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { imageJobs } from './schema.ts';
import { getOrCreateUser } from './users.ts';

export type ImageJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface CreateImageJobInput {
  batchId: string;
  userId: string;
  userEmail: string;
  conversationId?: string | null;
  idempotencyKey?: string | null;
  prompt: string;
  promptDetails?: string | null;
  style: string;
  aspectRatio: string;
  resolution: string;
  requestedCount: number;
  provider: string;
  modelUsed: string;
  hasReferenceImage: boolean;
  moderationPassed: boolean;
  estimatedCostUnits: number;
  status?: ImageJobStatus;
}

export async function createImageJobRecord(input: CreateImageJobInput) {
  await getOrCreateUser(input.userId, input.userEmail);
  const now = new Date();
  const rows = await db
    .insert(imageJobs)
    .values({
      batchId: input.batchId.slice(0, 128),
      userId: input.userId,
      conversationId: input.conversationId?.slice(0, 128) ?? null,
      idempotencyKey: input.idempotencyKey?.slice(0, 128) ?? null,
      prompt: input.prompt.slice(0, 1000),
      promptDetails: input.promptDetails?.slice(0, 500) ?? null,
      style: input.style.slice(0, 40),
      aspectRatio: input.aspectRatio.slice(0, 16),
      resolution: input.resolution.slice(0, 16),
      requestedCount: input.requestedCount,
      generatedCount: 0,
      provider: input.provider.slice(0, 40),
      modelUsed: input.modelUsed.slice(0, 80),
      hasReferenceImage: input.hasReferenceImage,
      status: input.status ?? 'queued',
      moderationPassed: input.moderationPassed,
      estimatedCostUnits: Math.max(0, Math.round(input.estimatedCostUnits)),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return rows[0] ?? null;
}

export async function updateImageJobRecord(
  batchId: string,
  userId: string,
  patch: Partial<{
    status: ImageJobStatus;
    provider: string;
    modelUsed: string;
    generatedCount: number;
    estimatedCostUnits: number;
    storageProvider: string | null;
    storageBucket: string | null;
    storagePathsJson: string | null;
    imageUrlsJson: string | null;
    imagesMetaJson: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    completedAt: Date | null;
  }>
) {
  const safePatch: Partial<typeof imageJobs.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (patch.status !== undefined) safePatch.status = patch.status;
  if (patch.provider !== undefined) safePatch.provider = patch.provider.slice(0, 40);
  if (patch.modelUsed !== undefined) safePatch.modelUsed = patch.modelUsed.slice(0, 80);
  if (patch.generatedCount !== undefined) safePatch.generatedCount = patch.generatedCount;
  if (patch.estimatedCostUnits !== undefined) {
    safePatch.estimatedCostUnits = Math.max(0, Math.round(patch.estimatedCostUnits));
  }
  if (patch.storageProvider !== undefined) {
    safePatch.storageProvider = patch.storageProvider?.slice(0, 40) ?? null;
  }
  if (patch.storageBucket !== undefined) {
    safePatch.storageBucket = patch.storageBucket?.slice(0, 160) ?? null;
  }
  if (patch.storagePathsJson !== undefined) {
    safePatch.storagePathsJson = patch.storagePathsJson;
  }
  if (patch.imageUrlsJson !== undefined) {
    safePatch.imageUrlsJson = patch.imageUrlsJson;
  }
  if (patch.imagesMetaJson !== undefined) {
    safePatch.imagesMetaJson = patch.imagesMetaJson;
  }
  if (patch.errorCode !== undefined) {
    safePatch.errorCode = patch.errorCode?.slice(0, 40) ?? null;
  }
  if (patch.errorMessage !== undefined) {
    safePatch.errorMessage = patch.errorMessage?.slice(0, 800) ?? null;
  }
  if (patch.completedAt !== undefined) safePatch.completedAt = patch.completedAt;

  const rows = await db
    .update(imageJobs)
    .set(safePatch)
    .where(and(eq(imageJobs.batchId, batchId), eq(imageJobs.userId, userId)))
    .returning();
  return rows[0] ?? null;
}

export async function findImageJobByIdempotencyKey(userId: string, idempotencyKey: string) {
  const clean = idempotencyKey.trim().slice(0, 128);
  if (!clean) return null;
  const rows = await db
    .select()
    .from(imageJobs)
    .where(and(eq(imageJobs.userId, userId), eq(imageJobs.idempotencyKey, clean)))
    .orderBy(desc(imageJobs.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function getImageJobByBatchIdForUser(batchId: string, userId: string) {
  const rows = await db
    .select()
    .from(imageJobs)
    .where(and(eq(imageJobs.batchId, batchId), eq(imageJobs.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findImageJobStorageByImageId(imageId: string, userId?: string) {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(imageId)) {
    return null;
  }
  const escapedId = imageId.replace(/[\\%_]/g, '\\$&');
  const idLikePattern = `%${escapedId}%`;
  const ownerClause = userId ? eq(imageJobs.userId, userId) : eq(imageJobs.status, 'completed');

  const candidates = await db
    .select()
    .from(imageJobs)
    .where(
      and(
        ownerClause,
        or(
          ilike(imageJobs.imagesMetaJson, idLikePattern),
          ilike(imageJobs.storagePathsJson, idLikePattern)
        )
      )
    )
    .orderBy(desc(imageJobs.createdAt))
    .limit(20);

  for (const row of candidates) {
    if (row.imagesMetaJson) {
      try {
        const items = JSON.parse(row.imagesMetaJson) as Array<{
          id: string;
          mimeType?: string;
          storagePath?: string;
          storageProvider?: string;
          storageBucket?: string | null;
        }>;
        const found = items.find((it) => it.id === imageId);
        if (found) {
          return { row, item: found };
        }
      } catch {
        // Fallback to storagePathsJson below
      }
    }

    if (row.storagePathsJson) {
      try {
        const paths = JSON.parse(row.storagePathsJson) as string[];
        const matchedPath = paths.find(
          (p) =>
            typeof p === 'string' &&
            (p.endsWith(`/${imageId}.png`) ||
              p.endsWith(`/${imageId}.jpg`) ||
              p.endsWith(`/${imageId}.jpeg`) ||
              p.endsWith(`/${imageId}.webp`) ||
              p.startsWith(`${imageId}.`))
        );
        if (matchedPath) {
          const ext = matchedPath.split('.').pop()?.toLowerCase();
          const mimeType =
            ext === 'jpg' || ext === 'jpeg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : 'image/png';
          return {
            row,
            item: {
              id: imageId,
              mimeType,
              storagePath: matchedPath,
              storageProvider: row.storageProvider ?? undefined,
              storageBucket: row.storageBucket,
            },
          };
        }
      } catch {
        // Skip malformed storagePathsJson
      }
    }
  }
  return null;
}

export async function listUserImageJobs(userId: string, limitCount = 60) {
  return db
    .select()
    .from(imageJobs)
    .where(and(eq(imageJobs.userId, userId), ne(imageJobs.provider, 'chat-upload')))
    .orderBy(desc(imageJobs.createdAt))
    .limit(Math.max(1, Math.min(100, limitCount)));
}

export async function deleteImageJobForUser(batchId: string, userId: string) {
  const rows = await db
    .delete(imageJobs)
    .where(and(eq(imageJobs.batchId, batchId), eq(imageJobs.userId, userId)))
    .returning();
  return rows[0] ?? null;
}

export async function getUserImageQuotaStatsFromDb(
  userId: string,
  hourlyLimit: number,
  dailyLimit: number,
  dailyCostBudgetUnits: number
) {
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
  const countableStatuses: ImageJobStatus[] = ['queued', 'processing', 'completed'];

  const [hourlyRows, dailyRows] = await Promise.all([
    db
      .select({
        countSum: sql<number>`coalesce(sum(greatest(${imageJobs.generatedCount}, ${imageJobs.requestedCount})), 0)::int`,
        oldestAt: sql<Date | null>`min(${imageJobs.createdAt})`,
      })
      .from(imageJobs)
      .where(
        and(
          eq(imageJobs.userId, userId),
          ne(imageJobs.provider, 'chat-upload'),
          gte(imageJobs.createdAt, oneHourAgo),
          inArray(imageJobs.status, countableStatuses)
        )
      ),
    db
      .select({
        countSum: sql<number>`coalesce(sum(greatest(${imageJobs.generatedCount}, ${imageJobs.requestedCount})), 0)::int`,
        costSum: sql<number>`coalesce(sum(${imageJobs.estimatedCostUnits}), 0)::int`,
      })
      .from(imageJobs)
      .where(
        and(
          eq(imageJobs.userId, userId),
          ne(imageJobs.provider, 'chat-upload'),
          gte(imageJobs.createdAt, oneDayAgo),
          inArray(imageJobs.status, countableStatuses)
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
