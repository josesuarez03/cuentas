import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { addMonths, type YearMonth } from '@/lib/year-month';
import { findMonth, openMonthsFrom } from './months';

export class NotFoundError extends Error {}
export class ClosedMonthError extends Error {}

/** Un ingreso confirmado ya es dinero cobrado: los cambios de otros meses o de Ajustes no lo tocan. */
export const notConfirmed = or(isNull(s.entries.status), ne(s.entries.status, 'confirmed'));

export function assertAmount(amountCents: number) {
  if (!Number.isInteger(amountCents) || amountCents < 0) throw new RangeError('Importe no válido');
}

export async function openMonth(db: Db, userId: string, ym: YearMonth) {
  const month = await findMonth(db, userId, ym);
  if (!month) throw new NotFoundError('Mes no encontrado');
  if (month.status === 'closed') throw new ClosedMonthError('El mes está cerrado');
  return month;
}

export async function updateEntryAmount(db: Db, userId: string, entryId: string, amountCents: number) {
  assertAmount(amountCents);
  const [row] = await db.select({ status: s.months.status, cardInstallmentId: s.entries.cardInstallmentId })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.entries.id, entryId), eq(s.months.userId, userId)));
  if (!row) throw new NotFoundError('Partida no encontrada');
  if (row.status === 'closed') throw new ClosedMonthError('El mes está cerrado');
  if (row.cardInstallmentId) throw new RangeError('Las compras con tarjeta no se pueden cambiar aquí.');
  await db.update(s.entries).set({ amountCents }).where(eq(s.entries.id, entryId));
}

/**
 * Lleva el importe nuevo de una recurrente a los meses abiertos posteriores, salvo donde ya se editó o confirmó.
 * `edited` es la partida antes del cambio. En las recurrentes a cuotas el importe solo vale para su mes.
 */
export async function propagateAmount(
  db: Db,
  userId: string,
  edited: { recurringItemId: string | null; yearMonth: YearMonth; amountCents: number },
  amountCents: number,
): Promise<void> {
  if (!edited.recurringItemId || edited.amountCents === amountCents) return;
  const [item] = await db.select({ frequency: s.recurringItems.frequency }).from(s.recurringItems)
    .where(and(eq(s.recurringItems.id, edited.recurringItemId), eq(s.recurringItems.userId, userId)));
  if (!item || item.frequency === 'installments') return;
  const later = await openMonthsFrom(db, userId, addMonths(edited.yearMonth, 1));
  if (later.length === 0) return;
  await db.update(s.entries).set({ amountCents }).where(and(
    eq(s.entries.recurringItemId, edited.recurringItemId),
    inArray(s.entries.monthId, later.map((m) => m.id)),
    eq(s.entries.amountCents, edited.amountCents),
    notConfirmed,
  ));
}

export async function confirmIncome(db: Db, userId: string, entryId: string, amountCents?: number): Promise<void> {
  if (amountCents !== undefined) {
    assertAmount(amountCents);
    if (amountCents < 1) throw new RangeError('Importe no válido');
  }
  await db.transaction(async (tx) => {
    const [row] = await tx.select({
      kind: s.entries.kind,
      status: s.entries.status,
      amountCents: s.entries.amountCents,
      recurringItemId: s.entries.recurringItemId,
      yearMonth: s.months.yearMonth,
      monthStatus: s.months.status,
    })
      .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
      .where(and(eq(s.entries.id, entryId), eq(s.months.userId, userId)));
    if (!row || row.kind !== 'income') throw new NotFoundError('Ingreso no encontrado');
    if (row.monthStatus === 'closed') throw new ClosedMonthError('El mes está cerrado');
    if (row.status === 'confirmed') return;
    const confirmed = await tx.update(s.entries)
      .set({ status: 'confirmed', confirmedAt: new Date(), ...(amountCents !== undefined && { amountCents }) })
      .where(and(eq(s.entries.id, entryId), eq(s.entries.status, 'pending')))
      .returning({ id: s.entries.id });
    if (confirmed.length > 0 && amountCents !== undefined) await propagateAmount(tx, userId, row, amountCents);
  });
}

export interface NewOneOffEntry {
  yearMonth: string;
  kind: 'income' | 'expense';
  name: string;
  categoryId: string;
  accountId: string;
  amountCents: number;
}

export async function addOneOffEntry(db: Db, userId: string, input: NewOneOffEntry): Promise<string> {
  assertAmount(input.amountCents);
  const month = await openMonth(db, userId, input.yearMonth);
  const [category] = await db.select({ id: s.categories.id }).from(s.categories)
    .where(and(eq(s.categories.id, input.categoryId), eq(s.categories.userId, userId)));
  const [account] = await db.select({ type: s.bankAccounts.type }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.id, input.accountId), eq(s.bankAccounts.userId, userId)));
  if (!category || !account) throw new NotFoundError('Categoría o cuenta no encontrada');
  if (account.type === 'credit_card') throw new RangeError('Las tarjetas solo admiten compras.');

  const [created] = await db.insert(s.entries).values({
    monthId: month.id,
    recurringItemId: null,
    kind: input.kind,
    name: input.name,
    categoryId: input.categoryId,
    accountId: input.accountId,
    amountCents: input.amountCents,
    status: input.kind === 'income' ? 'confirmed' : null,
    confirmedAt: input.kind === 'income' ? new Date() : null,
  }).returning({ id: s.entries.id });
  return created.id;
}

export async function setSavingsSplit(
  db: Db,
  userId: string,
  ym: YearMonth,
  split: { accountId: string; percent: number }[],
) {
  if (split.some((p) => !Number.isInteger(p.percent) || p.percent < 0 || p.percent > 100)) {
    throw new RangeError('Porcentaje no válido');
  }
  const parts = split.filter((p) => p.percent > 0);
  if (parts.reduce((acc, p) => acc + p.percent, 0) !== 100) throw new RangeError('El reparto debe sumar 100 %');

  const month = await openMonth(db, userId, ym);
  const owned = await db.select({ id: s.bankAccounts.id }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.userId, userId), inArray(s.bankAccounts.id, parts.map((p) => p.accountId))));
  if (owned.length !== parts.length) throw new NotFoundError('Cuenta no encontrada');

  await db.transaction(async (tx) => {
    await tx.delete(s.monthSavingsSplit).where(eq(s.monthSavingsSplit.monthId, month.id));
    await tx.insert(s.monthSavingsSplit).values(parts.map((p) => ({ monthId: month.id, ...p })));
  });
}
