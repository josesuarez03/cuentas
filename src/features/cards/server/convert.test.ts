import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { addOneOffEntry, ClosedMonthError, NotFoundError } from '@/features/month/server/entries';
import { lendMoney } from '@/features/month/server/loans';
import { ensureMonth } from '@/features/month/server/months';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { convertEntryToPurchase, convertPurchaseToEntry } from './convert';
import { createPurchase, type PurchaseInput } from './purchases';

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
