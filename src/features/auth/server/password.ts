import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { auth } from '../auth';
import { normalizeEmail } from '../domain/code-rules';

// Sin 'use server' a propósito: ahí cada export sería una ruta pública y esta función no comprueba ningún código.

export async function findUserId(db: Db, email: string): Promise<string | null> {
  const [row] = await db.select({ id: s.user.id }).from(s.user).where(eq(sql`lower(${s.user.email})`, normalizeEmail(email))).limit(1);
  return row?.id ?? null;
}

/** Un turno por cuenta, hasta el final de la transacción. */
async function lockPassword(tx: Db, email: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`auth_password:${email}`}))`);
}

export async function passwordHashOf(db: Db, email: string): Promise<string | null> {
  const [row] = await db.select({ password: s.account.password }).from(s.account)
    .innerJoin(s.user, eq(s.user.id, s.account.userId))
    .where(and(eq(sql`lower(${s.user.email})`, normalizeEmail(email)), eq(s.account.providerId, 'credential')))
    .limit(1);
  return row?.password ?? null;
}

/**
 * Better Auth comprueba la contraseña y crea la sesión en pasos sueltos: si entre medias se cambia, el borrado de
 * sesiones de `setPasswordFor` no ve la nueva. Aquí se borra si la contraseña ya no es la de `hash`. El turno hace
 * esperar a un cambio que ya ha borrado pero aún no se ha confirmado.
 */
export async function keepSessionIfUnchanged(db: Db, input: { email: string; hash: string | null; token: string }): Promise<boolean> {
  const email = normalizeEmail(input.email);
  return db.transaction(async (tx) => {
    await lockPassword(tx, email);
    if (input.hash && (await passwordHashOf(tx, email)) === input.hash) return true;
    await tx.delete(s.session).where(eq(s.session.token, input.token));
    return false;
  });
}

/**
 * Pone o sustituye la contraseña, cierra todas las sesiones y olvida los dispositivos conocidos. Con `name`, crea la
 * cuenta si falta; sin él, falla.
 * Quien llama ya ha comprobado la lista de emails y el código.
 */
export async function setPasswordFor(
  db: Db, input: { email: string; name?: string; password: string },
): Promise<{ userId: string }> {
  const { name } = input;
  const email = normalizeEmail(input.email);
  const password = await (await auth.$context).password.hash(input.password);
  return db.transaction(async (tx) => {
    // De uno en uno: dos códigos válidos a la vez chocarían al crear la cuenta o, como `account` no tiene clave única
    // por proveedor, podrían dejar dos credenciales.
    await lockPassword(tx, email);
    const now = new Date();
    let userId = await findUserId(tx, email);
    if (userId) {
      // El código ha demostrado que el email es suyo.
      await tx.update(s.user).set({ emailVerified: true, updatedAt: now, ...(name ? { name } : {}) }).where(eq(s.user.id, userId));
    } else {
      if (!name) throw new Error('No hay cuenta a la que ponerle la contraseña');
      userId = randomUUID();
      await tx.insert(s.user).values({ id: userId, name, email, emailVerified: true });
    }
    const updated = await tx.update(s.account).set({ password, updatedAt: now })
      .where(and(eq(s.account.userId, userId), eq(s.account.providerId, 'credential')))
      .returning({ id: s.account.id });
    if (updated.length === 0) {
      // Better Auth solo encuentra la credencial si accountId es el id del usuario.
      await tx.insert(s.account).values({ id: randomUUID(), accountId: userId, providerId: 'credential', userId, password });
    }
    // En este orden: `rememberDevice` bloquea la sesión antes de apuntar el dispositivo.
    await tx.delete(s.session).where(eq(s.session.userId, userId));
    await tx.delete(s.authDevices).where(eq(s.authDevices.userId, userId));
    return { userId };
  });
}
