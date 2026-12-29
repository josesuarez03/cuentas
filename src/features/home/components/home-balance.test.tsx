// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { recomputeView } from '@/features/month/domain/month-view';
import { wealthKey, type AccountBalance, type WealthView } from '@/features/wealth/domain/types';
import { HomeScreen } from './home-screen';

const { addBalanceSnapshotAction, useMonth } = vi.hoisted(() => ({ addBalanceSnapshotAction: vi.fn(), useMonth: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/wealth/server/actions', () => ({ addBalanceSnapshotAction }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/month/hooks/use-month', async (original) => ({
  ...await original<typeof import('@/features/month/hooks/use-month')>(), useMonth, useConfirmIncome: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/features/month/hooks/use-loans', () => ({ useMarkLoanRepaid: () => ({ mutate: vi.fn() }) }));
vi.mock('@/features/month/components/add-entry-sheet', () => ({ AddEntrySheet: () => null }));

beforeAll(() => {
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const first: AccountBalance = { accountId: 'a', name: 'Nómina', bank: '', type: 'checking', realCents: 1000, realDate: '2026-10-01', estimatedCents: 1000, diffCents: 0, stale: true };
const wealth: WealthView = {
  accounts: [first, { ...first, accountId: 'b', name: 'Ahorro' }],
  totalCents: 2000, variationCents: null, previousYearMonth: '2026-09', loans: [], history: [],
};
const month = {
  view: recomputeView({ yearMonth: '2027-02', status: 'open', cards: [], nextStatements: [], pockets: [], funds: [], split: [], categories: [] }),
  catalog: { categories: [], accounts: [] }, upcoming: null, upcomingLater: null, nextPrepared: true, earlyIncomes: [],
};
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

it('en Inicio, mientras guarda una cuenta, solo su hoja dice «Guardando…»', async () => {
  let finish!: (r: { ok: true }) => void;
  addBalanceSnapshotAction.mockReturnValue(new Promise((r) => { finish = r; }));
  useMonth.mockReturnValue({ data: month, isPending: false, isError: false });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(wealth)));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(wealthKey, wealth);
  render(<QueryClientProvider client={client}><HomeScreen /></QueryClientProvider>);

  await userEvent.click(button('Actualizar el saldo de Nómina'));
  await userEvent.click(button('Actualizar saldo'));
  await waitFor(() => expect(addBalanceSnapshotAction).toHaveBeenCalledWith('a', 1000));

  await userEvent.click(button('Actualizar el saldo de Ahorro'));
  expect(button('Actualizar saldo').disabled).toBe(true);
  await userEvent.keyboard('{Escape}');
  // El cambio optimista quita el aviso; una recarga con datos antiguos lo devuelve.
  act(() => { client.setQueryData(wealthKey, wealth); });
  await userEvent.click(await screen.findByRole('button', { name: 'Actualizar el saldo de Nómina' }));
  expect(button('Guardando…').disabled).toBe(true);

  await act(async () => finish({ ok: true }));
  await waitFor(() => expect(button('Actualizar saldo').disabled).toBe(false));
});
