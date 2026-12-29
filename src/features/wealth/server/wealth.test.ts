import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { createPurchase, deletePurchase, updateInstallmentAmount } from '@/features/cards/server/purchases';
import { NotFoundError } from '@/features/month/server/entries';
import { ensureMonth, findMonth } from '@/features/month/server/months';
import { updateAccount } from '@/features/settings/server/general';
import { addBalanceSnapshot, getWealth } from './wealth';

let db: Db;
let f: Fixture;
const NOW = new Date('2026-10-30T12:00:00Z');

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2026-10');
  await db.update(s.entries).set({ createdAt: new Date('2026-10-01T00:00:00Z') });
});

it('cuenta un ingreso confirmado después del saldo aunque se generó antes', async () => {
  await addBalanceSnapshot(db, f.userId, f.accounts.principal, 200000, new Date('2026-10-15T00:00:00Z'));
  const nomina = (await db.select().from(s.entries)).find((e) => e.name === 'Nómina')!;
  await db.update(s.entries).set({ status: 'confirmed', confirmedAt: new Date('2026-10-27T08:00:00Z') }).where(eq(s.entries.id, nomina.id));
  const w = await getWealth(db, f.userId, NOW);
  expect(w.accounts.find((a) => a.accountId === f.accounts.principal)!.estimatedCents).toBe(200000 + 187000);
});

it('no cuenta un ingreso pendiente; sí gastos de bolsa y gastos de hucha; no las asignaciones a huchas', async () => {
  const monthId = (await findMonth(db, f.userId, '2026-10'))!.id;
  await addBalanceSnapshot(db, f.userId, f.accounts.principal, 100000, new Date('2026-10-15T00:00:00Z'));
  await addBalanceSnapshot(db, f.userId, f.accounts.ahorro, 50000, new Date('2026-10-15T00:00:00Z'));
  await db.insert(s.pocketExpenses).values({ pocketId: f.pocketId, monthId, amountCents: 3000, date: new Date('2026-10-20T00:00:00Z') });
  await db.insert(s.fundMovements).values([
    { fundId: f.fundId, monthId, amountCents: 5000, date: new Date('2026-10-20T00:00:00Z') },
    { fundId: f.fundId, monthId, amountCents: -2000, date: new Date('2026-10-21T00:00:00Z') },
  ]);
  const w = await getWealth(db, f.userId, NOW);
  expect(w.accounts.find((a) => a.accountId === f.accounts.principal)!.estimatedCents).toBe(97000);
  expect(w.accounts.find((a) => a.accountId === f.accounts.ahorro)!.estimatedCents).toBe(48000);
});

it('solo ve sus cuentas y préstamos pendientes', async () => {
  const other = await createFixture(db, 'u2');
  await addBalanceSnapshot(db, other.userId, other.accounts.principal, 999999, NOW);
  const monthId = (await findMonth(db, f.userId, '2026-10'))!.id;
  await db.insert(s.loans).values([
    { userId: f.userId, person: 'Juan', amountCents: 20000, accountId: f.accounts.principal, lentMonthId: monthId },
    { userId: f.userId, person: 'Ana', amountCents: 1000, accountId: f.accounts.principal, lentMonthId: monthId, repaidMonthId: monthId },
  ]);
  const w = await getWealth(db, f.userId, NOW);
  expect(w.totalCents).toBe(0);
  expect(w.loans).toEqual([{ id: expect.any(String), person: 'Juan', amountCents: 20000, lentYearMonth: '2026-10', note: null }]);
});

it('no deja apuntar el saldo de una cuenta ajena', async () => {
  const other = await createFixture(db, 'u2');
  await expect(addBalanceSnapshot(db, f.userId, other.accounts.principal, 1)).rejects.toThrow(NotFoundError);
});

it('rechaza saldos no enteros', async () => {
  await expect(addBalanceSnapshot(db, f.userId, f.accounts.principal, 1.5)).rejects.toThrow(RangeError);
});

describe('tarjeta y mes preparado', () => {
  const estimates = async (iso: string) => {
    const w = await getWealth(db, f.userId, new Date(iso));
    const of = (id: string) => w.accounts.find((a) => a.accountId === id)!.estimatedCents;
    return [of(f.accounts.principal), of(f.accounts.tarjeta)];
  };
  const saveBalances = async (iso: string) => {
    await addBalanceSnapshot(db, f.userId, f.accounts.principal, 100000, new Date(iso));
    await addBalanceSnapshot(db, f.userId, f.accounts.tarjeta, 0, new Date(iso));
  };
  const buy = async (purchaseDate: string, owner = f) => {
    const createdAt = new Date(`${purchaseDate}T17:00:00Z`);
    const id = await createPurchase(db, owner.userId, {
      accountId: owner.accounts.tarjeta, categoryId: owner.categories.piso, name: 'Zapatillas',
      purchaseDate, totalCents: 6000, installments: 3,
    }, createdAt);
    await db.update(s.cardPurchases).set({ createdAt }).where(eq(s.cardPurchases.id, id));
    return id;
  };
  /** Las recurrentes quedan fuera: aquí solo cuentan la tarjeta y lo que añade cada prueba. */
  const openMonths = async (...yms: string[]) => {
    await db.update(s.recurringItems).set({ active: false });
    for (const ym of yms) await ensureMonth(db, f.userId, ym);
  };

  it('compra a cuotas: deuda al comprar y recibo el día 5, sin contar además las partidas', async () => {
    await openMonths('2027-01', '2027-02', '2027-03');
    await saveBalances('2027-01-09T12:00:00Z');
    await buy('2027-01-10');
    expect(await estimates('2027-01-11T12:00:00Z')).toEqual([100000, -6000]);
    expect(await estimates('2027-02-04T12:00:00Z')).toEqual([100000, -6000]);
    expect(await estimates('2027-02-05T12:00:00Z')).toEqual([98000, -4000]);
    expect(await estimates('2027-04-05T12:00:00Z')).toEqual([94000, 0]);
  });

  it('con el importe de una cuota cambiado, la tarjeta acaba a cero', async () => {
    await saveBalances('2027-01-09T12:00:00Z');
    await buy('2027-01-10');
    const [last] = await db.select().from(s.cardInstallments).where(eq(s.cardInstallments.number, 3));
    await updateInstallmentAmount(db, f.userId, last.id, 2500, 'one');
    expect(await estimates('2027-01-11T12:00:00Z')).toEqual([100000, -6500]);
    expect(await estimates('2027-04-05T12:00:00Z')).toEqual([93500, 0]);
  });

  it('compra cancelada: solo cuentan las cuotas que se conservan', async () => {
    await openMonths('2027-02');
    await saveBalances('2027-01-09T12:00:00Z');
    const id = await buy('2027-01-10');
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.yearMonth, '2027-02'));
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: true });
    expect(await estimates('2027-01-11T12:00:00Z')).toEqual([100000, -2000]);
    expect(await estimates('2027-04-05T12:00:00Z')).toEqual([98000, 0]);
  });

  it('no cuenta las compras de otra persona', async () => {
    const other = await createFixture(db, 'u2');
    await saveBalances('2027-01-09T12:00:00Z');
    await buy('2027-01-10', other);
    expect(await estimates('2027-02-05T12:00:00Z')).toEqual([100000, 0]);
  });

  it('cambiar el tipo de una tarjeta no cambia el patrimonio total, antes ni después del cobro', async () => {
    await openMonths();
    await db.insert(s.recurringItems).values({
      userId: f.userId, name: 'Netflix', kind: 'expense', categoryId: f.categories.suscripciones,
      accountId: f.accounts.tarjeta, amountCents: 1399, frequency: 'monthly', startMonth: '2026-10',
    });
    await saveBalances('2026-12-27T12:00:00Z');
    const createdAt = new Date('2026-12-28T12:00:00Z');
    await ensureMonth(db, f.userId, '2027-01', createdAt);
    await db.update(s.entries).set({ createdAt }).where(eq(s.entries.name, 'Netflix'));
    const totals = () => Promise.all(['2027-01-04T12:00:00Z', '2027-01-10T12:00:00Z'].map(async (iso) => (await getWealth(db, f.userId, new Date(iso))).totalCents));
    const before = await totals();
    expect(before).toEqual([98601, 98601]);
    await updateAccount(db, f.userId, f.accounts.tarjeta, {
      name: 'Cuenta', bank: 'BBVA', type: 'checking', chargeDay: null, paymentAccountId: null,
    }, new Date('2027-01-10T12:00:00Z'));
    expect(await totals()).toEqual(before);
  });

  it('suscripción con tarjeta: deuda al crearse la partida y pago el día del cobro', async () => {
    await openMonths();
    await db.insert(s.recurringItems).values({
      userId: f.userId, name: 'Netflix', kind: 'expense', categoryId: f.categories.suscripciones,
      accountId: f.accounts.tarjeta, amountCents: 1399, frequency: 'monthly', startMonth: '2026-10',
    });
    await saveBalances('2026-12-27T12:00:00Z');
    const createdAt = new Date('2026-12-28T12:00:00Z');
    await ensureMonth(db, f.userId, '2027-01', createdAt);
    await db.update(s.entries).set({ createdAt }).where(eq(s.entries.name, 'Netflix'));
    expect(await estimates('2027-01-04T12:00:00Z')).toEqual([100000, -1399]);
    expect(await estimates('2027-01-05T12:00:00Z')).toEqual([98601, 0]);
  });

  it('mes preparado: el alquiler cuenta desde el 28 y la nómina desde que se confirma', async () => {
    await openMonths('2027-03');
    await saveBalances('2027-02-25T12:00:00Z');
    const monthId = (await findMonth(db, f.userId, '2027-03'))!.id;
    const createdAt = new Date('2027-02-26T08:00:00Z');
    const shared = { monthId, accountId: f.accounts.principal, createdAt };
    await db.insert(s.entries).values([
      { ...shared, name: 'Alquiler', kind: 'expense', categoryId: f.categories.piso, amountCents: 70000 },
      {
        ...shared, name: 'Nómina', kind: 'income', categoryId: f.categories.ingresos, amountCents: 187000,
        status: 'confirmed', confirmedAt: new Date('2027-02-26T10:00:00Z'),
      },
    ]);
    expect(await estimates('2027-02-26T09:00:00Z')).toEqual([100000, 0]);
    expect(await estimates('2027-02-27T12:00:00Z')).toEqual([287000, 0]);
    expect(await estimates('2027-02-28T12:00:00Z')).toEqual([217000, 0]);
  });
});

it('cada cuenta trae su banco', async () => {
  await db.update(s.bankAccounts).set({ bank: 'Mi banco' }).where(eq(s.bankAccounts.id, f.accounts.principal));
  const w = await getWealth(db, f.userId, NOW);
  expect(w.accounts.find((a) => a.accountId === f.accounts.principal)!.bank).toBe('Mi banco');
});
