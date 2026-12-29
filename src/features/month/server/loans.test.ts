import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { ALREADY_RECORDED } from '@/features/month/save-error';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { ClosedMonthError, ID_REJECTED, NotFoundError } from './entries';
import { lendMoney, markLoanRepaid, type NewLoan } from './loans';
import { ensureMonth, findMonth, getMonthView } from './months';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2026-10');
});

const lend = (over: Partial<NewLoan> = {}) => lendMoney(db, f.userId, {
  yearMonth: '2026-10', person: 'Juan', amountCents: 20000, accountId: f.accounts.principal, note: null, ...over,
});

describe('lendMoney', () => {
  it('crea el préstamo y un loan_out en el mes que cuenta como gasto', async () => {
    const before = (await getMonthView(db, f.userId, '2026-10'))!.calc.expenseCents;
    await lend();
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    expect(v.calc.expenseCents).toBe(before + 20000);
    const group = v.categories.find((c) => c.name === 'Préstamos')!;
    expect(group.entries).toMatchObject([{ kind: 'loan_out', name: 'Préstamo a Juan', amountCents: 20000 }]);
    expect(await db.select().from(s.loans)).toHaveLength(1);
  });
  it('reutiliza la categoría Préstamos', async () => {
    await lend();
    await lend({ person: 'Ana' });
    const cats = await db.select().from(s.categories).where(eq(s.categories.name, 'Préstamos'));
    expect(cats).toHaveLength(1);
  });
  it('rechaza importe 0, cuenta ajena y mes cerrado', async () => {
    await expect(lend({ amountCents: 0 })).rejects.toThrow(RangeError);
    const other = await createFixture(db, 'u2');
    await expect(lend({ accountId: other.accounts.principal })).rejects.toThrow(NotFoundError);
    await db.update(s.months).set({ status: 'closed' });
    await expect(lend()).rejects.toThrow(ClosedMonthError);
  });
});

describe('lendMoney repetido con el mismo id', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const loanEntries = () => db.select().from(s.entries).where(eq(s.entries.loanId, id));

  it('igual: un solo préstamo con su partida y sin error, también a la vez, ya cobrado o con el mes cerrado', async () => {
    expect(await Promise.all([1, 2, 3].map(() => lend({ id })))).toEqual([id, id, id]);
    expect(await loanEntries()).toMatchObject([{ kind: 'loan_out', amountCents: 20000 }]);
    await markLoanRepaid(db, f.userId, id, '2026-10');
    await db.update(s.months).set({ status: 'closed' });
    expect(await lend({ id })).toBe(id);
    expect(await db.select().from(s.loans)).toHaveLength(1);
    expect(await loanEntries()).toHaveLength(2);
  });

  it('con otros datos: dice que ya se había guardado y no lo cambia', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    await lend({ id });
    for (const over of [{ person: 'Ana' }, { amountCents: 20001 }, { accountId: f.accounts.trade }, { note: 'Cena' }, { yearMonth: '2026-11' }]) {
      await expect(lend({ id, ...over })).rejects.toThrow(new RangeError(ALREADY_RECORDED));
    }
    expect(await db.select().from(s.loans)).toMatchObject([{ id, person: 'Juan', amountCents: 20000, note: null }]);
    expect(await loanEntries()).toHaveLength(1);
  });

  it('un id de otro usuario se rechaza sin decir que existe y sin dejar nada a medias', async () => {
    const other = await createFixture(db, 'u2');
    await ensureMonth(db, other.userId, '2026-10');
    await lend({ id });
    await expect(lendMoney(db, other.userId, { id, yearMonth: '2026-10', person: 'Juan', amountCents: 20000, accountId: other.accounts.principal, note: null }))
      .rejects.toThrow(new RangeError(ID_REJECTED));
    expect(await db.select().from(s.loans)).toMatchObject([{ userId: f.userId }]);
    expect(await loanEntries()).toHaveLength(1);
    expect(await db.select().from(s.categories).where(eq(s.categories.name, 'Préstamos'))).toMatchObject([{ userId: f.userId }]);
  });
});

describe('markLoanRepaid', () => {
  it('crea el cobro en el mes en que se cobra y marca el préstamo', async () => {
    const id = await lend();
    await markLoanRepaid(db, f.userId, id, '2026-11');
    const nov = (await getMonthView(db, f.userId, '2026-11'))!;
    expect(nov.categories.find((c) => c.name === 'Préstamos')!.entries)
      .toMatchObject([{ kind: 'loan_repayment', name: 'Juan te devuelve', amountCents: 20000 }]);
    const [loan] = await db.select().from(s.loans);
    expect(loan.repaidMonthId).toBe((await findMonth(db, f.userId, '2026-11'))!.id);
  });
  it('la salida y la devolución quedan enlazadas con el préstamo', async () => {
    const id = await lend();
    await markLoanRepaid(db, f.userId, id, '2026-10');
    const rows = await db.select({ kind: s.entries.kind }).from(s.entries).where(eq(s.entries.loanId, id));
    expect(rows.map((r) => r.kind).sort()).toEqual(['loan_out', 'loan_repayment']);
  });
  it('cobrar dos veces no duplica la entrada', async () => {
    const id = await lend();
    await Promise.all([markLoanRepaid(db, f.userId, id, '2026-10'), markLoanRepaid(db, f.userId, id, '2026-10')]);
    await markLoanRepaid(db, f.userId, id, '2026-10');
    const rows = await db.select().from(s.entries).where(eq(s.entries.kind, 'loan_repayment'));
    expect(rows).toHaveLength(1);
  });
  it('si el importe cambia entre leer el préstamo y cobrarlo, entra el nuevo', async () => {
    const id = await lend();
    await db.execute(sql`create function change_amount() returns trigger language plpgsql as $$ begin new.amount_cents := 25000; return new; end $$`);
    await db.execute(sql`create trigger change_amount before update of repaid_month_id on loans for each row execute function change_amount()`);
    await markLoanRepaid(db, f.userId, id, '2026-10');
    const [repayment] = await db.select().from(s.entries).where(eq(s.entries.kind, 'loan_repayment'));
    expect(repayment.amountCents).toBe(25000);
  });
  it('no deja cobrar préstamos de otro usuario', async () => {
    const id = await lend();
    const other = await createFixture(db, 'u2');
    await expect(markLoanRepaid(db, other.userId, id, '2026-10')).rejects.toThrow(NotFoundError);
  });
});
