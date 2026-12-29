// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { convertEntryToPurchaseAction } from '@/features/cards/server/actions';
import type { Catalog } from '@/features/catalog/server/catalog';
import type { EntryView } from '@/features/month/domain/month-view';
import { SAVE_ERROR } from '@/features/month/save-error';
import { entryView } from '@/test/month-view';
import { EditEntrySheet } from './edit-entry-sheet';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/cards/server/actions', () => ({ convertEntryToPurchaseAction: vi.fn() }));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  // Radix Select los necesita y jsdom no los tiene.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => { online.useOnline.mockReturnValue(true); });
afterEach(cleanup);

const catalog: Catalog = {
  categories: [
    { id: 'piso', name: 'Piso', kind: 'expense' },
    { id: 'ocio', name: 'Ocio', kind: 'expense' },
    { id: 'ingresos', name: 'Ingresos', kind: 'income' },
  ],
  accounts: [
    { id: 'bbva', name: 'BBVA', type: 'checking', chargeDay: null },
    { id: 'trade', name: 'Trade', type: 'savings', chargeDay: null },
    { id: 'visa', name: 'Visa', type: 'credit_card', chargeDay: 5 },
    { id: 'amex', name: 'Amex', type: 'credit_card', chargeDay: 5 },
  ],
};
const gym = entryView({ id: 'e1', name: 'Gym', amountCents: 3000, categoryId: 'piso', categoryName: 'Piso', accountId: 'bbva' });
const loan = entryView({ ...gym, name: 'Préstamo a Juan', kind: 'loan_out', origin: 'loan' });

function show(entry: EntryView) {
  const props = { onOpenChange: vi.fn(), onSave: vi.fn(), onDelete: vi.fn() };
  const qc = new QueryClient();
  const sheet = (e: EntryView) => (
    <QueryClientProvider client={qc}><EditEntrySheet open entry={e} catalog={catalog} ym="2027-01" {...props} /></QueryClientProvider>
  );
  const { rerender } = render(sheet(entry));
  return { ...props, change: (e: EntryView) => rerender(sheet(e)) };
}
const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const select = (name: string) => screen.getByRole('combobox', { name });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const retype = async (name: string, text: string) => {
  await userEvent.clear(field(name));
  if (text) await userEvent.type(field(name), text);
};
const choose = async (name: string, option: string) => {
  await userEvent.click(select(name));
  await userEvent.click(screen.getByRole('option', { name: option }));
};
const optionsOf = async (name: string) => {
  await userEvent.click(select(name));
  return screen.getAllByRole('option').map((o) => o.textContent);
};

describe('EditEntrySheet', () => {
  it('precarga los cuatro campos y guarda el cambio', async () => {
    const { onSave, onOpenChange } = show(gym);
    expect(screen.getByRole('dialog', { name: 'Editar Gym' })).toBeTruthy();
    expect(field('Nombre').value).toBe('Gym');
    expect(field('Importe (€)').value).toBe('30,00');
    expect(select('Categoría').textContent).toBe('Piso');
    expect(select('Cuenta').textContent).toBe('BBVA');

    await retype('Nombre', ' Gimnasio ');
    await retype('Importe (€)', '35,50');
    await choose('Categoría', 'Ocio');
    await choose('Cuenta', 'Trade');
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ name: 'Gimnasio', amountCents: 3550, categoryId: 'ocio', accountId: 'trade' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('sin cambios, Guardar solo cierra', async () => {
    const { onSave, onOpenChange } = show(gym);
    await userEvent.click(button('Guardar'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('no guarda sin nombre o con un importe que no se entiende', async () => {
    const { onSave } = show(gym);
    await retype('Nombre', '');
    await retype('Importe (€)', 'abc');
    await userEvent.click(button('Guardar'));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'Escribe un nombre.', 'Escribe un importe, por ejemplo 52,00.',
    ]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('no guarda un nombre de más de 80 caracteres', async () => {
    const { onSave, onOpenChange } = show(gym);
    await retype('Nombre', 'a'.repeat(81));
    await userEvent.click(button('Guardar'));
    expect(screen.getByRole('alert').textContent).toBe('El nombre es demasiado largo.');
    expect(onOpenChange).not.toHaveBeenCalled();
    await retype('Nombre', ` ${'a'.repeat(80)} `);
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('al cambiar de partida no arrastra lo escrito en la anterior', async () => {
    const { change } = show(gym);
    await retype('Nombre', 'A medias');
    change(entryView({ ...gym, id: 'e2', name: 'Spotify', amountCents: 1199 }));
    expect(field('Nombre').value).toBe('Spotify');
    expect(field('Importe (€)').value).toBe('11,99');
  });

  it('al abrirse, el foco va a la hoja y no a un campo, y no sale de ella', async () => {
    show(gym);
    const sheet = screen.getByRole('dialog');
    expect(document.activeElement).toBe(sheet);
    await userEvent.tab();
    expect(document.activeElement).toBe(field('Nombre'));
    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    expect(sheet.contains(document.activeElement)).toBe(true);
  });

  it('conserva la subcategoría, que no está en el catálogo', async () => {
    const { onSave } = show(entryView({ ...gym, categoryId: 'luz', categoryName: 'Luz' }));
    expect(select('Categoría').textContent).toBe('Luz');
    await retype('Importe (€)', '31');
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledWith({ name: 'Gym', amountCents: 3100, categoryId: 'luz', accountId: 'bbva' });
  });

  it('un ingreso solo ofrece categorías de ingreso', async () => {
    show(entryView({ ...gym, kind: 'income', categoryId: 'ingresos', categoryName: 'Ingresos' }));
    expect(await optionsOf('Categoría')).toEqual(['Ingresos']);
  });

  it('un ingreso puntual no ofrece tarjetas', async () => {
    show(entryView({ ...gym, kind: 'income', categoryId: 'ingresos', categoryName: 'Ingresos' }));
    expect(await optionsOf('Cuenta')).toEqual(['BBVA', 'Trade']);
  });

  it('una recurrente ofrece todas las cuentas', async () => {
    show(entryView({ ...gym, origin: 'recurring', recurringItemId: 'r1' }));
    expect(await optionsOf('Cuenta')).toEqual(['BBVA', 'Trade', 'Visa', 'Amex']);
  });

  it('de un préstamo solo se edita el importe, mayor que 0', async () => {
    const { onSave } = show(loan);
    expect(screen.getAllByRole('textbox')).toEqual([field('Importe (€)')]);
    expect(screen.queryByRole('combobox')).toBeNull();
    await retype('Importe (€)', '0');
    await userEvent.click(button('Guardar'));
    expect(screen.getByRole('alert').textContent).toBe('Escribe un importe mayor que 0.');
    await retype('Importe (€)', '40');
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ name: 'Préstamo a Juan', amountCents: 4000, categoryId: 'piso', accountId: 'bbva' });
  });

  it.each([
    ['cobrado', 'Juan', 'Este préstamo ya está cobrado. Para cambiarlo, elimina antes la devolución.'],
    ['sin enlazar', null, 'Este préstamo no se puede editar aquí.'],
  ])('un préstamo %s lo explica, sin campos, Guardar ni Eliminar', (_, loanPerson, text) => {
    show({ ...loan, locked: true, deletable: false, loanPerson });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cerrar']);
  });

  it('una devolución solo se puede eliminar', async () => {
    const { onDelete } = show({ ...loan, kind: 'loan_repayment', name: 'Juan te devuelve', locked: true, loanPerson: 'Juan' });
    expect(screen.getByText('La devolución no se edita. Si la eliminas, el préstamo vuelve a estar pendiente.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Eliminar', 'Cerrar']);
    await userEvent.click(button('Eliminar'));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('«Eliminar» va al final, tras Guardar', async () => {
    const { onDelete } = show(gym);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.slice(-3)).toEqual(['Guardar', 'Eliminar', 'Cerrar']);
    await userEvent.click(button('Eliminar'));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('si se pierde la conexión con la hoja abierta, no deja guardar ni eliminar', () => {
    online.useOnline.mockReturnValue(false);
    show(gym);
    expect(button('Guardar').disabled).toBe(true);
    expect(button('Eliminar').disabled).toBe(true);
  });
});

describe('EditEntrySheet: pasar un puntual a la tarjeta', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') });
    vi.mocked(convertEntryToPurchaseAction).mockResolvedValue({ ok: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('pide la fecha, avisa si pasa a otro mes y lo convierte en compra', async () => {
    const { onSave, onOpenChange } = show(gym);
    await choose('Cuenta', 'Visa');
    const date = screen.getByLabelText('Fecha de la compra') as HTMLInputElement;
    expect(date.value).toBe('2027-01-10');
    expect(screen.getByText('Pasará a Febrero')).toBeTruthy();
    fireEvent.change(date, { target: { value: '2027-01-04' } });
    expect(screen.queryByText(/^Pasará a/)).toBeNull();
    fireEvent.change(date, { target: { value: '2027-01-09' } });
    await userEvent.click(button('Guardar'));
    expect(convertEntryToPurchaseAction).toHaveBeenCalledExactlyOnceWith('e1', {
      accountId: 'visa', categoryId: 'piso', name: 'Gym', purchaseDate: '2027-01-09', totalCents: 3000, installments: 1,
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false));
    expect(onSave).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Gym cuenta en Febrero.');
  });

  it('si el servidor lo rechaza, sigue abierta con lo escrito', async () => {
    const error = 'Enero 2027 está cerrado. Cambia la fecha o reabre el mes.';
    vi.mocked(convertEntryToPurchaseAction).mockResolvedValue({ ok: false, error });
    const { onOpenChange } = show(gym);
    await retype('Nombre', 'Gimnasio');
    await choose('Cuenta', 'Visa');
    await userEvent.click(button('Guardar'));
    expect((await screen.findByRole('alert')).textContent).toBe(error);
    expect(field('Nombre').value).toBe('Gimnasio');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('mientras se convierte no se puede tocar nada; si falla, se ve el error y se conserva lo escrito', async () => {
    let fail!: (e: Error) => void;
    vi.mocked(convertEntryToPurchaseAction).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    show(gym);
    await choose('Cuenta', 'Visa');
    await userEvent.click(button('Guardar'));
    const date = screen.getByLabelText('Fecha de la compra') as HTMLInputElement;
    await waitFor(() => expect(date.matches('fieldset:disabled *')).toBe(true));
    await userEvent.type(date, '2027-01-04');
    await userEvent.click(select('Cuenta'));
    expect(screen.queryByRole('option')).toBeNull();
    fail(new Error('red'));
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    expect([date.value, select('Cuenta').textContent]).toEqual(['2027-01-10', 'Visa']);
    expect(document.activeElement).toBe(button('Reintentar'));
  });

  it('con una tarjeta elegida, la descripción ya no dice que solo está en este mes', async () => {
    show(gym);
    expect(screen.getByRole('dialog', { description: 'Solo está en este mes.' })).toBeTruthy();
    await choose('Cuenta', 'Visa');
    expect(screen.getByRole('dialog', { description: 'La compra cuenta en el mes en que se cobra.' })).toBeTruthy();
    await choose('Cuenta', 'BBVA');
    expect(screen.getByRole('dialog', { description: 'Solo está en este mes.' })).toBeTruthy();
  });

  it('un puntual que ya estaba en una tarjeta se guarda como partida mientras no cambie de cuenta', async () => {
    const { onSave } = show(entryView({ ...gym, accountId: 'visa' }));
    expect(screen.queryByLabelText('Fecha de la compra')).toBeNull();
    await retype('Importe (€)', '31');
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ name: 'Gym', amountCents: 3100, categoryId: 'piso', accountId: 'visa' });
    expect(convertEntryToPurchaseAction).not.toHaveBeenCalled();
  });

  it('una recurrente cambia a la tarjeta sin pasar a compra', async () => {
    const { onSave } = show(entryView({ ...gym, origin: 'recurring', recurringItemId: 'r1' }));
    await choose('Cuenta', 'Visa');
    expect(screen.queryByLabelText('Fecha de la compra')).toBeNull();
    await userEvent.click(button('Guardar'));
    expect(onSave).toHaveBeenCalledOnce();
  });
});

describe('desglosar un pago a plazos', () => {
  const plan = entryView({ ...gym, name: 'Tarjeta', origin: 'plan', recurringItemId: 'r1' });

  it('«Desglosar en compras» solo sale en un gasto a plazos', () => {
    const { change } = show(plan);
    expect(button('Desglosar en compras')).toBeTruthy();
    for (const other of [
      gym, loan, entryView({ ...gym, origin: 'recurring', recurringItemId: 'r1' }),
      entryView({ ...plan, kind: 'income', categoryId: 'ingresos' }),
    ]) {
      change(other);
      expect(screen.queryByRole('button', { name: 'Desglosar en compras' })).toBeNull();
    }
  });

  it('abre el desglose en lugar de la hoja y, al cerrarlo, se cierra todo', async () => {
    const { onOpenChange } = show(plan);
    await userEvent.click(button('Desglosar en compras'));
    expect(screen.getByRole('dialog', { name: 'Desglosar Tarjeta' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Editar Tarjeta' })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    await userEvent.click(button('Cerrar'));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('sin conexión no se puede abrir', () => {
    online.useOnline.mockReturnValue(false);
    show(plan);
    expect(button('Desglosar en compras').disabled).toBe(true);
  });

  it('con cambios sin guardar no se puede abrir y dice por qué', async () => {
    const help = 'Guarda los cambios antes de desglosar.';
    show(plan);
    expect(screen.queryByText(help)).toBeNull();
    await retype('Nombre', 'Tarjeta nueva');
    expect(button('Desglosar en compras').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Desglosar en compras', description: help })).toBeTruthy();
    await retype('Nombre', 'Tarjeta');
    expect(button('Desglosar en compras').disabled).toBe(false);
    expect(screen.queryByText(help)).toBeNull();
  });
});
