'use client';

import { useForm } from '@tanstack/react-form';
import { Plus } from 'lucide-react';
import { PARTS_EXCEED } from '@/features/cards/domain/schedule';
import { useSplitPlan } from '@/features/cards/hooks/use-purchases';
import type { Catalog } from '@/features/catalog/server/catalog';
import {
  amountProblem, BusyForm, categoryOptions, nameProblem, SelectField, SubmitButton, TextField,
} from '@/features/month/components/form-fields';
import type { EntryView } from '@/features/month/domain/month-view';
import { formatEuros, parseEuros } from '@/lib/money';
import { currentYearMonth, formatMonthNameOnly } from '@/lib/year-month';
import { FormSheet } from '@/shared/components/form-sheet';
import { Button } from '@/shared/components/ui/button';
import { useOnline } from '@/shared/hooks/use-online';

interface Part { name: string; categoryId: string; amount: string }

const restOf = (totalCents: number, parts: Part[]) =>
  parts.reduce((rest, p) => rest - (parseEuros(p.amount) ?? 0), totalCents);

function SplitPlanForm({ entry, catalog, ym, onDone }: {
  entry: EntryView; catalog: Catalog; ym: string; onDone: () => void;
}) {
  const online = useOnline();
  const { save, error, clearError, busy } = useSplitPlan(ym);
  const cards = catalog.accounts.filter((a) => a.type === 'credit_card');
  const card = cards.find((a) => a.id === entry.accountId) ?? (cards.length === 1 ? cards[0] : undefined);
  const newPart: Part = { name: '', categoryId: entry.categoryId, amount: '' };

  const form = useForm({
    defaultValues: { accountId: card?.id ?? '', parts: [newPart] },
    // Lo escrito en una compra que se ha quitado no debe bloquear las demás.
    canSubmitWhenInvalid: true,
    // Al cambiar algo, el error del servidor ya no vale.
    listeners: { onChange: clearError },
    onSubmit: async ({ value }) => {
      if (restOf(entry.amountCents, value.parts) < 0) return; // ya se ve encima del botón
      const parts = value.parts.map((p) => ({
        name: p.name.trim(), categoryId: p.categoryId, amountCents: parseEuros(p.amount) ?? 0,
      }));
      await save({ recurringItemId: entry.recurringItemId!, input: { accountId: value.accountId, parts } }, onDone);
    },
  });

  return (
    <BusyForm busy={busy} onSubmit={() => void form.handleSubmit()}>
      <form.Field name="accountId" validators={{ onSubmit: ({ value }) => (value ? undefined : 'Elige una tarjeta.') }}>
        {(field) => (
          <SelectField
            field={field} label="Tarjeta" emptyText="Aún no tienes tarjetas" disabled={busy}
            options={cards.map((a) => ({ value: a.id, label: a.name }))}
          />
        )}
      </form.Field>

      <form.Field name="parts" mode="array">
        {(list) => (
          <>
            {list.state.value.map((_, i) => (
              <fieldset key={i} className="flex min-w-0 flex-col gap-4 border-t border-line pt-3">
                <legend className="sr-only">{`Compra ${i + 1}`}</legend>
                <div className="flex min-h-11 items-center justify-between">
                  <span aria-hidden className="text-[15px] font-semibold">{`Compra ${i + 1}`}</span>
                  {list.state.value.length > 1 && (
                    <Button
                      type="button" variant="ghost" className="min-h-11 text-[15px] text-ink-muted"
                      aria-label={`Quitar compra ${i + 1}`} onClick={() => void list.removeValue(i)}
                    >
                      Quitar
                    </Button>
                  )}
                </div>
                <form.Field name={`parts[${i}].name`} validators={{ onSubmit: ({ value }) => nameProblem(value) }}>
                  {(field) => <TextField field={field} label="Nombre" />}
                </form.Field>
                <form.Field name={`parts[${i}].categoryId`}>
                  {(field) => (
                    <SelectField
                      field={field} label="Categoría" emptyText="" disabled={busy}
                      options={categoryOptions(catalog, 'expense', { id: entry.categoryId, name: entry.categoryName })}
                    />
                  )}
                </form.Field>
                <form.Field name={`parts[${i}].amount`} validators={{ onSubmit: ({ value }) => amountProblem(value, { positive: true }) }}>
                  {(field) => <TextField field={field} label="Importe de la cuota (€)" inputMode="decimal" />}
                </form.Field>
              </fieldset>
            ))}
            <Button
              type="button" variant="link" className="min-h-11 self-start px-0 text-[15px] text-tinta"
              onClick={() => list.pushValue(newPart)}
            >
              <Plus className="size-[18px]" aria-hidden />
              Añadir otra compra
            </Button>
          </>
        )}
      </form.Field>

      <form.Subscribe selector={(state) => restOf(entry.amountCents, state.values.parts)}>
        {(rest) => (
          <p aria-live="polite" className={rest < 0 ? 'text-[15px] text-alerta' : 'text-[15px] tabular-nums'}>
            {rest < 0 ? PARTS_EXCEED : `Sin desglosar: ${formatEuros(rest)}`}
          </p>
        )}
      </form.Subscribe>

      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => (
          <SubmitButton
            label="Desglosar" busyLabel="Guardando…" busy={submitting || busy}
            disabled={!online || cards.length === 0} error={error}
          />
        )}
      </form.Subscribe>
    </BusyForm>
  );
}

/** Reparte una recurrente a cuotas entre las compras que la forman. */
export function SplitPlanDialog({ open, entry, catalog, ym, onOpenChange, onCloseAutoFocus }: {
  open: boolean;
  entry: EntryView;
  catalog: Catalog;
  ym: string;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  // Desde el mes actual, aunque se abra desde otro.
  const since = formatMonthNameOnly(currentYearMonth());
  return (
    <FormSheet
      open={open}
      title={`Desglosar ${entry.name}`}
      description={`Desde ${since}, este pago recurrente se sustituye por las compras que lo forman. Los meses anteriores no cambian.`}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <SplitPlanForm entry={entry} catalog={catalog} ym={ym} onDone={() => onOpenChange(false)} />
    </FormSheet>
  );
}
