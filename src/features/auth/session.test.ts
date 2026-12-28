import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';

const h = vi.hoisted(() => {
  // Antes de importar auth.ts, que los lee al cargarse.
  process.env.BETTER_AUTH_SECRET = 'kX9v2LqR7tYw4ZbN8mJc3HfD6sGp1VaE';
  process.env.BETTER_AUTH_URL = 'http://localhost:3000';
  process.env.GOOGLE_CLIENT_ID = 'id';
  process.env.GOOGLE_CLIENT_SECRET = 'secreto';
  const jar = new Map<string, string>();
  const setCookie = vi.fn<(name: string, value: string, options: { maxAge?: number }) => void>();
  const serialize = () => [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  /** La cabecera tal como llegó, cuando una acción ya ha cambiado las cookies. */
  const sent: { cookie?: string } = {};
  const nextHeaders = () => ({
    headers: async () => new Headers({ cookie: sent.cookie ?? serialize() }),
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined), set: setCookie, toString: serialize,
    }),
  });
  return { jar, sent, serialize, setCookie, nextHeaders };
});
vi.mock('server-only', () => ({}));
vi.mock('@/db', async () => ({ db: await (await import('@/test/db')).createTestDb() }));
vi.mock('next/headers', h.nextHeaders);
vi.mock('next/headers.js', h.nextHeaders); // el que usa `nextCookies` de Better Auth

const { db } = await import('@/db');
const { auth } = await import('./auth');
const { getSessionState } = await import('./session');
const { refreshSessionAction } = await import('./server/actions');
const { setPasswordFor } = await import('./server/password');

const EMAIL = 'ana@e2e.test';
const PASSWORD = 'una clave larga';
const NOW = new Date('2026-12-28T10:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SESSION = 'better-auth.session_token';
const DEVICE = 'kuadrix_device';

const errors = vi.spyOn(console, 'error');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubEnv('ALLOWED_EMAILS', EMAIL);
  errors.mockReset().mockImplementation(() => {});
  h.jar.clear();
  h.sent.cookie = undefined;
  h.setCookie.mockReset();
  await db.delete(s.user);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
const row = async () => (await db.select().from(s.session))[0];
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const written = (name: string) => h.setCookie.mock.calls.filter(([n]) => n === name);

/** Entra de verdad y deja en el navegador solo la cookie de sesión, como quien entra con Google. */
async function signIn(): Promise<void> {
  await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
  const { headers } = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD }, returnHeaders: true });
  const value = /better-auth\.session_token=([^;]+)/.exec(headers.get('set-cookie')!)![1];
  h.jar.set(SESSION, decodeURIComponent(value));
  h.setCookie.mockReset();
}

describe('refreshSessionAction', () => {
  it('antes de un día no cambia la sesión ni reescribe la cookie', async () => {
    await signIn();
    const before = await row();
    wait(DAY - HOUR);
    await refreshSessionAction();
    expect(await row()).toEqual(before);
    expect(written(SESSION)).toEqual([]);
  });

  it('pasado un día la alarga a 60 y escribe la cookie con la misma duración', async () => {
    await signIn();
    wait(DAY + HOUR);
    await refreshSessionAction();
    expect((await row()).expiresAt).toEqual(daysFromNow(60));
    expect(written(SESSION)).toEqual([[SESSION, h.jar.get(SESSION), expect.objectContaining({ maxAge: 5_184_000, httpOnly: true })]]);
  });

  it('una sesión de 7 días pasa a 60', async () => {
    await signIn();
    await db.update(s.session).set({ expiresAt: daysFromNow(7) });
    await refreshSessionAction();
    expect((await row()).expiresAt).toEqual(daysFromNow(60));
    expect(written(SESSION)).toHaveLength(1);
  });

  it('recuerda el dispositivo, una sola vez', async () => {
    await signIn();
    await refreshSessionAction();
    const [[, deviceId]] = written(DEVICE);
    h.jar.set(DEVICE, deviceId);
    await refreshSessionAction();
    expect(written(DEVICE)).toHaveLength(1);
    expect(await db.select().from(s.authDevices)).toHaveLength(1);
  });

  it('sin sesión no escribe ninguna cookie ni recuerda nada', async () => {
    await refreshSessionAction();
    expect(h.setCookie).not.toHaveBeenCalled();
    expect(await db.select().from(s.authDevices)).toEqual([]);
  });

  it('con el email ya sin acceso no renueva ni recuerda', async () => {
    await signIn();
    const before = await row();
    wait(2 * DAY);
    vi.stubEnv('ALLOWED_EMAILS', 'luis@e2e.test');
    await refreshSessionAction();
    expect(await row()).toEqual(before);
    expect(h.setCookie).not.toHaveBeenCalled();
    expect(await db.select().from(s.authDevices)).toEqual([]);
  });

  it('un error no llega al cliente y se registra sin datos', async () => {
    await signIn();
    await db.execute('alter table "auth_devices" rename to "auth_devices_fuera"');
    try {
      await expect(refreshSessionAction()).resolves.toBeUndefined();
    } finally {
      await db.execute('alter table "auth_devices_fuera" rename to "auth_devices"');
    }
    const [user] = await db.select().from(s.user).where(eq(s.user.email, EMAIL));
    expect(errors.mock.calls).toEqual([['Error al renovar la sesión:', expect.any(String), '42P01']]);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(user.id);
  });
});

describe('getSessionState', () => {
  it('leer la sesión desde una pantalla no modifica la fila', async () => {
    await signIn();
    const before = await row();
    wait(2 * DAY);
    expect((await getSessionState()).user?.email).toBe(EMAIL);
    expect(await row()).toEqual(before);
    expect(h.setCookie).not.toHaveBeenCalled();
  });

  it('tras cambiar la contraseña desde dentro, la pantalla que se repinta ve la sesión nueva', async () => {
    await signIn();
    h.sent.cookie = h.serialize(); // la petición sigue trayendo la sesión que se va a cerrar
    await signIn();
    expect((await getSessionState()).user?.email).toBe(EMAIL);
  });
});
