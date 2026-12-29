import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const req = vi.hoisted(() => ({ headers: new Headers(), jar: new Map<string, string>(), set: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => req.headers,
  cookies: async () => ({
    get: (name: string) => (req.jar.has(name) ? { name, value: req.jar.get(name) } : undefined),
    set: req.set,
  }),
}));
const { getClient } = await import('./client-context');

beforeEach(() => {
  req.headers = new Headers();
  req.jar.clear();
  req.set.mockReset();
  req.set.mockImplementation((name: string, value: string) => { req.jar.set(name, value); });
});
afterEach(() => { vi.unstubAllEnvs(); });

it('crea el identificador del dispositivo una vez y luego lo reutiliza', async () => {
  const first = await getClient();
  expect(Buffer.from(first.deviceId, 'base64url')).toHaveLength(32);
  expect(req.set).toHaveBeenCalledWith('kuadrix_device', first.deviceId, {
    httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 400 * 86400,
  });
  expect((await getClient()).deviceId).toBe(first.deviceId);
  expect(req.set).toHaveBeenCalledTimes(1);
});

it('en producción la cookie es segura', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  await getClient();
  expect(req.set.mock.calls[0][2]).toMatchObject({ secure: true });
});

it('la IP sale solo de la cabecera de Vercel', async () => {
  req.headers = new Headers({ 'x-vercel-forwarded-for': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' });
  expect((await getClient()).ip).toBe('203.0.113.7');
});

it('sin esa cabecera usa un valor fijo, aunque el cliente mande otras', async () => {
  req.headers = new Headers({ 'x-forwarded-for': '198.51.100.1', 'x-real-ip': '198.51.100.2' });
  expect((await getClient()).ip).toBe('local');
});
