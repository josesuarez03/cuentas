// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recomputeView } from '@/features/month/domain/month-view';
import { SAVE_ERROR } from '@/features/month/save-error';
import { confirmIncomeAction, deleteEntryAction, updateEntryAction } from '@/features/month/server/actions';
import { closeMonthAction, reopenMonthAction } from '@/features/month/server/lifecycle-actions';
import { addPocketExpenseAction, spendFromFundAction } from '@/features/month/server/pocket-actions';
import { entryView } from '@/test/month-view';
import { monthKey, useConfirmIncome, useDeleteEntry, useUpdateEntry, type MonthResponse } from './use-month';
import { useSetMonthStatus } from './use-month-status';
import { useAddPocketExpense, useSpendFromFund } from './use-pocket-mutations';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({
  confirmIncomeAction: vi.fn(), deleteEntryAction: vi.fn(), restoreEntryAction: vi.fn(), updateEntryAction: vi.fn(),
}));
vi.mock('@/features/month/server/lifecycle-actions', () => ({ closeMonthAction: vi.fn(), reopenMonthAction: vi.fn() }));
vi.mock('@/features/month/server/pocket-actions', () => ({ addPocketExpenseAction: vi.fn(), spendFromFundAction: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); });
afterEach(cleanup);

const FROM = '2026-12';
const NOW_ON_SCREEN = '2027-03';
const entry = entryView({ id: 'e1', name: 'Gym', amountCents: 3000 });
const month = (yearMonth: string) => ({
  view: recomputeView({
    yearMonth, status: 'closed', cards: [], nextStatements: [], split: [],
    categories: [{ id: 'cat', name: 'Categoría', totalCents: 0, entries: [entry, entryView({ id: 'n1', kind: 'income', status: 'pending' })] }],
    pockets: [{ id: 'p1', name: 'Ocio', limitCents: 10000, spentCents: 0 }],
    funds: [{ id: 'f1', name: 'Viajes', allocatedCents: 0, balanceCents: 9000 }],
  }),
}) as MonthResponse;

type Mutation = { mutate: (vars: never) => void };
const patch = { name: 'Gym', amountCents: 3500, categoryId: 'cat', accountId: 'acc' };
const cases: [string, (ym: string) => Mutation, unknown, ReturnType<typeof vi.fn>, unknown[]][] = [
  ['gasto de bolsa', (ym) => useAddPocketExpense(ym), { id: 'x1', pocketId: 'p1', amountCents: 500, note: null }, vi.mocked(addPocketExpenseAction),
    [{ id: 'x1', pocketId: 'p1', amountCents: 500, note: null, yearMonth: FROM }]],
  ['gasto de hucha', (ym) => useSpendFromFund(ym), { id: 'x1', fundId: 'f1', amountCents: 500, note: null }, vi.mocked(spendFromFundAction),
    [{ id: 'x1', fundId: 'f1', amountCents: 500, note: null, yearMonth: FROM }]],
  ['editar', (ym) => useUpdateEntry(ym), { entry, patch }, vi.mocked(updateEntryAction), ['e1', patch]],
  ['eliminar', (ym) => useDeleteEntry(ym, () => {}), { entry, scope: 'month' }, vi.mocked(deleteEntryAction), ['e1', 'month']],
  ['confirmar', (ym) => useConfirmIncome(ym), { entryId: 'n1', amountCents: 500 }, vi.mocked(confirmIncomeAction), ['n1', 500]],
  ['reabrir', (ym) => useSetMonthStatus(ym), 'open', vi.mocked(reopenMonthAction), [FROM]],
  ['cerrar', (ym) => useSetMonthStatus(ym), 'closed', vi.mocked(closeMonthAction), [FROM]],
];

it.each(cases)('«Reintentar» tras cambiar de mes sigue en el suyo: %s', async (name, useIt, vars, action, args) => {
  const qc = new QueryClient();
  for (const ym of [FROM, NOW_ON_SCREEN]) qc.setQueryData(monthKey(ym), month(ym));
  const { result, rerender } = renderHook(({ ym }) => useIt(ym), {
    initialProps: { ym: FROM },
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  });
  action.mockResolvedValueOnce({ ok: false, error: SAVE_ERROR });
  act(() => result.current.mutate(vars as never));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  await waitFor(() => expect(qc.isMutating()).toBe(0));
  expect(qc.getQueryData(monthKey(FROM))).toEqual(month(FROM));

  rerender({ ym: NOW_ON_SCREEN });
  qc.setQueryData(monthKey(FROM), month(FROM)); // deja de estar invalidado
  let answer!: (r: { ok: true }) => void;
  action.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  const options = vi.mocked(toast.error).mock.lastCall![1] as unknown as { action: { onClick: () => void } };
  act(() => options.action.onClick());
  await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  expect(action).toHaveBeenLastCalledWith(...args);
  if (name !== 'cerrar') expect(qc.getQueryData(monthKey(FROM))).not.toEqual(month(FROM)); // ya estaba cerrado
  expect(qc.getQueryData(monthKey(NOW_ON_SCREEN))).toEqual(month(NOW_ON_SCREEN));

  answer({ ok: true });
  await waitFor(() => expect(qc.isMutating()).toBe(0));
  expect(qc.getQueryState(monthKey(FROM))!.isInvalidated).toBe(true);
  expect(qc.getQueryState(monthKey(NOW_ON_SCREEN))!.isInvalidated).toBe(false);
});
