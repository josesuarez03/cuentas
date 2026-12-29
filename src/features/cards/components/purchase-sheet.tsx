'use client';

import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import { isDateError } from '@/features/cards/domain/date-error';
import { FROM_SPLIT_PLAN } from '@/features/cards/domain/schedule';
import {
  LOAD_ERROR, useDeletePurchase, usePurchase, useSaveChargedPurchase, useSavePurchase,
} from '@/features/cards/hooks/use-purchases';
import type { InstallmentScope, PurchaseDetail } from '@/features/cards/server/purchases';
import type { Catalog } from '@/features/catalog/server/catalog';
import {
  amountProblem, BusyForm, categoryOptions, ChoiceField, nameProblem, SelectField, SubmitButton, TextField,
} from '@/features/month/components/form-fields';
import type { EntryView } from '@/features/month/domain/month-view';
import { SaveError } from '@/features/month/hooks/use-month';
import { SAVE_ERROR } from '@/features/month/save-error';
import { formatAmountInput, parseEuros } from '@/lib/money';
import { FormSheet } from '@/shared/components/form-sheet';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import { useOnline } from '@/shared/hooks/use-online';
import { chargeDayOf, PurchaseFields, termsProblem, toPurchaseInput, type PurchaseTerms } from './purchase-fields';

type Installment = PurchaseDetail['installments'][number];

function describe(purchase: PurchaseDetail, installment: Installment): string {
  const { charged, installmentsTotal } = purchase;
  if (!charged) return 'Aún no se ha cobrado: puedes cambiarlo todo.';
  return installmentsTotal === 1
    ? 'Ya se ha cobrado: solo puedes cambiar el nombre, la categoría y el importe.'
    : `Cuota ${installment.number} de ${installmentsTotal}. Ya se ha cobrado una parte: solo puedes cambiar el nombre, la categoría y el importe de las cuotas.`;
}

/** Sin cobros: se cambia todo, y un pago completo puede volver a ser un gasto puntual. */
function UnchargedForm({ purchase, catalog, ym, onDone }: {
  purchase: PurchaseDetail; catalog: Catalog; ym: string; onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, clearError, busy } = useSavePurchase(ym, purchase.id);
  const { name, categoryId, accountId, purchaseDate, totalCents, installmentsTotal } = purchase;
  const current = { name, categoryId, accountId, purchaseDate, totalCents, installments: installmentsTotal };
  const accounts = catalog.accounts.filter((a) => (
    purchase.debtIncluded ? a.id === accountId : a.chargeDay !== null || installmentsTotal === 1
  ));

  const form = useForm({
    defaultValues: {
      name,
      amount: formatAmountInput(totalCents),
      categoryId,
      accountId,
      terms: {
        purchaseDate,
        split: installmentsTotal > 1,
        count: installmentsTotal > 1 ? String(installmentsTotal) : '',
      } as PurchaseTerms,
    },
    onSubmit: async ({ value }) => {
      const input = toPurchaseInput(value);
      if (chargeDayOf(catalog, input.accountId) === null) {
        const { name, categoryId, accountId, totalCents: amountCents } = input;
        await save({ patch: { name, categoryId, accountId, amountCents } }, onDone);
        return;
      }
      const changed = (Object.keys(input) as (keyof typeof input)[]).some((key) => input[key] !== current[key]);
      if (changed) await save({ input }, onDone);
      else onDone();
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="name" validators={{ onSubmit: ({ value }) => nameProblem(value) }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>
      <form.Field name="amount" validators={{ onSubmit: ({ value }) => amountProblem(value, { positive: true }) }}>
        {(field) => <TextField field={field} label="Importe total (€)" inputMode="decimal" />}
      </form.Field>
      <form.Field name="categoryId">
        {(field) => (
          <SelectField
            field={field} label="Categoría" emptyText="" disabled={busy}
            options={categoryOptions(catalog, 'expense', { id: categoryId, name: purchase.categoryName })}
          />
        )}
      </form.Field>
      <form.Field name="accountId">
        {(field) => <SelectField field={field} label="Cuenta" emptyText="" disabled={busy} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />}
      </form.Field>
      {purchase.debtIncluded && <p className="text-[13px] text-ink-muted">{FROM_SPLIT_PLAN}</p>}

      <form.Subscribe selector={(state) => state.values}>
        {(values) => {
          const chargeDay = chargeDayOf(catalog, values.accountId);
          const storedDate = values.accountId === accountId ? purchaseDate : undefined;
          return chargeDay === null ? (
            <p className="text-[13px] text-aviso">Será un gasto puntual del mes actual</p>
          ) : (
            <form.Field name="terms" validators={{ onSubmit: ({ value }) => termsProblem(value, storedDate) }}>
              {(field) => (
                <PurchaseFields
                  field={field} chargeDay={chargeDay} totalCents={parseEuros(values.amount)}
                  saveError={error} busy={busy} onEdited={clearError} storedDate={storedDate}
                />
              )}
            </form.Field>
          );
        }}
      </form.Subscribe>

      <form.Subscribe selector={(state) => [state.isSubmitting, chargeDayOf(catalog, state.values.accountId) !== null] as const}>
        {([submitting, isCard]) => (
          <SubmitButton
            label="Guardar" busyLabel="Guardando…" busy={submitting || busy} disabled={!online}
            error={isCard && isDateError(error) ? null : error}
          />
        )}
      </form.Subscribe>
    </BusyForm>
  );
}

/** Ya cobrada en parte: nombre y categoría de toda la compra, e importe de la cuota desde la que se abre. */
function ChargedForm({ purchase, installment, catalog, ym, onDone }: {
  purchase: PurchaseDetail; installment: Installment; catalog: Catalog; ym: string; onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, busy } = useSaveChargedPurchase(ym, purchase);
  const hasLater = purchase.installments.some((i) => i.number > installment.number && i.editable);
  const asksScope = (amount: string) => {
    const cents = parseEuros(amount);
    return hasLater && cents !== null && cents !== installment.amountCents;
  };

  const form = useForm({
    defaultValues: {
      name: purchase.name,
      amount: formatAmountInput(installment.amountCents),
      categoryId: purchase.categoryId,
      scope: null as InstallmentScope | null,
    },
    onSubmit: async ({ value }) => {
      const name = value.name.trim();
      const { categoryId } = value;
      const amountCents = parseEuros(value.amount) ?? 0;
      const amount = amountCents === installment.amountCents
        ? null
        : { installmentId: installment.id, amountCents, scope: hasLater && value.scope ? value.scope : 'one' as const };
      // Tras un error puede haberse guardado una parte: aunque se deje todo como estaba, hay que enviarlo.
      if (amount || error || name !== purchase.name || categoryId !== purchase.categoryId) await save({ name, categoryId, amount }, onDone);
      else onDone();
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="name" validators={{ onSubmit: ({ value }) => nameProblem(value) }}>
        {(field) => <TextField field={field} label="Nombre" />}
      </form.Field>
      <form.Field name="categoryId">
        {(field) => (
          <SelectField
            field={field} label="Categoría" emptyText="" disabled={busy}
            options={categoryOptions(catalog, 'expense', { id: purchase.categoryId, name: purchase.categoryName })}
          />
        )}
      </form.Field>
      <form.Field name="amount" validators={{ onSubmit: ({ value }) => amountProblem(value, { positive: true }) }}>
        {(field) => (
          <TextField field={field} label={purchase.installmentsTotal === 1 ? 'Importe (€)' : 'Importe de la cuota (€)'} inputMode="decimal" />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => asksScope(state.values.amount)}>
        {(asks) => asks && (
          <form.Field name="scope" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige a qué cuotas se aplica.') }}>
            {(field) => (
              <ChoiceField
                label="¿A qué cuotas se aplica el importe?"
                value={field.state.value}
                options={[{ value: 'one', label: 'Solo esta' }, { value: 'following', label: 'Esta y las siguientes' }]}
                onChange={field.handleChange}
                error={field.state.meta.errors[0]}
                disabled={busy}
              />
            )}
          </form.Field>
        )}
      </form.Subscribe>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => <SubmitButton label="Guardar" busyLabel="Guardando…" busy={submitting || busy} disabled={!online} error={error} />}
      </form.Subscribe>
    </BusyForm>
  );
}

/**
 * Edita o elimina la compra de una fila, tenga ya partida o no. Se monta al abrirla; `onDone` avisa de que se ha
 * cerrado del todo, se haya guardado o no.
 */
export function PurchaseSheet({ entry, catalog, ym, intent = 'edit', onDone }: {
  entry: EntryView;
  catalog: Catalog;
  ym: string;
  /** `delete` pregunta directamente, sin pasar por la hoja. */
  intent?: 'edit' | 'delete';
  onDone: () => void;
}) {
  const online = useOnline();
  const [step, setStep] = useState<'edit' | 'delete' | 'closed'>(intent);
  // Al desmontarse la hoja o el diálogo hace falta el paso actual, no el del último render.
  const latest = useRef(step);
  const go = (next: typeof step) => {
    latest.current = next;
    setStep(next);
  };
  const query = usePurchase(entry.purchaseId!);
  const remove = useDeletePurchase(ym);
  const purchase = query.data;
  const installment = purchase?.installments.find((i) => i.id === entry.installmentId);
  // La cuota puede haber desaparecido si la compra se ha cambiado desde otro dispositivo.
  const loadError = query.error
    ? { text: query.error instanceof SaveError ? query.error.message : LOAD_ERROR, canRetry: !(query.error instanceof SaveError) }
    : purchase && !installment ? { text: 'Cuota no encontrada', canRetry: false } : null;

  const close = () => go('closed');
  const onCloseAutoFocus = (event: Event) => {
    event.preventDefault();
    if (latest.current === 'closed') onDone();
  };
  const loadFailure = loadError && (
    <>
      <p role="alert" className="text-[15px] text-alerta">{loadError.text}</p>
      {loadError.canRetry && (
        <Button variant="outline" className="min-h-11" onClick={() => void query.refetch()}>Reintentar</Button>
      )}
    </>
  );

  return (
    <>
      <FormSheet
        open={step === 'edit'}
        title={`Editar ${entry.name}`}
        description={purchase && installment ? describe(purchase, installment) : loadError ? '' : 'Cargando la compra…'}
        onOpenChange={(open) => { if (!open) close(); }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {loadFailure}
        {purchase && installment && (
          <>
            {purchase.charged
              ? <ChargedForm purchase={purchase} installment={installment} catalog={catalog} ym={ym} onDone={close} />
              : <UnchargedForm purchase={purchase} catalog={catalog} ym={ym} onDone={close} />}
            <Button
              variant="ghost" className="min-h-12 text-base text-alerta hover:text-alerta" disabled={!online}
              onClick={() => { if (latest.current === 'edit') go('delete'); }}
            >
              Eliminar
            </Button>
          </>
        )}
      </FormSheet>

      <Dialog open={step === 'delete'} onOpenChange={(open) => { if (!open) close(); }}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle className="pr-10 leading-snug">{`¿Eliminar ${entry.name}?`}</DialogTitle>
            <DialogDescription>
              {!purchase && (loadError ? '' : 'Cargando la compra…')}
              {purchase && (purchase.hasClosed
                ? 'Se conservan las cuotas de meses cerrados y se quitan las demás.'
                : 'Se quitará la compra entera.')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {!purchase && loadFailure}
            {remove.error && <p role="alert" className="text-[13px] text-alerta">{remove.error}</p>}
            <Button
              variant="outline" className="min-h-12 text-base" disabled={!online || !purchase || remove.busy}
              onClick={() => void remove.save({ id: entry.purchaseId!, name: entry.name }, close)}
            >
              {remove.busy ? 'Eliminando…' : remove.error === SAVE_ERROR ? 'Reintentar' : 'Eliminar'}
            </Button>
            <Button variant="ghost" className="min-h-12 text-base" onClick={close}>Cancelar</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
