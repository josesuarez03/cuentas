import { randomInt, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { canSendCode, normalizeEmail } from '../domain/code-rules';
import { isKnownDevice } from './devices';
import { type Client, keyed } from './hash';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const CODE_TTL_MS = 10 * MINUTE;
const MAX_ATTEMPTS = 3;
const KEEP_MS = 2 * DAY;

const c = s.authCodes;
const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

/** El mismo código da un hash distinto con otro email u otro dispositivo. */
function hashCode(email: string, deviceId: string, code: string): string {
  return keyed('code', JSON.stringify([email, deviceId, code]));
}

async function latestCode(db: Db, email: string, deviceHash: string) {
  const [row] = await db.select().from(c)
    .where(and(eq(c.email, email), eq(c.deviceHash, deviceHash)))
    .orderBy(desc(c.createdAt)).limit(1);
  return row;
}

export async function issueCode(
  db: Db, email: string, client: Client, now = new Date(),
): Promise<{ ok: true; code: string; codeId: string } | { ok: false; retryAt: Date }> {
  const to = normalizeEmail(email);
  const deviceHash = keyed('device', client.deviceId);
  const ipHash = keyed('ip', client.ip);
  return db.transaction(async (tx) => {
    // Un solo turno para todos los envíos: los cupos cruzan email, dispositivo e IP.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('auth_codes'))`);
    const knownDevice = await isKnownDevice(tx, to, client.deviceId);
    const allowed = canSendCode({
      lastSentAt: (await latestCode(tx, to, deviceHash))?.createdAt ?? null,
      deviceLastHour: await tx.$count(c, and(eq(c.deviceHash, deviceHash), gt(c.createdAt, before(now, HOUR)))),
      ipLastHour: await tx.$count(c, and(eq(c.ipHash, ipHash), gt(c.createdAt, before(now, HOUR)))),
      unknownLastDay: await tx.$count(c, and(eq(c.email, to), eq(c.knownDevice, false), gt(c.createdAt, before(now, DAY)))),
    }, knownDevice, now);
    if (!allowed.ok) return allowed;
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const [row] = await tx.insert(c).values({
      email: to,
      deviceHash,
      ipHash,
      knownDevice,
      codeHash: hashCode(to, client.deviceId, code),
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      createdAt: now,
    }).returning({ id: c.id });
    return { ok: true, code, codeId: row.id };
  });
}

/** Si el correo no sale, el envío no gasta cupo y el código anterior vuelve a valer. */
export async function discardCode(db: Db, codeId: string): Promise<void> {
  await db.delete(c).where(eq(c.id, codeId));
}

export async function checkCode(
  db: Db, email: string, code: string, deviceId: string, now = new Date(),
): Promise<{ status: 'ok' } | { status: 'wrong'; left: number } | { status: 'dead' }> {
  const to = normalizeEmail(email);
  const row = await latestCode(db, to, keyed('device', deviceId)); // solo el último: pedir otro anula el anterior
  if (!row) return { status: 'dead' };
  const matches = timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(hashCode(to, deviceId, code)));
  // El uso o el intento se reclama en el propio UPDATE: dos peticiones a la vez no cuentan como una.
  const [claimed] = await db.update(c)
    .set(matches ? { usedAt: now } : { attempts: sql`${c.attempts} + 1` })
    .where(and(eq(c.id, row.id), isNull(c.usedAt), lt(c.attempts, MAX_ATTEMPTS), gt(c.expiresAt, now)))
    .returning({ attempts: c.attempts });
  if (!claimed) return { status: 'dead' };
  if (matches) return { status: 'ok' };
  const left = MAX_ATTEMPTS - claimed.attempts;
  return left > 0 ? { status: 'wrong', left } : { status: 'dead' };
}

export async function pruneAuthRows(db: Db, now: Date): Promise<void> {
  const limit = before(now, KEEP_MS);
  await db.delete(c).where(lt(c.createdAt, limit));
  await db.delete(s.authFailures).where(lt(s.authFailures.createdAt, limit));
}
