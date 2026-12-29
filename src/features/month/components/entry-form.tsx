'use client';

import { useForm } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { chargeDayOf, PurchaseFields, termsProblem, todayTerms, toPurchaseInput } from '@/features/cards/components/purchase-fields';
import { isDateError } from '@/features/cards/domain/date-error';
import { useCreatePurchase } from '@/features/cards/hooks/use-purchases';
import { addOneOffEntryAction } from '@/features/month/server/actions';
import { wealthKey } from '@/features/wealth/domain/types';
import { SAVE_ERROR } from '@/features/month/save-error';
import { parseEuros } from '@/lib/money';
import type { Catalog } from '@/features/catalog/server/catalog';
import { amountProblem, BusyForm, categoryOptions, nameProblem, SelectField, SubmitButton, TextField } from './form-fields';
import { useOnline } from '@/shared/hooks/use-online';

export function EntryForm({ ym, kind, catalog, onDone, onCardChosen }: {
  ym: string;
  kind: 'income' | 'expense';
  catalog: Catalog;
  onDone: () => void;
  onCardChosen?: (chosen: boolean) => void;
}) {
  const online = useOnline();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const purchase = useCreatePurchase(ym);
  /** El de la partida o la compra que se crea. Un reintento lo repite, y así el servidor sabe si ya la guardó. */
  const id = useRef<string | null>(null);
  const saved = () => {
    id.current = null;
    onDone();
  };
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['month', ym] }),
    qc.invalidateQueries({ queryKey: wealthKey }),
  ]);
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
      id.current ??= crypto.randomUUID();
      const chargeDay = chargeDayOf(catalog, value.accountId);
      if (chargeDay !== null) {
        await purchase.save({ input: { ...toPurchaseInput(value), id: id.current }, chargeDay }, saved);
        return;
      }
      try {
        const result = await addOneOffEntryAction({
          id: id.current,
          yearMonth: ym,
          kind,
          name: value.name.trim(),
          categoryId: value.categoryId,
          accountId: value.accountId,
          amountCents: parseEuros(value.amount) ?? 0,
        });
        if (!result.ok) {
          setError(result.error);
          void refresh(); // puede que ya estuviera guardada
          return;
        }
        await refresh();
        form.reset();
        saved();
      } catch {
        setError(SAVE_ERROR);
        void refresh(); // puede que sí se guardara
      }
    },
  });

  const missing = accounts.length === 0 || !catalog.categories.some((c) => c.kind === kind);

  return (
    <BusyForm busy={purchase.busy} onSubmit={() => void form.handleSubmit()} className="px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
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
            disabled={purchase.busy}
            emptyText={`Aún no tienes categorías de ${kind === 'income' ? 'ingreso' : 'gasto'}`}
            options={categoryOptions(catalog, kind)}
          />
        )}
      </form.Field>

      <form.Field name="accountId" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige una cuenta.') }}>
        {(field) => <SelectField field={field} label="Cuenta" emptyText="Aún no tienes cuentas" disabled={purchase.busy} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />}
      </form.Field>

      <form.Subscribe selector={(state) => state.values}>
        {({ accountId, amount }) => {
          const chargeDay = chargeDayOf(catalog, accountId);
          return chargeDay !== null && (
            <form.Field name="terms" validators={{ onSubmit: ({ value }) => termsProblem(value) }}>
              {(field) => (
                <PurchaseFields
                  field={field} chargeDay={chargeDay} totalCents={parseEuros(amount)}
                  saveError={purchase.error} busy={purchase.busy} onEdited={purchase.clearError} onShown={onCardChosen}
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
    </BusyForm>
  );
}
