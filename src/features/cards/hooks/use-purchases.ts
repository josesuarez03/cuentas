'use client';

import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { toast } from 'sonner';
import { otherMonthName } from '@/features/cards/domain/schedule';
import {
  convertEntryToPurchaseAction, convertPurchaseToEntryAction, createPurchaseAction, deletePurchaseAction,
  getPurchaseAction, splitPlanAction, updateInstallmentAmountAction, updatePurchaseAction,
} from '@/features/cards/server/actions';
import type { SplitPlanInput } from '@/features/cards/server/convert';
import type { InstallmentScope, PurchaseDetail, PurchaseInput } from '@/features/cards/server/purchases';
import { SaveError } from '@/features/month/hooks/use-month';
import { useSheetMutation } from '@/features/month/hooks/use-sheet-mutation';
import type { ActionResult } from '@/features/month/server/action-result';
import type { EntryPatch } from '@/features/month/server/edit-entries';

export const LOAD_ERROR = 'No se ha podido cargar la compra. Revisa la conexión.';

/** La compra entera. Se pide cada vez que se abre y no se refresca mientras se edita. */
export function usePurchase(id: string) {
  return useQuery({
    queryKey: ['purchase', id],
    queryFn: async () => {
      const result = await getPurchaseAction(id);
      if (!result.ok) throw new SaveError(result.error);
      return result.purchase;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: (count, error) => !(error instanceof SaveError) && count < 2,
  });
}

/** El mes es el de cuando empieza a guardar: puede cambiar mientras tanto. */
function usePurchaseMutation<V>(
  ym: string, action: (vars: V) => Promise<ActionResult>, onSaved?: (vars: V, ym: string) => void,
) {
  return useSheetMutation(action, { context: () => ym, onSaved });
}

type NewPurchase = { input: PurchaseInput; chargeDay: number };

function confirmOtherMonth({ input, chargeDay }: NewPurchase, ym: string) {
  const month = otherMonthName({ ...input, chargeDay }, ym);
  if (month) toast.success(`${input.name} cuenta en ${month}.`);
}

export function useCreatePurchase(ym: string) {
  return usePurchaseMutation(ym, ({ input }: NewPurchase & { input: { id: string } }) => createPurchaseAction(input), confirmOtherMonth);
}

export function useConvertEntryToPurchase(ym: string) {
  return usePurchaseMutation(
    ym,
    ({ entryId, input }: NewPurchase & { entryId: string }) => convertEntryToPurchaseAction(entryId, input),
    confirmOtherMonth,
  );
}

/** Con `patch` deja de ser una compra y pasa a gasto puntual. */
export function useSavePurchase(ym: string, id: string) {
  return usePurchaseMutation(ym, (vars: { input: PurchaseInput } | { patch: EntryPatch }) => (
    'patch' in vars ? convertPurchaseToEntryAction(id, vars.patch) : updatePurchaseAction(id, vars.input)
  ));
}

export type ChargedChanges = {
  name: string;
  categoryId: string;
  amount: { installmentId: string; amountCents: number; scope: InstallmentScope } | null;
};

/** Compra ya cobrada en parte. Lo que se haya guardado no se repite al reintentar: el total ya no sería el mismo. */
export function useSaveChargedPurchase(ym: string, purchase: PurchaseDetail) {
  const stored = useRef({ name: purchase.name, categoryId: purchase.categoryId });
  return usePurchaseMutation(ym, async ({ name, categoryId, amount }: ChargedChanges): Promise<ActionResult> => {
    if (name !== stored.current.name || categoryId !== stored.current.categoryId) {
      const { accountId, purchaseDate, totalCents, installmentsTotal: installments } = purchase;
      const result = await updatePurchaseAction(purchase.id, { accountId, categoryId, name, purchaseDate, totalCents, installments });
      if (!result.ok) return result;
      stored.current = { name, categoryId };
    }
    return amount ? updateInstallmentAmountAction(amount.installmentId, amount.amountCents, amount.scope) : { ok: true };
  });
}

export function useSplitPlan(ym: string) {
  return usePurchaseMutation(
    ym, ({ recurringItemId, input }: { recurringItemId: string; input: SplitPlanInput }) => splitPlanAction(recurringItemId, input),
  );
}

export function useDeletePurchase(ym: string) {
  return usePurchaseMutation(
    ym,
    ({ id }: { id: string; name: string }) => deletePurchaseAction(id),
    ({ name }) => { toast.success(`${name} eliminada.`); },
  );
}
