import { and, asc, eq, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import type { YearMonth } from '@/lib/year-month';
import { formatEuros } from '@/lib/money';
import { NotFoundError, openMonth } from './entries';
import { lockUser } from './months';

export interface NewPocketExpense { yearMonth: string; pocketId: string; amountCents: number; note: string | null }
export interface NewFundSpend { yearMonth: string; fundId: string; amountCents: number; note: string | null }

function assertPositive(amountCents: number) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new RangeError('Importe no válido');
}

export async function addPocketExpense(db: Db, userId: string, input: NewPocketExpense): Promise<void> {
  assertPositive(input.amountCents);
  const month = await openMonth(db, userId, input.yearMonth as YearMonth);
  const [row] = await db
    .select({ id: s.pockets.id })
    .from(s.monthPockets)
    .innerJoin(s.pockets, eq(s.pockets.id, s.monthPockets.pocketId))
    .where(and(eq(s.monthPockets.monthId, month.id), eq(s.monthPockets.pocketId, input.pocketId), eq(s.pockets.userId, userId)));
  if (!row) throw new NotFoundError('Bolsa no encontrada');
  await db.insert(s.pocketExpenses).values({
    pocketId: input.pocketId, monthId: month.id, amountCents: input.amountCents, note: input.note,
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

export async function spendFromFund(db: Db, userId: string, input: NewFundSpend): Promise<void> {
  assertPositive(input.amountCents);
  await db.transaction(async (tx) => {
    // Dos gastos a la vez verían el mismo saldo y lo dejarían en negativo.
    await lockUser(tx, userId);
    const month = await openMonth(tx, userId, input.yearMonth as YearMonth);
    const [fund] = await tx
      .select({ id: s.funds.id })
      .from(s.funds)
      .where(and(eq(s.funds.id, input.fundId), eq(s.funds.userId, userId)));
    if (!fund) throw new NotFoundError('Hucha no encontrada');
    const available = await spendableFrom(tx, fund.id, month.yearMonth);
    if (input.amountCents > available) throw new RangeError(`La hucha solo tiene ${formatEuros(available)}.`);
    await tx.insert(s.fundMovements).values({
      fundId: fund.id, monthId: month.id, amountCents: -input.amountCents, note: input.note,
    });
  });
}
