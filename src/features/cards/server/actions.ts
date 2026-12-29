'use server';

import { z } from 'zod';
import { db } from '@/db';
import { requireUser } from '@/features/auth/session';
import { cents, positiveCents } from '@/features/month/domain/amount-schema';
import { toResult, type ActionResult } from '@/features/month/server/action-result';
import type { EntryPatch } from '@/features/month/server/edit-entries';
import { NotFoundError } from '@/features/month/server/entries';
import { MIN_PURCHASE_DATE } from '../domain/date-error';
import { MAX_INSTALLMENTS } from '../domain/schedule';
import { convertEntryToPurchase, convertPurchaseToEntry, splitPlanIntoPurchases, type SplitPlanInput } from './convert';
import {
  createPurchase, deletePurchase, getPurchase, updateInstallmentAmount, updatePurchase,
  type InstallmentScope, type PurchaseDetail, type PurchaseInput,
} from './purchases';

const INVALID_PURCHASE = 'Revisa los datos de la compra.';

const purchaseSchema = z.object({
  accountId: z.uuid(),
  categoryId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  purchaseDate: z.iso.date(),
  totalCents: positiveCents,
  installments: z.number().int().min(1).max(MAX_INSTALLMENTS),
});

/** Al editar no hay mínimo: una compra antigua que ya está guardada debe poder cambiar de nombre. */
const createSchema = purchaseSchema.extend({
  purchaseDate: z.iso.date().refine((date) => date >= MIN_PURCHASE_DATE),
});
const newPurchaseSchema = createSchema.extend({ id: z.uuid() });

const entrySchema = z.object({
  name: z.string().trim().min(1).max(80),
  categoryId: z.uuid(),
  accountId: z.uuid(),
  amountCents: cents,
});

const splitSchema = z.object({
  accountId: z.uuid(),
  parts: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    categoryId: z.uuid(),
    amountCents: positiveCents,
  })).min(1),
});

/** Lo inesperado se lanza: quien la llama lo trata como un fallo al cargar, no al guardar. */
export async function getPurchaseAction(
  purchaseId: string,
): Promise<{ ok: true; purchase: PurchaseDetail } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.uuid().safeParse(purchaseId);
  if (!parsed.success) return { ok: false, error: 'Compra no válida.' };
  try {
    return { ok: true, purchase: await getPurchase(db, user.id, parsed.data) };
  } catch (error) {
    if (error instanceof NotFoundError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function createPurchaseAction(input: PurchaseInput & { id: string }): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = newPurchaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: INVALID_PURCHASE };
  try {
    await createPurchase(db, user.id, parsed.data);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function updatePurchaseAction(purchaseId: string, input: PurchaseInput): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ purchaseId: z.uuid(), input: purchaseSchema }).safeParse({ purchaseId, input });
  if (!parsed.success) return { ok: false, error: INVALID_PURCHASE };
  try {
    await updatePurchase(db, user.id, parsed.data.purchaseId, parsed.data.input);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function updateInstallmentAmountAction(
  installmentId: string, amountCents: number, scope: InstallmentScope,
): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ installmentId: z.uuid(), amountCents: positiveCents, scope: z.enum(['one', 'following']) })
    .safeParse({ installmentId, amountCents, scope });
  if (!parsed.success) return { ok: false, error: 'Importe no válido.' };
  try {
    await updateInstallmentAmount(db, user.id, parsed.data.installmentId, parsed.data.amountCents, parsed.data.scope);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function deletePurchaseAction(
  purchaseId: string,
): Promise<{ ok: true; keptPaid: boolean } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.uuid().safeParse(purchaseId);
  if (!parsed.success) return { ok: false, error: 'Compra no válida.' };
  try {
    return { ok: true, ...(await deletePurchase(db, user.id, parsed.data)) };
  } catch (error) {
    return toResult(error);
  }
}

export async function convertEntryToPurchaseAction(entryId: string, input: PurchaseInput): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ entryId: z.uuid(), input: createSchema }).safeParse({ entryId, input });
  if (!parsed.success) return { ok: false, error: INVALID_PURCHASE };
  try {
    await convertEntryToPurchase(db, user.id, parsed.data.entryId, parsed.data.input);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function convertPurchaseToEntryAction(purchaseId: string, patch: EntryPatch): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ purchaseId: z.uuid(), patch: entrySchema }).safeParse({ purchaseId, patch });
  if (!parsed.success) return { ok: false, error: 'Revisa los datos de la partida.' };
  try {
    await convertPurchaseToEntry(db, user.id, parsed.data.purchaseId, parsed.data.patch);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}

export async function splitPlanAction(recurringItemId: string, input: SplitPlanInput): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = z.object({ recurringItemId: z.uuid(), input: splitSchema }).safeParse({ recurringItemId, input });
  if (!parsed.success) return { ok: false, error: 'Revisa los datos de las compras.' };
  try {
    await splitPlanIntoPurchases(db, user.id, parsed.data.recurringItemId, parsed.data.input);
    return { ok: true };
  } catch (error) {
    return toResult(error);
  }
}
