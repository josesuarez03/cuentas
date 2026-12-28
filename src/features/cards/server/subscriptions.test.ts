import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { updateEntry } from '@/features/month/server/edit-entries';
import { ensureMonth, insertRecurringInOpenMonths } from '@/features/month/server/months';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';

const dec28 = new Date('2026-12-28T12:00:00Z');
const jan10 = new Date('2027-01-10T12:00:00Z');

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

const addNetflix = async (accountId = f.accounts.tarjeta) => (await db.insert(s.recurringItems).values({
  userId: f.userId, name: 'Netflix', kind: 'expense', categoryId: f.categories.suscripciones, accountId,
  amountCents: 1399, frequency: 'monthly', startMonth: '2026-10',
}).returning())[0].id;
const entry = async (name = 'Netflix') => (await db.select().from(s.entries).where(eq(s.entries.name, name)))[0];
const moveTo = async (accountId: string, item = 'Netflix') => {
  const { id, name, amountCents, categoryId } = await entry(item);
  await updateEntry(db, f.userId, id, { name, amountCents, categoryId, accountId });
};

describe('suscripciones con tarjeta', () => {
  it('al generar el mes, su partida lleva el día en que se carga; las demás no', async () => {
    await addNetflix();
    await ensureMonth(db, f.userId, '2027-01', dec28);
    expect((await entry()).paysOn).toBe('2027-01-05');
    expect((await entry('Portátil')).paysOn).toBeNull();
  });

  it('dada de alta con el cobro pasado, se carga en el siguiente', async () => {
    await ensureMonth(db, f.userId, '2027-01', dec28);
    await insertRecurringInOpenMonths(db, f.userId, await addNetflix(), '2027-01', jan10);
    expect((await entry()).paysOn).toBe('2027-02-05');
  });

  it('una tarjeta sin día de cobro cobra el 5', async () => {
    await db.update(s.bankAccounts).set({ chargeDay: null }).where(eq(s.bankAccounts.id, f.accounts.tarjeta));
    await addNetflix();
    await ensureMonth(db, f.userId, '2027-01', dec28);
    expect((await entry()).paysOn).toBe('2027-01-05');
  });

  it('una recurrente a cuotas con tarjeta no lleva día', async () => {
    await db.update(s.recurringItems).set({ accountId: f.accounts.tarjeta }).where(eq(s.recurringItems.id, f.items.portatil));
    await ensureMonth(db, f.userId, '2027-01', dec28);
    expect(await entry('Portátil')).toMatchObject({ accountId: f.accounts.tarjeta, paysOn: null });
  });

  it('una recurrente a cuotas que pasa a una tarjeta tampoco lo lleva', async () => {
    await ensureMonth(db, f.userId, '2027-01', dec28);
    await moveTo(f.accounts.tarjeta, 'Portátil');
    expect(await entry('Portátil')).toMatchObject({ accountId: f.accounts.tarjeta, paysOn: null });
  });

  it('al cambiar la cuenta se recalcula o se queda sin día', async () => {
    const [visa] = await db.insert(s.bankAccounts)
      .values({ userId: f.userId, name: 'Visa', bank: 'ING', type: 'credit_card', chargeDay: 12 }).returning();
    await addNetflix();
    await ensureMonth(db, f.userId, '2027-01', dec28);
    await db.update(s.entries).set({ createdAt: jan10 });
    await moveTo(visa.id);
    expect((await entry()).paysOn).toBe('2027-01-12');
    await moveTo(f.accounts.principal);
    expect((await entry()).paysOn).toBeNull();
    await moveTo(f.accounts.tarjeta);
    expect((await entry()).paysOn).toBe('2027-02-05');
  });
});
