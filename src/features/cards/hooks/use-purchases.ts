'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { otherMonthName } from '@/features/cards/domain/schedule';
import {
  convertEntryToPurchaseAction, convertPurchaseToEntryAction, createPurchaseAction, deletePurchaseAction,
  getPurchaseAction, splitPlanAction, updateInstallmentAmountAction, updatePurchaseAction,
} from '@/features/cards/server/actions';
import type { SplitPlanInput } from '@/features/cards/server/convert';
import type { InstallmentScope, PurchaseDetail, PurchaseInput } from '@/features/cards/server/purchases';
import { once, runAction, SaveError } from '@/features/month/hooks/use-month';
import { SAVE_ERROR } from '@/features/month/save-error';
import type { ActionResult } from '@/features/month/server/action-result';
import type { EntryPatch } from '@/features/month/server/edit-entries';
import { settingsKey } from '@/features/settings/domain/types';
import { wealthKey } from '@/features/wealth/domain/types';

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

/** Una compra puede tener cuotas en cualquier mes. */
const purchaseKeys = [['month'], wealthKey, settingsKey];

/**
 * Guarda sin cambio optimista. El error queda en `error`, para enseñarlo en la hoja; si ya se ha cerrado, sale en un aviso.
 */
function usePurchaseMutation<V, R extends ActionResult>(
  ym: string, action: (vars: V) => Promise<R>, onSaved?: (vars: V, ym: string) => void,
) {
  const qc = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const mutation = useMutation({
    mutationFn: (vars: V) => runAction(() => action(vars)),
    // El mes en que empieza: puede cambiar mientras se guarda.
    onMutate: () => ({ ym }),
    onSuccess: (_result, vars, context) => onSaved?.(vars, context.ym),
    onError: (error, vars) => {
      if (mounted.current) return;
      toast.error(error.message, error.message === SAVE_ERROR
        ? { action: { label: 'Reintentar', onClick: once(() => mutation.mutate(vars)) } }
        : undefined);
    },
    onSettled: (_result, error) => {
      const refreshed = Promise.all(purchaseKeys.map((queryKey) => qc.invalidateQueries({ queryKey })));
      // Al guardar se espera, para volver a la lista ya cambiada; un error se enseña al momento.
      return error ? undefined : refreshed;
    },
  });

  return {
    /** `onDone` solo se llama si ha ido bien y la hoja sigue ahí. */
    save: async (vars: V, onDone: () => void) => {
      const saved = await mutation.mutateAsync(vars).then(() => true, () => false);
      if (saved && mounted.current) onDone();
    },
    error: mutation.error?.message ?? null,
    /** Con un guardado en marcha no hace nada: `reset` lo soltaría y su fallo no se vería. */
    clearError: () => { if (mutation.isError) mutation.reset(); },
    /** También después de guardar, mientras la hoja se cierra. */
    busy: mutation.isPending || mutation.isSuccess,
  };
}

type NewPurchase = { input: PurchaseInput; chargeDay: number };

function confirmOtherMonth({ input, chargeDay }: NewPurchase, ym: string) {
  const month = otherMonthName({ ...input, chargeDay }, ym);
  if (month) toast.success(`${input.name} cuenta en ${month}.`);
}

export function useCreatePurchase(ym: string) {
  return usePurchaseMutation(ym, ({ input }: NewPurchase) => createPurchaseAction(input), confirmOtherMonth);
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
