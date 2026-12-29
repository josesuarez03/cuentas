import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { ALREADY_SAVED } from '@/features/month/save-error';
import { deleteEntry, restoreEntry, updateEntry, type EntryPatch } from './edit-entries';
import { addOneOffEntry, ClosedMonthError, confirmIncome, NotFoundError } from './entries';
import { lendMoney, markLoanRepaid } from './loans';
import { ensureMonth } from './months';

let db: Db;
let f: Fixture;
let gymId: string;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  const [gym] = await db.insert(s.recurringItems).values({
    userId: f.userId, name: 'Gym', kind: 'expense', categoryId: f.categories.piso, accountId: f.accounts.principal,
    amountCents: 3000, frequency: 'monthly', startMonth: '2026-10',
  }).returning();
  gymId = gym.id;
});

type Entry = typeof s.entries.$inferSelect;

const open = async (...yms: string[]) => { for (const ym of yms) await ensureMonth(db, f.userId, ym); };
const closeMonths = () => db.update(s.months).set({ status: 'closed' });
const find = async (ym: string, name: string): Promise<Entry | undefined> => {
  const [row] = await db.select({ entry: s.entries }).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.months.userId, f.userId), eq(s.months.yearMonth, ym), eq(s.entries.name, name)));
  return row?.entry;
};
const get = async (ym: string, name: string) => (await find(ym, name))!;
const byId = async (id: string) => (await db.select().from(s.entries).where(eq(s.entries.id, id)))[0];
const template = async (id: string) => (await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, id)))[0];
const patchOf = (e: Entry, over: Partial<EntryPatch> = {}): EntryPatch =>
  ({ name: e.name, amountCents: e.amountCents, categoryId: e.categoryId, accountId: e.accountId, ...over });
const edit = async (ym: string, name: string, over: Partial<EntryPatch>) => {
  const e = await get(ym, name);
  await updateEntry(db, f.userId, e.id, patchOf(e, over));
};
const addDinner = () => addOneOffEntry(db, f.userId, {
  yearMonth: '2027-01', kind: 'expense', name: 'Cena', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 4000,
});
const addCard = async () => (await db.insert(s.bankAccounts)
  .values({ userId: f.userId, name: 'Visa', bank: 'BBVA', type: 'credit_card' }).returning())[0].id;
const addInstallmentEntry = async () => {
  const accountId = await addCard();
  const [purchase] = await db.insert(s.cardPurchases).values({
    userId: f.userId, accountId, categoryId: f.categories.piso, name: 'Zapatillas', purchaseDate: '2026-12-30', installmentsTotal: 1,
  }).returning();
  const [installment] = await db.insert(s.cardInstallments)
    .values({ purchaseId: purchase.id, number: 1, chargeOn: '2027-01-05', amountCents: 6000 }).returning();
  const id = await addDinner();
  await db.update(s.entries).set({ cardInstallmentId: installment.id }).where(eq(s.entries.id, id));
  return id;
};
const lend = async () => {
  const loanId = await lendMoney(db, f.userId, {
    yearMonth: '2027-01', person: 'Juan', amountCents: 20000, accountId: f.accounts.principal, note: null,
  });
  return { loanId, entry: await get('2027-01', 'Préstamo a Juan') };
};
const loans = () => db.select().from(s.loans);

describe('updateEntry', () => {
  beforeEach(() => open('2027-01'));

  it('puntual: cambia los cuatro campos', async () => {
    const id = await addDinner();
    const patch = { name: 'Cena de empresa', amountCents: 4500, categoryId: f.categories.suscripciones, accountId: f.accounts.trade };
    await updateEntry(db, f.userId, id, patch);
    expect(await byId(id)).toMatchObject(patch);
  });

  it('recurrente: nombre, categoría y cuenta pasan a la plantilla; el importe se hereda sin tocarla', async () => {
    const patch = { name: 'Gimnasio', amountCents: 3500, categoryId: f.categories.suscripciones, accountId: f.accounts.trade };
    await edit('2027-01', 'Gym', patch);
    expect(await get('2027-01', 'Gimnasio')).toMatchObject(patch);
    expect(await template(gymId)).toMatchObject({ ...patch, amountCents: 3000 });
    await open('2027-02');
    expect(await get('2027-02', 'Gimnasio')).toMatchObject(patch);
  });

  it('cambiar solo el importe no devuelve a la plantilla un nombre antiguo', async () => {
    await db.update(s.recurringItems).set({ name: 'Gimnasio' }).where(eq(s.recurringItems.id, gymId));
    await edit('2027-01', 'Gym', { amountCents: 3500 });
    expect((await template(gymId)).name).toBe('Gimnasio');
  });

  it('el importe llega al mes preparado si allí no se ha editado', async () => {
    await open('2027-02');
    await edit('2027-01', 'Gym', { amountCents: 3500 });
    expect((await get('2027-02', 'Gym')).amountCents).toBe(3500);
  });

  it('respeta el importe editado en el preparado y no toca meses anteriores ni cerrados', async () => {
    await open('2026-12', '2027-02', '2027-03');
    await edit('2027-02', 'Gym', { amountCents: 3200 });
    await db.update(s.entries).set({ amountCents: 3000 }).where(eq(s.entries.id, (await get('2027-03', 'Gym')).id));
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.yearMonth, '2027-03'));
    await edit('2027-01', 'Gym', { amountCents: 3500 });
    expect((await get('2026-12', 'Gym')).amountCents).toBe(3000);
    expect((await get('2027-02', 'Gym')).amountCents).toBe(3200);
    expect((await get('2027-03', 'Gym')).amountCents).toBe(3000);
  });

  it('a cuotas: el importe solo cambia en ese mes', async () => {
    await open('2027-02');
    await edit('2027-01', 'Portátil', { amountCents: 12000 });
    expect((await get('2027-01', 'Portátil')).amountCents).toBe(12000);
    expect((await get('2027-02', 'Portátil')).amountCents).toBe(10000);
    await open('2027-03');
    expect((await get('2027-03', 'Portátil')).amountCents).toBe(10000);
  });

  it('un ingreso pendiente sigue pendiente', async () => {
    await edit('2027-01', 'Nómina', { amountCents: 190000 });
    expect(await get('2027-01', 'Nómina')).toMatchObject({ amountCents: 190000, status: 'pending', confirmedAt: null });
  });

  it('salida de préstamo pendiente: cambia también el préstamo, y solo el importe', async () => {
    const { entry } = await lend();
    await updateEntry(db, f.userId, entry.id, patchOf(entry, { amountCents: 25000 }));
    expect((await byId(entry.id)).amountCents).toBe(25000);
    expect((await loans())[0].amountCents).toBe(25000);
    for (const over of [{ name: 'Otro' }, { categoryId: f.categories.piso }, { accountId: f.accounts.trade }, { amountCents: 0 }]) {
      await expect(updateEntry(db, f.userId, entry.id, patchOf(entry, over))).rejects.toBeInstanceOf(RangeError);
    }
    expect((await loans())[0].amountCents).toBe(25000);
  });

  it('préstamo cobrado, devolución o salida sin enlazar: no se editan', async () => {
    const message = 'Este préstamo no se puede editar aquí.';
    const { loanId, entry } = await lend();
    await markLoanRepaid(db, f.userId, loanId, '2027-01');
    const repayment = await get('2027-01', 'Juan te devuelve');
    for (const e of [entry, repayment]) {
      await expect(updateEntry(db, f.userId, e.id, patchOf(e, { amountCents: 1 }))).rejects.toThrow(new RangeError(message));
    }
    await db.update(s.entries).set({ loanId: null }).where(eq(s.entries.id, entry.id));
    await expect(updateEntry(db, f.userId, entry.id, patchOf(entry, { amountCents: 1 }))).rejects.toThrow(new RangeError(message));
    expect((await loans())[0].amountCents).toBe(20000);
  });

  it('rechaza una categoría de otro tipo, referencias ajenas e importes no válidos', async () => {
    const other = await createFixture(db, 'u2');
    await expect(edit('2027-01', 'Gym', { categoryId: f.categories.ingresos })).rejects.toBeInstanceOf(RangeError);
    await expect(edit('2027-01', 'Gym', { categoryId: other.categories.piso })).rejects.toBeInstanceOf(NotFoundError);
    await expect(edit('2027-01', 'Gym', { accountId: other.accounts.principal })).rejects.toBeInstanceOf(NotFoundError);
    await expect(edit('2027-01', 'Gym', { amountCents: -1 })).rejects.toBeInstanceOf(RangeError);
  });

  it('mes cerrado, otro usuario o partida ya borrada', async () => {
    const gym = await get('2027-01', 'Gym');
    await createFixture(db, 'u2');
    await expect(updateEntry(db, 'u2', gym.id, patchOf(gym))).rejects.toThrow(new NotFoundError('Partida no encontrada'));
    await closeMonths();
    await expect(updateEntry(db, f.userId, gym.id, patchOf(gym))).rejects.toBeInstanceOf(ClosedMonthError);
    await db.delete(s.entries).where(eq(s.entries.id, gym.id));
    await expect(updateEntry(db, f.userId, gym.id, patchOf(gym))).rejects.toThrow(new NotFoundError('Partida no encontrada'));
  });

  it('no edita una cuota de tarjeta ni pasa un gasto puntual a una tarjeta', async () => {
    const id = await addInstallmentEntry();
    const e = await byId(id);
    await expect(updateEntry(db, f.userId, id, patchOf(e, { name: 'X' }))).rejects.toBeInstanceOf(RangeError);
    await db.update(s.entries).set({ cardInstallmentId: null }).where(eq(s.entries.id, id));
    const [card] = await db.select().from(s.bankAccounts).where(eq(s.bankAccounts.type, 'credit_card'));
    await expect(updateEntry(db, f.userId, id, patchOf(e, { accountId: card.id }))).rejects.toBeInstanceOf(RangeError);
    expect((await byId(id)).accountId).toBe(f.accounts.principal);
  });

  it('un puntual antiguo que ya estaba en una tarjeta se edita si no cambia de cuenta', async () => {
    const id = await addDinner();
    await db.update(s.entries).set({ accountId: await addCard() }).where(eq(s.entries.id, id));
    await updateEntry(db, f.userId, id, patchOf(await byId(id), { amountCents: 4200 }));
    expect((await byId(id)).amountCents).toBe(4200);
  });
});

describe('deleteEntry y restoreEntry', () => {
  it('puntual: devuelve sus datos y al restaurar conserva las fechas', async () => {
    await open('2027-01');
    const id = await addOneOffEntry(db, f.userId, {
      yearMonth: '2027-01', kind: 'income', name: 'Bizum', categoryId: f.categories.ingresos, accountId: f.accounts.principal, amountCents: 2000,
    });
    await db.update(s.entries).set({ createdAt: new Date('2027-01-03T10:00:00Z'), confirmedAt: new Date('2027-01-04T10:00:00Z') })
      .where(eq(s.entries.id, id));
    const before = await byId(id);
    const deleted = await deleteEntry(db, f.userId, id, 'month');
    expect(deleted).toEqual({
      id, yearMonth: '2027-01', kind: 'income', name: 'Bizum', amountCents: 2000,
      categoryId: f.categories.ingresos, accountId: f.accounts.principal,
      status: 'confirmed', confirmedAt: '2027-01-04T10:00:00.000Z', createdAt: '2027-01-03T10:00:00.000Z',
    });
    expect(await byId(id)).toBeUndefined();
    await restoreEntry(db, f.userId, deleted!);
    expect(await get('2027-01', 'Bizum')).toEqual(before);
  });

  it('deshacer dos veces, o a la vez, restaura una sola partida; si ya se ha editado, no lo da por bueno', async () => {
    await open('2027-01');
    const id = await addDinner();
    const deleted = (await deleteEntry(db, f.userId, id, 'month'))!;
    await Promise.all([restoreEntry(db, f.userId, deleted), restoreEntry(db, f.userId, deleted)]);
    await restoreEntry(db, f.userId, deleted);
    expect(await db.select().from(s.entries).where(eq(s.entries.name, 'Cena'))).toHaveLength(1);
    await edit('2027-01', 'Cena', { amountCents: 4500 });
    await expect(restoreEntry(db, f.userId, deleted)).rejects.toThrow(new RangeError(ALREADY_SAVED));
    expect((await byId(id)).amountCents).toBe(4500);
  });

  it('restaurar rechaza una categoría o cuenta ajena y un mes cerrado', async () => {
    await open('2027-01');
    const other = await createFixture(db, 'u2');
    const deleted = (await deleteEntry(db, f.userId, await addDinner(), 'month'))!;
    await expect(restoreEntry(db, f.userId, { ...deleted, categoryId: other.categories.piso })).rejects.toBeInstanceOf(NotFoundError);
    await expect(restoreEntry(db, f.userId, { ...deleted, accountId: other.accounts.principal })).rejects.toBeInstanceOf(NotFoundError);
    await closeMonths();
    await expect(restoreEntry(db, f.userId, deleted)).rejects.toBeInstanceOf(ClosedMonthError);
    expect(await find('2027-01', 'Cena')).toBeUndefined();
  });

  it('recurrente, solo este mes: la plantilla sigue activa y el siguiente la genera', async () => {
    await open('2027-01');
    expect(await deleteEntry(db, f.userId, (await get('2027-01', 'Gym')).id, 'month')).toBeNull();
    expect(await find('2027-01', 'Gym')).toBeUndefined();
    expect((await template(gymId)).active).toBe(true);
    await open('2027-02');
    expect(await find('2027-02', 'Gym')).toBeDefined();
  });

  it('recurrente, también los siguientes: desde un diciembre reabierto quita diciembre y enero, no noviembre', async () => {
    await open('2026-11', '2026-12', '2027-01');
    expect(await deleteEntry(db, f.userId, (await get('2026-12', 'Gym')).id, 'following')).toBeNull();
    expect(await find('2026-11', 'Gym')).toBeDefined();
    expect(await find('2026-12', 'Gym')).toBeUndefined();
    expect(await find('2027-01', 'Gym')).toBeUndefined();
    expect((await template(gymId)).active).toBe(false);
  });

  it('también los siguientes: conserva una nómina posterior ya confirmada', async () => {
    await open('2027-01', '2027-02');
    await confirmIncome(db, f.userId, (await get('2027-01', 'Nómina')).id);
    await confirmIncome(db, f.userId, (await get('2027-02', 'Nómina')).id);
    await deleteEntry(db, f.userId, (await get('2027-01', 'Nómina')).id, 'following');
    expect(await find('2027-01', 'Nómina')).toBeUndefined();
    expect(await find('2027-02', 'Nómina')).toBeDefined();
  });

  it('salida de préstamo: borra el préstamo, salvo si está cobrado', async () => {
    await open('2027-01');
    const { loanId, entry } = await lend();
    await markLoanRepaid(db, f.userId, loanId, '2027-01');
    await expect(deleteEntry(db, f.userId, entry.id, 'month')).rejects.toThrow(new RangeError('Elimina antes la devolución.'));
    expect(await byId(entry.id)).toBeDefined();
    expect(await deleteEntry(db, f.userId, (await get('2027-01', 'Juan te devuelve')).id, 'month')).toBeNull();
    expect((await loans())[0].repaidMonthId).toBeNull();
    expect(await deleteEntry(db, f.userId, entry.id, 'month')).toBeNull();
    expect(await byId(entry.id)).toBeUndefined();
    expect(await loans()).toHaveLength(0);
  });

  it('no elimina un préstamo sin enlazar ni una cuota de tarjeta', async () => {
    await open('2027-01');
    const { entry } = await lend();
    await db.update(s.entries).set({ loanId: null }).where(eq(s.entries.id, entry.id));
    await expect(deleteEntry(db, f.userId, entry.id, 'month')).rejects.toBeInstanceOf(RangeError);
    const installmentId = await addInstallmentEntry();
    await expect(deleteEntry(db, f.userId, installmentId, 'month')).rejects.toBeInstanceOf(RangeError);
    expect(await byId(installmentId)).toBeDefined();
  });

  it('mes cerrado, otro usuario o partida ya borrada', async () => {
    await open('2027-01');
    const id = await addDinner();
    await createFixture(db, 'u2');
    await expect(deleteEntry(db, 'u2', id, 'month')).rejects.toThrow(new NotFoundError('Partida no encontrada'));
    await closeMonths();
    await expect(deleteEntry(db, f.userId, id, 'month')).rejects.toBeInstanceOf(ClosedMonthError);
    await db.update(s.months).set({ status: 'open' });
    await deleteEntry(db, f.userId, id, 'month');
    await expect(deleteEntry(db, f.userId, id, 'month')).rejects.toThrow(new NotFoundError('Partida no encontrada'));
  });
});
