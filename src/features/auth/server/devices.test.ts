import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { isKnownDevice, rememberDevice } from './devices';

let db: Db;
beforeEach(async () => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'secreto-de-prueba');
  db = await createTestDb();
  await db.insert(s.user).values([
    { id: 'ana', name: 'Ana', email: 'ana@e2e.test' },
    { id: 'luis', name: 'Luis', email: 'luis@e2e.test' },
  ]);
  await db.insert(s.session).values({ id: 's1', token: 'sesion-ana', userId: 'ana', expiresAt: new Date('2027-01-01') });
});
afterEach(() => { vi.unstubAllEnvs(); });

it('un dispositivo es conocido solo para la cuenta en la que ha entrado', async () => {
  expect(await isKnownDevice(db, 'ana@e2e.test', 'movil-a')).toBe(false);
  await rememberDevice(db, 'sesion-ana', 'movil-a');
  expect(await isKnownDevice(db, ' Ana@E2E.test ', 'movil-a')).toBe(true);
  expect(await isKnownDevice(db, 'ana@e2e.test', 'movil-b')).toBe(false);
  expect(await isKnownDevice(db, 'luis@e2e.test', 'movil-a')).toBe(false);
  expect(await isKnownDevice(db, 'nadie@e2e.test', 'movil-a')).toBe(false);
});

it('recordarlo dos veces no duplica y no guarda el identificador en claro', async () => {
  await rememberDevice(db, 'sesion-ana', 'movil-a');
  await rememberDevice(db, 'sesion-ana', 'movil-a');
  const rows = await db.select().from(s.authDevices);
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain('movil-a');
});

it('con una sesión ya cerrada no se recuerda', async () => {
  await db.delete(s.session);
  await rememberDevice(db, 'sesion-ana', 'movil-a');
  expect(await db.select().from(s.authDevices)).toEqual([]);
});
