import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { updateRecurring } from '@/features/settings/server/templates';
import { createTestDb, recordQueries } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { deleteEntry, updateEntry } from './edit-entries';
import { addOneOffEntry } from './entries';
import { lendMoney } from './loans';
import { ensureMonth } from './months';
import { addPocketExpense, spendFromFund } from './pockets';

let db: Db;
let f: Fixture;
beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2027-02');
});

const gas = { name: 'Gas', amountCents: 2900 };
const gasEntry = async () => (await db.select().from(s.entries).where(eq(s.entries.recurringItemId, f.items.gas)))[0];
const dinner = () => addOneOffEntry(db, f.userId, {
  yearMonth: '2027-02', kind: 'expense', name: 'Cena', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 4000,
});

describe('bloqueo del usuario antes de leer', () => {
  const cases: [string, string, (db: Db) => Promise<unknown>][] = [
    ['spendFromFund', 'fund_movements', (d) => spendFromFund(d, f.userId, { yearMonth: '2027-02', fundId: f.fundId, amountCents: 100, note: null })],
    ['addPocketExpense', 'pocket_expenses', (d) => addPocketExpense(d, f.userId, { yearMonth: '2027-02', pocketId: f.pocketId, amountCents: 100, note: null })],
    ['lendMoney', 'loans', (d) => lendMoney(d, f.userId, { yearMonth: '2027-02', person: 'Juan', amountCents: 100, accountId: f.accounts.principal, note: null })],
    ['deleteEntry', 'entries', async (d) => deleteEntry(d, f.userId, (await gasEntry()).id, 'following')],
    ['updateEntry', 'entries', async (d) => {
      const { id, categoryId, accountId } = await gasEntry();
      await updateEntry(d, f.userId, id, { ...gas, categoryId, accountId });
    }],
    ['updateRecurring', 'recurring_items', (d) => updateRecurring(d, f.userId, f.items.gas, {
      ...gas, kind: 'expense', categoryId: f.categories.piso, accountId: f.accounts.principal, frequency: 'monthly', startMonth: '2026-10',
      anchorMonth: null, installmentsTotal: null, paydayDay: null, paydayRule: 'before',
    }, '2027-02')],
  ];

  // PGlite tiene una sola conexión: no puede haber dos transacciones a la vez, así que se mira el orden de las consultas.
  it.each(cases)('%s', async (_, table, run) => {
    const { db: recorded, queries } = recordQueries(db);
    await run(recorded);
    const lock = queries.findIndex((q) => q.includes('from "user"') && q.endsWith('for no key update'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(queries.findIndex((q) => q.includes(`"${table}"`))).toBeGreaterThan(lock);
  });
});

it('dos gastos a la vez no dejan la hucha en negativo', async () => {
  const spend = () => spendFromFund(db, f.userId, { yearMonth: '2027-02', fundId: f.fundId, amountCents: 4000, note: null });
  const results = await Promise.allSettled([spend(), spend()]);
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
});

describe('si la partida desaparece antes de escribir', () => {
  /** La base descarta el cambio, como si otra transacción la acabara de borrar. */
  const ignoreWrites = async (operation: 'delete' | 'update') => {
    await db.execute(sql`create function skip_write() returns trigger language plpgsql as $$ begin return null; end $$`);
    await db.execute(sql.raw(`create trigger skip_write before ${operation} on entries for each row execute function skip_write()`));
  };

  it('deleteEntry no la da por eliminada: así no se ofrece otro «Deshacer»', async () => {
    const id = await dinner();
    await ignoreWrites('delete');
    await expect(deleteEntry(db, f.userId, id, 'month')).rejects.toThrow('Partida no encontrada');
  });

  it('updateEntry no la da por guardada, ni cambia la plantilla', async () => {
    const { id, categoryId, accountId } = await gasEntry();
    await ignoreWrites('update');
    await expect(updateEntry(db, f.userId, id, { ...gas, name: 'Gas natural', categoryId, accountId })).rejects.toThrow('Partida no encontrada');
    const [item] = await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, f.items.gas));
    expect(item.name).toBe('Gas');
  });
});
