import { and, asc, eq, isNull, ne, or } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { deleteEntry, updateEntry } from '@/features/month/server/edit-entries';
import { addOneOffEntry, ClosedMonthError, NotFoundError } from '@/features/month/server/entries';
import { lendMoney } from '@/features/month/server/loans';
import { ensureMonth } from '@/features/month/server/months';
import { addBalanceSnapshot, getWealth } from '@/features/wealth/server/wealth';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { convertEntryToPurchase, convertPurchaseToEntry, splitPlanIntoPurchases, type SplitPlanInput } from './convert';
import { createPurchase, getPurchase, updatePurchase, type PurchaseInput } from './purchases';

const now = new Date('2027-01-10T12:00:00Z');

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2027-01');
});

const input = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
  accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name: 'Cena',
  purchaseDate: '2026-12-30', totalCents: 5000, installments: 1, ...over,
});
const addDinner = () => addOneOffEntry(db, f.userId, {
  yearMonth: '2027-01', kind: 'expense', name: 'Cena', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 5000,
});
const named = (name: string) => db.select().from(s.entries).where(eq(s.entries.name, name));
const purchases = () => db.select().from(s.cardPurchases);

describe('convertEntryToPurchase', () => {
  const convert = (id: string, over: Partial<PurchaseInput> = {}) => convertEntryToPurchase(db, f.userId, id, input(over), now);

  it('crea la compra y borra la partida original', async () => {
    const id = await addDinner();
    const purchaseId = await convert(id);
    expect((await purchases()).map((p) => p.id)).toEqual([purchaseId]);
    const rows = await named('Cena');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountId: f.accounts.tarjeta, amountCents: 5000, installmentNumber: 1 });
    expect(rows[0].id).not.toBe(id);
  });

  it('si la compra se rechaza, la partida sigue', async () => {
    const id = await addDinner();
    await expect(convert(id, { purchaseDate: '2027-01-11' })).rejects.toBeInstanceOf(RangeError);
    expect((await named('Cena')).map((e) => e.id)).toEqual([id]);
    expect(await purchases()).toEqual([]);
  });

  it('si el cobro cae en un mes que no existe, la partida sigue', async () => {
    const id = await addDinner();
    await expect(convert(id, { purchaseDate: '2026-11-02' }))
      .rejects.toThrow(new RangeError('Noviembre 2026 no está en Kuadrix. Cambia la fecha.'));
    expect((await named('Cena')).map((e) => e.id)).toEqual([id]);
    expect(await purchases()).toEqual([]);
  });

  it('solo acepta gastos puntuales', async () => {
    await lendMoney(db, f.userId, { yearMonth: '2027-01', person: 'Juan', amountCents: 2000, accountId: f.accounts.principal, note: null });
    await createPurchase(db, f.userId, input({ name: 'Libro' }), now);
    await addOneOffEntry(db, f.userId, {
      yearMonth: '2027-01', kind: 'income', name: 'Bizum', categoryId: f.categories.ingresos, accountId: f.accounts.principal, amountCents: 100,
    });
    for (const name of ['Portátil', 'Préstamo a Juan', 'Libro', 'Bizum']) {
      const [entry] = await named(name);
      await expect(convert(entry.id)).rejects.toBeInstanceOf(RangeError);
    }
    expect(await purchases()).toHaveLength(1);
  });

  it('no acepta partidas de un mes cerrado ni de otro usuario', async () => {
    const id = await addDinner();
    const other = await createFixture(db, 'u2');
    await expect(convertEntryToPurchase(db, other.userId, id, input(), now)).rejects.toBeInstanceOf(NotFoundError);
    await db.update(s.months).set({ status: 'closed' });
    await expect(convert(id)).rejects.toBeInstanceOf(ClosedMonthError);
  });
});

describe('convertPurchaseToEntry', () => {
  const patch = () => ({ name: 'Cena', amountCents: 4800, categoryId: f.categories.piso, accountId: f.accounts.principal });
  const convert = (id: string, over = {}) => convertPurchaseToEntry(db, f.userId, id, { ...patch(), ...over }, now);
  const pending = (over: Partial<PurchaseInput> = {}) => createPurchase(db, f.userId, input({ purchaseDate: '2027-01-10', ...over }), now);

  it('un pago completo sin cobrar pasa a partida del mes actual', async () => {
    const id = await pending();
    await ensureMonth(db, f.userId, '2027-02');
    await convert(id);
    expect(await purchases()).toEqual([]);
    const rows = await db.select({ entry: s.entries, ym: s.months.yearMonth }).from(s.entries)
      .innerJoin(s.months, eq(s.entries.monthId, s.months.id)).where(eq(s.entries.name, 'Cena'));
    expect(rows).toHaveLength(1);
    expect(rows[0].ym).toBe('2027-01');
    expect(rows[0].entry).toMatchObject({ ...patch(), kind: 'expense', cardInstallmentId: null, installmentNumber: null });
  });

  it('no acepta compras cobradas ni a cuotas', async () => {
    await expect(convert(await createPurchase(db, f.userId, input(), now))).rejects.toBeInstanceOf(RangeError);
    await expect(convert(await pending({ installments: 2 }))).rejects.toBeInstanceOf(RangeError);
    expect(await purchases()).toHaveLength(2);
  });

  it('si la partida se rechaza, la compra sigue', async () => {
    const id = await pending();
    await expect(convert(id, { accountId: f.accounts.tarjeta })).rejects.toBeInstanceOf(RangeError);
    await expect(convert(id, { categoryId: f.categories.ingresos })).rejects.toBeInstanceOf(RangeError);
    expect(await purchases()).toHaveLength(1);
  });

  it('no convierte compras de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    const id = await pending();
    await expect(convertPurchaseToEntry(db, other.userId, id, patch(), now)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('splitPlanIntoPurchases', () => {
  let planId: string;
  const insertPlan = async (over: Partial<typeof s.recurringItems.$inferInsert> = {}) => {
    const [plan] = await db.insert(s.recurringItems).values({
      userId: f.userId, name: 'Tarjeta', kind: 'expense', categoryId: f.categories.tarjeta, accountId: f.accounts.principal,
      amountCents: 8966, frequency: 'installments', startMonth: '2026-12', installmentsTotal: 3, ...over,
    }).returning({ id: s.recurringItems.id });
    return plan.id;
  };
  beforeEach(async () => {
    planId = await insertPlan();
    // El mes de enero ya existía sin el plan: se rehace.
    await db.delete(s.months).where(eq(s.months.userId, f.userId));
    await ensureMonth(db, f.userId, '2026-12');
    await ensureMonth(db, f.userId, '2027-01');
  });

  const part = (name: string, amountCents: number, categoryId = f.categories.piso) => ({ name, categoryId, amountCents });
  const phoneAndChair = () => [part('Móvil', 5000), part('Silla', 2000, f.categories.suscripciones)];
  const split = (parts: SplitPlanInput['parts'] = phoneAndChair(), accountId = f.accounts.tarjeta) =>
    splitPlanIntoPurchases(db, f.userId, planId, { accountId, parts }, '2027-01');
  /** Partidas del plan y de sus compras en el mes: [nombre, número de cuota, importe]. */
  const inMonth = async (ym: string) => (await db.select({ entry: s.entries }).from(s.entries)
    .innerJoin(s.months, eq(s.entries.monthId, s.months.id)).where(eq(s.months.yearMonth, ym))
    .orderBy(asc(s.entries.name)))
    .filter(({ entry }) => entry.cardInstallmentId !== null || entry.recurringItemId === planId)
    .map(({ entry }) => [entry.name, entry.installmentNumber, entry.amountCents]);
  const planEntry = async (ym: string) => {
    const [row] = await db.select({ id: s.entries.id }).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
      .where(and(eq(s.months.yearMonth, ym), eq(s.entries.recurringItemId, planId)));
    return row.id;
  };
  const editPlanEntry = async (ym: string, amountCents: number) => updateEntry(db, f.userId, await planEntry(ym), {
    name: 'Tarjeta', amountCents, categoryId: f.categories.tarjeta, accountId: f.accounts.principal,
  });
  const installmentsOf = (name: string) => db.select({
    number: s.cardInstallments.number, chargeOn: s.cardInstallments.chargeOn,
    amountCents: s.cardInstallments.amountCents, assumedPaid: s.cardInstallments.assumedPaid,
  }).from(s.cardInstallments).innerJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
    .where(eq(s.cardPurchases.name, name)).orderBy(asc(s.cardInstallments.number));
  const isActive = async () => (await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, planId)))[0].active;
  /** Comprueba que un rechazo no ha dejado nada a medias. */
  const expectUntouched = async () => {
    expect(await purchases()).toEqual([]);
    expect(await inMonth('2027-01')).toEqual([['Tarjeta', 2, 8966]]);
  };

  it('sustituye el plan por sus compras y «Sin desglosar», con el mismo total y número de cuota', async () => {
    await split();
    expect(await inMonth('2027-01')).toEqual([['Móvil', 2, 5000], ['Silla', 2, 2000], ['Sin desglosar', 2, 1966]]);
    await ensureMonth(db, f.userId, '2027-02');
    expect(await inMonth('2027-02')).toEqual([['Móvil', 3, 5000], ['Silla', 3, 2000], ['Sin desglosar', 3, 1966]]);
    await ensureMonth(db, f.userId, '2027-03');
    expect(await inMonth('2027-03')).toEqual([]);

    const saved = await db.select().from(s.cardPurchases).orderBy(asc(s.cardPurchases.name));
    expect(saved.map((p) => [p.name, p.categoryId])).toEqual([
      ['Móvil', f.categories.piso], ['Silla', f.categories.suscripciones], ['Sin desglosar', f.categories.tarjeta],
    ]);
    for (const p of saved) {
      expect(p).toMatchObject({ accountId: f.accounts.tarjeta, purchaseDate: '2026-11-05', installmentsTotal: 3, debtIncluded: true });
    }
  });

  it('los meses pasados, aunque estén abiertos, conservan su partida y su cuota se da por pagada', async () => {
    const before = await planEntry('2026-12');
    await split();
    expect(await inMonth('2026-12')).toEqual([['Tarjeta', 1, 8966]]);
    expect(await planEntry('2026-12')).toBe(before);
    expect(await isActive()).toBe(false);
    expect(await installmentsOf('Móvil')).toEqual([
      { number: 1, chargeOn: '2026-12-05', amountCents: 5000, assumedPaid: true },
      { number: 2, chargeOn: '2027-01-05', amountCents: 5000, assumedPaid: false },
      { number: 3, chargeOn: '2027-02-05', amountCents: 5000, assumedPaid: false },
    ]);
  });

  it('también lo sustituye en el mes siguiente si ya está preparado', async () => {
    await ensureMonth(db, f.userId, '2027-02');
    await split();
    expect(await inMonth('2027-02')).toEqual([['Móvil', 3, 5000], ['Silla', 3, 2000], ['Sin desglosar', 3, 1966]]);
  });

  it('si suman justo la cuota, no hay «Sin desglosar»', async () => {
    await split([part('Móvil', 5000), part('Silla', 3966)]);
    expect((await purchases()).map((p) => p.name).sort()).toEqual(['Móvil', 'Silla']);
  });

  it('con el importe de enero subido a mano, enero conserva su total y los demás el suyo', async () => {
    await editPlanEntry('2027-01', 9500);
    await split([part('Móvil', 5000), part('Silla', 3966)]);
    expect(await inMonth('2027-01')).toEqual([['Móvil', 2, 5000], ['Silla', 2, 3966], ['Sin desglosar', 2, 534]]);
    await ensureMonth(db, f.userId, '2027-02');
    expect(await inMonth('2027-02')).toEqual([['Móvil', 3, 5000], ['Silla', 3, 3966]]);
  });

  it('con el importe de enero bajado a mano, enero conserva su total y los demás el suyo', async () => {
    await editPlanEntry('2027-01', 6000);
    await split();
    expect(await inMonth('2027-01')).toEqual([['Móvil', 2, 5000], ['Silla', 2, 1000]]);
    await ensureMonth(db, f.userId, '2027-02');
    expect(await inMonth('2027-02')).toEqual([['Móvil', 3, 5000], ['Silla', 3, 2000], ['Sin desglosar', 3, 1966]]);
  });

  it('si la cuota de enero se había eliminado, no vuelve', async () => {
    await deleteEntry(db, f.userId, await planEntry('2027-01'), 'month');
    await split();
    expect(await inMonth('2027-01')).toEqual([]);
    expect((await installmentsOf('Móvil')).map((i) => i.assumedPaid)).toEqual([true, true, false]);
  });

  it('rechaza partes que suman más, importes no válidos o ninguna parte', async () => {
    await expect(split([part('Móvil', 8000), part('Silla', 967)])).rejects.toThrow(new RangeError('Las compras suman más que la cuota.'));
    for (const parts of [[], [part('Móvil', 0)], [part('Móvil', -1)], [part('Móvil', 10.5)]]) {
      await expect(split(parts)).rejects.toBeInstanceOf(RangeError);
    }
    await expectUntouched();
    expect(await isActive()).toBe(true);
  });

  it('desglosar dos veces falla la segunda, sin duplicar', async () => {
    const results = await Promise.allSettled([split(), split()]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    await expect(split()).rejects.toThrow(new RangeError('Este pago a plazos ya no está activo.'));
    expect(await purchases()).toHaveLength(3);
  });

  it('rechaza lo que no es un gasto a plazos, y un plan terminado', async () => {
    const monthly = splitPlanIntoPurchases(db, f.userId, f.items.gas, { accountId: f.accounts.tarjeta, parts: phoneAndChair() }, '2027-01');
    await expect(monthly).rejects.toThrow(new RangeError('Solo un gasto a plazos se puede desglosar en compras.'));
    const income = await insertPlan({ kind: 'income', categoryId: f.categories.ingresos });
    await expect(splitPlanIntoPurchases(db, f.userId, income, { accountId: f.accounts.tarjeta, parts: phoneAndChair() }, '2027-01'))
      .rejects.toBeInstanceOf(RangeError);
    await expect(splitPlanIntoPurchases(db, f.userId, planId, { accountId: f.accounts.tarjeta, parts: phoneAndChair() }, '2027-03'))
      .rejects.toThrow(new RangeError('Este pago a plazos ya ha terminado.'));
    await expectUntouched();
  });

  it('rechaza planes, tarjetas y categorías ajenos, y cuentas o categorías que no valen', async () => {
    const other = await createFixture(db, 'u2');
    await expect(splitPlanIntoPurchases(db, other.userId, planId, {
      accountId: other.accounts.tarjeta, parts: [part('Móvil', 5000, other.categories.piso)],
    }, '2027-01')).rejects.toBeInstanceOf(NotFoundError);
    await expect(split(phoneAndChair(), other.accounts.tarjeta)).rejects.toBeInstanceOf(NotFoundError);
    await expect(split([...phoneAndChair(), part('Mesa', 100, other.categories.piso)])).rejects.toBeInstanceOf(NotFoundError);
    await expect(split(phoneAndChair(), f.accounts.principal)).rejects.toThrow(new RangeError('Elige una tarjeta.'));
    await expect(split([part('Móvil', 5000, f.categories.ingresos)])).rejects.toBeInstanceOf(RangeError);
    await expectUntouched();
  });

  describe('un plan que empieza este mes, antes del cobro', () => {
    const jan3 = new Date('2027-01-03T12:00:00Z');
    const chargeMonths = async (name: string) => (await installmentsOf(name)).map((i) => i.chargeOn.slice(0, 7));
    let phoneId: string;
    beforeEach(async () => {
      const started = await insertPlan({ name: 'Plazos', startMonth: '2027-01' });
      await db.delete(s.months).where(eq(s.months.userId, f.userId));
      await ensureMonth(db, f.userId, '2027-01');
      await splitPlanIntoPurchases(db, f.userId, started, { accountId: f.accounts.tarjeta, parts: [part('Móvil', 5000)] }, '2027-01');
      phoneId = (await purchases()).find((p) => p.name === 'Móvil')!.id;
    });
    const update = async (over: Partial<PurchaseInput>) => {
      const { accountId, categoryId, name, purchaseDate, totalCents, installmentsTotal } = await getPurchase(db, f.userId, phoneId, jan3);
      await updatePurchase(db, f.userId, phoneId, {
        accountId, categoryId, name, purchaseDate, totalCents, installments: installmentsTotal, ...over,
      }, jan3);
    };

    it('al cambiar el nombre y el total de una compra, se cobra en los mismos meses', async () => {
      const before = ['2027-01', '2027-02', '2027-03'];
      expect(await chargeMonths('Móvil')).toEqual(before);
      await update({ name: 'Teléfono' });
      expect(await chargeMonths('Teléfono')).toEqual(before);
      await update({ totalCents: 18000 });
      expect(await chargeMonths('Teléfono')).toEqual(before);
      expect((await named('Teléfono')).map((e) => e.amountCents)).toEqual([6000]);
    });

    it('aunque se deje en un solo pago, no puede pasar a gasto puntual: su deuda ya está en el saldo', async () => {
      await update({ installments: 1 });
      const attempt = convertPurchaseToEntry(db, f.userId, phoneId, {
        name: 'Móvil', amountCents: 15000, categoryId: f.categories.piso, accountId: f.accounts.principal,
      }, jan3);
      await expect(attempt).rejects.toThrow(
        new RangeError('Esta compra viene de un pago desglosado y no puede cambiar de cuenta.'),
      );
      expect((await purchases()).some((p) => p.id === phoneId)).toBe(true);
      expect((await named('Móvil')).map((e) => e.accountId)).toEqual([f.accounts.tarjeta]);
    });
  });

  it.each([
    ['actual', '2027-01', [true, true, false]],
    ['preparado', '2027-02', [true, false, true]],
  ])('con el mes %s cerrado, ese conserva su partida y su cuota se da por pagada', async (_, closed, assumedPaid) => {
    await ensureMonth(db, f.userId, '2027-02');
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.yearMonth, closed));
    const before = await planEntry(closed);
    await split();
    const number = closed === '2027-01' ? 2 : 3;
    expect(await inMonth(closed)).toEqual([['Tarjeta', number, 8966]]);
    expect(await planEntry(closed)).toBe(before);
    const other = closed === '2027-01' ? '2027-02' : '2027-01';
    expect(await inMonth(other)).toEqual([['Móvil', 5 - number, 5000], ['Silla', 5 - number, 2000], ['Sin desglosar', 5 - number, 1966]]);
    for (const name of ['Móvil', 'Silla', 'Sin desglosar']) {
      expect((await installmentsOf(name)).map((i) => i.assumedPaid)).toEqual(assumedPaid);
    }
  });

  describe('en Patrimonio', () => {
    /** Solo el plan: diciembre se pagó antes de cualquier saldo y la partida de enero es del 28 de diciembre. */
    const setUp = async (balanceDate: string) => {
      await db.delete(s.entries).where(or(isNull(s.entries.recurringItemId), ne(s.entries.recurringItemId, planId)));
      await db.update(s.entries).set({ createdAt: new Date('2026-12-01T12:00:00Z') });
      await db.update(s.entries).set({ createdAt: new Date('2026-12-28T12:00:00Z') }).where(eq(s.entries.id, await planEntry('2027-01')));
      await addBalanceSnapshot(db, f.userId, f.accounts.principal, 100000, new Date(balanceDate));
      // Las cuotas de enero y febrero.
      await addBalanceSnapshot(db, f.userId, f.accounts.tarjeta, -17932, new Date(balanceDate));
    };
    /** [cuenta que paga, tarjeta, total] */
    const wealthOn = async (day: string) => {
      const { accounts, totalCents } = await getWealth(db, f.userId, new Date(`${day}T12:00:00Z`));
      const of = (id: string) => accounts.find((a) => a.accountId === id)!.estimatedCents;
      return [of(f.accounts.principal), of(f.accounts.tarjeta), totalCents];
    };

    it('con la cuota de enero anterior al saldo guardado, el total no cambia', async () => {
      await setUp('2027-01-01T12:00:00Z');
      expect(await wealthOn('2027-01-03')).toEqual([100000, -17932, 82068]);
      expect(await wealthOn('2027-01-10')).toEqual([100000, -17932, 82068]);
      await split();
      expect(await wealthOn('2027-01-03')).toEqual([100000, -17932, 82068]);
      // El día 5 el recibo pasa de una cuenta a otra.
      expect(await wealthOn('2027-01-10')).toEqual([91034, -8966, 82068]);
    });

    it('con la cuota posterior al saldo, deja de restar dos veces: el recibo reduce la deuda', async () => {
      await setUp('2026-12-20T12:00:00Z');
      expect(await wealthOn('2027-01-03')).toEqual([91034, -17932, 73102]);
      expect(await wealthOn('2027-01-10')).toEqual([91034, -17932, 73102]);
      await split();
      expect(await wealthOn('2027-01-03')).toEqual([100000, -17932, 82068]);
      expect(await wealthOn('2027-01-10')).toEqual([91034, -8966, 82068]);
    });
  });
});
