import { and, eq, inArray, isNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { subscriptionPaysOn } from '@/features/cards/domain/schedule';
import { cardChargeDays } from '@/features/cards/server/purchases';
import { assertRefs } from '@/features/settings/server/templates';
import { todayIso } from '@/lib/iso-date';
import { addMonths, type YearMonth } from '@/lib/year-month';
import { assertAmount, ClosedMonthError, insertEntryOnce, NotFoundError, notConfirmed, propagateAmount } from './entries';
import { lockUser, openMonthsFrom } from './months';

export interface EntryPatch { name: string; amountCents: number; categoryId: string; accountId: string }
export interface DeletedEntry extends EntryPatch {
  id: string;
  yearMonth: YearMonth;
  kind: 'income' | 'expense';
  status: 'pending' | 'confirmed' | null;
  confirmedAt: string | null;
  createdAt: string;
}
export type DeleteScope = 'month' | 'following';

const ENTRY_NOT_FOUND = 'Partida no encontrada';

type EntryRow = typeof s.entries.$inferSelect;

export async function editableEntry(db: Db, userId: string, entryId: string): Promise<{ entry: EntryRow; yearMonth: YearMonth }> {
  const [row] = await db.select({ entry: s.entries, yearMonth: s.months.yearMonth, monthStatus: s.months.status })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.entries.id, entryId), eq(s.months.userId, userId)));
  if (!row) throw new NotFoundError(ENTRY_NOT_FOUND);
  if (row.monthStatus === 'closed') throw new ClosedMonthError('El mes está cerrado');
  if (row.entry.cardInstallmentId) throw new RangeError('Las compras con tarjeta no se pueden cambiar aquí.');
  return row;
}

/** Si la partida ya no está, falla y se deshace todo. */
async function setEntry(db: Db, entryId: string, values: Partial<EntryRow>) {
  const rows = await db.update(s.entries).set(values).where(eq(s.entries.id, entryId)).returning({ id: s.entries.id });
  if (rows.length === 0) throw new NotFoundError(ENTRY_NOT_FOUND);
}

async function removeEntry(db: Db, entryId: string) {
  const rows = await db.delete(s.entries).where(eq(s.entries.id, entryId)).returning({ id: s.entries.id });
  if (rows.length === 0) throw new NotFoundError(ENTRY_NOT_FOUND);
}

async function updateLoanAmount(db: Db, userId: string, entry: EntryRow, patch: EntryPatch) {
  if (entry.kind !== 'loan_out' || !entry.loanId) throw new RangeError('Este préstamo no se puede editar aquí.');
  if (patch.name !== entry.name || patch.categoryId !== entry.categoryId || patch.accountId !== entry.accountId) {
    throw new RangeError('De un préstamo solo se puede cambiar el importe.');
  }
  if (patch.amountCents === 0) throw new RangeError('Importe no válido');
  const [loan] = await db.update(s.loans).set({ amountCents: patch.amountCents })
    .where(and(eq(s.loans.id, entry.loanId), eq(s.loans.userId, userId), isNull(s.loans.repaidMonthId)))
    .returning({ id: s.loans.id });
  if (!loan) throw new RangeError('Este préstamo no se puede editar aquí.');
  await setEntry(db, entry.id, { amountCents: patch.amountCents });
}

async function assertNotMovedToCard(db: Db, userId: string, accountId: string) {
  const [account] = await db.select({ type: s.bankAccounts.type }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.id, accountId), eq(s.bankAccounts.userId, userId)));
  if (account?.type === 'credit_card') throw new RangeError('Un gasto puntual no se puede pasar a una tarjeta aquí.');
}

/** Al cambiar de cuenta, una suscripción toma el día de cobro de su tarjeta nueva o se queda sin él. */
async function paysOnAfterMove(db: Db, userId: string, entry: EntryRow, yearMonth: YearMonth, accountId: string) {
  const isSubscription = entry.kind === 'expense' && entry.recurringItemId !== null && entry.installmentNumber === null;
  if (!isSubscription || accountId === entry.accountId) return entry.paysOn;
  const chargeDay = (await cardChargeDays(db, userId)).get(accountId);
  return chargeDay === undefined ? null : subscriptionPaysOn(yearMonth, chargeDay, todayIso(entry.createdAt));
}

export async function updateEntry(db: Db, userId: string, entryId: string, patch: EntryPatch): Promise<void> {
  assertAmount(patch.amountCents);
  await db.transaction(async (tx) => {
    // Antes que la partida y su plantilla, igual que en Ajustes: en otro orden podrían bloquearse entre sí.
    await lockUser(tx, userId);
    const { entry, yearMonth } = await editableEntry(tx, userId, entryId);
    if (entry.kind === 'loan_out' || entry.kind === 'loan_repayment') return updateLoanAmount(tx, userId, entry, patch);

    await assertRefs(tx, userId, entry.kind, patch.categoryId, patch.accountId);
    if (entry.kind === 'expense' && !entry.recurringItemId && patch.accountId !== entry.accountId) {
      await assertNotMovedToCard(tx, userId, patch.accountId);
    }
    const { name, amountCents, categoryId, accountId } = patch;
    const paysOn = await paysOnAfterMove(tx, userId, entry, yearMonth, accountId);
    await setEntry(tx, entryId, { name, amountCents, categoryId, accountId, paysOn });
    if (!entry.recurringItemId) return;

    // Solo lo que cambia: la plantilla puede haberse editado en Ajustes después de generar esta partida.
    const changes = {
      ...(name !== entry.name && { name }),
      ...(categoryId !== entry.categoryId && { categoryId }),
      ...(accountId !== entry.accountId && { accountId }),
    };
    if (Object.keys(changes).length > 0) {
      await tx.update(s.recurringItems).set(changes)
        .where(and(eq(s.recurringItems.id, entry.recurringItemId), eq(s.recurringItems.userId, userId)));
    }
    await propagateAmount(tx, userId, { ...entry, yearMonth }, amountCents);
  });
}

async function deleteLoanEntry(db: Db, userId: string, entry: EntryRow) {
  if (!entry.loanId) throw new RangeError('Este préstamo no se puede eliminar aquí.');
  const owned = and(eq(s.loans.id, entry.loanId), eq(s.loans.userId, userId));
  if (entry.kind === 'loan_repayment') {
    await db.update(s.loans).set({ repaidMonthId: null }).where(owned);
  } else {
    const [loan] = await db.delete(s.loans).where(and(owned, isNull(s.loans.repaidMonthId))).returning({ id: s.loans.id });
    if (!loan) throw new RangeError('Elimina antes la devolución.');
  }
  await removeEntry(db, entry.id);
}

/** Desactiva la recurrente y la quita de los meses abiertos posteriores; un ingreso ya confirmado se conserva. */
async function stopRecurring(db: Db, userId: string, itemId: string, yearMonth: YearMonth) {
  await db.update(s.recurringItems).set({ active: false })
    .where(and(eq(s.recurringItems.id, itemId), eq(s.recurringItems.userId, userId)));
  const later = await openMonthsFrom(db, userId, addMonths(yearMonth, 1));
  if (later.length === 0) return;
  await db.delete(s.entries).where(and(
    eq(s.entries.recurringItemId, itemId),
    inArray(s.entries.monthId, later.map((m) => m.id)),
    notConfirmed,
  ));
}

/** Devuelve los datos para deshacer si la partida es puntual; si no, `null`. */
export async function deleteEntry(
  db: Db, userId: string, entryId: string, scope: DeleteScope,
): Promise<DeletedEntry | null> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { entry, yearMonth } = await editableEntry(tx, userId, entryId);
    const { kind, name, amountCents, categoryId, accountId, status, confirmedAt, createdAt } = entry;
    if (kind === 'loan_out' || kind === 'loan_repayment') {
      await deleteLoanEntry(tx, userId, entry);
      return null;
    }
    await removeEntry(tx, entryId);
    if (entry.recurringItemId) {
      if (scope === 'following') await stopRecurring(tx, userId, entry.recurringItemId, yearMonth);
      return null;
    }
    return {
      id: entryId, yearMonth, kind, name, amountCents, categoryId, accountId, status,
      confirmedAt: confirmedAt?.toISOString() ?? null,
      createdAt: createdAt.toISOString(),
    };
  });
}

/** Vuelve con el id que tenía. */
export async function restoreEntry(db: Db, userId: string, snapshot: DeletedEntry): Promise<void> {
  const { kind, categoryId, accountId, status, confirmedAt, createdAt } = snapshot;
  await insertEntryOnce(db, userId, snapshot, (tx) => assertRefs(tx, userId, kind, categoryId, accountId), {
    status,
    confirmedAt: confirmedAt ? new Date(confirmedAt) : null,
    createdAt: new Date(createdAt),
  });
}
