'use client';

import { useForm } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  chargeDayOf, installmentsOf, isDateError, PurchaseFields, termsProblem, todayTerms,
} from '@/features/cards/components/purchase-fields';
import { useCreatePurchase } from '@/features/cards/hooks/use-purchases';
import { addOneOffEntryAction } from '@/features/month/server/actions';
import { wealthKey } from '@/features/wealth/domain/types';
import { SAVE_ERROR } from '@/features/month/save-error';
import { parseEuros } from '@/lib/money';
import type { Catalog } from '@/features/catalog/server/catalog';
import { amountProblem, categoryOptions, nameProblem, SelectField, SubmitButton, TextField } from './form-fields';
import { useOnline } from '@/shared/hooks/use-online';

export function EntryForm({ ym, kind, catalog, onDone }: {
  ym: string;
  kind: 'income' | 'expense';
  catalog: Catalog;
  onDone: () => void;
}) {
  const online = useOnline();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const purchase = useCreatePurchase(ym);
  // Una compra con tarjeta es siempre un gasto.
  const accounts = catalog.accounts.filter((a) => kind === 'expense' || a.chargeDay === null);

  const form = useForm({
    defaultValues: {
      name: '',
      amount: '',
      categoryId: '',
      accountId: catalog.accounts.find((a) => a.type === 'checking')?.id ?? '',
      terms: todayTerms(),
    },
    // El importe 0 solo vale si no es una compra: al cambiar de cuenta, su error se queda viejo.
    canSubmitWhenInvalid: true,
    onSubmit: async ({ value }) => {
      setError(null);
      const { categoryId, accountId, terms } = value;
      const name = value.name.trim();
      const cents = parseEuros(value.amount) ?? 0;
      const chargeDay = chargeDayOf(catalog, accountId);
      if (chargeDay !== null) {
        const input = { accountId, categoryId, name, purchaseDate: terms.purchaseDate, totalCents: cents, installments: installmentsOf(terms) ?? 1 };
        await purchase.save({ input, chargeDay }, onDone);
        return;
      }
      try {
        const result = await addOneOffEntryAction({
          yearMonth: ym,
          kind,
          name,
          categoryId,
          accountId,
          amountCents: cents,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['month', ym] }),
          qc.invalidateQueries({ queryKey: wealthKey }),
        ]);
        form.reset();
        onDone();
      } catch {
        setError(SAVE_ERROR);
      }
    },
  });

  const missing = accounts.length === 0 || !catalog.categories.some((c) => c.kind === kind);

  return (
    <form
      noValidate
      className="flex flex-col gap-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field name="name" validators={{ onSubmit: ({ value }) => nameProblem(value, 'Escribe un nombre, por ejemplo «Regalo de cumpleaños».') }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>

      <form.Field
        name="amount"
        validators={{
          onSubmit: ({ value, fieldApi }) =>
            amountProblem(value, { positive: chargeDayOf(catalog, fieldApi.form.getFieldValue('accountId')) !== null }),
        }}
      >
        {(field) => <TextField field={field} label="Importe (€)" inputMode="decimal" />}
      </form.Field>

      <form.Field name="categoryId" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige una categoría.') }}>
        {(field) => (
          <SelectField
            field={field}
            label="Categoría"
            emptyText={`Aún no tienes categorías de ${kind === 'income' ? 'ingreso' : 'gasto'}`}
            options={categoryOptions(catalog, kind)}
          />
        )}
      </form.Field>

      <form.Field name="accountId" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige una cuenta.') }}>
        {(field) => <SelectField field={field} label="Cuenta" emptyText="Aún no tienes cuentas" options={accounts.map((a) => ({ value: a.id, label: a.name }))} />}
      </form.Field>

      <form.Subscribe selector={(state) => state.values}>
        {({ accountId, amount }) => {
          const chargeDay = chargeDayOf(catalog, accountId);
          return chargeDay !== null && (
            <form.Field name="terms" validators={{ onSubmit: ({ value }) => termsProblem(value) }}>
              {(field) => (
                <PurchaseFields
                  field={field} chargeDay={chargeDay} totalCents={parseEuros(amount)}
                  saveError={purchase.error} onEdited={purchase.clearError}
                />
              )}
            </form.Field>
          );
        }}
      </form.Subscribe>

      <form.Subscribe selector={(state) => [state.isSubmitting, chargeDayOf(catalog, state.values.accountId) !== null] as const}>
        {([submitting, isCard]) => (
          <>
            {missing && (
              <p role="status" className="text-[13px] text-ink-muted">
                Para añadir partidas necesitas al menos una categoría y una cuenta.
              </p>
            )}
            <SubmitButton
              label="Añadir" busyLabel="Añadiendo…" busy={submitting || purchase.busy} disabled={missing || !online}
              error={isCard ? (isDateError(purchase.error) ? null : purchase.error) : error}
            />
          </>
        )}
      </form.Subscribe>
    </form>
  );
}
