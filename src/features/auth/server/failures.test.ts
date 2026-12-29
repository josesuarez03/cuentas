import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { rememberDevice } from './devices';
import { claimLoginAttempt, clearFailures, isLocked, recordFailure } from './failures';

const NOW = new Date('2026-12-28T10:00:00Z');
const MINUTE = 60_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const EMAIL = 'ana@e2e.test';
const client = (deviceId: string) => ({ deviceId, ip: '203.0.113.7' });
const KNOWN = client('movil-de-ana');
const X = client('desconocido-x');
const Y = client('desconocido-y');

let db: Db;
beforeEach(async () => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'secreto-de-prueba');
  db = await createTestDb();
  await db.insert(s.user).values({ id: 'ana', name: 'Ana', email: EMAIL });
  await db.insert(s.session).values({ id: 's1', token: 'sesion-ana', userId: 'ana', expiresAt: new Date('2027-01-01') });
  await rememberDevice(db, 'sesion-ana', KNOWN.deviceId);
});
afterEach(() => { vi.unstubAllEnvs(); });

async function fail(times: number, who = X, from = 0) {
  for (let i = 0; i < times; i++) await recordFailure(db, EMAIL, who, at(from + i * MINUTE));
}

describe('bloqueo por fallos', () => {
  it('5 fallos entre dispositivos no conocidos bloquean a todos ellos, no al conocido', async () => {
    await fail(3, X);
    await fail(1, Y, 3 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(4 * MINUTE))).toBe(false);
    await fail(1, Y, 4 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(4 * MINUTE))).toBe(true);
    expect(await isLocked(db, ' Ana@E2E.test ', client('otro-mas'), at(4 * MINUTE))).toBe(true);
    expect(await isLocked(db, EMAIL, KNOWN, at(4 * MINUTE))).toBe(false);
    expect(await isLocked(db, 'luis@e2e.test', X, at(4 * MINUTE))).toBe(false);
  });
  it('se desbloquea a los 15 minutos del quinto y empieza la cuenta de cero', async () => {
    await fail(5);
    expect(await isLocked(db, EMAIL, X, at(19 * MINUTE - 1))).toBe(true);
    expect(await isLocked(db, EMAIL, X, at(19 * MINUTE))).toBe(false);
    await fail(4, X, 19 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(22 * MINUTE))).toBe(false);
    await fail(1, X, 23 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(23 * MINUTE))).toBe(true);
  });
  it('5 fallos repartidos en más de 15 minutos no bloquean', async () => {
    await fail(4);
    await fail(1, X, 16 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(16 * MINUTE))).toBe(false);
  });
  it('insistir durante el bloqueo no lo alarga', async () => {
    await fail(5);
    await fail(3, X, 10 * MINUTE);
    expect(await isLocked(db, EMAIL, X, at(19 * MINUTE))).toBe(false);
  });
  it('el conocido se bloquea con 5 fallos suyos, y solo él', async () => {
    await fail(5, KNOWN);
    expect(await isLocked(db, EMAIL, KNOWN, at(5 * MINUTE))).toBe(true);
    expect(await isLocked(db, EMAIL, X, at(5 * MINUTE))).toBe(false);
  });
  it('dos dispositivos conocidos no comparten la cuenta', async () => {
    const tablet = client('tableta-de-ana');
    await rememberDevice(db, 'sesion-ana', tablet.deviceId);
    await fail(5, KNOWN);
    expect(await isLocked(db, EMAIL, tablet, at(5 * MINUTE))).toBe(false);
  });
});

describe('clearFailures', () => {
  it('borra solo los fallos de ese dispositivo', async () => {
    await fail(4, X);
    await fail(2, KNOWN);
    await clearFailures(db, ' Ana@E2E.test ', KNOWN.deviceId);
    expect(await db.select().from(s.authFailures)).toHaveLength(4);
    expect(JSON.stringify(await db.select().from(s.authFailures))).not.toContain(X.deviceId);
  });
});

describe('claimLoginAttempt', () => {
  it('apunta el fallo por adelantado y con el bloqueo no deja pasar ni apunta', async () => {
    for (let i = 0; i < 5; i++) expect(await claimLoginAttempt(db, EMAIL, X, at(i * MINUTE))).toBe(true);
    expect(await claimLoginAttempt(db, EMAIL, X, at(5 * MINUTE))).toBe(false);
    expect(await db.select().from(s.authFailures)).toHaveLength(5);
    expect(await claimLoginAttempt(db, EMAIL, KNOWN, at(5 * MINUTE))).toBe(true);
    expect(await claimLoginAttempt(db, EMAIL, X, at(19 * MINUTE))).toBe(true);
  });
  it('20 intentos a la vez → solo pasan 5', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => claimLoginAttempt(db, EMAIL, client(`d${i}`), NOW)));
    expect(results.filter(Boolean)).toHaveLength(5);
  });
  it('el conocido espera su propio turno; los no conocidos comparten uno', async () => {
    await db.transaction(async (tx) => {
      // Los turnos se sueltan al acabar la transacción: dentro se pueden contar.
      const turns = async () => (await tx.execute(sql`select 1 from pg_locks where locktype = 'advisory'`)).rows.length;
      await claimLoginAttempt(tx, EMAIL, X, NOW);
      await claimLoginAttempt(tx, EMAIL, Y, NOW);
      expect(await turns()).toBe(1);
      await claimLoginAttempt(tx, EMAIL, KNOWN, NOW);
      expect(await turns()).toBe(2);
    });
  });
});
