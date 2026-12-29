// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Catalog } from '@/features/catalog/server/catalog';
import type { EntryView } from '@/features/month/domain/month-view';
import { entryView } from '@/test/month-view';
import { EditEntrySheet } from './edit-entry-sheet';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);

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
    { id: 'bbva', name: 'BBVA', type: 'checking' },
    { id: 'trade', name: 'Trade', type: 'savings' },
    { id: 'visa', name: 'Visa', type: 'credit_card' },
    { id: 'amex', name: 'Amex', type: 'credit_card' },
  ],
};
const gym = entryView({ id: 'e1', name: 'Gym', amountCents: 3000, categoryId: 'piso', categoryName: 'Piso', accountId: 'bbva' });
const loan = entryView({ ...gym, name: 'Préstamo a Juan', kind: 'loan_out', origin: 'loan' });

function show(entry: EntryView) {
  const props = { onOpenChange: vi.fn(), onSave: vi.fn(), onDelete: vi.fn() };
  const sheet = (e: EntryView) => <EditEntrySheet open entry={e} catalog={catalog} {...props} />;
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

  it('un puntual no ofrece tarjetas, salvo la que ya tiene', async () => {
    show(gym);
    expect(await optionsOf('Cuenta')).toEqual(['BBVA', 'Trade']);
    cleanup();
    show(entryView({ ...gym, accountId: 'visa' }));
    expect(await optionsOf('Cuenta')).toEqual(['BBVA', 'Trade', 'Visa']);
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
