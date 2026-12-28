// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPendingCode, type PendingCode, readPendingCode, savePendingCode } from './pending-code';

const KEY = 'kuadrix.codigo';
const NOW = new Date('2026-12-28T10:00:00Z');
const PENDING: PendingCode = { mode: 'signup', email: 'ana@e2e.kuadrix.test', name: 'Ana Pérez', expiresAt: '2026-12-28T10:10:00.000Z' };

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('código pendiente', () => {
  it('se guarda, se lee y se borra', () => {
    savePendingCode(PENDING);
    expect(readPendingCode(NOW)).toEqual(PENDING);
    clearPendingCode();
    expect(readPendingCode(NOW)).toBeNull();
  });

  it('caducado no vale y se borra del dispositivo', () => {
    savePendingCode(PENDING);
    expect(readPendingCode(new Date('2026-12-28T10:09:59Z'))).toEqual(PENDING);
    expect(readPendingCode(new Date('2026-12-28T10:10:00Z'))).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('solo guarda sus campos, aunque le lleguen la contraseña o el código', () => {
    savePendingCode({ ...PENDING, password: 'secreta-larga', code: '481902' } as PendingCode);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(PENDING);
  });

  it.each([
    'basura', '', 'null', '7', '[]', '{}',
    JSON.stringify({ ...PENDING, mode: 'otro' }),
    JSON.stringify({ ...PENDING, email: 5 }),
    JSON.stringify({ ...PENDING, expiresAt: 'mañana' }),
    JSON.stringify({ ...PENDING, name: undefined }), // sin nombre no se puede crear la cuenta
  ])('ignora lo ilegible: %s', (stored) => {
    localStorage.setItem(KEY, stored);
    expect(readPendingCode(NOW)).toBeNull();
  });

  it('con el almacenamiento bloqueado no se rompe', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('bloqueado'); });
    }
    expect(() => savePendingCode(PENDING)).not.toThrow();
    expect(readPendingCode(NOW)).toBeNull();
    expect(() => clearPendingCode()).not.toThrow();
  });
});
