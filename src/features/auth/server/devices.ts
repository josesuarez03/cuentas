import { and, eq, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { normalizeEmail } from '../domain/code-rules';
import { keyed } from './hash';

/** Conocido: ya se ha entrado con éxito en esa cuenta desde él. */
export async function isKnownDevice(db: Db, email: string, deviceId: string): Promise<boolean> {
  const rows = await db.select({ userId: s.authDevices.userId }).from(s.authDevices)
    .innerJoin(s.user, eq(s.user.id, s.authDevices.userId))
    .where(and(eq(sql`lower(${s.user.email})`, normalizeEmail(email)), eq(s.authDevices.deviceHash, keyed('device', deviceId))))
    .limit(1);
  return rows.length > 0;
}

/**
 * Solo si la sesión sigue abierta. Bloquear su fila hace esperar a un cambio de contraseña simultáneo (o esperarlo a
 * él): así un dispositivo que acaba de olvidarse no se vuelve a recordar.
 */
export async function rememberDevice(db: Db, sessionToken: string, deviceId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [open] = await tx.select({ userId: s.session.userId }).from(s.session).where(eq(s.session.token, sessionToken)).for('share');
    if (open) await tx.insert(s.authDevices).values({ userId: open.userId, deviceHash: keyed('device', deviceId) }).onConflictDoNothing();
  });
}
