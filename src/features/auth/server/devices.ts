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

export async function rememberDevice(db: Db, userId: string, deviceId: string): Promise<void> {
  await db.insert(s.authDevices).values({ userId, deviceHash: keyed('device', deviceId) }).onConflictDoNothing();
}
