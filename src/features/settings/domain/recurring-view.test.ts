import { describe, expect, it } from 'vitest';
import { filterRecurringByName, installmentRows, recurringFrequencyNote, recurringRows, sortRecurringByName } from './recurring-view';
import type { SettingsPurchase, SettingsRecurring, SettingsView } from './types';

const base: SettingsRecurring = {
  id: 'r1', name: 'Luz', kind: 'expense', categoryId: 'c1', categoryLabel: 'Piso › Luz',
  accountId: 'a1', accountName: 'BBVA principal', amountCents: 6000, frequency: 'monthly', startMonth: '2026-01',
  anchorMonth: null, installmentsTotal: null, paydayDay: null, paydayRule: 'before', active: true,
  currentInstallment: null, remainingInstallments: null,
};

describe('recurringFrequencyNote', () => {
  it('nota por frecuencia', () => {
    expect(recurringFrequencyNote({ ...base, frequency: 'monthly' })).toBe('Mensual');
    expect(recurringFrequencyNote({ ...base, kind: 'income', paydayDay: 27 })).toBe('Mensual · cobro el día 27 o el hábil anterior');
    expect(recurringFrequencyNote({ ...base, kind: 'income', paydayDay: 27, paydayRule: 'after' })).toBe('Mensual · cobro el día 27 o el hábil siguiente');
    expect(recurringFrequencyNote({ ...base, frequency: 'bimonthly' })).toBe('Cada 2 meses');
    expect(recurringFrequencyNote({ ...base, frequency: 'annual', anchorMonth: 3 })).toBe('Anual, en marzo');
    expect(recurringFrequencyNote({ ...base, frequency: 'installments', installmentsTotal: 6, currentInstallment: 3, remainingInstallments: 3 })).toBe('Cuota 3 de 6 · quedan 3');
    expect(recurringFrequencyNote({ ...base, frequency: 'installments', installmentsTotal: 6, currentInstallment: null, remainingInstallments: 0 })).toBe('A plazos · terminada');
  });

  it('cuotas que aún no han empezado', () => {
    expect(recurringFrequencyNote({ ...base, frequency: 'installments', startMonth: '2026-12', installmentsTotal: 6, currentInstallment: null, remainingInstallments: 6 })).toBe('A plazos · empieza en diciembre');
  });
});

describe('recurringRows e installmentRows', () => {
  const plan = (id: string, name: string, over: Partial<SettingsRecurring> = {}): SettingsRecurring => ({
    ...base, id, name, frequency: 'installments', installmentsTotal: 6, currentInstallment: 3, remainingInstallments: 3, ...over,
  });
  const buy = (id: string, name: string, over: Partial<SettingsPurchase> = {}): SettingsPurchase => ({
    id, name, categoryLabel: 'Otros', accountName: 'Tarjeta BBVA', amountCents: 8966, installmentsTotal: 3,
    startMonth: '2026-12', currentInstallment: 2, remainingInstallments: 1, month: '2027-01', ...over,
  });
  const view = {
    recurring: [plan('p1', 'Portátil'), { ...base, id: 'r1', name: 'Luz' }, plan('p2', 'Armario', { currentInstallment: null, remainingInstallments: 0 })],
    purchases: [
      buy('c1', 'Móvil'), buy('c2', 'Abrigo', { currentInstallment: 3, remainingInstallments: 0 }),
      buy('c3', 'Bici', { currentInstallment: null, remainingInstallments: 0 }),
      buy('c4', 'Zapatillas', { startMonth: '2027-02', currentInstallment: null, remainingInstallments: 3 }),
    ],
  } as unknown as SettingsView;

  it('en Recurrentes no hay nada a cuotas', () => {
    expect(recurringRows(view).map((r) => [r.name, r.note])).toEqual([['Luz', 'Mensual']]);
  });

  it('en Cuotas van las compras y los pagos a plazos, por nombre y con los terminados al final', () => {
    expect(installmentRows(view).map((r) => [r.name, r.note, r.finished])).toEqual([
      ['Abrigo', 'Cuota 3 de 3 · quedan 0', false],
      ['Móvil', 'Cuota 2 de 3 · quedan 1', false],
      ['Portátil', 'Cuota 3 de 6 · quedan 3', false],
      ['Zapatillas', 'A plazos · empieza en febrero', false],
      ['Armario', 'A plazos · terminada', true],
      ['Bici', 'A plazos · terminada', true],
    ]);
  });

  it('solo los pagos a plazos llevan la recurrente que se edita', () => {
    expect(installmentRows(view).filter((r) => r.item).map((r) => r.name)).toEqual(['Portátil', 'Armario']);
  });

  it('una respuesta guardada sin conexión de una versión anterior, sin compras, no falla', () => {
    expect(installmentRows({ ...view, purchases: undefined } as unknown as SettingsView).map((r) => r.name)).toEqual(['Portátil', 'Armario']);
  });
});

describe('sortRecurringByName', () => {
  const named = (id: string, name: string, kind: SettingsRecurring['kind'] = 'expense') => ({ ...base, id, name, kind });

  it('orden alfabético en español sin distinguir acentos ni mayúsculas', () => {
    const items = [named('1', 'Luz'), named('2', 'agua'), named('3', 'Ágata'), named('4', 'Gimnasio'), named('5', 'Alquiler')];
    expect(sortRecurringByName(items).map((r) => r.name)).toEqual(['Ágata', 'agua', 'Alquiler', 'Gimnasio', 'Luz']);
  });

  it('mezcla ingresos y gastos (la lista no tiene grupos) y no cambia el array original', () => {
    const items = [named('1', 'Nómina', 'income'), named('2', 'Internet')];
    expect(sortRecurringByName(items).map((r) => r.name)).toEqual(['Internet', 'Nómina']);
    expect(items.map((r) => r.name)).toEqual(['Nómina', 'Internet']);
  });

  it('la ñ va después de la n', () => {
    expect(sortRecurringByName([named('1', 'Ñu'), named('2', 'Nube'), named('3', 'Oro')]).map((r) => r.name)).toEqual(['Nube', 'Ñu', 'Oro']);
  });
});

describe('filterRecurringByName', () => {
  const items = [{ ...base, id: '1', name: 'Agua' }, { ...base, id: '2', name: 'Ágata' }, { ...base, id: '3', name: 'Nómina' }];

  it('sin texto (o solo espacios) devuelve todo', () => {
    expect(filterRecurringByName(items, '')).toEqual(items);
    expect(filterRecurringByName(items, '   ')).toEqual(items);
  });

  it('ignora acentos y mayúsculas, en ambos sentidos', () => {
    expect(filterRecurringByName(items, 'NOMINA').map((r) => r.name)).toEqual(['Nómina']);
    expect(filterRecurringByName(items, 'ága').map((r) => r.name)).toEqual(['Ágata']);
    expect(filterRecurringByName(items, 'ag').map((r) => r.name)).toEqual(['Agua', 'Ágata']);
    expect(filterRecurringByName(items, ' mina ').map((r) => r.name)).toEqual(['Nómina']);
  });

  it('sin coincidencias devuelve una lista vacía', () => {
    expect(filterRecurringByName(items, 'luz')).toEqual([]);
  });
});
