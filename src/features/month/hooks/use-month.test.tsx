// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { wealthKey } from '@/features/wealth/domain/types';
import { SAVE_ERROR } from '@/features/month/save-error';
import { recomputeView } from '@/features/month/domain/month-view';
import type { ActionResult } from '@/features/month/server/action-result';
import { monthKey, runAction, useMonthMutation } from './use-month';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({ confirmIncomeAction: vi.fn() }));

describe('useMonthMutation', () => {
  it('al terminar invalida también el patrimonio', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useMonthMutation('2026-10', async (_: string) => ({ ok: true }) as never, (v) => v), { wrapper });
    result.current.mutate('x');
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: monthKey('2026-10') }));
    expect(spy).toHaveBeenCalledWith({ queryKey: wealthKey });
    // el mes anterior lleva los ingresos adelantados de este
    expect(spy).toHaveBeenCalledWith({ queryKey: monthKey('2026-09') });
  });
});

describe('useMonthMutation si falla', () => {
  const view = (yearMonth: string) => ({
    view: recomputeView({ yearMonth, status: 'open', categories: [], cards: [], nextStatements: [], pockets: [], funds: [], split: [] }),
  });
  function setup() {
    const qc = new QueryClient();
    qc.setQueryData(monthKey('2026-10'), view('2026-10'));
    qc.setQueryData(monthKey('2026-12'), view('2026-12'));
    let answer!: (r: ActionResult) => void;
    const action = vi.fn<(vars: string) => Promise<ActionResult>>(() => new Promise((resolve) => { answer = resolve; }));
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const hook = renderHook(({ ym }) => useMonthMutation(ym, action, (v) => ({ ...v, status: 'closed' as const })), {
      wrapper, initialProps: { ym: '2026-10' },
    });
    return { qc, action, hook, fail: (error: string) => answer({ ok: false, error }) };
  }

  it('tras cambiar de mes, deshace el cambio en el suyo y no toca el que se ve', async () => {
    const { qc, action, hook, fail } = setup();
    hook.result.current.mutate('x');
    await waitFor(() => expect(action).toHaveBeenCalled());
    expect(qc.getQueryData(monthKey('2026-10'))).toMatchObject({ view: { status: 'closed' } });
    hook.rerender({ ym: '2026-12' });
    fail(SAVE_ERROR);
    await waitFor(() => expect(qc.isMutating()).toBe(0));
    expect(qc.getQueryData(monthKey('2026-10'))).toEqual(view('2026-10'));
    expect(qc.getQueryData(monthKey('2026-12'))).toEqual(view('2026-12'));
    expect(qc.getQueryState(monthKey('2026-10'))!.isInvalidated).toBe(true);
    expect(qc.getQueryState(monthKey('2026-12'))!.isInvalidated).toBe(false);
  });

  it.each([[SAVE_ERROR, true], ['Partida no encontrada', false]])('«%s»: ofrece «Reintentar» = %s', async (error, retry) => {
    vi.mocked(toast.error).mockClear();
    const { action, hook, fail } = setup();
    hook.result.current.mutate('x');
    await waitFor(() => expect(action).toHaveBeenCalled());
    fail(error);
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      error, retry ? { action: expect.objectContaining({ label: 'Reintentar' }) } : undefined,
    ));
  });
});

describe('runAction', () => {
  it('sin conexión no llama al servidor y falla con SAVE_ERROR', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    const action = vi.fn();
    await expect(runAction(action)).rejects.toThrow(SAVE_ERROR);
    expect(action).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  });
});
