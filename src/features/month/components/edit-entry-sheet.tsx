'use client';

import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import {
  CARD_DESCRIPTION, chargeDayOf, PurchaseFields, termsProblem, todayTerms, toPurchaseInput,
} from '@/features/cards/components/purchase-fields';
import { SplitPlanDialog } from '@/features/cards/components/split-plan-dialog';
import { isDateError } from '@/features/cards/domain/date-error';
import { useConvertEntryToPurchase } from '@/features/cards/hooks/use-purchases';
import type { Catalog } from '@/features/catalog/server/catalog';
import type { EntryView } from '@/features/month/domain/month-view';
import type { EntryPatch } from '@/features/month/server/edit-entries';
import { formatAmountInput, parseEuros } from '@/lib/money';
import { FormSheet } from '@/shared/components/form-sheet';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';
import { amountProblem, BusyForm, categoryOptions, nameProblem, SelectField, SubmitButton, TextField } from './form-fields';

const DESCRIPTIONS: Record<EntryView['origin'], string> = {
  one_off: 'Solo está en este mes.',
  recurring: 'El importe vale para este mes y los siguientes. Lo demás cambia también en Recurrentes.',
  plan: 'El importe vale solo para este mes. Lo demás cambia también en Recurrentes.',
  loan: 'De un préstamo solo se puede cambiar el importe.',
  purchase: '',
};

function describe(entry: EntryView): string {
  if (!entry.locked) return DESCRIPTIONS[entry.origin];
  if (entry.loanPerson === null) return 'Este préstamo no se puede editar aquí.';
  return entry.kind === 'loan_repayment'
    ? 'La devolución no se edita. Si la eliminas, el préstamo vuelve a estar pendiente.'
    : 'Este préstamo ya está cobrado. Para cambiarlo, elimina antes la devolución.';
}

/** Un ingreso puntual no va a una tarjeta; un gasto puntual sí, y pasa a ser una compra. */
function accountOptions(entry: EntryView, catalog: Catalog) {
  return catalog.accounts
    .filter((a) => a.chargeDay === null || entry.kind === 'expense' || entry.recurringItemId !== null || a.id === entry.accountId)
    .map((a) => ({ value: a.id, label: a.name }));
}

function EditEntryForm({ entry, catalog, ym, onSave, onClose, onCardChosen, onSplit }: {
  entry: EntryView;
  catalog: Catalog;
  ym: string;
  onSave: (patch: EntryPatch) => void;
  onClose: () => void;
  onCardChosen: (chosen: boolean) => void;
  onSplit: () => void;
}) {
  const online = useOnline();
  const isLoan = entry.origin === 'loan';
  const { save, error, clearError, busy } = useConvertEntryToPurchase(ym);
  /** Día de cobro de la tarjeta a la que pasa un gasto puntual; `null` si no pasa a compra. */
  const newChargeDay = (accountId: string) =>
    (entry.origin === 'one_off' && entry.kind === 'expense' && accountId !== entry.accountId ? chargeDayOf(catalog, accountId) : null);

  const form = useForm({
    defaultValues: {
      name: entry.name,
      amount: formatAmountInput(entry.amountCents),
      categoryId: entry.categoryId,
      accountId: entry.accountId,
      terms: todayTerms(),
    },
    // El importe 0 solo vale si no es una compra: al cambiar de cuenta, su error se queda viejo.
    canSubmitWhenInvalid: true,
    onSubmit: async ({ value }) => {
      const chargeDay = newChargeDay(value.accountId);
      if (chargeDay !== null) {
        await save({ entryId: entry.id, input: toPurchaseInput(value), chargeDay }, onClose);
        return;
      }
      const patch: EntryPatch = {
        name: value.name.trim(),
        amountCents: parseEuros(value.amount) ?? 0,
        categoryId: value.categoryId,
        accountId: value.accountId,
      };
      const changed = (Object.keys(patch) as (keyof EntryPatch)[]).some((key) => patch[key] !== entry[key]);
      if (changed) onSave(patch);
      onClose();
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      {!isLoan && (
        <form.Field name="name" validators={{ onSubmit: ({ value }) => nameProblem(value) }}>
          {(field) => <TextField field={field} label="Nombre" />}
        </form.Field>
      )}

      <form.Field
        name="amount"
        validators={{
          onSubmit: ({ value, fieldApi }) =>
            amountProblem(value, { positive: isLoan || newChargeDay(fieldApi.form.getFieldValue('accountId')) !== null }),
        }}
      >
        {(field) => <TextField field={field} label="Importe (€)" inputMode="decimal" />}
      </form.Field>

      {!isLoan && (
        <>
          <form.Field name="categoryId">
            {(field) => <SelectField field={field} label="Categoría" emptyText="" disabled={busy} options={categoryOptions(catalog, entry.kind === 'income' ? 'income' : 'expense', { id: entry.categoryId, name: entry.categoryName })} />}
          </form.Field>
          <form.Field name="accountId">
            {(field) => <SelectField field={field} label="Cuenta" emptyText="Aún no tienes cuentas" disabled={busy} options={accountOptions(entry, catalog)} />}
          </form.Field>
        </>
      )}

      <form.Subscribe selector={(state) => state.values}>
        {({ accountId, amount }) => {
          const chargeDay = newChargeDay(accountId);
          return chargeDay !== null && (
            <form.Field name="terms" validators={{ onSubmit: ({ value }) => termsProblem(value) }}>
              {(field) => (
                <PurchaseFields
                  field={field} chargeDay={chargeDay} totalCents={parseEuros(amount)}
                  saveError={error} busy={busy} onEdited={clearError} movedFrom={ym} onShown={onCardChosen}
                />
              )}
            </form.Field>
          );
        }}
      </form.Subscribe>

      <form.Subscribe selector={(state) => [state.isSubmitting, newChargeDay(state.values.accountId) !== null] as const}>
        {([submitting, toPurchase]) => (
          <SubmitButton
            label="Guardar" busyLabel="Guardando…" busy={submitting || busy} disabled={!online}
            error={toPurchase && !isDateError(error) ? error : null}
          />
        )}
      </form.Subscribe>

      {entry.origin === 'plan' && entry.kind === 'expense' && (
        <form.Subscribe selector={(state) => !state.isDefaultValue}>
          {(changed) => (
            <div className="flex flex-col gap-1.5">
              <Button
                type="button" variant="outline" className="min-h-12 text-base" disabled={!online || changed}
                aria-describedby={changed ? 'split-help' : undefined} onClick={onSplit}
              >
                Desglosar en compras
              </Button>
              {changed && <p id="split-help" className="text-[13px] text-ink-muted">Guarda los cambios antes de desglosar.</p>}
            </div>
          )}
        </form.Subscribe>
      )}
    </BusyForm>
  );
}

export function EditEntrySheet({ open, entry, catalog, ym, onOpenChange, onSave, onDelete, onCloseAutoFocus }: {
  open: boolean;
  entry: EntryView;
  catalog: Catalog;
  ym: string;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: EntryPatch) => void;
  onDelete: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const online = useOnline();
  const [cardChosen, setCardChosen] = useState(false);
  const [splitting, setSplitting] = useState(false);
  // Al desmontarse la hoja hace falta el valor actual, no el del último render.
  const toSplit = useRef(false);
  const split = (next: boolean) => {
    toSplit.current = next;
    setSplitting(next);
  };
  return (
    <>
      <FormSheet
        open={open && !splitting}
        title={entry.locked ? entry.name : `Editar ${entry.name}`}
        description={cardChosen ? CARD_DESCRIPTION : describe(entry)}
        onOpenChange={onOpenChange}
        onCloseAutoFocus={(event) => {
          // Si se ha abierto el desglose, el foco es suyo.
          if (toSplit.current) event.preventDefault();
          else onCloseAutoFocus?.(event);
        }}
      >
        {!entry.locked && (
          <EditEntryForm
            key={entry.id} entry={entry} catalog={catalog} ym={ym}
            onSave={onSave} onClose={() => onOpenChange(false)} onCardChosen={setCardChosen}
            onSplit={() => { if (open) split(true); }}
          />
        )}
        {entry.deletable && (
          <Button variant="ghost" className="min-h-12 text-base text-alerta hover:text-alerta" disabled={!online} onClick={onDelete}>
            Eliminar
          </Button>
        )}
      </FormSheet>
      <SplitPlanDialog
        open={open && splitting}
        entry={entry}
        catalog={catalog}
        ym={ym}
        onOpenChange={() => {
          split(false);
          onOpenChange(false);
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
}
