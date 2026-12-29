// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { recomputeView, type MonthViewBase } from '@/features/month/domain/month-view';
import { entryView } from '@/test/month-view';
import { CategoryList } from './category-list';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);

beforeAll(() => {
  window.matchMedia ??= ((media: string) => ({ matches: false, media })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo ??= () => {};
});
afterEach(() => { cleanup(); online.useOnline.mockReturnValue(true); });

const phone = { name: 'Móvil', amountCents: 8966, origin: 'purchase', purchaseId: 'p1' } as const;
const base: MonthViewBase = {
  yearMonth: '2027-01', status: 'open', pockets: [], funds: [], split: [],
  categories: [{ id: 'piso', name: 'Piso', totalCents: 0, entries: [entryView({ id: 'e1', name: 'Alquiler', amountCents: 48000 })] }],
  cards: [{ accountId: 'visa', name: 'Tarjeta BBVA', chargeOn: '2027-01-05', totalCents: 0, entries: [
    entryView({ ...phone, id: 'c1', note: 'Cuota 2 de 3 · Otros', installmentId: 'i2' }),
    entryView({ id: 'c2', name: 'Spotify', note: 'Mensual · Suscripciones', amountCents: 1199, origin: 'recurring' }),
  ] }],
  nextStatements: [{ accountId: 'visa', name: 'Tarjeta BBVA', chargeOn: '2027-02-05', totalCents: 0, entries: [
    entryView({ ...phone, id: 'i3', note: 'Cuota 3 de 3 · Otros', installmentId: 'i3' }),
  ] }],
};
const show = (over: Partial<MonthViewBase> = {}) => {
  const on = { onEdit: vi.fn(), onDelete: vi.fn(), onPurchase: vi.fn() };
  render(<CategoryList view={recomputeView({ ...base, ...over })} {...on} />);
  return on;
};
const header = (name: RegExp) => screen.getByRole('button', { name });
/** Abre el grupo y devuelve su contenido. */
const open = async (name: RegExp) => {
  await userEvent.click(header(name));
  return within(screen.getByRole('region', { name }));
};

type Rows = Awaited<ReturnType<typeof open>>;
/** Desliza la fila y elige una de sus acciones. */
const swipeAnd = async (rows: Rows, name: string, action: string) => {
  const track = rows.getByRole('button', { name: `Editar ${name}` }).parentElement!;
  track.scrollLeft = 160;
  fireEvent.scroll(track);
  await userEvent.click(within(track).getByRole('button', { name: action }));
};

describe('CategoryList: tarjeta', () => {
  it('va tras las categorías, con el próximo recibo debajo', () => {
    show();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Piso'), expect.stringContaining('Tarjeta BBVA'), expect.stringContaining('Próximo recibo'),
    ]);
  });

  it('la cabecera dice cuándo se cobra y cuánto resta', () => {
    show();
    expect(header(/^Tarjeta BBVA/).textContent).toBe('Tarjeta BBVASe cobra el 5 ene−101,65\u00a0€');
  });

  it('el próximo recibo avisa de que no resta y va sin signo, también en sus filas', async () => {
    show();
    expect(header(/^Próximo recibo/).textContent).toBe('Próximo recibo5 feb · no resta aún89,66\u00a0€');
    const rows = await open(/^Próximo recibo/);
    expect(rows.getByText('Cuota 3 de 3 · Otros')).toBeTruthy();
    expect(rows.getByText('89,66 €')).toBeTruthy();
  });

  it('con varias tarjetas, cada próximo recibo lleva su nombre', () => {
    show({ nextStatements: [base.nextStatements[0], { ...base.nextStatements[0], accountId: 'amex', name: 'Amex' }] });
    expect(header(/^Próximo recibo · Tarjeta BBVA/)).toBeTruthy();
    expect(header(/^Próximo recibo · Amex/)).toBeTruthy();
  });

  it('una suscripción se edita desde su fila', async () => {
    const { onEdit, onPurchase } = show();
    const rows = await open(/^Tarjeta BBVA/);
    await userEvent.click(rows.getByRole('button', { name: 'Editar Spotify' }));
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'c2' }));
    expect(onPurchase).not.toHaveBeenCalled();
  });

  it.each([[/^Tarjeta BBVA/, 'c1'], [/^Próximo recibo/, 'i3']])('una compra en %s lo manda todo a onPurchase', async (group, id) => {
    const on = show();
    const rows = await open(group);
    await userEvent.click(rows.getByRole('button', { name: 'Editar Móvil' }));
    for (const action of ['Editar', 'Eliminar']) await swipeAnd(rows, 'Móvil', action);
    expect(on.onPurchase.mock.calls.map(([e, intent]) => [e.id, intent])).toEqual([[id, 'edit'], [id, 'edit'], [id, 'delete']]);
    expect(on.onEdit).not.toHaveBeenCalled();
    expect(on.onDelete).not.toHaveBeenCalled();
  });
});

describe('CategoryList: gestos', () => {
  it('deslizar ofrece Editar y Eliminar', async () => {
    const on = show();
    const rows = await open(/^Piso/);
    for (const action of ['Editar', 'Eliminar']) await swipeAnd(rows, 'Alquiler', action);
    expect(on.onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'e1' }));
    expect(on.onDelete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'e1' }));
  });

  it('un préstamo bloqueado no ofrece acciones al deslizar', async () => {
    show({ categories: [{ ...base.categories[0], entries: [entryView({ id: 'l1', name: 'Préstamo a Juan', kind: 'loan_out', origin: 'loan', locked: true, deletable: false })] }] });
    const rows = await open(/^Piso/);
    expect(rows.getAllByRole('button', { hidden: true })).toEqual([rows.getByRole('button', { name: 'Editar Préstamo a Juan' })]);
  });

  it('una devolución solo ofrece «Eliminar» al deslizar', async () => {
    const entry = entryView({ id: 'l2', name: 'Juan te devuelve', kind: 'loan_repayment', origin: 'loan', locked: true, loanPerson: 'Juan' });
    const { onDelete } = show({ categories: [{ ...base.categories[0], entries: [entry] }] });
    const rows = await open(/^Piso/);
    expect(rows.getAllByRole('button', { hidden: true }).map((b) => b.textContent)).toEqual([expect.stringContaining('Juan te devuelve'), 'Eliminar']);
    await swipeAnd(rows, 'Juan te devuelve', 'Eliminar');
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(entry);
  });

  it.each(['mes cerrado', 'sin conexión'])('%s: filas sin interacción', async (why) => {
    if (why === 'sin conexión') online.useOnline.mockReturnValue(false);
    show(why === 'mes cerrado' ? { status: 'closed' } : {});
    for (const group of [/^Piso/, /^Tarjeta BBVA/, /^Próximo recibo/]) {
      expect((await open(group)).queryAllByRole('button', { hidden: true })).toEqual([]);
    }
  });
});
