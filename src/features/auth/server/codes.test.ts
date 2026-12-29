import { randomInt } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { checkCode, discardCode, issueCode, pruneAuthRows } from './codes';
import { rememberDevice } from './devices';
import { recordFailure } from './failures';

// randomInt sigue siendo el real salvo donde una prueba fija el siguiente valor.
vi.mock('node:crypto', async (original) => {
  const crypto = await original<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const nextCode = (n: number) => vi.mocked(randomInt as (max: number) => number).mockReturnValueOnce(n);

const NOW = new Date('2026-12-28T10:00:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const EMAIL = 'ana@e2e.test';
const A = { deviceId: 'movil-a', ip: '203.0.113.7' };
const B = { deviceId: 'movil-b', ip: '198.51.100.9' };
const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');

let db: Db;
beforeEach(async () => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'secreto-de-prueba');
  db = await createTestDb();
});
afterEach(() => { vi.unstubAllEnvs(); });

async function issue(client = A, now = NOW, email = EMAIL) {
  const r = await issueCode(db, email, client, now);
  if (!r.ok) throw new Error(`envío no permitido hasta ${r.retryAt.toISOString()}`);
  return r;
}

describe('issueCode', () => {
  it('da 6 cifras y no guarda en claro ni el código, ni la IP, ni el dispositivo', async () => {
    const { code, codeId } = await issue();
    expect(code).toMatch(/^\d{6}$/);
    const rows = await db.select().from(s.authCodes);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: codeId, email: EMAIL, attempts: 0, usedAt: null, knownDevice: false, createdAt: NOW, expiresAt: at(10 * MINUTE) });
    const values = Object.values(rows[0]).map(String);
    for (const secret of [code, A.ip, A.deviceId]) expect(values).not.toContain(secret);
    expect(JSON.stringify(rows)).not.toContain(A.ip);
    expect(JSON.stringify(rows)).not.toContain(A.deviceId);
  });
  it('el mismo código tiene otro hash con otro dispositivo u otro email', async () => {
    for (const [client, email] of [[A, EMAIL], [B, EMAIL], [A, 'luis@e2e.test']] as const) {
      nextCode(123456);
      await issue(client, NOW, email);
    }
    expect(new Set((await db.select().from(s.authCodes)).map((r) => r.codeHash)).size).toBe(3);
  });
  it('conserva los ceros a la izquierda', async () => {
    nextCode(42);
    const { code } = await issue();
    expect(code).toBe('000042');
    expect(await checkCode(db, EMAIL, '000042', A.deviceId, NOW)).toEqual({ status: 'ok' });
  });
});

describe('checkCode', () => {
  it('correcto → ok y solo una vez', async () => {
    const { code } = await issue();
    expect(await checkCode(db, EMAIL, code, A.deviceId, at(MINUTE))).toEqual({ status: 'ok' });
    expect((await db.select().from(s.authCodes))[0].usedAt).toEqual(at(MINUTE));
    expect(await checkCode(db, EMAIL, code, A.deviceId, at(MINUTE))).toEqual({ status: 'dead' });
  });
  it('dos correctas en paralelo → una ok y una dead', async () => {
    const { code } = await issue();
    const results = await Promise.all([checkCode(db, EMAIL, code, A.deviceId, NOW), checkCode(db, EMAIL, code, A.deviceId, NOW)]);
    expect(results.map((r) => r.status).sort()).toEqual(['dead', 'ok']);
  });
  it('tres fallos lo anulan, también para el código correcto', async () => {
    const { code } = await issue();
    const bad = wrongFor(code);
    expect(await checkCode(db, EMAIL, bad, A.deviceId, NOW)).toEqual({ status: 'wrong', left: 2 });
    expect(await checkCode(db, EMAIL, bad, A.deviceId, NOW)).toEqual({ status: 'wrong', left: 1 });
    expect(await checkCode(db, EMAIL, bad, A.deviceId, NOW)).toEqual({ status: 'dead' });
    expect(await checkCode(db, EMAIL, code, A.deviceId, NOW)).toEqual({ status: 'dead' });
  });
  it('caduca a los 10 minutos', async () => {
    const { code } = await issue();
    expect(await checkCode(db, EMAIL, code, A.deviceId, at(10 * MINUTE + SECOND))).toEqual({ status: 'dead' });
    expect(await checkCode(db, EMAIL, code, A.deviceId, at(10 * MINUTE - SECOND))).toEqual({ status: 'ok' });
  });
  it('sin ningún código pedido → dead', async () => {
    expect(await checkCode(db, EMAIL, '123456', A.deviceId, NOW)).toEqual({ status: 'dead' });
  });
  it('un código nuevo del mismo dispositivo anula el anterior', async () => {
    nextCode(111111);
    const first = await issue();
    nextCode(222222);
    const second = await issue(A, at(MINUTE));
    expect(await checkCode(db, EMAIL, first.code, A.deviceId, at(2 * MINUTE))).toEqual({ status: 'wrong', left: 2 });
    expect(await checkCode(db, EMAIL, second.code, A.deviceId, at(2 * MINUTE))).toEqual({ status: 'ok' });
  });
  it('lo que haga otro dispositivo no afecta al código de A', async () => {
    const a = await issue(A);
    expect(await checkCode(db, EMAIL, a.code, B.deviceId, NOW)).toEqual({ status: 'dead' });
    const b = await issue(B, at(SECOND));
    for (let i = 0; i < 3; i++) await checkCode(db, EMAIL, wrongFor(b.code), B.deviceId, at(MINUTE));
    expect(await checkCode(db, EMAIL, b.code, B.deviceId, at(MINUTE))).toEqual({ status: 'dead' });
    expect(await checkCode(db, EMAIL, a.code, A.deviceId, at(MINUTE))).toEqual({ status: 'ok' });
  });
  it('el email se compara sin espacios ni mayúsculas', async () => {
    const { code } = await issue(A, NOW, ' Ana@E2E.test ');
    expect(await checkCode(db, 'ana@e2e.test', code, A.deviceId, NOW)).toEqual({ status: 'ok' });
  });
});

describe('límites de envío', () => {
  it('reenvío a los 60 s, por dispositivo y email', async () => {
    await issue();
    expect(await issueCode(db, ' ANA@e2e.test', A, at(59 * SECOND))).toEqual({ ok: false, retryAt: at(MINUTE) });
    expect((await issueCode(db, 'luis@e2e.test', A, at(59 * SECOND))).ok).toBe(true);
    expect((await issueCode(db, EMAIL, B, at(59 * SECOND))).ok).toBe(true);
    expect((await issueCode(db, EMAIL, A, at(MINUTE))).ok).toBe(true);
  });
  it('dos peticiones a la vez → un solo envío', async () => {
    const results = await Promise.all([issueCode(db, EMAIL, A, NOW), issueCode(db, EMAIL, A, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.select().from(s.authCodes)).toHaveLength(1);
  });
  it('el sexto en una hora desde un dispositivo no sale, aunque cambie de email o de IP', async () => {
    for (let i = 0; i < 5; i++) await issue({ ...A, ip: `203.0.113.${i}` }, at(i * MINUTE), `u${i}@e2e.test`);
    expect((await issueCode(db, EMAIL, A, at(10 * MINUTE))).ok).toBe(false);
    expect((await issueCode(db, EMAIL, A, at(HOUR))).ok).toBe(true); // el primero ya queda fuera de la hora
  });
  it('el undécimo en una hora desde una IP no sale', async () => {
    for (let i = 0; i < 10; i++) await issue({ deviceId: `d${i}`, ip: A.ip }, at(i * SECOND), `u${i}@e2e.test`);
    expect((await issueCode(db, EMAIL, A, at(MINUTE))).ok).toBe(false);
    expect((await issueCode(db, EMAIL, { ...A, ip: B.ip }, at(MINUTE))).ok).toBe(true);
  });
  it('el undécimo del día por email no sale desde uno no conocido; el conocido sí puede', async () => {
    await db.insert(s.user).values({ id: 'ana', name: 'Ana', email: EMAIL });
    await db.insert(s.session).values({ id: 's1', token: 'sesion-ana', userId: 'ana', expiresAt: new Date('2027-01-01') });
    await rememberDevice(db, 'sesion-ana', A.deviceId);
    await issue(A, NOW); // el envío del conocido no gasta el cupo diario
    for (let i = 0; i < 10; i++) await issue({ deviceId: `d${i}`, ip: `198.51.100.${i}` }, at(i * HOUR));
    expect((await issueCode(db, EMAIL, B, at(10 * HOUR))).ok).toBe(false);
    expect((await issueCode(db, EMAIL, A, at(10 * HOUR))).ok).toBe(true);
    expect((await issueCode(db, EMAIL, B, at(DAY))).ok).toBe(true);
  });
});

describe('discardCode', () => {
  it('libera el cupo y devuelve la validez al código anterior', async () => {
    nextCode(111111);
    const first = await issue();
    nextCode(222222);
    const failed = await issue(A, at(MINUTE));
    await discardCode(db, failed.codeId);
    expect(await checkCode(db, EMAIL, first.code, A.deviceId, at(MINUTE))).toEqual({ status: 'ok' });
    expect((await issueCode(db, EMAIL, A, at(MINUTE))).ok).toBe(true);
  });
});

describe('pruneAuthRows', () => {
  it('borra códigos y fallos de hace más de 2 días y conserva lo demás', async () => {
    await db.insert(s.user).values({ id: 'ana', name: 'Ana', email: EMAIL });
    await db.insert(s.session).values({ id: 's1', token: 'sesion-ana', userId: 'ana', expiresAt: new Date('2027-01-01') });
    await rememberDevice(db, 'sesion-ana', A.deviceId);
    for (const [client, when] of [[A, at(-2 * DAY - SECOND)], [B, at(-2 * DAY + SECOND)]] as const) {
      await issue(client, when);
      await recordFailure(db, EMAIL, client, when);
    }
    await pruneAuthRows(db, NOW);
    expect((await db.select().from(s.authCodes)).map((r) => r.createdAt)).toEqual([at(-2 * DAY + SECOND)]);
    expect((await db.select().from(s.authFailures)).map((r) => r.createdAt)).toEqual([at(-2 * DAY + SECOND)]);
    expect(await db.select().from(s.authDevices)).toHaveLength(1);
  });
});
