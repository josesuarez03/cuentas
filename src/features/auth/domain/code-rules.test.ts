import { describe, expect, it } from 'vitest';
import { canSendCode, type CodeCounts, normalizeEmail } from './code-rules';

const NOW = new Date('2026-12-28T10:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const counts = (c: Partial<CodeCounts> = {}): CodeCounts => ({ lastSentAt: null, deviceLastHour: 0, ipLastHour: 0, unknownLastDay: 0, ...c });

describe('normalizeEmail', () => {
  it('quita espacios y mayúsculas', () => {
    expect(normalizeEmail(' Ana@E2E.test ')).toBe('ana@e2e.test');
  });
});

describe('canSendCode', () => {
  it('sin envíos previos deja enviar', () => {
    expect(canSendCode(counts(), false, NOW)).toEqual({ ok: true });
  });
  it('reenvío: a los 59 s no, a los 60 s sí', () => {
    expect(canSendCode(counts({ lastSentAt: ago(59_000) }), true, NOW)).toEqual({ ok: false, retryAt: new Date('2026-12-28T10:00:01Z') });
    expect(canSendCode(counts({ lastSentAt: ago(60_000) }), true, NOW)).toEqual({ ok: true });
  });
  it.each([true, false])('5 por hora y dispositivo y 10 por hora e IP (conocido: %s)', (known) => {
    expect(canSendCode(counts({ deviceLastHour: 4, ipLastHour: 9 }), known, NOW).ok).toBe(true);
    const retryAt = new Date('2026-12-28T11:00:00Z');
    expect(canSendCode(counts({ deviceLastHour: 5 }), known, NOW)).toEqual({ ok: false, retryAt });
    expect(canSendCode(counts({ ipLastHour: 10 }), known, NOW)).toEqual({ ok: false, retryAt });
  });
  it('10 al día por email solo para los no conocidos', () => {
    expect(canSendCode(counts({ unknownLastDay: 9 }), false, NOW).ok).toBe(true);
    expect(canSendCode(counts({ unknownLastDay: 10 }), false, NOW)).toEqual({ ok: false, retryAt: new Date('2026-12-29T10:00:00Z') });
    expect(canSendCode(counts({ unknownLastDay: 10 }), true, NOW)).toEqual({ ok: true });
  });
  it('con varios límites a la vez manda el más largo', () => {
    expect(canSendCode(counts({ lastSentAt: ago(10_000), deviceLastHour: 5, unknownLastDay: 10 }), false, NOW))
      .toEqual({ ok: false, retryAt: new Date('2026-12-29T10:00:00Z') });
  });
});
