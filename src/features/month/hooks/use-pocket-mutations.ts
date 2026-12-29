'use client';

import { addPocketExpenseAction, spendFromFundAction } from '@/features/month/server/pocket-actions';
import type { NewFundSpend, NewPocketExpense } from '@/features/month/server/pockets';
import { withFundSpend, withPocketExpense } from '@/features/month/domain/month-view';
import { wealthKey } from '@/features/wealth/domain/types';
import { useMonthMutation } from './use-month';

/** El `id` va con los datos del guardado: «Reintentar» lo repite, y así el servidor sabe si ya lo guardó. */
type Sent<T> = Omit<T, 'yearMonth'> & { id: string };

export function useAddPocketExpense(ym: string) {
  return useMonthMutation(
    ym,
    (v: Sent<NewPocketExpense>, yearMonth) => addPocketExpenseAction({ ...v, yearMonth }),
    (view, v) => withPocketExpense(view, v.pocketId, v.amountCents),
    { alsoInvalidate: [wealthKey] },
  );
}

export function useSpendFromFund(ym: string) {
  return useMonthMutation(
    ym,
    (v: Sent<NewFundSpend>, yearMonth) => spendFromFundAction({ ...v, yearMonth }),
    (view, v) => withFundSpend(view, v.fundId, v.amountCents),
    { alsoInvalidate: [wealthKey] },
  );
}
