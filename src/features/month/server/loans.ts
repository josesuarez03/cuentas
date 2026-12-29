import { and, eq, isNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { currentYearMonth, type YearMonth } from '@/lib/year-month';
import { ID_REJECTED, isSameRecord, NotFoundError, openMonth } from './entries';
import { ensureMonth, lockUser } from './months';

export const LOANS_CATEGORY = 'Préstamos';

export interface NewLoan {
  /** Lo pone el cliente, para que repetir el envío no cree otro. */
  id?: string;
  yearMonth: string;
  person: string;
  amountCents: number;
  accountId: string;
  note: string | null;
}

async function loansCategoryId(db: Db, userId: string): Promise<string> {
  const [found] = await db.select({ id: s.categories.id }).from(s.categories)
    .where(and(eq(s.categories.userId, userId), eq(s.categories.name, LOANS_CATEGORY), isNull(s.categories.parentId)));
  if (found) return found.id;
  const [created] = await db.insert(s.categories)
    .values({ userId, name: LOANS_CATEGORY, kind: 'expense', sortOrder: 999 }).returning({ id: s.categories.id });
  return created.id;
}

async function loanAlreadySaved(db: Db, userId: string, id: string, sent: NewLoan): Promise<boolean> {
  const [stored] = await db.select({
    yearMonth: s.months.yearMonth, person: s.loans.person, amountCents: s.loans.amountCents,
    accountId: s.loans.accountId, note: s.loans.note,
  })
    .from(s.loans).innerJoin(s.months, eq(s.loans.lentMonthId, s.months.id))
    .where(and(eq(s.loans.id, id), eq(s.loans.userId, userId)));
  return isSameRecord(stored, sent);
}

export async function lendMoney(db: Db, userId: string, input: NewLoan): Promise<string> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new RangeError('Importe no válido');
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    if (input.id && await loanAlreadySaved(tx, userId, input.id, input)) return input.id;
    const month = await openMonth(tx, userId, input.yearMonth);
    const [account] = await tx.select({ id: s.bankAccounts.id }).from(s.bankAccounts)
      .where(and(eq(s.bankAccounts.id, input.accountId), eq(s.bankAccounts.userId, userId)));
    if (!account) throw new NotFoundError('Cuenta no encontrada');
    const categoryId = await loansCategoryId(tx, userId);
    const [loan] = await tx.insert(s.loans).values({
      id: input.id,
      userId,
      person: input.person,
      amountCents: input.amountCents,
      accountId: input.accountId,
      lentMonthId: month.id,
      note: input.note,
    }).onConflictDoNothing({ target: s.loans.id }).returning({ id: s.loans.id });
    if (!loan) throw new RangeError(ID_REJECTED);
    await tx.insert(s.entries).values({
      monthId: month.id,
      recurringItemId: null,
      kind: 'loan_out',
      name: `Préstamo a ${input.person}`,
      categoryId,
      accountId: input.accountId,
      amountCents: input.amountCents,
      status: null,
      loanId: loan.id,
    });
    return loan.id;
  });
}

export async function markLoanRepaid(
  db: Db,
  userId: string,
  loanId: string,
  ym: YearMonth = currentYearMonth(),
): Promise<void> {
  const [loan] = await db.select().from(s.loans)
    .where(and(eq(s.loans.id, loanId), eq(s.loans.userId, userId)));
  if (!loan) throw new NotFoundError('Préstamo no encontrado');
  if (loan.repaidMonthId) return;

  await ensureMonth(db, userId, ym);
  const month = await openMonth(db, userId, ym);

  await db.transaction(async (tx) => {
    // El importe puede haber cambiado desde que se leyó arriba.
    const [claimed] = await tx.update(s.loans).set({ repaidMonthId: month.id })
      .where(and(eq(s.loans.id, loanId), eq(s.loans.userId, userId), isNull(s.loans.repaidMonthId)))
      .returning();
    if (!claimed) return;
    const categoryId = await loansCategoryId(tx, userId);
    await tx.insert(s.entries).values({
      monthId: month.id,
      recurringItemId: null,
      kind: 'loan_repayment',
      name: `${claimed.person} te devuelve`,
      categoryId,
      accountId: claimed.accountId,
      amountCents: claimed.amountCents,
      status: null,
      loanId: loan.id,
    });
  });
}
