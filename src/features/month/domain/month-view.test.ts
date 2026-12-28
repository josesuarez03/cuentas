import { describe, expect, it } from 'vitest';
import { entryView } from '@/test/month-view';
import {
  isMonthEmpty, mapEntries, pocketProgress, recomputeView, withEntryAmount, withFundSpend, withIncomeConfirmed, withPocketExpense,
  type MonthViewBase,
} from './month-view';

const base: MonthViewBase = {
  yearMonth: '2026-11',
  status: 'open',
  categories: [
    { id: 'ing', name: 'Ingresos', totalCents: 0, entries: [
      entryView({ id: 'e1', kind: 'income', name: 'Nómina', note: 'Pendiente · Mensual · BBVA principal', amountCents: 187000, status: 'pending' }),
    ] },
    { id: 'piso', name: 'Piso', totalCents: 0, entries: [
      entryView({ id: 'e2', kind: 'expense', name: 'Alquiler', note: 'Mensual · BBVA principal', amountCents: 48000, status: null }),
      entryView({ id: 'e3', kind: 'expense', name: 'Luz', note: 'Mensual · BBVA principal', amountCents: 4500, status: null }),
    ] },
  ],
  cards: [],
  nextStatements: [],
  pockets: [{ id: 'p', name: 'Ocio', limitCents: 15000, spentCents: 0 }],
  funds: [{ id: 'f', name: 'Regalos', allocatedCents: 5000, balanceCents: 13500 }],
  split: [
    { accountId: 'trade', accountName: 'Trade', percent: 80, cents: 0 },
    { accountId: 'bbva', accountName: 'BBVA ahorro', percent: 20, cents: 0 },
  ],
};

const withCard: MonthViewBase = {
  ...base,
  cards: [{ accountId: 'visa', name: 'Tarjeta BBVA', chargeOn: '2026-11-05', totalCents: 0, entries: [
    entryView({ id: 'c1', name: 'Móvil', amountCents: 8966, origin: 'purchase', purchaseId: 'p1', installmentId: 'i2' }),
    entryView({ id: 'c2', name: 'Spotify', amountCents: 1199, origin: 'recurring', recurringItemId: 'r1' }),
  ] }],
  nextStatements: [{ accountId: 'visa', name: 'Tarjeta BBVA', chargeOn: '2026-12-05', totalCents: 0, entries: [
    entryView({ id: 'i3', name: 'Móvil', amountCents: 8966, origin: 'purchase', purchaseId: 'p1', installmentId: 'i3' }),
  ] }],
};

describe('recomputeView', () => {
  it('calcula totales con signo, disponible y reparto', () => {
    const v = recomputeView(base);
    expect(v.categories.map((c) => c.totalCents)).toEqual([187000, -52500]);
    expect(v.calc.availableCents).toBe(187000 - 52500 - 15000 - 5000);
    expect(v.split.map((s) => s.cents)).toEqual([91600, 22900]);
  });
});

describe('withEntryAmount', () => {
  it('cambia un importe y recalcula todo', () => {
    const v = withEntryAmount(recomputeView(base), 'e3', 5200);
    expect(v.categories[1].totalCents).toBe(-53200);
    expect(v.calc.availableCents).toBe(113800);
  });
});

describe('tarjeta en la vista', () => {
  const v = recomputeView(withCard);
  const plain = recomputeView(base);

  it('el recibo del mes resta una vez y el próximo, nada', () => {
    expect(v.cards[0].totalCents).toBe(-10165);
    expect(v.nextStatements[0].totalCents).toBe(8966);
    expect(v.calc.expenseCents).toBe(plain.calc.expenseCents + 10165);
    expect(v.calc.availableCents).toBe(plain.calc.availableCents - 10165);
  });
  it('withEntryAmount también cambia una suscripción de la tarjeta', () => {
    const a = withEntryAmount(v, 'c2', 1299);
    expect(a.cards[0].totalCents).toBe(-10265);
    expect(a.calc.availableCents).toBe(v.calc.availableCents - 100);
  });
});

describe('mapEntries', () => {
  const v = recomputeView(withCard);

  it('recalcula el total de categoría, tarjeta, próximo recibo y disponible', () => {
    const a = mapEntries(v, (e) => (e.kind === 'expense' ? { ...e, amountCents: e.amountCents + 100 } : e));
    expect(a.categories.map((c) => c.totalCents)).toEqual([187000, -52700]);
    expect(a.cards[0].totalCents).toBe(-10365);
    expect(a.nextStatements[0].totalCents).toBe(9066);
    expect(a.calc.availableCents).toBe(v.calc.availableCents - 400);
  });
  it('null quita la partida, y el grupo que se queda vacío desaparece', () => {
    const a = mapEntries(v, (e) => (e.purchaseId === 'p1' || e.id === 'e1' ? null : e));
    expect(a.categories.map((c) => c.id)).toEqual(['piso']);
    expect(a.cards[0].entries.map((e) => e.id)).toEqual(['c2']);
    expect(a.cards[0].totalCents).toBe(-1199);
    expect(a.nextStatements).toEqual([]);
    expect(a.calc.availableCents).toBe(v.calc.availableCents - 187000 + 8966);
  });
});

describe('isMonthEmpty', () => {
  it('vacío sin partidas, bolsas ni huchas', () => {
    expect(isMonthEmpty({ ...base, categories: [], pockets: [], funds: [] })).toBe(true);
    expect(isMonthEmpty({ ...base, categories: [], funds: [] })).toBe(false);
    expect(isMonthEmpty(base)).toBe(false);
  });
  it('no lo está si solo hay tarjeta o próximo recibo', () => {
    const empty = { ...base, categories: [], pockets: [], funds: [] };
    expect(isMonthEmpty({ ...empty, cards: withCard.cards })).toBe(false);
    expect(isMonthEmpty({ ...empty, nextStatements: withCard.nextStatements })).toBe(false);
  });
});

describe('withIncomeConfirmed', () => {
  it('confirma el ingreso y quita «Pendiente» de la nota sin tocar el disponible', () => {
    const before = recomputeView(base);
    const v = withIncomeConfirmed(before, 'e1');
    const nomina = v.categories[0].entries[0];
    expect(nomina.status).toBe('confirmed');
    expect(nomina.note).toBe('Mensual · BBVA principal');
    expect(v.calc.availableCents).toBe(before.calc.availableCents);
  });
  it('no toca otras partidas', () => {
    const v = withIncomeConfirmed(recomputeView(base), 'e2');
    expect(v.categories[0].entries[0].status).toBe('pending');
    expect(v.categories[1].entries[0].status).toBeNull();
  });
});

describe('pocketProgress', () => {
  it('dentro del límite', () => {
    expect(pocketProgress({ limitCents: 15000, spentCents: 9200 })).toEqual({ pct: 61, over: false, restCents: 5800 });
  });
  it('pasada de límite: barra llena y resto negativo', () => {
    expect(pocketProgress({ limitCents: 10000, spentCents: 11200 })).toEqual({ pct: 100, over: true, restCents: -1200 });
  });
  it('límite 0 sin dividir por cero', () => {
    expect(pocketProgress({ limitCents: 0, spentCents: 0 })).toEqual({ pct: 100, over: false, restCents: 0 });
  });
});

const withBagAndFund: MonthViewBase = {
  ...base,
  pockets: [{ id: 'b1', name: 'Ocio', limitCents: 15000, spentCents: 9200 }],
  funds: [{ id: 'h1', name: 'Regalos', allocatedCents: 5000, balanceCents: 5000 }],
};

describe('withPocketExpense', () => {
  it('suma al gastado y recalcula solo si se pasa del límite', () => {
    const v = recomputeView(withBagAndFund);
    const a = withPocketExpense(v, 'b1', 1000);
    expect(a.pockets[0].spentCents).toBe(10200);
    expect(a.calc.availableCents).toBe(v.calc.availableCents); // max(límite, gastado) no cambia
    const b = withPocketExpense(v, 'b1', 7000);
    expect(b.calc.availableCents).toBe(v.calc.availableCents - 1200);
  });
});

describe('withFundSpend', () => {
  it('baja el saldo de la hucha sin tocar Gastos ni el disponible', () => {
    const v = recomputeView(withBagAndFund);
    const a = withFundSpend(v, 'h1', 2000);
    expect(a.funds[0].balanceCents).toBe(3000);
    expect(a.calc.expenseCents).toBe(v.calc.expenseCents);
    expect(a.calc.availableCents).toBe(v.calc.availableCents);
  });
});
