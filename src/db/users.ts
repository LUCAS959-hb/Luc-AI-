import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
  preferredLanguage?: string
) {
  try {
    const safeEmail = (email || 'utilizador@luc.ai').slice(0, 320);
    const safeName = (displayName || safeEmail.split('@')[0] || 'Utilizador').slice(0, 100);
    const supportedLangs = new Set(['pt', 'en', 'es', 'fr', 'zh', 'de', 'it', 'ja']);
    const safeLang =
      preferredLanguage && supportedLangs.has(preferredLanguage)
        ? preferredLanguage
        : 'pt';

    const result = await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
        preferredLanguage: safeLang,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail,
          ...(displayName ? { displayName: safeName } : {}),
          ...(preferredLanguage ? { preferredLanguage: safeLang } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Não foi possível sincronizar o perfil do utilizador.', { cause: error });
  }
}

export async function getUserByUid(uid: string) {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserByUid:', error);
    throw new Error('Erro ao obter perfil do utilizador.', { cause: error });
  }
}
