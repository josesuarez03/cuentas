// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recomputeView, type MonthViewBase } from '@/features/month/domain/month-view';
import { entryView } from '@/test/month-view';
import { CategoryList } from './category-list';

afterEach(cleanup);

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
  const onAmountChange = vi.fn();
  render(<CategoryList view={recomputeView({ ...base, ...over })} onAmountChange={onAmountChange} />);
  return onAmountChange;
};
const header = (name: RegExp) => screen.getByRole('button', { name });
/** Abre el grupo y devuelve su contenido. */
const open = async (name: RegExp) => {
  await userEvent.click(header(name));
  return within(screen.getByRole('region', { name }));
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
    expect(rows.queryByRole('button')).toBeNull();
  });

  it('con varias tarjetas, cada próximo recibo lleva su nombre', () => {
    show({ nextStatements: [base.nextStatements[0], { ...base.nextStatements[0], accountId: 'amex', name: 'Amex' }] });
    expect(header(/^Próximo recibo · Tarjeta BBVA/)).toBeTruthy();
    expect(header(/^Próximo recibo · Amex/)).toBeTruthy();
  });

  it('se edita el importe de una suscripción, pero no el de una cuota', async () => {
    const onAmountChange = show();
    const rows = await open(/^Tarjeta BBVA/);
    expect(rows.getByText('−89,66 €')).toBeTruthy();
    expect(rows.queryByRole('button', { name: 'Editar importe de Móvil' })).toBeNull();
    await userEvent.click(rows.getByRole('button', { name: 'Editar importe de Spotify' }));
    const input = rows.getByRole('textbox', { name: 'Importe de Spotify' });
    await userEvent.clear(input);
    await userEvent.type(input, '12,99{Enter}');
    expect(onAmountChange).toHaveBeenCalledWith('c2', 1299);
  });
});
