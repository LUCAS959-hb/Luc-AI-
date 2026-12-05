import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { conversations, generatedDocuments, messages } from './schema.ts';
import { getOrCreateUser } from './users.ts';

const MAX_ENSURED_USERS_CACHE = 1000;
const ensuredUserIds = new Set<string>();

async function ensureUserCached(uid: string, email: string) {
  if (ensuredUserIds.has(uid)) return;
  await getOrCreateUser(uid, email);
  if (ensuredUserIds.size >= MAX_ENSURED_USERS_CACHE) {
    const first = ensuredUserIds.values().next().value;
    if (first !== undefined) ensuredUserIds.delete(first);
  }
  ensuredUserIds.add(uid);
}

export async function upsertConversationRecord(params: {
  id: string;
  userId: string;
  userEmail: string;
  title?: string;
  categoryId?: string;
  pinned?: boolean;
  archived?: boolean;
}) {
  const runUpsert = async () => {
    await ensureUserCached(params.userId, params.userEmail);
    const now = new Date();
    const cleanId = params.id.slice(0, 128);
    const cleanTitle = (params.title || 'Nova conversa').slice(0, 120);
    const cleanCategory = (params.categoryId || 'general').slice(0, 40);

    const setUpdates: Partial<typeof conversations.$inferInsert> = {
      updatedAt: now,
    };
    if (params.title !== undefined) setUpdates.title = cleanTitle;
    if (params.categoryId !== undefined) setUpdates.categoryId = cleanCategory;
    if (params.pinned !== undefined) setUpdates.pinned = params.pinned;
    if (params.archived !== undefined) setUpdates.archived = params.archived;

    const rows = await db
      .insert(conversations)
      .values({
        id: cleanId,
        userId: params.userId,
        title: cleanTitle,
        categoryId: cleanCategory,
        messageCount: 0,
        pinned: Boolean(params.pinned),
        archived: Boolean(params.archived),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: conversations.id,
        set: setUpdates,
        setWhere: eq(conversations.userId, params.userId),
      })
      .returning();

    return rows[0] ?? null;
  };

  try {
    return await runUpsert();
  } catch (error) {
    // If cached user assumption failed (e.g. DB reset), clear cache and retry once
    if (ensuredUserIds.has(params.userId)) {
      ensuredUserIds.delete(params.userId);
      try {
        return await runUpsert();
      } catch (retryError) {
        console.error('Database query failed in upsertConversationRecord:', retryError);
        throw new Error('Erro ao guardar conversa.', { cause: retryError });
      }
    }
    console.error('Database query failed in upsertConversationRecord:', error);
    throw new Error('Erro ao guardar conversa.', { cause: error });
  }
}

export async function appendOrderedMessageRecord(params: {
  id: string;
  conversationId: string;
  userId: string;
  userEmail: string;
  role: 'user' | 'model';
  content: string;
  titleIfNew?: string;
  categoryId?: string;
  clientTimestampMs?: number;
}) {
  const runAppend = async () => {
    await ensureUserCached(params.userId, params.userEmail);
    const now = new Date();
    const cleanConvId = params.conversationId.slice(0, 128);
    const cleanMsgId = params.id.slice(0, 128);
    const cleanRole = params.role === 'user' ? 'user' : 'model';
    const cleanContent = params.content.slice(0, 32000);
    const cleanCategory = (params.categoryId || 'general').slice(0, 40);
    const cleanTitle = (params.titleIfNew || 'Nova conversa').slice(0, 120);
    const clientTs = params.clientTimestampMs ?? Date.now();

    return await db.transaction(async (tx) => {
      await tx
        .insert(conversations)
        .values({
          id: cleanConvId,
          userId: params.userId,
          title: cleanTitle,
          categoryId: cleanCategory,
          messageCount: 0,
          pinned: false,
          archived: false,
          updatedAt: now,
        })
        .onConflictDoNothing();

      const insertedRows = await tx.execute<typeof messages.$inferSelect>(sql`
        INSERT INTO messages (id, conversation_id, user_id, role, content, sequence, client_timestamp_ms, created_at)
        SELECT
          ${cleanMsgId},
          ${cleanConvId},
          ${params.userId},
          ${cleanRole},
          ${cleanContent},
          COALESCE((SELECT MAX(sequence) FROM messages WHERE conversation_id = ${cleanConvId}), 0) + 1,
          ${clientTs},
          NOW()
        ON CONFLICT (id) DO NOTHING
        RETURNING *
      `);

      const insertedMsg = insertedRows.rows?.[0] ?? null;
      if (insertedMsg) {
        const assignedSeq = Number(insertedMsg.sequence ?? 1);
        await tx
          .update(conversations)
          .set({
            messageCount: sql`GREATEST(${conversations.messageCount} + 1, ${assignedSeq})`,
            updatedAt: now,
            ...(params.titleIfNew ? { title: cleanTitle } : {}),
          })
          .where(and(eq(conversations.id, cleanConvId), eq(conversations.userId, params.userId)));
        return insertedMsg;
      }

      const existing = await tx
        .select()
        .from(messages)
        .where(and(eq(messages.id, cleanMsgId), eq(messages.userId, params.userId)))
        .limit(1);
      return existing[0] ?? null;
    });
  };

  try {
    return await runAppend();
  } catch (error) {
    if (ensuredUserIds.has(params.userId)) {
      ensuredUserIds.delete(params.userId);
      try {
        return await runAppend();
      } catch (retryError) {
        console.error('Database query failed in appendOrderedMessageRecord:', retryError);
        throw new Error('Erro ao guardar mensagem.', { cause: retryError });
      }
    }
    console.error('Database query failed in appendOrderedMessageRecord:', error);
    throw new Error('Erro ao guardar mensagem.', { cause: error });
  }
}

export async function listUserConversationsOrdered(userId: string, limitCount = 60) {
  try {
    return await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt), desc(conversations.createdAt))
      .limit(Math.max(1, Math.min(200, limitCount)));
  } catch (error) {
    console.error('Database query failed in listUserConversationsOrdered:', error);
    throw new Error('Erro ao listar conversas.', { cause: error });
  }
}

export async function listConversationMessagesChronological(
  userId: string,
  conversationId: string,
  limitCount = 200
) {
  try {
    return await db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.userId, userId)))
      .orderBy(asc(messages.sequence), asc(messages.createdAt), asc(messages.id))
      .limit(Math.max(1, Math.min(500, limitCount)));
  } catch (error) {
    console.error('Database query failed in listConversationMessagesChronological:', error);
    throw new Error('Erro ao listar mensagens.', { cause: error });
  }
}

export async function deleteConversationRecord(userId: string, conversationId: string) {
  try {
    await db
      .delete(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)));
  } catch (error) {
    console.error('Database query failed in deleteConversationRecord:', error);
    throw new Error('Erro ao eliminar conversa.', { cause: error });
  }
}

export async function recordGeneratedDocument(params: {
  id: string;
  userId: string;
  userEmail: string;
  conversationId?: string;
  title: string;
  documentType: string;
  language: string;
  pageCount: number;
}) {
  try {
    await ensureUserCached(params.userId, params.userEmail);
    const inserted = await db
      .insert(generatedDocuments)
      .values({
        id: params.id.slice(0, 128),
        userId: params.userId,
        conversationId: params.conversationId?.slice(0, 128) ?? null,
        title: params.title.slice(0, 200),
        documentType: params.documentType.slice(0, 40),
        language: params.language.slice(0, 16),
        pageCount: Math.max(1, params.pageCount),
      })
      .onConflictDoNothing()
      .returning();
    return inserted[0] ?? null;
  } catch (error) {
    console.error('Database query failed in recordGeneratedDocument:', error);
    throw new Error('Erro ao registar documento gerado.', { cause: error });
  }
}
