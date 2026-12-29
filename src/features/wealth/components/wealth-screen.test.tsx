// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { wealthKey, type AccountBalance, type WealthView } from '@/features/wealth/domain/types';
import { WealthScreen } from './wealth-screen';

const { addBalanceSnapshotAction } = vi.hoisted(() => ({ addBalanceSnapshotAction: vi.fn() }));
vi.mock('@/features/wealth/server/actions', () => ({ addBalanceSnapshotAction }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/month/server/loan-actions', () => ({}));

beforeAll(() => {
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const first: AccountBalance = { accountId: 'a', name: 'Nómina', bank: '', type: 'checking', realCents: 1000, realDate: '2026-10-01', estimatedCents: 1000, diffCents: 0, stale: false };
const view: WealthView = {
  accounts: [first, { ...first, accountId: 'b', name: 'Ahorro' }],
  totalCents: 2000, variationCents: null, previousYearMonth: '2026-09', loans: [], history: [],
};
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

it('mientras guarda una cuenta, solo su hoja dice «Guardando…»', async () => {
  let finish!: (r: { ok: true }) => void;
  addBalanceSnapshotAction.mockReturnValue(new Promise((r) => { finish = r; }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(view)));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(wealthKey, view);
  render(<QueryClientProvider client={client}><WealthScreen /></QueryClientProvider>);

  await userEvent.click(button('Actualizar saldo de Nómina'));
  await userEvent.click(button('Actualizar saldo'));
  await waitFor(() => expect(addBalanceSnapshotAction).toHaveBeenCalledWith('a', 1000));

  await userEvent.click(button('Actualizar saldo de Ahorro'));
  expect(button('Actualizar saldo').disabled).toBe(true);
  await userEvent.keyboard('{Escape}');
  await userEvent.click(button('Actualizar saldo de Nómina'));
  expect(button('Guardando…').disabled).toBe(true);

  await act(async () => finish({ ok: true }));
  await waitFor(() => expect(button('Actualizar saldo').disabled).toBe(false));
});
