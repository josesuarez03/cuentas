import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createPurchase, updateInstallmentAmount } from '@/features/cards/server/purchases';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { lendMoney, markLoanRepaid } from './loans';
import { ensureMonth, getMonthView } from './months';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

const entriesOf = (monthId: string) => db.select().from(s.entries).where(eq(s.entries.monthId, monthId));

describe('ensureMonth', () => {
  it('genera las partidas que tocan ese mes', async () => {
    const id = await ensureMonth(db, f.userId, '2026-10');
    const rows = await entriesOf(id);
    expect(rows.map((r) => r.name).sort()).toEqual(['Gas', 'Nómina', 'Portátil']);
    expect(rows.find((r) => r.name === 'Portátil')!.installmentNumber).toBe(1);
    expect(rows.find((r) => r.name === 'Nómina')!.status).toBe('pending');
  });

  it('es idempotente', async () => {
    const a = await ensureMonth(db, f.userId, '2026-10');
    const b = await ensureMonth(db, f.userId, '2026-10');
    expect(a).toBe(b);
    expect(await entriesOf(a)).toHaveLength(3);
  });

  it('hereda el último importe de cada partida', async () => {
    const oct = await ensureMonth(db, f.userId, '2026-10');
    await db.update(s.entries).set({ amountCents: 3100 })
      .where(and(eq(s.entries.monthId, oct), eq(s.entries.recurringItemId, f.items.gas)));
    await db.update(s.entries).set({ amountCents: 179000 })
      .where(and(eq(s.entries.monthId, oct), eq(s.entries.recurringItemId, f.items.nomina)));

    const nov = await entriesOf(await ensureMonth(db, f.userId, '2026-11'));
    expect(nov.find((r) => r.name === 'Nómina')!.amountCents).toBe(179000);
    expect(nov.some((r) => r.name === 'Gas')).toBe(false);

    const dec = await entriesOf(await ensureMonth(db, f.userId, '2026-12'));
    expect(dec.find((r) => r.name === 'Gas')!.amountCents).toBe(3100);
  });

  it('copia el reparto de ahorro del mes anterior', async () => {
    const oct = await ensureMonth(db, f.userId, '2026-10');
    await db.delete(s.monthSavingsSplit).where(eq(s.monthSavingsSplit.monthId, oct));
    await db.insert(s.monthSavingsSplit).values([
      { monthId: oct, accountId: f.accounts.trade, percent: 50 },
      { monthId: oct, accountId: f.accounts.ahorro, percent: 50 },
    ]);
    await ensureMonth(db, f.userId, '2026-11');
    const v = await getMonthView(db, f.userId, '2026-11');
    expect(v!.split.map((x) => x.percent)).toEqual([50, 50]);
  });
});

describe('getMonthView', () => {
  it('devuelve null si el mes no existe', async () => {
    expect(await getMonthView(db, f.userId, '2026-10')).toBeNull();
  });

  it('los ingresos pendientes traen su día de cobro; el resto no', async () => {
    await ensureMonth(db, f.userId, '2026-12');
    const v = (await getMonthView(db, f.userId, '2026-12'))!;
    const all = v.categories.flatMap((c) => c.entries);
    expect(all.find((e) => e.name === 'Nómina')!.paydayDate).toBe('2026-12-24');
    expect('paydayDate' in all.find((e) => e.name === 'Gas')!).toBe(false);
  });

  it('agrupa, anota y calcula el disponible', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    expect(v.categories.map((c) => [c.name, c.totalCents])).toEqual([
      ['Ingresos', 187000],
      ['Piso', -2800],
      ['Tarjeta', -10000],
    ]);
    expect(v.categories[0].entries[0].note).toBe('Pendiente · Mensual · BBVA principal');
    expect(v.categories[1].entries[0].note).toBe('Cada 2 meses · BBVA principal');
    expect(v.categories[2].entries[0].note).toBe('Cuota 1 de 6 · BBVA principal');
    expect(v.pockets).toEqual([{ id: f.pocketId, name: 'Ocio', limitCents: 15000, spentCents: 0 }]);
    expect(v.funds).toEqual([{ id: f.fundId, name: 'Regalos', allocatedCents: 5000, balanceCents: 5000 }]);
    expect(v.calc.availableCents).toBe(187000 - 2800 - 10000 - 15000 - 5000);
    expect(v.split.map((x) => [x.accountName, x.percent, x.cents])).toEqual([
      ['Trade', 80, 123360],
      ['BBVA ahorro', 20, 30840],
    ]);
  });

  it('no ve meses de otro usuario', async () => {
    await createFixture(db, 'u2');
    await ensureMonth(db, 'u2', '2026-10');
    expect(await getMonthView(db, f.userId, '2026-10')).toBeNull();
  });
});

describe('ensureMonth (herencia y asignaciones entre meses)', () => {
  it('hereda el importe de la última aparición, no de la primera', async () => {
    const oct = await ensureMonth(db, f.userId, '2026-10');
    await db.update(s.entries).set({ amountCents: 179000 })
      .where(and(eq(s.entries.monthId, oct), eq(s.entries.recurringItemId, f.items.nomina)));
    const nov = await ensureMonth(db, f.userId, '2026-11');
    await db.update(s.entries).set({ amountCents: 180000 })
      .where(and(eq(s.entries.monthId, nov), eq(s.entries.recurringItemId, f.items.nomina)));

    const dec = await entriesOf(await ensureMonth(db, f.userId, '2026-12'));
    expect(dec.find((r) => r.name === 'Nómina')!.amountCents).toBe(180000);
  });

  it('copia el límite de bolsa del mes anterior, no el de la plantilla', async () => {
    const oct = await ensureMonth(db, f.userId, '2026-10');
    await db.update(s.monthPockets).set({ limitCents: 20000 })
      .where(and(eq(s.monthPockets.monthId, oct), eq(s.monthPockets.pocketId, f.pocketId)));
    await ensureMonth(db, f.userId, '2026-11');
    const v = (await getMonthView(db, f.userId, '2026-11'))!;
    expect(v.pockets.map((p) => p.limitCents)).toEqual([20000]);
  });

  it('asigna la hucha cada mes y acumula el saldo', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    await ensureMonth(db, f.userId, '2026-11');
    const v = (await getMonthView(db, f.userId, '2026-11'))!;
    expect(v.funds).toEqual([{ id: f.fundId, name: 'Regalos', allocatedCents: 5000, balanceCents: 10000 }]);
  });
  it('un mes preparado no se ve en la hucha del actual', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    await ensureMonth(db, f.userId, '2027-02');
    const balance = async (ym: string) => (await getMonthView(db, f.userId, ym))!.funds.map((x) => [x.allocatedCents, x.balanceCents]);
    expect(await balance('2027-01')).toEqual([[5000, 5000]]);
    expect(await balance('2027-02')).toEqual([[5000, 10000]]);
  });
});

describe('getMonthView: tarjeta', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const view = async (ym = '2027-01', current = '2027-01') => (await getMonthView(db, f.userId, ym, current))!;
  const buy = (name: string, purchaseDate: string, totalCents: number, installments: number, accountId = f.accounts.tarjeta) =>
    createPurchase(db, f.userId, { accountId, categoryId: f.categories.piso, name, purchaseDate, totalCents, installments }, now);
  const phone = () => buy('Móvil', '2026-11-10', 26898, 3);
  const dinner = () => buy('Cena', '2026-12-30', 5000, 1);
  const shoes = () => buy('Zapatillas', '2027-01-10', 6000, 3);
  const inCategories = (v: Awaited<ReturnType<typeof view>>) => v.categories.flatMap((c) => c.entries).map((e) => e.name);
  const recurringOnCard = (over: Partial<typeof s.recurringItems.$inferInsert> = {}) => db.insert(s.recurringItems).values({
    userId: f.userId, name: 'Spotify', kind: 'expense', categoryId: f.categories.suscripciones, accountId: f.accounts.tarjeta,
    amountCents: 1199, frequency: 'monthly', startMonth: '2026-10', ...over,
  });

  it('las compras van en su tarjeta y no en su categoría', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    const before = await view();
    expect(before.cards).toEqual([]);
    await phone();
    await dinner();
    const v = await view();
    expect(v.cards).toHaveLength(1);
    expect(v.cards[0]).toMatchObject({
      accountId: f.accounts.tarjeta, name: 'Tarjeta BBVA', chargeOn: '2027-01-05', totalCents: -13966,
    });
    expect(v.cards[0].entries.map((e) => [e.name, e.note, e.amountCents])).toEqual([
      ['Móvil', 'Cuota 2 de 3 · Piso', 8966], ['Cena', 'Pago completo · 30 dic', 5000],
    ]);
    expect(inCategories(v)).toEqual(['Nómina', 'Portátil']);
    expect(v.calc.availableCents).toBe(before.calc.availableCents - 13966);
  });

  it('una suscripción con tarjeta sale solo en ella y se resta una vez', async () => {
    await recurringOnCard();
    await recurringOnCard({ name: 'Sofá', frequency: 'installments', installmentsTotal: 6, categoryId: f.categories.piso });
    await ensureMonth(db, f.userId, '2027-01');
    const v = await view();
    expect(v.cards[0].entries.map((e) => [e.name, e.note, e.origin]).sort()).toEqual([
      ['Sofá', 'Cuota 4 de 6 · Piso', 'plan'], ['Spotify', 'Mensual · Suscripciones', 'recurring'],
    ]);
    expect(inCategories(v)).toEqual(['Nómina', 'Portátil']);
    expect(v.calc.availableCents).toBe(187000 - 10000 - 2 * 1199 - 15000 - 5000);
  });

  it('una tarjeta sin día de cobro usa el 5; otra, el suyo', async () => {
    const [amex] = await db.insert(s.bankAccounts)
      .values({ userId: f.userId, name: 'Amex', bank: 'Amex', type: 'credit_card', chargeDay: 12 }).returning();
    await db.update(s.bankAccounts).set({ chargeDay: null }).where(eq(s.bankAccounts.id, f.accounts.tarjeta));
    await ensureMonth(db, f.userId, '2027-01');
    await dinner();
    await buy('Libro', '2027-01-08', 2000, 1, amex.id);
    expect((await view()).cards.map((c) => [c.name, c.chargeOn])).toEqual([['Amex', '2027-01-12'], ['Tarjeta BBVA', '2027-01-05']]);
  });

  it('próximo recibo: lo que se cobra el mes que viene, sin restar; solo en el mes actual', async () => {
    await recurringOnCard();
    await ensureMonth(db, f.userId, '2027-01');
    await phone();
    const before = await view();
    await shoes();
    const v = await view();
    expect(v.nextStatements).toHaveLength(1);
    expect(v.nextStatements[0]).toMatchObject({
      accountId: f.accounts.tarjeta, name: 'Tarjeta BBVA', chargeOn: '2027-02-05', totalCents: 10966,
    });
    expect(v.nextStatements[0].entries.map((e) => [e.name, e.note, e.amountCents, e.origin])).toEqual([
      ['Móvil', 'Cuota 3 de 3 · Piso', 8966, 'purchase'], ['Zapatillas', 'Cuota 1 de 3 · Piso', 2000, 'purchase'],
    ]);
    expect(v.calc).toEqual(before.calc);
    expect((await view('2027-01', '2027-02')).nextStatements).toEqual([]);
  });

  it('próximo recibo: manda la cuota aunque el mes siguiente ya esté preparado y se haya tocado', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    await phone();
    await shoes();
    const before = (await view()).nextStatements;
    const feb = await ensureMonth(db, f.userId, '2027-02');
    expect((await view()).nextStatements).toEqual(before);

    const febEntry = (name: string) => and(eq(s.entries.monthId, feb), eq(s.entries.name, name));
    await db.update(s.entries).set({ amountCents: 1 }).where(febEntry('Zapatillas'));
    await db.delete(s.entries).where(febEntry('Móvil'));
    expect((await view()).nextStatements).toEqual(before);

    await updateInstallmentAmount(db, f.userId, before[0].entries[0].installmentId!, 9000, 'one');
    expect((await view()).nextStatements[0].totalCents).toBe(11000);
  });

  it('próximo recibo: sin las cuotas ya pagadas ni las de otro usuario', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    await shoes();
    const other = await createFixture(db, 'u2');
    await createPurchase(db, 'u2', {
      accountId: other.accounts.tarjeta, categoryId: other.categories.piso, name: 'Ajena',
      purchaseDate: '2027-01-10', totalCents: 100, installments: 1,
    }, now);
    expect((await view()).nextStatements[0].entries.map((e) => e.name)).toEqual(['Zapatillas']);
    await db.update(s.cardInstallments).set({ assumedPaid: true }).where(eq(s.cardInstallments.number, 1));
    expect((await view()).nextStatements).toEqual([]);
  });

  it('cada partida dice de dónde sale y con qué se edita', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    const purchaseId = await dinner();
    const [installment] = await db.select().from(s.cardInstallments).where(eq(s.cardInstallments.purchaseId, purchaseId));
    const v = await view();
    expect(v.cards[0].entries[0]).toMatchObject({
      origin: 'purchase', purchaseId, installmentId: installment.id, recurringItemId: null, locked: false,
      categoryId: f.categories.piso, categoryName: 'Piso', accountId: f.accounts.tarjeta,
    });
    const all = v.categories.flatMap((c) => c.entries);
    expect(all.find((e) => e.name === 'Nómina')).toMatchObject({
      origin: 'recurring', recurringItemId: f.items.nomina, purchaseId: null, installmentId: null, locked: false,
      categoryId: f.categories.ingresos, categoryName: 'Ingresos', accountId: f.accounts.principal,
    });
    expect(all.find((e) => e.name === 'Portátil')!.origin).toBe('plan');
  });

  it('dice qué préstamos se editan y cuáles se eliminan, y de quién son', async () => {
    const jan = await ensureMonth(db, f.userId, '2027-01');
    const lend = (person: string) =>
      lendMoney(db, f.userId, { yearMonth: '2027-01', person, amountCents: 1000, accountId: f.accounts.principal, note: null });
    await lend('Ana');
    await markLoanRepaid(db, f.userId, await lend('Luis'), '2027-01');
    const base = { monthId: jan, amountCents: 100, categoryId: f.categories.piso, accountId: f.accounts.principal };
    await db.insert(s.entries).values([
      { ...base, kind: 'loan_out', name: 'Antiguo' }, { ...base, kind: 'loan_repayment', name: 'Devolución antigua' }, { ...base, kind: 'expense', name: 'Taxi' },
    ]);
    const all = (await view()).categories.flatMap((c) => c.entries);
    const of = (name: string) => { const e = all.find((x) => x.name === name)!; return [e.origin, e.locked, e.deletable, e.loanPerson]; };
    expect(of('Préstamo a Ana')).toEqual(['loan', false, true, 'Ana']);
    expect(of('Préstamo a Luis')).toEqual(['loan', true, false, 'Luis']);
    expect(of('Luis te devuelve')).toEqual(['loan', true, true, 'Luis']);
    expect(of('Antiguo')).toEqual(['loan', true, false, null]);
    expect(of('Devolución antigua')).toEqual(['loan', true, false, null]);
    expect(of('Taxi')).toEqual(['one_off', false, true, null]);
  });
});
