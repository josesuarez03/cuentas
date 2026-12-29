// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALREADY_RECORDED, SAVE_ERROR } from '@/features/month/save-error';
import { lendMoneyAction } from '@/features/month/server/loan-actions';
import { addPocketExpenseAction, spendFromFundAction } from '@/features/month/server/pocket-actions';
import { FundSpendDialog } from './fund-spend-dialog';
import { LoanForm } from './loan-form';
import { PocketExpenseForm } from './pocket-expense-form';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/month/server/loan-actions', () => ({ lendMoneyAction: vi.fn() }));
vi.mock('@/features/month/server/pocket-actions', () => ({ addPocketExpenseAction: vi.fn(), spendFromFundAction: vi.fn() }));

const UUID = /^[0-9a-f-]{36}$/;
const YM = '2026-10';
let qc: QueryClient;
beforeEach(() => { vi.resetAllMocks(); qc = new QueryClient(); });
afterEach(cleanup);

const wrap = (ui: React.ReactElement) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
const type = (label: string, value: string) => userEvent.type(screen.getByLabelText(label), value);
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const idle = () => waitFor(() => expect(qc.isMutating()).toBe(0));
const pressToastRetry = () => {
  const options = vi.mocked(toast.error).mock.lastCall![1] as unknown as { action: { onClick: () => void } };
  act(() => options.action.onClick());
};

describe('PocketExpenseForm', () => {
  const ids = () => vi.mocked(addPocketExpenseAction).mock.calls.map(([sent]) => sent.id);
  const form = () => wrap(<PocketExpenseForm ym={YM} pockets={[{ id: 'p1', name: 'Ocio', limitCents: 10000, spentCents: 0 }]} onDone={vi.fn()} />);

  it('«Reintentar» lleva el mismo id aunque el formulario ya no esté; el gasto siguiente, otro', async () => {
    vi.mocked(addPocketExpenseAction).mockRejectedValueOnce(new Error('red')).mockResolvedValue({ ok: true });
    const { unmount } = render(form());
    await type('Importe (€)', '5');
    await press('Apuntar gasto');
    unmount();
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    pressToastRetry();
    await waitFor(() => expect(ids()).toHaveLength(2));
    expect(ids()[0]).toMatch(UUID);
    expect(ids()[1]).toBe(ids()[0]);
    await idle();

    render(form());
    await type('Importe (€)', '5');
    await press('Apuntar gasto');
    await waitFor(() => expect(ids()).toHaveLength(3));
    expect(ids()[2]).not.toBe(ids()[0]);
  });

  it('un segundo toque mientras se cierra no es otro gasto; tras guardarse, sí', async () => {
    let answer!: (r: { ok: true }) => void;
    vi.mocked(addPocketExpenseAction).mockResolvedValue({ ok: true }).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    render(form());
    await type('Importe (€)', '5');
    await press('Apuntar gasto');
    await press('Apuntar gasto');
    await waitFor(() => expect(ids()).toHaveLength(2));
    expect(ids()[1]).toBe(ids()[0]);
    answer({ ok: true });
    await idle();
    await press('Apuntar gasto');
    await waitFor(() => expect(ids()).toHaveLength(3));
    expect(ids()[2]).not.toBe(ids()[0]);
  });
});

it('FundSpendDialog: «Reintentar» lleva el mismo id aunque se haya vuelto a abrir; lo que se escribe de nuevo, otro', async () => {
  const ids = () => vi.mocked(spendFromFundAction).mock.calls.map(([sent]) => sent.id);
  vi.mocked(spendFromFundAction).mockRejectedValueOnce(new Error('red')).mockResolvedValue({ ok: true });
  const dialog = (open: boolean) => wrap(
    <FundSpendDialog open={open} onOpenChange={vi.fn()} ym={YM} fund={open ? { id: 'f1', name: 'Viajes', allocatedCents: 0, balanceCents: 5000 } : null} />,
  );
  const { rerender } = render(dialog(true));
  await type('Importe (€)', '30');
  await press('Gastar');
  rerender(dialog(false));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  await idle();

  rerender(dialog(true));
  await type('Importe (€)', '10');
  await press('Gastar');
  await waitFor(() => expect(ids()).toHaveLength(2));
  await idle();
  pressToastRetry();
  await waitFor(() => expect(ids()).toHaveLength(3));
  expect(ids()[0]).toMatch(UUID);
  expect(ids()[1]).not.toBe(ids()[0]);
  expect(ids()[2]).toBe(ids()[0]);
  expect(vi.mocked(spendFromFundAction).mock.lastCall![0].amountCents).toBe(3000);
});

it('LoanForm: al reintentar lleva el mismo id aunque se edite, y refresca en cada fallo; tras guardar, vacío y con otro id', async () => {
  const ids = () => vi.mocked(lendMoneyAction).mock.calls.map(([sent]) => sent.id);
  vi.mocked(lendMoneyAction).mockRejectedValueOnce(new Error('red')).mockResolvedValueOnce({ ok: false, error: ALREADY_RECORDED })
    .mockResolvedValue({ ok: true });
  const refresh = vi.spyOn(qc, 'invalidateQueries');
  const onDone = vi.fn();
  render(wrap(<LoanForm ym={YM} accounts={[{ id: 'a1', name: 'BBVA', type: 'checking', chargeDay: null }]} onDone={onDone} />));
  await type('¿A quién?', 'Juan');
  await type('Importe (€)', '50');
  await press('Prestar');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SAVE_ERROR));
  expect(refresh).toHaveBeenCalledWith({ queryKey: ['month', YM] });

  refresh.mockClear();
  await type('Nota (opcional)', 'Cena');
  await press('Prestar');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(ALREADY_RECORDED));
  expect(refresh).toHaveBeenCalledWith({ queryKey: ['month', YM] });
  expect(onDone).not.toHaveBeenCalled();

  await press('Prestar');
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(ids()).toHaveLength(3);
  expect(new Set(ids()).size).toBe(1);
  expect(ids()[0]).toMatch(UUID);

  await press('Prestar'); // se está cerrando: ya no hay nada que enviar
  expect(ids()).toHaveLength(3);
  await type('¿A quién?', 'Ana');
  await type('Importe (€)', '20');
  await press('Prestar');
  await waitFor(() => expect(ids()).toHaveLength(4));
  expect(ids()[3]).not.toBe(ids()[0]);
});
