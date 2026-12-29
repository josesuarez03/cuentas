import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { ALREADY_RECORDED } from '@/features/month/save-error';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { ClosedMonthError, ID_REJECTED, NotFoundError } from './entries';
import { ensureMonth, getMonthView } from './months';
import { addPocketExpense, spendFromFund, type NewFundSpend, type NewPocketExpense } from './pockets';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2026-10');
});

describe('addPocketExpense', () => {
  it('suma al gastado de la bolsa en el mes', async () => {
    await addPocketExpense(db, f.userId, { yearMonth: '2026-10', pocketId: f.pocketId, amountCents: 1250, note: 'Cine' });
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    expect(v.pockets[0].spentCents).toBe(1250);
  });
  it('rechaza bolsa ajena, bolsa que no está en el mes, importe 0 y mes cerrado', async () => {
    const other = await createFixture(db, 'u2');
    await expect(addPocketExpense(db, f.userId, { yearMonth: '2026-10', pocketId: other.pocketId, amountCents: 1, note: null })).rejects.toThrow(NotFoundError);
    const [late] = await db.insert(s.pockets).values({ userId: f.userId, name: 'Viajes', accountId: f.accounts.principal, monthlyLimitCents: 1 }).returning();
    await expect(addPocketExpense(db, f.userId, { yearMonth: '2026-10', pocketId: late.id, amountCents: 1, note: null })).rejects.toThrow(NotFoundError);
    await expect(addPocketExpense(db, f.userId, { yearMonth: '2026-10', pocketId: f.pocketId, amountCents: 0, note: null })).rejects.toThrow(RangeError);
    await db.update(s.months).set({ status: 'closed' });
    await expect(addPocketExpense(db, f.userId, { yearMonth: '2026-10', pocketId: f.pocketId, amountCents: 1, note: null })).rejects.toThrow(ClosedMonthError);
  });
});

describe('spendFromFund', () => {
  it('apunta un movimiento negativo: baja el saldo y no cuenta en Gastos ni en Apartados', async () => {
    const before = (await getMonthView(db, f.userId, '2026-10'))!;
    await spendFromFund(db, f.userId, { yearMonth: '2026-10', fundId: f.fundId, amountCents: 2000, note: 'Regalo Ana' });
    const after = (await getMonthView(db, f.userId, '2026-10'))!;
    expect(after.funds[0].balanceCents).toBe(3000);
    expect(after.calc.expenseCents).toBe(before.calc.expenseCents);
    expect(after.calc.fundsCents).toBe(before.calc.fundsCents);
  });
  it('no deja gastar más de lo que tiene la hucha', async () => {
    await expect(spendFromFund(db, f.userId, { yearMonth: '2026-10', fundId: f.fundId, amountCents: 5001, note: null }))
      .rejects.toThrow('La hucha solo tiene 50,00 €.');
  });
  it('la aportación de un mes ya preparado no se puede gastar antes', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    const spend = (yearMonth: string, amountCents: number) => spendFromFund(db, f.userId, { yearMonth, fundId: f.fundId, amountCents, note: null });
    await expect(spend('2026-10', 5001)).rejects.toThrow(/solo tiene 50,00/);
    await spend('2026-11', 10000);
  });
  it('no deja sin saldo un mes posterior donde ya se ha gastado', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    await ensureMonth(db, f.userId, '2026-12');
    const spend = (yearMonth: string, amountCents: number) => spendFromFund(db, f.userId, { yearMonth, fundId: f.fundId, amountCents, note: null });
    await spend('2026-11', 9000); // quedan 50 en octubre, 10 en noviembre y 60 en diciembre
    await expect(spend('2026-10', 1001)).rejects.toThrow(/solo tiene 10,00/);
    await spend('2026-10', 1000);
    await expect(spend('2026-10', 1)).rejects.toThrow(/solo tiene 0,00/);
    await expect(spend('2026-11', 1)).rejects.toThrow(/solo tiene 0,00/);
    await spend('2026-12', 5000);
  });
  it('octubre reabierto con todo gastado en noviembre: no queda nada', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    await spendFromFund(db, f.userId, { yearMonth: '2026-11', fundId: f.fundId, amountCents: 10000, note: null });
    await expect(spendFromFund(db, f.userId, { yearMonth: '2026-10', fundId: f.fundId, amountCents: 5000, note: null })).rejects.toThrow(/solo tiene 0,00/);
  });
  it('no deja tocar huchas ajenas', async () => {
    const other = await createFixture(db, 'u2');
    await expect(spendFromFund(db, f.userId, { yearMonth: '2026-10', fundId: other.fundId, amountCents: 1, note: null })).rejects.toThrow(NotFoundError);
  });
});

describe('gasto de bolsa repetido con el mismo id', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const add = (over: Partial<NewPocketExpense> = {}) =>
    addPocketExpense(db, f.userId, { id, yearMonth: '2026-10', pocketId: f.pocketId, amountCents: 1250, note: 'Cine', ...over });
  const saved = () => db.select().from(s.pocketExpenses);

  it('igual: un solo gasto y sin error, también a la vez o con el mes ya cerrado', async () => {
    await Promise.all([add(), add(), add()]);
    await db.update(s.months).set({ status: 'closed' });
    await add();
    expect(await saved()).toMatchObject([{ id, amountCents: 1250, note: 'Cine' }]);
  });

  it('con otros datos: dice que ya se había guardado y no lo cambia', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    const [other] = await db.insert(s.pockets).values({ userId: f.userId, name: 'Viajes', accountId: f.accounts.principal, monthlyLimitCents: 1 }).returning();
    await add();
    for (const over of [{ amountCents: 1251 }, { note: null }, { pocketId: other.id }, { yearMonth: '2026-11' }]) {
      await expect(add(over)).rejects.toThrow(new RangeError(ALREADY_RECORDED));
    }
    expect(await saved()).toMatchObject([{ id, pocketId: f.pocketId, amountCents: 1250, note: 'Cine' }]);
  });

  it('un id de otro usuario se rechaza sin decir que existe', async () => {
    const other = await createFixture(db, 'u2');
    await ensureMonth(db, other.userId, '2026-10');
    await add();
    await expect(addPocketExpense(db, other.userId, { id, yearMonth: '2026-10', pocketId: other.pocketId, amountCents: 1250, note: 'Cine' }))
      .rejects.toThrow(new RangeError(ID_REJECTED));
    expect(await saved()).toMatchObject([{ pocketId: f.pocketId }]);
  });
});

describe('gasto de hucha repetido con el mismo id', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const spend = (over: Partial<NewFundSpend> = {}) =>
    spendFromFund(db, f.userId, { id, yearMonth: '2026-10', fundId: f.fundId, amountCents: 4000, note: 'Regalo', ...over });
  const saved = async () => (await db.select().from(s.fundMovements)).filter((m) => m.amountCents < 0);

  it('igual: un solo gasto y sin error, aunque el saldo ya no llegue para otro, a la vez o con el mes ya cerrado', async () => {
    await Promise.all([spend(), spend(), spend()]);
    await db.update(s.months).set({ status: 'closed' });
    await spend();
    expect(await saved()).toMatchObject([{ id, amountCents: -4000, note: 'Regalo' }]);
  });

  it('con otros datos: dice que ya se había guardado y no lo cambia', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    const [other] = await db.insert(s.funds).values({ ...(await db.select().from(s.funds))[0], id: undefined, name: 'Otra' }).returning();
    await spend();
    for (const over of [{ amountCents: 100 }, { note: null }, { fundId: other.id }, { yearMonth: '2026-11' }]) {
      await expect(spend(over)).rejects.toThrow(new RangeError(ALREADY_RECORDED));
    }
    expect(await saved()).toMatchObject([{ id, fundId: f.fundId, amountCents: -4000, note: 'Regalo' }]);
  });

  it('un id de otro usuario se rechaza sin decir que existe', async () => {
    const other = await createFixture(db, 'u2');
    await ensureMonth(db, other.userId, '2026-10');
    await spend();
    await expect(spendFromFund(db, other.userId, { id, yearMonth: '2026-10', fundId: other.fundId, amountCents: 4000, note: 'Regalo' }))
      .rejects.toThrow(new RangeError(ID_REJECTED));
    expect(await saved()).toMatchObject([{ fundId: f.fundId }]);
  });
});
