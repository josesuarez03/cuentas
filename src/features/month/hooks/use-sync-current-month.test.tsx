// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMonthStore } from '@/features/month/store/month-store';
import { useSyncCurrentMonth } from './use-sync-current-month';

let visibility: DocumentVisibilityState;
beforeEach(() => {
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-27T12:00:00Z') });
  useMonthStore.setState({ ym: '2027-02', current: '2027-02' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const change = (to: DocumentVisibilityState) => {
  visibility = to;
  document.dispatchEvent(new Event('visibilitychange'));
};

it('al volver a la página con el ciclo cambiado pasa al mes nuevo; al ocultarla, no', () => {
  renderHook(() => useSyncCurrentMonth());
  vi.setSystemTime(new Date('2027-02-28T12:00:00Z'));
  change('hidden');
  expect(useMonthStore.getState().current).toBe('2027-02');
  change('visible');
  expect(useMonthStore.getState()).toMatchObject({ ym: '2027-03', current: '2027-03' });
});

it('también se pone al día al entrar en la pantalla', () => {
  vi.setSystemTime(new Date('2027-02-28T12:00:00Z'));
  renderHook(() => useSyncCurrentMonth());
  expect(useMonthStore.getState().current).toBe('2027-03');
});
