import { generateKeyPairSync, sign } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import type { EmailMessage } from '@/features/notifications/domain/messages';

const h = vi.hoisted(() => {
  // Antes de importar auth.ts, que los lee al cargarse.
  process.env.BETTER_AUTH_SECRET = 'kX9v2LqR7tYw4ZbN8mJc3HfD6sGp1VaE';
  process.env.BETTER_AUTH_URL = 'http://localhost:3000';
  process.env.GOOGLE_CLIENT_ID = 'id';
  process.env.GOOGLE_CLIENT_SECRET = 'secreto';
  return {
    device: 'movil-a',
    ip: '203.0.113.7',
    setCookie: vi.fn(),
    sendEmail: vi.fn<(to: string, msg: EmailMessage) => Promise<boolean>>(),
  };
});
vi.mock('@/db', async () => ({ db: await (await import('@/test/db')).createTestDb() }));
vi.mock('@/features/notifications/server/email', () => ({ sendEmail: h.sendEmail }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-vercel-forwarded-for': h.ip, 'x-forwarded-for': h.ip, 'user-agent': 'prueba' }),
  cookies: async () => {
    const value = h.device; // el de la llamada, para poder lanzar dos dispositivos a la vez
    return { get: () => ({ value }), set: h.setCookie };
  },
}));

const { db } = await import('@/db');
const { auth } = await import('../auth');
const { completeCodeAction, loginAction, requestCodeAction } = await import('./actions');
const { isKnownDevice } = await import('./devices');
const { setPasswordFor } = await import('./password');

const EMAIL = 'ana@e2e.test';
const PASSWORD = 'una clave larga';
const OTHER = 'otra clave larga';
const NOW = new Date('2026-12-28T10:00:00Z');
const MINUTE = 60_000;
const NO_ACCESS = { ok: false, error: 'Este email no tiene acceso.' };
const NO_ACCOUNT = { ok: false, error: 'Todavía no hay ninguna cuenta con este email.', reason: 'no_account' };
const BAD_LOGIN = { ok: false, error: 'El email o la contraseña no son correctos.' };
const LOCKED = { ok: false, error: 'Demasiados intentos. Prueba en 15 minutos o cambia la contraseña.' };
const BAD_PASSWORD = { ok: false, error: 'La contraseña debe tener entre 10 y 128 caracteres.' };
const SEND_FAILED = { ok: false, error: 'No hemos podido enviar el código. Inténtalo de nuevo.' };
const CHANGED = { ok: false, error: 'La contraseña se ha cambiado a la vez desde otro dispositivo. Entra con la última que pusiste.', reason: 'password_saved' };
const BAD_CODE = { ok: false, error: 'Escribe las 6 cifras del código.' };
const DEAD = { ok: false, error: 'Este código ya no vale. Pide otro.' };

const output = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
const logged = () => output.flatMap((o) => o.mock.calls.flat()).map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === 'string' ? x : JSON.stringify(x))).join('\n');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubEnv('ALLOWED_EMAILS', `${EMAIL},luis@e2e.test`);
  for (const o of output) o.mockReset().mockImplementation(() => {});
  h.device = 'movil-a';
  h.setCookie.mockReset();
  h.sendEmail.mockReset().mockResolvedValue(true);
  await db.delete(s.user);
  await db.delete(s.authCodes);
  await db.delete(s.authFailures);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
afterAll(() => { for (const o of output) o.mockRestore(); });

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');
const credentials = () => db.select().from(s.account).where(eq(s.account.providerId, 'credential'));

async function askCode(mode: 'signup' | 'reset' = 'signup', email = EMAIL): Promise<string> {
  const r = await requestCodeAction({ mode, email });
  if (!r.ok) throw new Error(r.error);
  return h.sendEmail.mock.lastCall![1].subject.slice(-6);
}
async function signup(password = PASSWORD) {
  const code = await askCode();
  expect(await completeCodeAction({ mode: 'signup', email: EMAIL, name: 'Ana Pérez', code, password })).toEqual({ ok: true });
}
async function googleUser() {
  await db.insert(s.user).values({ id: 'ana', name: 'Ana G', email: EMAIL });
  await db.insert(s.account).values({ id: 'g1', accountId: 'google-1', providerId: 'google', userId: 'ana' });
  await db.insert(s.bankAccounts).values({ userId: 'ana', name: 'Nómina', bank: 'Banco', type: 'checking' });
}
/** Cambia la contraseña justo después de que Better Auth compruebe la antigua y antes de que cree la sesión. */
async function changeDuringNextSignIn(password: string) {
  const hasher = (await auth.$context).password;
  const verify = hasher.verify;
  vi.spyOn(hasher, 'verify').mockImplementationOnce(async (data) => {
    const ok = await verify(data);
    await setPasswordFor(db, { email: EMAIL, password });
    return ok;
  });
}
const sessionCookieCleared = () => h.setCookie.mock.calls.some(
  ([name, value, options]) => name === 'better-auth.session_token' && value === '' && options.maxAge === 0,
);
/** Deja sin servicio una tabla para provocar un error real de base de datos. */
async function without(table: string, run: () => Promise<void>) {
  await db.execute(`alter table "${table}" rename to "${table}_fuera"`);
  try { await run(); } finally { await db.execute(`alter table "${table}_fuera" rename to "${table}"`); }
}

describe('crear cuenta', () => {
  it('no crea nada hasta que el código es correcto', async () => {
    const asked = await requestCodeAction({ mode: 'signup', email: ' Ana@E2E.test ' });
    expect(asked).toEqual({ ok: true, expiresAt: new Date(NOW.getTime() + 10 * MINUTE).toISOString() });
    expect(h.sendEmail).toHaveBeenCalledTimes(1);
    expect(h.sendEmail.mock.calls[0][0]).toBe(EMAIL);
    expect(await db.select().from(s.user)).toEqual([]);
    const code = h.sendEmail.mock.calls[0][1].subject.slice(-6);

    const input = { mode: 'signup' as const, email: ' Ana@E2E.test ', name: ' Ana Pérez ', password: PASSWORD };
    expect(await completeCodeAction({ ...input, code: wrongFor(code) })).toEqual({ ok: false, error: 'El código no es correcto. Te quedan 2 intentos.' });
    expect(await db.select().from(s.user)).toEqual([]);

    expect(await completeCodeAction({ ...input, code })).toEqual({ ok: true });
    const users = await db.select().from(s.user);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ name: 'Ana Pérez', email: EMAIL, emailVerified: true });
    const accounts = await db.select().from(s.account);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ providerId: 'credential', userId: users[0].id, accountId: users[0].id });
    expect(accounts[0].password).toBeTruthy();
    expect(accounts[0].password).not.toContain(PASSWORD);
  });

  it('deja la sesión abierta, el dispositivo recordado y no guarda la IP en claro', async () => {
    await signup();
    const sessions = await db.select().from(s.session);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].userAgent).toBe('prueba');
    expect(JSON.stringify(sessions)).not.toContain(h.ip);
    expect(await db.select().from(s.authDevices)).toHaveLength(1);
  });

  it('avisa del último intento en singular y después anula el código', async () => {
    const code = await askCode();
    const bad = { mode: 'signup' as const, email: EMAIL, name: 'Ana', code: wrongFor(code), password: PASSWORD };
    await completeCodeAction(bad);
    expect(await completeCodeAction(bad)).toEqual({ ok: false, error: 'El código no es correcto. Te queda 1 intento.' });
    expect(await completeCodeAction(bad)).toEqual(DEAD);
    expect(await completeCodeAction({ ...bad, code })).toEqual(DEAD);
    expect(await db.select().from(s.user)).toEqual([]);
  });

  it('con cuenta de Google conserva los datos, añade la contraseña y cambia el nombre', async () => {
    await googleUser();
    await signup();
    expect(await db.select().from(s.user)).toMatchObject([{ id: 'ana', name: 'Ana Pérez', emailVerified: true }]);
    expect(await db.select().from(s.bankAccounts)).toMatchObject([{ userId: 'ana', name: 'Nómina' }]);
    expect((await db.select().from(s.account)).map((a) => [a.providerId, a.accountId]).sort()).toEqual([['credential', 'ana'], ['google', 'google-1']]);
  });

  it('exige nombre, sin gastar intentos del código', async () => {
    const code = await askCode();
    const input = { mode: 'signup' as const, email: EMAIL, code, password: PASSWORD };
    for (const name of [undefined, '   ', 'a'.repeat(81)]) {
      expect(await completeCodeAction({ ...input, name })).toEqual({ ok: false, error: 'Escribe tu nombre y apellido.' });
    }
    expect(await db.select().from(s.authCodes)).toMatchObject([{ attempts: 0, usedAt: null }]);
  });

  it('una contraseña de 9 o 129 caracteres no gasta intentos; de 10 y 128, vale', async () => {
    for (const [i, good] of ['a'.repeat(10), 'a'.repeat(128)].entries()) {
      if (i) wait(2 * MINUTE);
      const code = await askCode();
      const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana', code };
      expect(await completeCodeAction({ ...input, password: 'a'.repeat(9) })).toEqual(BAD_PASSWORD);
      expect(await completeCodeAction({ ...input, password: 'a'.repeat(129) })).toEqual(BAD_PASSWORD);
      expect(await db.select().from(s.authCodes).where(eq(s.authCodes.attempts, 0))).toHaveLength(i + 1);
      expect(await completeCodeAction({ ...input, password: good })).toEqual({ ok: true });
    }
  });

  it('dos confirmaciones iguales a la vez → un usuario y una credencial', async () => {
    const code = await askCode();
    const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana', code, password: PASSWORD };
    const results = await Promise.all([completeCodeAction(input), completeCodeAction(input)]);
    expect(results).toContainEqual({ ok: true });
    expect(results).toContainEqual(DEAD);
    expect(await db.select().from(s.user)).toHaveLength(1);
    expect(await credentials()).toHaveLength(1);
  });

  it('dos dispositivos a la vez, cada uno con su código → un usuario, una credencial y una sesión', async () => {
    const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana' };
    const codeA = await askCode();
    h.device = 'movil-b';
    const codeB = await askCode();
    h.device = 'movil-a';
    const a = completeCodeAction({ ...input, code: codeA, password: PASSWORD });
    h.device = 'movil-b';
    const b = completeCodeAction({ ...input, code: codeB, password: OTHER });
    const results = await Promise.all([a, b]);
    expect(results).toContainEqual({ ok: true });
    for (const result of results) expect([{ ok: true }, CHANGED]).toContainEqual(result);
    expect((await db.select().from(s.authCodes)).filter((c) => c.usedAt)).toHaveLength(2);
    expect(await db.select().from(s.user)).toHaveLength(1);
    expect(await credentials()).toHaveLength(1);
    expect(await db.select().from(s.session)).toHaveLength(1);
  });

  it('si otro dispositivo cambia la contraseña mientras entra, lo dice y no deja sesión', async () => {
    const code = await askCode();
    await changeDuringNextSignIn(OTHER);
    expect(await completeCodeAction({ mode: 'signup', email: EMAIL, name: 'Ana', code, password: PASSWORD })).toEqual(CHANGED);
    expect(await db.select().from(s.session)).toEqual([]);
    expect(await db.select().from(s.authDevices)).toEqual([]);
    expect(sessionCookieCleared()).toBe(true);
  });

  it('si la guarda pero no puede entrar, dice que la contraseña ya vale', async () => {
    const code = await askCode();
    vi.spyOn((await auth.$context).password, 'verify').mockRejectedValueOnce(new Error('sin servicio'));
    expect(await completeCodeAction({ mode: 'signup', email: EMAIL, name: 'Ana', code, password: PASSWORD })).toEqual({
      ok: false, error: 'La contraseña está guardada, pero no hemos podido entrar. Entra con ella.', reason: 'password_saved',
    });
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual({ ok: true });
  });

  it('un código que no son 6 cifras no gasta intentos; los espacios no cuentan', async () => {
    const code = await askCode();
    const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana', password: PASSWORD };
    for (const bad of ['', '   ', code.slice(1), `${code}0`, 'abcdef', '１２３４５６']) {
      expect(await completeCodeAction({ ...input, code: bad }), bad).toEqual(BAD_CODE);
    }
    expect(await db.select().from(s.authCodes)).toMatchObject([{ attempts: 0, usedAt: null }]);
    expect(await completeCodeAction({ ...input, code: ` ${code.slice(0, 3)}\u00a0${code.slice(3)}\n` })).toEqual({ ok: true });
  });

  it('si la escritura falla, el código sigue valiendo', async () => {
    const code = await askCode();
    const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana', code, password: PASSWORD };
    await without('account', async () => {
      const r = await completeCodeAction(input);
      expect(r).toMatchObject({ ok: false });
      expect(r).not.toEqual(DEAD);
    });
    expect(await db.select().from(s.user)).toEqual([]);
    expect(await completeCodeAction(input)).toEqual({ ok: true });
  });
});

describe('entrar después con Google', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Un token como los de Google, firmado con una clave propia que se sirve en lugar de la suya: no sale a la red. */
  function googleIdToken(claims: object): string {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'prueba', alg: 'RS256', use: 'sig' };
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe('https://www.googleapis.com/oauth2/v3/certs');
      return Response.json({ keys: [jwk] });
    }));
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const iat = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: 'RS256', kid: 'prueba' })}.${part({ iss: 'https://accounts.google.com', aud: 'id', iat, exp: iat + 3600, ...claims })}`;
    return `${body}.${sign('sha256', Buffer.from(body), privateKey).toString('base64url')}`;
  }

  it('con el mismo email enlaza con la misma cuenta y conserva el nombre y la contraseña', async () => {
    await signup();
    const [before] = await db.select().from(s.user);
    const token = googleIdToken({ sub: 'google-1', email: EMAIL, email_verified: true, name: 'Ana de Google' });

    const response = await auth.handler(new Request('http://localhost:3000/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ provider: 'google', idToken: { token } }),
    }));

    expect(response.status).toBe(200);
    expect((await response.json()).user.id).toBe(before.id);
    expect(await db.select().from(s.user)).toMatchObject([{ id: before.id, name: 'Ana Pérez', email: EMAIL, emailVerified: true }]);
    const accounts = await db.select().from(s.account);
    expect(accounts.map((a) => [a.providerId, a.accountId, a.userId]).sort()).toEqual([
      ['credential', before.id, before.id], ['google', 'google-1', before.id],
    ]);
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual({ ok: true });
  });
});

describe('cambiar la contraseña', () => {
  it('la sustituye sin duplicarla, cierra las sesiones anteriores y no toca el nombre', async () => {
    await signup();
    const [old] = await db.select().from(s.session);
    wait(2 * MINUTE);
    const code = await askCode('reset');
    expect(await completeCodeAction({ mode: 'reset', email: EMAIL, name: 'Otro Nombre', code, password: OTHER })).toEqual({ ok: true });
    expect(await credentials()).toHaveLength(1);
    expect((await db.select().from(s.user))[0].name).toBe('Ana Pérez');
    const sessions = await db.select().from(s.session);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).not.toBe(old.id);
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual(BAD_LOGIN);
    expect(await loginAction({ email: EMAIL, password: OTHER })).toEqual({ ok: true });
  });

  it('olvida los dispositivos conocidos de esa cuenta, menos el que la cambia', async () => {
    await setPasswordFor(db, { email: 'luis@e2e.test', name: 'Luis', password: PASSWORD });
    h.device = 'movil-luis';
    await loginAction({ email: 'luis@e2e.test', password: PASSWORD });
    h.device = 'movil-b';
    await signup();
    h.device = 'movil-a';
    await loginAction({ email: EMAIL, password: PASSWORD });
    expect(await isKnownDevice(db, EMAIL, 'movil-b')).toBe(true);
    wait(2 * MINUTE);
    const code = await askCode('reset');
    expect(await completeCodeAction({ mode: 'reset', email: EMAIL, code, password: OTHER })).toEqual({ ok: true });
    expect(await isKnownDevice(db, EMAIL, 'movil-b')).toBe(false);
    expect(await isKnownDevice(db, EMAIL, 'movil-a')).toBe(true);
    expect(await isKnownDevice(db, 'luis@e2e.test', 'movil-luis')).toBe(true);
  });

  it('sin cuenta no envía correo ni la crea, tampoco con un código válido de registro', async () => {
    expect(await requestCodeAction({ mode: 'reset', email: EMAIL })).toEqual(NO_ACCOUNT);
    expect(h.sendEmail).not.toHaveBeenCalled();
    expect(await db.select().from(s.authCodes)).toEqual([]);
    const code = await askCode('signup');
    expect(await completeCodeAction({ mode: 'reset', email: EMAIL, name: 'Ana', code, password: PASSWORD })).toEqual(NO_ACCOUNT);
    expect(await db.select().from(s.user)).toEqual([]);
    expect(await db.select().from(s.authCodes)).toMatchObject([{ attempts: 0, usedAt: null }]);
  });

  it('quita el bloqueo del dispositivo que la cambia', async () => {
    await signup();
    h.device = 'movil-b';
    for (let i = 0; i < 5; i++) await loginAction({ email: EMAIL, password: 'no es esta clave' });
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual(LOCKED);
    const code = await askCode('reset');
    expect(await completeCodeAction({ mode: 'reset', email: EMAIL, code, password: OTHER })).toEqual({ ok: true });
    expect(await db.select().from(s.authFailures)).toEqual([]);
    expect(await loginAction({ email: EMAIL, password: OTHER })).toEqual({ ok: true });
  });
});

describe('setPasswordFor', () => {
  it('dos a la vez → un usuario y una credencial', async () => {
    const [a, b] = await Promise.all([
      setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD }),
      setPasswordFor(db, { email: EMAIL, name: 'Ana', password: OTHER }),
    ]);
    expect(a.userId).toBe(b.userId);
    expect(await db.select().from(s.user)).toHaveLength(1);
    expect(await credentials()).toHaveLength(1);
  });
  it('sin nombre no crea la cuenta', async () => {
    await expect(setPasswordFor(db, { email: EMAIL, password: PASSWORD })).rejects.toThrow();
    expect(await db.select().from(s.user)).toEqual([]);
  });
});

describe('emails sin acceso', () => {
  it('las tres acciones lo rechazan sin correo ni filas', async () => {
    const email = 'intruso@e2e.test';
    expect(await requestCodeAction({ mode: 'signup', email })).toEqual(NO_ACCESS);
    expect(await requestCodeAction({ mode: 'reset', email })).toEqual(NO_ACCESS);
    expect(await completeCodeAction({ mode: 'signup', email, name: 'X', code: '123456', password: PASSWORD })).toEqual(NO_ACCESS);
    expect(await loginAction({ email, password: PASSWORD })).toEqual(NO_ACCESS);
    expect(h.sendEmail).not.toHaveBeenCalled();
    for (const t of [s.user, s.authCodes, s.authFailures, s.session]) expect(await db.select().from(t)).toEqual([]);
  });
  it('retirado de la lista entre pedir y confirmar: no cambia nada', async () => {
    const code = await askCode();
    vi.stubEnv('ALLOWED_EMAILS', 'luis@e2e.test');
    expect(await completeCodeAction({ mode: 'signup', email: EMAIL, name: 'Ana', code, password: PASSWORD })).toEqual(NO_ACCESS);
    expect(await db.select().from(s.user)).toEqual([]);
    expect(await db.select().from(s.authCodes)).toMatchObject([{ attempts: 0, usedAt: null }]);
  });
});

describe('límites al pedir el código', () => {
  it('si el correo falla no gasta cupo', async () => {
    h.sendEmail.mockResolvedValueOnce(false);
    expect(await requestCodeAction({ mode: 'signup', email: EMAIL })).toEqual(SEND_FAILED);
    expect(await db.select().from(s.authCodes)).toEqual([]);
    expect(await requestCodeAction({ mode: 'signup', email: EMAIL })).toMatchObject({ ok: true });
  });
  it('antes de 60 s dice cuándo se puede reenviar', async () => {
    await askCode();
    wait(20_000);
    expect(await requestCodeAction({ mode: 'signup', email: EMAIL })).toEqual({
      ok: false, error: 'Espera un minuto antes de pedir otro código.', retryAt: new Date(NOW.getTime() + MINUTE).toISOString(),
    });
    expect(h.sendEmail).toHaveBeenCalledTimes(1);
  });
  it('con el cupo agotado no da una hora', async () => {
    for (let i = 0; i < 5; i++) { await askCode(); wait(MINUTE); }
    expect(await requestCodeAction({ mode: 'signup', email: EMAIL })).toEqual({ ok: false, error: 'Has pedido demasiados códigos. Prueba más tarde.' });
  });
});

describe('loginAction', () => {
  it('contraseña mala, sin cuenta y solo Google dan el mismo mensaje', async () => {
    expect(await loginAction({ email: 'luis@e2e.test', password: PASSWORD })).toEqual(BAD_LOGIN);
    await googleUser();
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual(BAD_LOGIN);
    await setPasswordFor(db, { email: EMAIL, password: PASSWORD });
    expect(await loginAction({ email: EMAIL, password: OTHER })).toEqual(BAD_LOGIN);
    expect(await loginAction({ email: EMAIL, password: 'a'.repeat(129) })).toEqual(BAD_LOGIN);
    expect(await db.select().from(s.session)).toEqual([]);
  });
  it('tras 5 fallos bloquea incluso con la contraseña correcta', async () => {
    await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
    for (let i = 0; i < 5; i++) expect(await loginAction({ email: EMAIL, password: OTHER })).toEqual(BAD_LOGIN);
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual(LOCKED);
    expect(await db.select().from(s.session)).toEqual([]);
    wait(15 * MINUTE);
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual({ ok: true });
  });
  it('un acierto recuerda el dispositivo y borra sus fallos, no los de otros', async () => {
    await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
    h.device = 'movil-b';
    await loginAction({ email: EMAIL, password: OTHER });
    h.device = 'movil-a';
    await loginAction({ email: EMAIL, password: OTHER });
    expect(await loginAction({ email: ' Ana@E2E.test ', password: PASSWORD })).toEqual({ ok: true });
    expect(await db.select().from(s.authFailures)).toHaveLength(1);
    expect(await db.select().from(s.authDevices)).toHaveLength(1);
    expect(await db.select().from(s.session)).toHaveLength(1);
  });
  it('un inicio con la contraseña antigua no sobrevive al cambio', async () => {
    await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
    await changeDuringNextSignIn(OTHER);
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual(BAD_LOGIN);
    expect(await db.select().from(s.session)).toEqual([]);
    expect(await db.select().from(s.authDevices)).toEqual([]);
    expect(await db.select().from(s.authFailures)).toHaveLength(1);
    expect(sessionCookieCleared()).toBe(true);
  });
  it('un inicio normal no borra la cookie de sesión', async () => {
    await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
    expect(await loginAction({ email: EMAIL, password: PASSWORD })).toEqual({ ok: true });
    expect(sessionCookieCleared()).toBe(false);
  });
  it('un error de base de datos no se presenta como contraseña incorrecta', async () => {
    await setPasswordFor(db, { email: EMAIL, name: 'Ana', password: PASSWORD });
    for (const table of ['user', 'account', 'session', 'auth_failures']) {
      await without(table, async () => {
        expect(await loginAction({ email: EMAIL, password: PASSWORD }), table).toEqual({ ok: false, error: 'No hemos podido entrar. Inténtalo de nuevo.' });
      });
    }
  });
});

it('datos con otra forma se rechazan sin lanzar ni tocar nada', async () => {
  for (const bad of [undefined, null, 'x', {}, { mode: 'admin', email: EMAIL }, { mode: 'signup', email: { a: 1 } }, { email: EMAIL, password: ['x'] }]) {
    for (const action of [requestCodeAction, completeCodeAction, loginAction]) {
      expect(await action(bad as never)).toMatchObject({ ok: false });
    }
  }
  for (const t of [s.authCodes, s.authFailures, s.user]) expect(await db.select().from(t)).toEqual([]);
});

it('los registros no llevan email, IP, contraseñas ni códigos, tampoco si falla la base de datos', async () => {
  const code = await askCode();
  const input = { mode: 'signup' as const, email: EMAIL, name: 'Ana', code, password: PASSWORD };
  for (const table of ['auth_codes', 'user', 'account', 'session', 'auth_devices']) {
    await without(table, async () => {
      await requestCodeAction({ mode: 'reset', email: EMAIL });
      await completeCodeAction(input);
      await loginAction({ email: EMAIL, password: PASSWORD });
    });
  }
  await loginAction({ email: EMAIL, password: OTHER });
  const text = logged();
  expect(text).toContain('42P01'); // el código de Postgres sí se registra
  for (const secret of [EMAIL, h.ip, h.device, PASSWORD, OTHER, code]) expect(text).not.toContain(secret);
});

describe('rutas HTTP de Better Auth', () => {
  const post = (path: string) => auth.handler(new Request(`http://localhost:3000/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: 'Ana', newPassword: PASSWORD, currentPassword: PASSWORD, token: 'x', provider: 'google' }),
  }));
  it.each(['/sign-in/email', '/sign-up/email', '/request-password-reset', '/reset-password', '/change-password', '/verify-password', '/set-password', '/delete-user'])(
    'POST %s → 404', async (path) => {
      for (const p of [path, `${path}/`, `/${path}`, path.replace(/\/(?=[^/]*$)/, '%2F')]) expect((await post(p)).status, p).toBe(404);
    },
  );
  it('Google sigue abierto', async () => {
    expect((await post('/sign-in/social')).status).toBe(200);
  });
});
