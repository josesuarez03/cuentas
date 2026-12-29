// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionRefresher } from './session-refresher';

const h = vi.hoisted(() => ({ refresh: vi.fn<() => Promise<void>>() }));
vi.mock('@/features/auth/server/actions', () => ({ refreshSessionAction: h.refresh }));

const HOUR = 3_600_000;
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });
const setVisibility = (v: DocumentVisibilityState) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00Z') });
  h.refresh.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  setOnline(true);
  setVisibility('visible');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
const show = (v: DocumentVisibilityState = 'visible') => act(async () => { setVisibility(v); document.dispatchEvent(new Event('visibilitychange')); });
const mount = () => act(async () => render(<SessionRefresher />));

it('llama al montar y no pinta nada', async () => {
  const { container } = await mount();
  expect(h.refresh).toHaveBeenCalledTimes(1);
  expect(container.innerHTML).toBe('');
});

it('al volver a ser visible llama como mucho una vez cada 12 h, también tras recargar', async () => {
  const first = await mount();
  wait(12 * HOUR - 1);
  await show();
  first.unmount();
  await mount();
  expect(h.refresh).toHaveBeenCalledTimes(1);
  wait(1);
  await show('hidden');
  expect(h.refresh).toHaveBeenCalledTimes(1);
  await show();
  expect(h.refresh).toHaveBeenCalledTimes(2);
});

it('no llama dos veces mientras la primera sigue en marcha', async () => {
  h.refresh.mockReturnValue(new Promise(() => {}));
  await mount();
  await show();
  expect(h.refresh).toHaveBeenCalledTimes(1);
});

it('sin conexión no llama; al volver con conexión, sí', async () => {
  setOnline(false);
  await mount();
  await show();
  expect(h.refresh).not.toHaveBeenCalled();
  setOnline(true);
  await show();
  expect(h.refresh).toHaveBeenCalledTimes(1);
});

it('un fallo no muestra nada y se reintenta al volver a ser visible', async () => {
  h.refresh.mockRejectedValueOnce(new Error('sin red'));
  const { container } = await mount();
  expect(container.innerHTML).toBe('');
  await show();
  expect(h.refresh).toHaveBeenCalledTimes(2);
});

it.each(['basura', '', '99999999999999'])('con «%s» guardado llama igualmente', async (stored) => {
  localStorage.setItem('kuadrix:session-refreshed-at', stored);
  await mount();
  expect(h.refresh).toHaveBeenCalledTimes(1);
});

it('sin localStorage no se rompe', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
  await mount();
  expect(h.refresh).toHaveBeenCalledTimes(1);
});

it('al desmontar deja de escuchar', async () => {
  const { unmount } = await mount();
  unmount();
  wait(13 * HOUR);
  await show();
  expect(h.refresh).toHaveBeenCalledTimes(1);
});
