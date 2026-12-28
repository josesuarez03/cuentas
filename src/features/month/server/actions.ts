'use server';

import { z } from 'zod';
import { db } from '@/db';
import { isYearMonth } from '@/lib/year-month';
import {
  addOneOffEntry, confirmIncome, setSavingsSplit, updateEntryAmount, type NewOneOffEntry,
} from '@/features/month/server/entries';
import {
  deleteEntry, restoreEntry, updateEntry, type DeletedEntry, type DeleteScope, type EntryPatch,
} from '@/features/month/server/edit-entries';
import { requireUser } from '@/features/auth/session';
import { cents, positiveCents } from '@/features/month/domain/amount-schema';
import { toResult, type ActionResult } from './action-result';

export async function updateEntryAmountAction(entryId: string, amountCents: number): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ entryId: z.uuid(), amountCents: cents }).safeParse({ entryId, amountCents });
  if (!parsed.success) return { ok: false, error: 'Importe no válido.' };
  try {
    await updateEntryAmount(db, user.id, parsed.data.entryId, parsed.data.amountCents);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80),
  categoryId: z.uuid(),
  accountId: z.uuid(),
  amountCents: cents,
});

const newEntrySchema = patchSchema.extend({
  yearMonth: z.string().refine(isYearMonth),
  kind: z.enum(['income', 'expense']),
});

export async function addOneOffEntryAction(input: NewOneOffEntry): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = newEntrySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Revisa los datos de la partida.' };
  try {
    await addOneOffEntry(db, user.id, parsed.data);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function updateEntryAction(entryId: string, patch: EntryPatch): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ entryId: z.uuid(), patch: patchSchema }).safeParse({ entryId, patch });
  if (!parsed.success) return { ok: false, error: 'Revisa los datos de la partida.' };
  try {
    await updateEntry(db, user.id, parsed.data.entryId, parsed.data.patch);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function deleteEntryAction(
  entryId: string,
  scope: DeleteScope,
): Promise<{ ok: true; deleted: DeletedEntry | null } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.object({ entryId: z.uuid(), scope: z.enum(['month', 'following']) }).safeParse({ entryId, scope });
  if (!parsed.success) return { ok: false, error: 'Partida no válida.' };
  try {
    return { ok: true, deleted: await deleteEntry(db, user.id, parsed.data.entryId, parsed.data.scope) };
  } catch (error) {
    return toResult(error);
  }
}

const deletedEntrySchema = newEntrySchema.extend({
  status: z.enum(['pending', 'confirmed']).nullable(),
  confirmedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export async function restoreEntryAction(snapshot: DeletedEntry): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = deletedEntrySchema.safeParse(snapshot);
  if (!parsed.success) return { ok: false, error: 'No se puede restaurar la partida.' };
  try {
    await restoreEntry(db, user.id, parsed.data);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

const splitSchema = z.array(z.object({ accountId: z.uuid(), percent: z.number().int().min(0).max(100) })).min(1);

export async function setSavingsSplitAction(
  ym: string,
  split: { accountId: string; percent: number }[],
): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = splitSchema.safeParse(split);
  if (!isYearMonth(ym) || !parsed.success) return { ok: false, error: 'Reparto no válido.' };
  try {
    await setSavingsSplit(db, user.id, ym, parsed.data);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function confirmIncomeAction(entryId: string, amountCents?: number): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ entryId: z.uuid(), amountCents: positiveCents.optional() }).safeParse({ entryId, amountCents });
  if (!parsed.success) return { ok: false, error: 'Ingreso no válido.' };
  try {
    await confirmIncome(db, user.id, parsed.data.entryId, parsed.data.amountCents);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}
