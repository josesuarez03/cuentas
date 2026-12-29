import { and, asc, eq, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import type { YearMonth } from '@/lib/year-month';
import { formatEuros } from '@/lib/money';
import { ID_REJECTED, isSameRecord, NotFoundError, openMonth } from './entries';
import { lockUser } from './months';

/** El `id` lo pone el cliente: repetir el envío con el mismo y los mismos datos no hace nada. */
export interface NewPocketExpense { id?: string; yearMonth: string; pocketId: string; amountCents: number; note: string | null }
export interface NewFundSpend { id?: string; yearMonth: string; fundId: string; amountCents: number; note: string | null }

function assertPositive(amountCents: number) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new RangeError('Importe no válido');
}

async function pocketExpenseAlreadySaved(db: Db, userId: string, id: string, sent: NewPocketExpense): Promise<boolean> {
  const [stored] = await db.select({
    yearMonth: s.months.yearMonth, pocketId: s.pocketExpenses.pocketId,
    amountCents: s.pocketExpenses.amountCents, note: s.pocketExpenses.note,
  })
    .from(s.pocketExpenses).innerJoin(s.months, eq(s.pocketExpenses.monthId, s.months.id))
    .where(and(eq(s.pocketExpenses.id, id), eq(s.months.userId, userId)));
  return isSameRecord(stored, sent);
}

export async function addPocketExpense(db: Db, userId: string, input: NewPocketExpense): Promise<void> {
  assertPositive(input.amountCents);
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    if (input.id && await pocketExpenseAlreadySaved(tx, userId, input.id, input)) return;
    const month = await openMonth(tx, userId, input.yearMonth as YearMonth);
    const [row] = await tx
      .select({ id: s.pockets.id })
      .from(s.monthPockets)
      .innerJoin(s.pockets, eq(s.pockets.id, s.monthPockets.pocketId))
      .where(and(eq(s.monthPockets.monthId, month.id), eq(s.monthPockets.pocketId, input.pocketId), eq(s.pockets.userId, userId)));
    if (!row) throw new NotFoundError('Bolsa no encontrada');
    const created = await tx.insert(s.pocketExpenses).values({
      id: input.id, pocketId: input.pocketId, monthId: month.id, amountCents: input.amountCents, note: input.note,
    }).onConflictDoNothing({ target: s.pocketExpenses.id }).returning({ id: s.pocketExpenses.id });
    if (created.length === 0) throw new RangeError(ID_REJECTED);
  });
}

/** Lo que se puede gastar en `ym` sin dejar en negativo ese mes ni otro posterior. Lo aportado después aún no está. */
async function spendableFrom(db: Db, fundId: string, ym: YearMonth): Promise<number> {
  const byMonth = await db
    .select({ yearMonth: s.months.yearMonth, cents: sql<number>`sum(${s.fundMovements.amountCents})::int` })
    .from(s.fundMovements)
    .innerJoin(s.months, eq(s.fundMovements.monthId, s.months.id))
    .where(eq(s.fundMovements.fundId, fundId))
    .groupBy(s.months.yearMonth)
    .orderBy(asc(s.months.yearMonth));
  let balance = byMonth.filter((m) => m.yearMonth <= ym).reduce((acc, m) => acc + m.cents, 0);
  let lowest = balance;
  for (const { cents } of byMonth.filter((m) => m.yearMonth > ym)) {
    balance += cents;
    lowest = Math.min(lowest, balance);
  }
  return lowest;
}

async function fundSpendAlreadySaved(db: Db, userId: string, id: string, sent: NewFundSpend): Promise<boolean> {
  const [stored] = await db.select({
    yearMonth: s.months.yearMonth, fundId: s.fundMovements.fundId,
    amountCents: s.fundMovements.amountCents, note: s.fundMovements.note,
  })
    .from(s.fundMovements).innerJoin(s.months, eq(s.fundMovements.monthId, s.months.id))
    .where(and(eq(s.fundMovements.id, id), eq(s.months.userId, userId)));
  return isSameRecord(stored, { ...sent, amountCents: -sent.amountCents });
}

export async function spendFromFund(db: Db, userId: string, input: NewFundSpend): Promise<void> {
  assertPositive(input.amountCents);
  await db.transaction(async (tx) => {
    // Dos gastos a la vez verían el mismo saldo y lo dejarían en negativo.
    await lockUser(tx, userId);
    // Antes de mirar el saldo: si ya se guardó, puede que no llegue para otro.
    if (input.id && await fundSpendAlreadySaved(tx, userId, input.id, input)) return;
    const month = await openMonth(tx, userId, input.yearMonth as YearMonth);
    const [fund] = await tx
      .select({ id: s.funds.id })
      .from(s.funds)
      .where(and(eq(s.funds.id, input.fundId), eq(s.funds.userId, userId)));
    if (!fund) throw new NotFoundError('Hucha no encontrada');
    const available = await spendableFrom(tx, fund.id, month.yearMonth);
    if (input.amountCents > available) throw new RangeError(`La hucha solo tiene ${formatEuros(available)}.`);
    const created = await tx.insert(s.fundMovements).values({
      id: input.id, fundId: fund.id, monthId: month.id, amountCents: -input.amountCents, note: input.note,
    }).onConflictDoNothing({ target: s.fundMovements.id }).returning({ id: s.fundMovements.id });
    if (created.length === 0) throw new RangeError(ID_REJECTED);
  });
}
