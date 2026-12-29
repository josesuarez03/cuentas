// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  convertPurchaseToEntryAction, deletePurchaseAction, getPurchaseAction, updateInstallmentAmountAction, updatePurchaseAction,
} from '@/features/cards/server/actions';
import type { PurchaseDetail } from '@/features/cards/server/purchases';
import type { Catalog } from '@/features/catalog/server/catalog';
import { SAVE_ERROR } from '@/features/month/save-error';
import { entryView } from '@/test/month-view';
import { PurchaseSheet } from './purchase-sheet';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/cards/server/actions', () => ({
  getPurchaseAction: vi.fn(), updatePurchaseAction: vi.fn(), updateInstallmentAmountAction: vi.fn(),
  deletePurchaseAction: vi.fn(), convertPurchaseToEntryAction: vi.fn(),
}));

beforeAll(() => {
  window.matchMedia ??= ((media: string) => ({
    matches: false, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  vi.resetAllMocks();
  online.useOnline.mockReturnValue(true);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') });
  for (const action of [updatePurchaseAction, updateInstallmentAmountAction, convertPurchaseToEntryAction]) {
    vi.mocked(action as typeof updatePurchaseAction).mockResolvedValue({ ok: true });
  }
  vi.mocked(deletePurchaseAction).mockResolvedValue({ ok: true, keptPaid: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const catalog: Catalog = {
  categories: [{ id: 'ropa', name: 'Ropa', kind: 'expense' }, { id: 'ocio', name: 'Ocio', kind: 'expense' }],
  accounts: [
    { id: 'bbva', name: 'BBVA', type: 'checking', chargeDay: null },
    { id: 'visa', name: 'Visa', type: 'credit_card', chargeDay: 5 },
    { id: 'amex', name: 'Amex', type: 'credit_card', chargeDay: 12 },
  ],
};
const single: PurchaseDetail = {
  id: 'p1', accountId: 'visa', categoryId: 'ropa', categoryName: 'Ropa', name: 'Zapatillas', purchaseDate: '2027-01-10',
  totalCents: 6000, installmentsTotal: 1, charged: false, hasClosed: false, debtIncluded: false,
  installments: [{ id: 'i1', number: 1, amountCents: 6000, editable: true }],
};
const inThree: PurchaseDetail = {
  ...single, installmentsTotal: 3, installments: [1, 2, 3].map((number) => ({ id: `i${number}`, number, amountCents: 2000, editable: true })),
};
const charged: PurchaseDetail = { ...inThree, purchaseDate: '2026-12-30', charged: true };
const input = { accountId: 'visa', categoryId: 'ropa', name: 'Zapatillas', purchaseDate: '2027-01-10', totalCents: 6000, installments: 1 };

async function show(purchase: PurchaseDetail, { installmentId = 'i1', ...props }: { installmentId?: string; intent?: 'edit' | 'delete' } = {}) {
  vi.mocked(getPurchaseAction).mockResolvedValue({ ok: true, purchase });
  const onDone = vi.fn();
  // El id es el de la cuota, como en «Próximo recibo»: la compra se busca por `purchaseId`.
  const entry = entryView({ id: installmentId, name: purchase.name, origin: 'purchase', purchaseId: purchase.id, installmentId });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PurchaseSheet entry={entry} catalog={catalog} ym="2027-01" onDone={onDone} {...props} />
    </QueryClientProvider>,
  );
  if (props.intent !== 'delete') await screen.findByRole('textbox', { name: 'Nombre' });
  expect(getPurchaseAction).toHaveBeenCalledExactlyOnceWith('p1');
  return onDone;
}
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string) => userEvent.click(button(name));
const retype = async (name: string, value: string) => { await userEvent.clear(box(name)); await userEvent.type(box(name), value); };
const open = (name: string) => userEvent.click(screen.getByRole('combobox', { name }));
const choose = async (name: string, option: string) => { await open(name); await userEvent.click(screen.getByRole('option', { name: option })); };
const labels = (role: string) => screen.queryAllByRole(role).map((e) => e.textContent);

describe('PurchaseSheet sin cobros', () => {
  it('se edita todo', async () => {
    const onDone = await show(inThree);
    expect(screen.getByRole('dialog', { name: 'Editar Zapatillas' })).toBe(document.activeElement);
    expect(box('Importe total (€)').value).toBe('60,00');
    expect(box('Número de cuotas').value).toBe('3');
    await retype('Nombre', 'Botas');
    await retype('Importe total (€)', '80');
    await choose('Categoría', 'Ocio');
    await choose('Cuenta', 'Amex');
    fireEvent.change(screen.getByLabelText('Fecha de la compra'), { target: { value: '2027-01-08' } });
    await retype('Número de cuotas', '4');
    expect(screen.getByText('Se cobra el 12 ene · cuenta en Enero')).toBeTruthy();
    await press('Guardar');
    expect(updatePurchaseAction).toHaveBeenCalledExactlyOnceWith('p1', {
      accountId: 'amex', categoryId: 'ocio', name: 'Botas', purchaseDate: '2027-01-08', totalCents: 8000, installments: 4,
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it('de pago completo a cuotas', async () => {
    await show(single);
    await userEvent.click(screen.getByRole('radio', { name: 'Fraccionar' }));
    await userEvent.type(box('Número de cuotas'), '2');
    await press('Guardar');
    expect(updatePurchaseAction).toHaveBeenCalledExactlyOnceWith('p1', { ...input, installments: 2 });
  });

  it('sin cambios, Guardar solo cierra', async () => {
    const onDone = await show(single);
    await press('Guardar');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(updatePurchaseAction).not.toHaveBeenCalled();
  });

  it('un pago completo puede pasar a otra cuenta: vuelve a ser un gasto puntual del mes actual', async () => {
    const onDone = await show(single);
    await choose('Cuenta', 'BBVA');
    expect(screen.queryByLabelText('Fecha de la compra')).toBeNull();
    expect(screen.getByText('Será un gasto puntual del mes actual')).toBeTruthy();
    await press('Guardar');
    expect(convertPurchaseToEntryAction).toHaveBeenCalledExactlyOnceWith('p1', { name: 'Zapatillas', amountCents: 6000, categoryId: 'ropa', accountId: 'bbva' });
    expect(updatePurchaseAction).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it.each([['pago completo', single], ['a cuotas', inThree]])('si viene de un pago desglosado (%s), solo ofrece su tarjeta y dice por qué', async (_, purchase) => {
    await show({ ...purchase, debtIncluded: true });
    expect(screen.getByText('Esta compra viene de un pago desglosado y no puede cambiar de cuenta.')).toBeTruthy();
    await open('Cuenta');
    expect(labels('option')).toEqual(['Visa']);
  });

  it('con la fecha futura que ya tenía se guardan el total y las cuotas; otra futura no', async () => {
    await show({ ...inThree, debtIncluded: true, purchaseDate: '2027-02-05' });
    const date = screen.getByLabelText('Fecha de la compra') as HTMLInputElement;
    expect(date.max).toBe('2027-02-05');
    expect(screen.getByText('Se cobra el 5 mar · cuenta en Marzo')).toBeTruthy();
    fireEvent.change(date, { target: { value: '2027-02-04' } });
    await press('Guardar');
    expect(screen.getByRole('alert').textContent).toBe('La fecha no puede ser futura.');
    fireEvent.change(date, { target: { value: '2027-02-05' } });
    await retype('Importe total (€)', '80');
    await retype('Número de cuotas', '4');
    await press('Guardar');
    await waitFor(() => expect(updatePurchaseAction).toHaveBeenCalledExactlyOnceWith(
      'p1', { ...input, purchaseDate: '2027-02-05', totalCents: 8000, installments: 4 },
    ));
  });

  it('esa fecha futura no vale con otra tarjeta', async () => {
    await show({ ...inThree, purchaseDate: '2027-02-05' });
    await choose('Cuenta', 'Amex');
    expect((screen.getByLabelText('Fecha de la compra') as HTMLInputElement).max).toBe('2027-01-10');
    await press('Guardar');
    expect(screen.getByRole('alert').textContent).toBe('La fecha no puede ser futura.');
    expect(updatePurchaseAction).not.toHaveBeenCalled();
  });

  it('un rechazo al cambiar de cuenta sale en la hoja y se conserva lo escrito', async () => {
    const error = 'Solo un pago completo sin cobrar se puede pasar a gasto puntual.';
    vi.mocked(convertPurchaseToEntryAction).mockResolvedValue({ ok: false, error });
    const onDone = await show(single);
    await retype('Nombre', 'Botas');
    await choose('Cuenta', 'BBVA');
    await press('Guardar');
    expect((await screen.findByRole('alert')).textContent).toBe(error);
    expect([box('Nombre').value, screen.getByRole('combobox', { name: 'Cuenta' }).textContent]).toEqual(['Botas', 'BBVA']);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a cuotas solo ofrece tarjetas', async () => {
    await show(inThree);
    await open('Cuenta');
    expect(labels('option')).toEqual(['Visa', 'Amex']);
  });

  it('un error del servidor sale en la hoja, que sigue abierta con lo escrito', async () => {
    vi.mocked(updatePurchaseAction).mockResolvedValueOnce({ ok: false, error: 'Compra no encontrada' }).mockRejectedValueOnce(new Error('red'));
    const onDone = await show(single);
    await retype('Nombre', 'Botas');
    await press('Guardar');
    expect((await screen.findByRole('alert')).textContent).toBe('Compra no encontrada');
    expect(box('Nombre').value).toBe('Botas');
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    await press('Guardar');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SAVE_ERROR));
    expect(toast.error).not.toHaveBeenCalled();
    await press('Reintentar');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(updatePurchaseAction).toHaveBeenCalledTimes(3);
  });

  it('si falla con la hoja ya cerrada, lo dice en un aviso', async () => {
    let fail!: (e: Error) => void;
    vi.mocked(updatePurchaseAction).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const onDone = await show(single);
    await retype('Nombre', 'Botas');
    await press('Guardar');
    await press('Cerrar');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    fail(new Error('red'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    const [message, options] = vi.mocked(toast.error).mock.lastCall! as unknown as [string, { action: { label: string; onClick: () => void } }];
    expect([message, options.action.label]).toEqual([SAVE_ERROR, 'Reintentar']);
    options.action.onClick();
    options.action.onClick();
    await waitFor(() => expect(updatePurchaseAction).toHaveBeenCalledTimes(2));
    expect(vi.mocked(updatePurchaseAction).mock.lastCall![1].name).toBe('Botas');
  });

  it.each([['sin', inThree], ['con', charged]])('%s cobros: mientras guarda no se puede tocar nada', async (_, purchase) => {
    let answer!: (r: { ok: false; error: string }) => void;
    vi.mocked(updatePurchaseAction).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await show(purchase);
    await retype('Nombre', 'Botas');
    await press('Guardar');
    const name = box('Nombre');
    await waitFor(() => expect(name.matches('fieldset:disabled *')).toBe(true));
    for (const select of screen.getAllByRole('combobox')) expect((select as HTMLButtonElement).disabled).toBe(true);
    for (const radio of screen.queryAllByRole('radio')) expect((radio as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(name, ' rojas');
    answer({ ok: false, error: 'Compra no encontrada' });
    expect((await screen.findByRole('alert')).textContent).toBe('Compra no encontrada');
    expect(name.value).toBe('Botas');
    expect(document.activeElement).toBe(button('Guardar'));
  });

  it('sin conexión no deja guardar ni eliminar', async () => {
    online.useOnline.mockReturnValue(false);
    await show(single);
    expect([button('Guardar').disabled, button('Eliminar').disabled]).toEqual([true, true]);
  });
});

describe('PurchaseSheet con cobros', () => {
  it('solo ofrece nombre, categoría e importe de la cuota', async () => {
    await show(charged, { installmentId: 'i2' });
    expect(screen.getAllByRole('textbox')).toEqual([box('Nombre'), box('Importe de la cuota (€)')]);
    expect(screen.getAllByRole('combobox')).toEqual([screen.getByRole('combobox', { name: 'Categoría' })]);
    expect(screen.queryByLabelText('Fecha de la compra')).toBeNull();
    expect(labels('radio')).toEqual([]);
  });

  it('nombre y categoría: conserva fecha, total y cuotas', async () => {
    const onDone = await show(charged, { installmentId: 'i2' });
    await retype('Nombre', 'Botas');
    await choose('Categoría', 'Ocio');
    await press('Guardar');
    expect(updatePurchaseAction).toHaveBeenCalledExactlyOnceWith('p1', { ...input, purchaseDate: '2026-12-30', installments: 3, name: 'Botas', categoryId: 'ocio' });
    expect(updateInstallmentAmountAction).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it.each([['Solo esta', 'one'], ['Esta y las siguientes', 'following']] as const)('al cambiar el importe pregunta: «%s»', async (label, scope) => {
    const onDone = await show(charged, { installmentId: 'i2' });
    await retype('Importe de la cuota (€)', '21,50');
    expect(labels('radio')).toEqual(['Solo esta', 'Esta y las siguientes']);
    await press('Guardar');
    expect(screen.getByRole('alert').textContent).toBe('Elige a qué cuotas se aplica.');
    expect(updateInstallmentAmountAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: label }));
    await press('Guardar');
    expect(updateInstallmentAmountAction).toHaveBeenCalledExactlyOnceWith('i2', 2150, scope);
    expect(updatePurchaseAction).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it('si vuelve al importe de antes, ya no pregunta', async () => {
    await show(charged, { installmentId: 'i2' });
    await retype('Importe de la cuota (€)', '21,50');
    await press('Guardar');
    await retype('Importe de la cuota (€)', '20');
    expect(labels('radio')).toEqual([]);
    await retype('Nombre', 'Botas');
    await press('Guardar');
    await waitFor(() => expect(updatePurchaseAction).toHaveBeenCalledOnce());
    expect(updateInstallmentAmountAction).not.toHaveBeenCalled();
  });

  it('en la última cuota no hay siguientes: no pregunta', async () => {
    await show(charged, { installmentId: 'i3' });
    await retype('Importe de la cuota (€)', '21');
    expect(labels('radio')).toEqual([]);
    await press('Guardar');
    expect(updateInstallmentAmountAction).toHaveBeenCalledExactlyOnceWith('i3', 2100, 'one');
  });

  it('un pago completo cobrado habla del importe, no de cuotas', async () => {
    await show({ ...single, charged: true });
    await retype('Importe (€)', '55');
    await press('Guardar');
    expect(updateInstallmentAmountAction).toHaveBeenCalledExactlyOnceWith('i1', 5500, 'one');
  });

  it('si se guarda el nombre pero no el importe, al reintentar no repite el nombre', async () => {
    vi.mocked(updateInstallmentAmountAction).mockRejectedValueOnce(new Error('red'));
    const onDone = await show(charged, { installmentId: 'i3' });
    await retype('Nombre', 'Botas');
    await retype('Importe de la cuota (€)', '21');
    await press('Guardar');
    await press((await screen.findByRole('button', { name: 'Reintentar' })).textContent!);
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(updatePurchaseAction).toHaveBeenCalledOnce();
    expect(updateInstallmentAmountAction).toHaveBeenCalledTimes(2);
  });
});

describe('PurchaseSheet: eliminar', () => {
  it.each([
    [single, 'Se quitará la compra entera.'],
    [{ ...charged, hasClosed: true }, 'Se conservan las cuotas de meses cerrados y se quitan las demás.'],
  ])('pide confirmación', async (purchase, text) => {
    const onDone = await show(purchase);
    await press('Eliminar');
    const dialog = within(await screen.findByRole('dialog', { name: '¿Eliminar Zapatillas?' }));
    expect(dialog.getByText(text)).toBeTruthy();
    expect(deletePurchaseAction).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Eliminar' }));
    expect(deletePurchaseAction).toHaveBeenCalledExactlyOnceWith('p1');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Zapatillas eliminada.');
  });

  it('desde el gesto pregunta directamente; cancelar no elimina', async () => {
    const onDone = await show(single, { intent: 'delete' });
    await screen.findByText('Se quitará la compra entera.');
    expect(screen.queryByRole('textbox')).toBeNull();
    await press('Cancelar');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(deletePurchaseAction).not.toHaveBeenCalled();
  });

  it('si falla, la pregunta sigue abierta con el error', async () => {
    vi.mocked(deletePurchaseAction).mockRejectedValueOnce(new Error('red'));
    const onDone = await show(single, { intent: 'delete' });
    await screen.findByText('Se quitará la compra entera.');
    await press('Eliminar');
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    expect(onDone).not.toHaveBeenCalled();
    await press('Reintentar');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });
});

describe('PurchaseSheet: carga', () => {
  const render_ = (intent: 'edit' | 'delete') => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}>
      <PurchaseSheet entry={entryView({ id: 'e1', name: 'Zapatillas', purchaseId: 'p1', installmentId: 'i1' })} catalog={catalog} ym="2027-01" intent={intent} onDone={vi.fn()} />
    </QueryClientProvider>,
  );

  it('no deja eliminar hasta saber qué se conserva', () => {
    vi.mocked(getPurchaseAction).mockReturnValue(new Promise(() => {}));
    render_('delete');
    expect(screen.getByText('Cargando la compra…')).toBeTruthy();
    expect(button('Eliminar').disabled).toBe(true);
  });

  it('si falla la conexión, lo dice y se puede reintentar', async () => {
    vi.mocked(getPurchaseAction).mockRejectedValue(new Error('red'));
    render_('edit');
    expect((await screen.findByRole('alert')).textContent).toBe('No se ha podido cargar la compra. Revisa la conexión.');
    vi.mocked(getPurchaseAction).mockResolvedValue({ ok: true, purchase: single });
    await press('Reintentar');
    expect(await screen.findByRole('textbox', { name: 'Nombre' })).toBeTruthy();
  });

  it('si ya no existe, lo dice sin ofrecer reintentar', async () => {
    vi.mocked(getPurchaseAction).mockResolvedValue({ ok: false, error: 'Compra no encontrada' });
    render_('edit');
    expect((await screen.findByRole('alert')).textContent).toBe('Compra no encontrada');
    expect(getPurchaseAction).toHaveBeenCalledOnce();
    expect(labels('button')).toEqual(['Cerrar']);
  });
});
