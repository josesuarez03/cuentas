import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { editableEntry, type EntryPatch } from '@/features/month/server/edit-entries';
import { addOneOffEntry } from '@/features/month/server/entries';
import { lockUser } from '@/features/month/server/months';
import { assertRefs } from '@/features/settings/server/templates';
import { currentYearMonth } from '@/lib/year-month';
import { createPurchase, deletePurchase, findPurchase, isCharged, type PurchaseInput } from './purchases';

export async function convertEntryToPurchase(
  db: Db, userId: string, entryId: string, input: PurchaseInput, now: Date = new Date(),
): Promise<string> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { entry } = await editableEntry(tx, userId, entryId);
    if (entry.kind !== 'expense' || entry.recurringItemId) {
      throw new RangeError('Solo un gasto puntual se puede pasar a compra con tarjeta.');
    }
    await tx.delete(s.entries).where(eq(s.entries.id, entryId));
    return createPurchase(tx, userId, input, now);
  });
}

export async function convertPurchaseToEntry(
  db: Db, userId: string, purchaseId: string, patch: EntryPatch, now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { purchase, installments } = await findPurchase(tx, userId, purchaseId);
    if (purchase.installmentsTotal !== 1 || installments.some((i) => isCharged(i, now))) {
      throw new RangeError('Solo un pago completo sin cobrar se puede pasar a gasto puntual.');
    }
    await assertRefs(tx, userId, 'expense', patch.categoryId, patch.accountId);
    await addOneOffEntry(tx, userId, { ...patch, yearMonth: currentYearMonth(now), kind: 'expense' });
    await deletePurchase(tx, userId, purchaseId);
  });
}
