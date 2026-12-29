// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPurchaseAction } from '@/features/cards/server/actions';
import type { Catalog } from '@/features/catalog/server/catalog';
import { addOneOffEntryAction } from '@/features/month/server/actions';
import { ALREADY_SAVED, SAVE_ERROR } from '@/features/month/save-error';
import { EntryForm } from './entry-form';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({ addOneOffEntryAction: vi.fn() }));
vi.mock('@/features/cards/server/actions', () => ({ createPurchaseAction: vi.fn() }));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') });
  vi.mocked(createPurchaseAction).mockResolvedValue({ ok: true });
  vi.mocked(addOneOffEntryAction).mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const catalog: Catalog = {
  categories: [{ id: 'ropa', name: 'Ropa', kind: 'expense' }, { id: 'ingresos', name: 'Ingresos', kind: 'income' }],
  accounts: [
    { id: 'bbva', name: 'BBVA', type: 'checking', chargeDay: null },
    { id: 'visa', name: 'Tarjeta BBVA', type: 'credit_card', chargeDay: 5 },
  ],
};
function show(props: Partial<Parameters<typeof EntryForm>[0]> = {}) {
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EntryForm ym="2027-01" kind="expense" catalog={catalog} onDone={onDone} {...props} />
    </QueryClientProvider>,
  );
  return onDone;
}
const text = () => document.body.textContent!.replaceAll('\u00a0', ' ');
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const date = () => screen.queryByLabelText('Fecha de la compra') as HTMLInputElement | null;
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const split = () => userEvent.click(screen.getByRole('radio', { name: 'Fraccionar' }));
const choose = async (name: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name }));
  await userEvent.click(screen.getByRole('option', { name: option }));
};
/** Zapatillas con la tarjeta; falta decir cómo se paga. */
const fill = async (amount = '60,00') => {
  await userEvent.type(box('Nombre'), ' Zapatillas ');
  await userEvent.type(box('Importe (€)'), amount);
  await choose('Categoría', 'Ropa');
  await choose('Cuenta', 'Tarjeta BBVA');
};
const input = { accountId: 'visa', categoryId: 'ropa', name: 'Zapatillas', purchaseDate: '2027-01-10', totalCents: 6000, installments: 1 };

describe('EntryForm: compra con tarjeta', () => {
  it('al elegir una tarjeta aparecen la fecha de hoy, la forma de pago y cuándo se cobra', async () => {
    show();
    expect(date()).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    await choose('Cuenta', 'Tarjeta BBVA');
    expect(date()!.value).toBe('2027-01-10');
    expect(date()!.max).toBe('2027-01-10');
    expect(date()!.min).toBe('2016-01-01');
    expect(screen.getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([
      ['Pago completo', 'true'], ['Fraccionar', 'false'],
    ]);
    expect(text()).toContain('Se cobra el 5 feb · cuenta en Febrero');
    fireEvent.change(date()!, { target: { value: '2027-01-04' } });
    expect(text()).toContain('Se cobra el 5 ene · cuenta en Enero');
    fireEvent.change(date()!, { target: { value: '2026-01-04' } });
    expect(text()).toContain('Se cobra el 5 ene 2026 · cuenta en Enero');
    await choose('Cuenta', 'BBVA');
    expect(date()).toBeNull();
    expect(text()).not.toContain('Se cobra');
  });

  it.each([
    ['60,00', '3', '3 cuotas de 20,00 €'],
    ['100,00', '3', 'La primera de 33,34 €; las demás, de 33,33 €'],
    ['0,01', '2', 'El importe es demasiado pequeño para esas cuotas.'],
  ])('%s en %s cuotas: «%s»', async (amount, count, result) => {
    show();
    await fill(amount);
    expect(text()).not.toContain(result);
    await split();
    await userEvent.type(box('Número de cuotas'), count);
    expect(text()).toContain(result);
  });

  it('guarda la compra a cuotas y cierra', async () => {
    const onDone = show();
    await fill();
    await split();
    await userEvent.type(box('Número de cuotas'), '3');
    await press('Añadir');
    expect(createPurchaseAction).toHaveBeenCalledExactlyOnceWith({ ...input, installments: 3, id: expect.any(String) });
    expect(addOneOffEntryAction).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it('un doble toque crea una sola compra', async () => {
    let answer!: (r: { ok: true }) => void;
    vi.mocked(createPurchaseAction).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const onDone = show();
    await fill();
    const button = screen.getByRole('button', { name: 'Añadir' }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(createPurchaseAction).toHaveBeenCalled());
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Añadiendo…');
    answer({ ok: true });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    fireEvent.click(button);
    expect(createPurchaseAction).toHaveBeenCalledExactlyOnceWith({ ...input, id: expect.any(String) });
  });

  it('si cuenta en otro mes, lo confirma; si no, no dice nada', async () => {
    const onDone = show();
    await fill();
    await press('Añadir');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Zapatillas cuenta en Febrero.');
    cleanup();
    vi.mocked(toast.success).mockClear();
    const again = show();
    await fill();
    fireEvent.change(date()!, { target: { value: '2027-01-04' } });
    await press('Añadir');
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['1', '121', '2,5', ''])('no admite «%s» cuotas', async (count) => {
    show();
    await fill();
    await split();
    if (count) await userEvent.type(box('Número de cuotas'), count);
    await press('Añadir');
    expect(screen.getByRole('alert').textContent).toBe('Escribe entre 2 y 120 cuotas.');
    expect(createPurchaseAction).not.toHaveBeenCalled();
    // Con otra cuenta las cuotas ya no pintan nada, y no deben impedir guardar.
    await choose('Cuenta', 'BBVA');
    await press('Añadir');
    await waitFor(() => expect(addOneOffEntryAction).toHaveBeenCalledOnce());
  });

  it.each([['2027-01-11', 'La fecha no puede ser futura.'], ['0202-01-10', 'La fecha es demasiado antigua.'], ['', 'Elige la fecha de la compra.']])('fecha «%s»: «%s»', async (value, message) => {
    show();
    await fill();
    fireEvent.change(date()!, { target: { value } });
    expect(text()).not.toContain('Se cobra');
    await press('Añadir');
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(document.activeElement).toBe(date());
    box('Nombre').focus();
    await press('Añadir');
    await waitFor(() => expect(document.activeElement).toBe(date()));
    expect(createPurchaseAction).not.toHaveBeenCalled();
  });

  it('con tarjeta no admite 0 € ni un nombre de más de 80 caracteres; el 0 € deja de estorbar con otra cuenta', async () => {
    show();
    await userEvent.type(box('Nombre'), 'a'.repeat(81));
    await userEvent.type(box('Importe (€)'), '0');
    await choose('Categoría', 'Ropa');
    await choose('Cuenta', 'Tarjeta BBVA');
    await press('Añadir');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['El nombre es demasiado largo.', 'Escribe un importe mayor que 0.']);
    await userEvent.type(box('Nombre'), '{Backspace}');
    await choose('Cuenta', 'BBVA');
    await press('Añadir');
    await waitFor(() => expect(addOneOffEntryAction).toHaveBeenCalledOnce());
    expect(createPurchaseAction).not.toHaveBeenCalled();
  });

  it.each([
    'Diciembre 2026 está cerrado. Cambia la fecha o reabre el mes.', 'Noviembre 2026 no está en Kuadrix. Cambia la fecha.',
  ])('«%s» sale junto a la fecha y conserva lo escrito', async (error) => {
    vi.mocked(createPurchaseAction).mockResolvedValueOnce({ ok: false, error });
    const onDone = show();
    await fill();
    await press('Añadir');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(error);
    expect(date()!.getAttribute('aria-describedby')).toBe(alert.id);
    expect(date()!.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(date());
    expect(box('Nombre').value).toBe(' Zapatillas ');
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.change(date()!, { target: { value: '2027-01-04' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await press('Añadir');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it.each(['botón', 'Intro'])('mientras guarda no se puede tocar nada; si falla, se ve el error y el foco vuelve (%s)', async (how) => {
    let fail!: (e: Error) => void;
    vi.mocked(createPurchaseAction).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const onDone = show();
    await fill();
    await split();
    await userEvent.type(box('Número de cuotas'), how === 'botón' ? '3' : '3{Enter}');
    if (how === 'botón') await press('Añadir');
    await waitFor(() => expect(date()!.matches('fieldset:disabled *')).toBe(true));
    expect(document.activeElement).toBe(date()!.form);

    const account = screen.getByRole('combobox', { name: 'Cuenta' }) as HTMLButtonElement;
    const radios = screen.getAllByRole('radio') as HTMLButtonElement[];
    expect([account, ...radios].map((b) => b.disabled)).toEqual([true, true, true]);
    await userEvent.type(date()!, '2027-01-04');
    await userEvent.type(box('Número de cuotas'), '9');
    await userEvent.click(radios[0]);
    await userEvent.click(account);
    expect(screen.queryByRole('option')).toBeNull();

    fail(new Error('red'));
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    expect([date()!.value, box('Número de cuotas').value, box('Nombre').value, account.textContent]).toEqual(['2027-01-10', '3', ' Zapatillas ', 'Tarjeta BBVA']);
    expect(account.disabled).toBe(false);
    expect(document.activeElement).toBe(how === 'botón' ? screen.getByRole('button', { name: 'Reintentar' }) : box('Número de cuotas'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('«Reintentar» solo sale si falla la conexión', async () => {
    vi.mocked(createPurchaseAction).mockRejectedValueOnce(new Error('red')).mockResolvedValueOnce({ ok: false, error: 'Categoría no válida' });
    show();
    await fill();
    await press('Añadir');
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    await press('Reintentar');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Categoría no válida'));
    expect(createPurchaseAction).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Añadir' })).toBeTruthy();
  });

  it.each([
    ['compra', 'Tarjeta BBVA', createPurchaseAction], ['puntual', 'BBVA', addOneOffEntryAction],
  ] as const)('%s: al reintentar lleva el mismo id, aunque se edite; tras guardar, otro', async (_, account, action) => {
    const mocked = vi.mocked(action as typeof addOneOffEntryAction);
    const ids = () => mocked.mock.calls.map(([sent]) => sent.id);
    mocked.mockRejectedValueOnce(new Error('red')).mockResolvedValueOnce({ ok: false, error: ALREADY_SAVED });
    const onDone = show();
    await fill();
    await choose('Cuenta', account);
    await press('Añadir');
    await userEvent.type(box('Nombre'), 'azules');
    await press(await screen.findByRole('button', { name: 'Reintentar' }).then((b) => b.textContent!));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(ALREADY_SAVED));
    expect(onDone).not.toHaveBeenCalled();
    await press('Añadir');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(ids()).toHaveLength(3);
    expect(new Set(ids()).size).toBe(1);
    expect(ids()[0]).toMatch(/^[0-9a-f-]{36}$/);

    cleanup();
    show();
    await fill();
    await choose('Cuenta', account);
    await press('Añadir');
    await waitFor(() => expect(ids()).toHaveLength(4));
    expect(ids()[3]).not.toBe(ids()[0]);
  });

  it('un gasto puntual que ya estaba guardado refresca el mes para que se vea', async () => {
    vi.mocked(addOneOffEntryAction).mockResolvedValue({ ok: false, error: ALREADY_SAVED });
    const spy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    show();
    await fill();
    await choose('Cuenta', 'BBVA');
    await press('Añadir');
    expect((await screen.findByRole('alert')).textContent).toBe(ALREADY_SAVED);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['month', '2027-01'] });
    spy.mockRestore();
  });

  it('un gasto puntual cuya respuesta se pierde refresca el mes: puede que sí se guardara', async () => {
    vi.mocked(addOneOffEntryAction).mockRejectedValue(new Error('red'));
    const spy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    show();
    await fill();
    await choose('Cuenta', 'BBVA');
    await press('Añadir');
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['month', '2027-01'] });
    spy.mockRestore();
  });

  it('en «Ingreso» no se ofrecen tarjetas', async () => {
    show({ kind: 'income' });
    await userEvent.click(screen.getByRole('combobox', { name: 'Cuenta' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['BBVA']);
  });

  it('un ingreso con solo tarjetas explica que falta una cuenta', () => {
    show({ kind: 'income', catalog: { ...catalog, accounts: [catalog.accounts[1]] } });
    expect(screen.getByRole('status').textContent).toBe('Para añadir partidas necesitas al menos una categoría y una cuenta.');
    expect((screen.getByRole('button', { name: 'Añadir' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
