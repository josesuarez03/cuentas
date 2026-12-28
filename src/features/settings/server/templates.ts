import { and, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { NotFoundError } from '@/features/month/server/entries';
import { FUND_NOTE, insertRecurringInOpenMonths, openMonthsFrom } from '@/features/month/server/months';
import { currentYearMonth, type YearMonth } from '@/lib/year-month';
import type { RecurringInput } from '../domain/recurring-schema';

export interface PocketInput { name: string; accountId: string; monthlyLimitCents: number }
export interface FundInput { name: string; accountId: string; monthlyAllocationCents: number }

/** Un ingreso confirmado ya es dinero cobrado: Ajustes no lo cambia ni lo borra. */
const notConfirmed = or(isNull(s.entries.status), ne(s.entries.status, 'confirmed'));

async function assertAccount(db: Db, userId: string, accountId: string) {
  const [row] = await db.select({ id: s.bankAccounts.id }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.id, accountId), eq(s.bankAccounts.userId, userId))).limit(1);
  if (!row) throw new NotFoundError('Cuenta no encontrada');
}

async function assertRefs(db: Db, userId: string, kind: 'income' | 'expense', categoryId: string, accountId: string) {
  const [category] = await db.select({ kind: s.categories.kind }).from(s.categories)
    .where(and(eq(s.categories.id, categoryId), eq(s.categories.userId, userId))).limit(1);
  if (!category) throw new NotFoundError('Categoría no encontrada');
  if (category.kind !== kind) {
    throw new RangeError(kind === 'income' ? 'La categoría debe ser de ingreso.' : 'La categoría debe ser de gasto.');
  }
  await assertAccount(db, userId, accountId);
}

function normalize(input: RecurringInput) {
  return {
    name: input.name,
    kind: input.kind,
    categoryId: input.categoryId,
    accountId: input.accountId,
    amountCents: input.amountCents,
    frequency: input.frequency,
    startMonth: input.startMonth,
    anchorMonth: input.frequency === 'annual' ? input.anchorMonth : null,
    installmentsTotal: input.frequency === 'installments' ? input.installmentsTotal : null,
    paydayDay: input.kind === 'income' ? input.paydayDay : null,
    paydayRule: input.kind === 'income' ? input.paydayRule : 'before',
  };
}

/** El mes actual ya tiene su aportación; solo se rehace la de los meses preparados. */
async function reallocateFund(db: Db, userId: string, fundId: string, amountCents: number, ym: YearMonth) {
  const prepared = (await openMonthsFrom(db, userId, ym)).filter((m) => m.yearMonth > ym);
  if (prepared.length === 0) return;
  await db.delete(s.fundMovements).where(and(
    eq(s.fundMovements.fundId, fundId),
    inArray(s.fundMovements.monthId, prepared.map((m) => m.id)),
    eq(s.fundMovements.note, FUND_NOTE),
    gt(s.fundMovements.amountCents, 0),
  ));
  if (amountCents > 0) {
    await db.insert(s.fundMovements).values(prepared.map((m) => ({ fundId, monthId: m.id, amountCents, note: FUND_NOTE })));
  }
}

export async function createRecurring(
  db: Db, userId: string, input: RecurringInput, ym: YearMonth = currentYearMonth(),
): Promise<string> {
  await assertRefs(db, userId, input.kind, input.categoryId, input.accountId);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(s.recurringItems).values({ userId, ...normalize(input) }).returning({ id: s.recurringItems.id });
    await insertRecurringInOpenMonths(tx, userId, row.id, ym);
    return row.id;
  });
}

export async function updateRecurring(
  db: Db, userId: string, id: string, input: RecurringInput, ym: YearMonth = currentYearMonth(),
): Promise<void> {
  await assertRefs(db, userId, input.kind, input.categoryId, input.accountId);
  await db.transaction(async (tx) => {
    const owned = and(eq(s.recurringItems.id, id), eq(s.recurringItems.userId, userId));
    const [before] = await tx.select({ amountCents: s.recurringItems.amountCents }).from(s.recurringItems).where(owned);
    if (!before) throw new NotFoundError('Partida no encontrada');
    await tx.update(s.recurringItems).set(normalize(input)).where(owned);

    const months = await openMonthsFrom(tx, userId, ym);
    if (months.length === 0) return;
    const rows = await tx.select({ id: s.entries.id, monthId: s.entries.monthId, amountCents: s.entries.amountCents })
      .from(s.entries)
      .where(and(inArray(s.entries.monthId, months.map((m) => m.id)), eq(s.entries.recurringItemId, id)));
    const currentId = months.find((m) => m.yearMonth === ym)?.id;
    const previous = rows.find((r) => r.monthId === currentId)?.amountCents ?? before.amountCents;
    // En el mes preparado, un importe distinto del que tenían el actual y la plantilla se editó allí: se respeta.
    const targets = rows.filter(
      (r) => r.monthId === currentId || r.amountCents === previous || r.amountCents === before.amountCents,
    );
    if (targets.length > 0) {
      await tx.update(s.entries).set({ amountCents: input.amountCents })
        .where(and(inArray(s.entries.id, targets.map((r) => r.id)), notConfirmed));
    }
  });
}

export async function setRecurringActive(
  db: Db, userId: string, id: string, active: boolean, ym: YearMonth = currentYearMonth(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.update(s.recurringItems).set({ active })
      .where(and(eq(s.recurringItems.id, id), eq(s.recurringItems.userId, userId)))
      .returning({ id: s.recurringItems.id });
    if (!row) throw new NotFoundError('Partida no encontrada');
    if (active) return insertRecurringInOpenMonths(tx, userId, id, ym);
    // La baja vale desde el mes que viene: si ya está preparado, se quita de él lo que no esté confirmado.
    const prepared = (await openMonthsFrom(tx, userId, ym)).filter((m) => m.yearMonth > ym);
    if (prepared.length > 0) {
      await tx.delete(s.entries).where(and(
        eq(s.entries.recurringItemId, id),
        inArray(s.entries.monthId, prepared.map((m) => m.id)),
        notConfirmed,
      ));
    }
  });
}

export async function createPocket(
  db: Db, userId: string, input: PocketInput, ym: YearMonth = currentYearMonth(),
): Promise<string> {
  await assertAccount(db, userId, input.accountId);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(s.pockets).values({ userId, ...input }).returning({ id: s.pockets.id });
    for (const month of await openMonthsFrom(tx, userId, ym)) {
      await tx.insert(s.monthPockets).values({ monthId: month.id, pocketId: row.id, limitCents: input.monthlyLimitCents });
    }
    return row.id;
  });
}

export async function updatePocket(
  db: Db, userId: string, id: string, input: PocketInput, ym: YearMonth = currentYearMonth(),
): Promise<void> {
  await assertAccount(db, userId, input.accountId);
  await db.transaction(async (tx) => {
    const [row] = await tx.update(s.pockets).set(input)
      .where(and(eq(s.pockets.id, id), eq(s.pockets.userId, userId)))
      .returning({ id: s.pockets.id });
    if (!row) throw new NotFoundError('Bolsa no encontrada');
    for (const month of await openMonthsFrom(tx, userId, ym)) {
      await tx.insert(s.monthPockets).values({ monthId: month.id, pocketId: id, limitCents: input.monthlyLimitCents })
        .onConflictDoUpdate({ target: [s.monthPockets.monthId, s.monthPockets.pocketId], set: { limitCents: input.monthlyLimitCents } });
    }
  });
}

export async function createFund(
  db: Db, userId: string, input: FundInput, ym: YearMonth = currentYearMonth(),
): Promise<string> {
  await assertAccount(db, userId, input.accountId);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(s.funds).values({ userId, ...input }).returning({ id: s.funds.id });
    await reallocateFund(tx, userId, row.id, input.monthlyAllocationCents, ym);
    return row.id;
  });
}

export async function updateFund(
  db: Db, userId: string, id: string, input: FundInput, ym: YearMonth = currentYearMonth(),
): Promise<void> {
  await assertAccount(db, userId, input.accountId);
  await db.transaction(async (tx) => {
    const [row] = await tx.update(s.funds).set(input)
      .where(and(eq(s.funds.id, id), eq(s.funds.userId, userId)))
      .returning({ id: s.funds.id });
    if (!row) throw new NotFoundError('Hucha no encontrada');
    await reallocateFund(tx, userId, id, input.monthlyAllocationCents, ym);
  });
}
