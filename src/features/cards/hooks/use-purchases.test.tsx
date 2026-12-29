// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import { createPurchaseAction } from '@/features/cards/server/actions';
import { SAVE_ERROR } from '@/features/month/save-error';
import { settingsKey } from '@/features/settings/domain/types';
import { wealthKey } from '@/features/wealth/domain/types';
import { useCreatePurchase } from './use-purchases';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/cards/server/actions', () => ({ createPurchaseAction: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const input = { id: 'c1', accountId: 'visa', categoryId: 'ropa', name: 'Zapatillas', purchaseDate: '2027-01-10', totalCents: 6000, installments: 1 };
const keys = [['month', '2027-01'], ['month', '2027-02'], wealthKey, settingsKey];

function setup() {
  const qc = new QueryClient();
  keys.forEach((k) => qc.setQueryData(k, {}));
  const hook = renderHook(({ ym }) => useCreatePurchase(ym), {
    initialProps: { ym: '2027-01' },
    wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  });
  return { ...hook, stale: () => keys.map((k) => qc.getQueryState(k)!.isInvalidated) };
}

it('al guardar invalida todos los meses, Patrimonio y Ajustes', async () => {
  vi.mocked(createPurchaseAction).mockResolvedValue({ ok: true });
  const { result, stale } = setup();
  const onSaved = vi.fn();
  await act(() => result.current.save({ input, chargeDay: 5 }, onSaved));
  expect(onSaved).toHaveBeenCalledOnce();
  expect(stale()).toEqual([true, true, true, true]);
});

it('el aviso compara con el mes en que empezó, aunque se cambie de mes mientras guarda', async () => {
  let answer!: (r: { ok: true }) => void;
  vi.mocked(createPurchaseAction).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const { result, rerender } = setup();
  let saving!: Promise<void>;
  act(() => { saving = result.current.save({ input, chargeDay: 5 }, vi.fn()); });
  rerender({ ym: '2027-02' });
  await waitFor(() => expect(createPurchaseAction).toHaveBeenCalled());
  await act(async () => { answer({ ok: true }); await saving; });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith('Zapatillas cuenta en Febrero.');
});

it('limpiar el error no suelta un guardado en marcha', async () => {
  let fail!: (e: Error) => void;
  vi.mocked(createPurchaseAction).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const { result } = setup();
  let saving!: Promise<void>;
  act(() => { saving = result.current.save({ input, chargeDay: 5 }, vi.fn()); });
  await waitFor(() => expect(result.current.busy).toBe(true));
  act(() => result.current.clearError());
  await act(async () => { fail(new Error('red')); await saving; });
  await waitFor(() => expect(result.current.error).toBe(SAVE_ERROR));
  act(() => result.current.clearError());
  await waitFor(() => expect(result.current.error).toBeNull());
});

it('si la hoja se cierra mientras guarda, no la da por terminada', async () => {
  let answer!: (r: { ok: true }) => void;
  vi.mocked(createPurchaseAction).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const { result, unmount } = setup();
  const onSaved = vi.fn();
  let saving!: Promise<void>;
  act(() => { saving = result.current.save({ input, chargeDay: 5 }, onSaved); });
  unmount();
  await waitFor(() => expect(createPurchaseAction).toHaveBeenCalled());
  answer({ ok: true });
  await saving;
  expect(onSaved).not.toHaveBeenCalled();
});
