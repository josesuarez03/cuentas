import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keyed } from './hash';

beforeEach(() => { vi.stubEnv('BETTER_AUTH_SECRET', 'secreto-de-prueba'); });
afterEach(() => { vi.unstubAllEnvs(); });

it('es estable, no contiene el valor y cambia con el tipo y con el secreto', () => {
  const hash = keyed('ip', '203.0.113.7');
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  expect(keyed('ip', '203.0.113.7')).toBe(hash);
  expect(keyed('device', '203.0.113.7')).not.toBe(hash);
  vi.stubEnv('BETTER_AUTH_SECRET', 'otro-secreto');
  expect(keyed('ip', '203.0.113.7')).not.toBe(hash);
});

it('sin BETTER_AUTH_SECRET falla en vez de usar una clave vacía', () => {
  vi.stubEnv('BETTER_AUTH_SECRET', '');
  expect(() => keyed('code', '123456')).toThrow('BETTER_AUTH_SECRET');
});
