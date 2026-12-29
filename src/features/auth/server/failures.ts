import { and, desc, eq, gt, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { normalizeEmail } from '../domain/code-rules';
import { isKnownDevice } from './devices';
import { type Client, keyed } from './hash';

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

/** Los no conocidos comparten la cuenta de fallos del email; cada conocido lleva la suya. */
async function lockedFor(db: Db, email: string, deviceHash: string, known: boolean, now: Date): Promise<boolean> {
  const f = s.authFailures;
  const last = await db.select({ at: f.createdAt }).from(f)
    .where(and(
      eq(f.email, email),
      eq(f.knownDevice, known),
      known ? eq(f.deviceHash, deviceHash) : undefined,
      gt(f.createdAt, new Date(now.getTime() - 2 * WINDOW_MS)),
    ))
    .orderBy(desc(f.createdAt)).limit(MAX_FAILURES);
  if (last.length < MAX_FAILURES) return false;
  const newest = last[0].at.getTime();
  const oldest = last[MAX_FAILURES - 1].at.getTime();
  return newest - oldest < WINDOW_MS && now.getTime() - newest < WINDOW_MS;
}

export async function isLocked(db: Db, email: string, client: Client, now = new Date()): Promise<boolean> {
  const known = await isKnownDevice(db, email, client.deviceId);
  return lockedFor(db, normalizeEmail(email), keyed('device', client.deviceId), known, now);
}

/**
 * Reserva un intento antes de comprobar la contraseña: si está bloqueado devuelve false y no apunta nada (así el
 * bloqueo no se alarga); si no, apunta el fallo por adelantado. Al acertar se borra con `clearFailures`.
 */
export async function claimLoginAttempt(db: Db, email: string, client: Client, now = new Date()): Promise<boolean> {
  const to = normalizeEmail(email);
  const deviceHash = keyed('device', client.deviceId);
  const knownDevice = await isKnownDevice(db, to, client.deviceId);
  // Un conocido espera su propio turno: una avalancha que solo sabe el email no lo frena.
  const turn = knownDevice ? `auth_failures:${to}:${deviceHash}` : `auth_failures:${to}`;
  return db.transaction(async (tx) => {
    // Sin este turno, varios intentos a la vez leerían la misma cuenta y pasarían del límite.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${turn}))`);
    if (await lockedFor(tx, to, deviceHash, knownDevice, now)) return false;
    await tx.insert(s.authFailures).values({ email: to, deviceHash, knownDevice, createdAt: now });
    return true;
  });
}

/** No la combines con `claimLoginAttempt`, que ya apunta el fallo: contaría dos veces. */
export async function recordFailure(db: Db, email: string, client: Client, now = new Date()): Promise<void> {
  await claimLoginAttempt(db, email, client, now);
}

export async function clearFailures(db: Db, email: string, deviceId: string): Promise<void> {
  await db.delete(s.authFailures)
    .where(and(eq(s.authFailures.email, normalizeEmail(email)), eq(s.authFailures.deviceHash, keyed('device', deviceId))));
}
