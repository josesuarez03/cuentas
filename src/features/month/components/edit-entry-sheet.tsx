'use client';

import { useForm } from '@tanstack/react-form';
import type { Catalog } from '@/features/catalog/server/catalog';
import type { EntryView } from '@/features/month/domain/month-view';
import type { EntryPatch } from '@/features/month/server/edit-entries';
import { formatAmountInput, parseEuros } from '@/lib/money';
import { cn } from '@/lib/utils';
import { Button } from '@/shared/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/shared/components/ui/sheet';
import { DESKTOP_QUERY, useMediaQuery } from '@/shared/hooks/use-media-query';
import { useOnline } from '@/shared/hooks/use-online';
import { SelectField, TextField } from './form-fields';

const DESCRIPTIONS: Record<EntryView['origin'], string> = {
  one_off: 'Solo está en este mes.',
  recurring: 'El importe vale para este mes y los siguientes. Lo demás cambia también en Recurrentes.',
  plan: 'El importe vale solo para este mes. Lo demás cambia también en Recurrentes.',
  loan: 'De un préstamo solo se puede cambiar el importe.',
  purchase: '',
};

/** El mismo límite que comprueba `updateEntryAction`. */
const NAME_MAX = 80;

function describe(entry: EntryView): string {
  if (!entry.locked) return DESCRIPTIONS[entry.origin];
  if (entry.loanPerson === null) return 'Este préstamo no se puede editar aquí.';
  return entry.kind === 'loan_repayment'
    ? 'La devolución no se edita. Si la eliminas, el préstamo vuelve a estar pendiente.'
    : 'Este préstamo ya está cobrado. Para cambiarlo, elimina antes la devolución.';
}

function categoryOptions(entry: EntryView, catalog: Catalog) {
  const kind = entry.kind === 'income' ? 'income' : 'expense';
  const options = catalog.categories.filter((c) => c.kind === kind).map((c) => ({ value: c.id, label: c.name }));
  // El catálogo no lleva subcategorías: sin esto, la que tiene la partida se vería vacía.
  return options.some((o) => o.value === entry.categoryId)
    ? options
    : [{ value: entry.categoryId, label: entry.categoryName }, ...options];
}

/** Un puntual no se pasa a una tarjeta: sería una compra, y el servidor lo rechaza. */
function accountOptions(entry: EntryView, catalog: Catalog) {
  return catalog.accounts
    .filter((a) => a.type !== 'credit_card' || entry.recurringItemId !== null || a.id === entry.accountId)
    .map((a) => ({ value: a.id, label: a.name }));
}

function EditEntryForm({ entry, catalog, onSave, onClose }: {
  entry: EntryView;
  catalog: Catalog;
  onSave: (patch: EntryPatch) => void;
  onClose: () => void;
}) {
  const online = useOnline();
  const isLoan = entry.origin === 'loan';

  const form = useForm({
    defaultValues: {
      name: entry.name,
      amount: formatAmountInput(entry.amountCents),
      categoryId: entry.categoryId,
      accountId: entry.accountId,
    },
    onSubmit: ({ value }) => {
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
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      {!isLoan && (
        <form.Field
          name="name"
          validators={{
            onSubmit: ({ value }) => {
              const name = value.trim();
              if (!name) return 'Escribe un nombre.';
              return name.length > NAME_MAX ? 'El nombre es demasiado largo.' : undefined;
            },
          }}
        >
          {(field) => <TextField field={field} label="Nombre" />}
        </form.Field>
      )}

      <form.Field
        name="amount"
        validators={{
          onSubmit: ({ value }) => {
            const cents = parseEuros(value);
            if (cents === null) return 'Escribe un importe, por ejemplo 52,00.';
            return isLoan && cents === 0 ? 'Escribe un importe mayor que 0.' : undefined;
          },
        }}
      >
        {(field) => <TextField field={field} label="Importe (€)" inputMode="decimal" />}
      </form.Field>

      {!isLoan && (
        <>
          <form.Field name="categoryId">
            {(field) => <SelectField field={field} label="Categoría" emptyText="" options={categoryOptions(entry, catalog)} />}
          </form.Field>
          <form.Field name="accountId">
            {(field) => <SelectField field={field} label="Cuenta" emptyText="Aún no tienes cuentas" options={accountOptions(entry, catalog)} />}
          </form.Field>
        </>
      )}

      <Button type="submit" className="min-h-12 text-base" disabled={!online}>Guardar</Button>
    </form>
  );
}

export function EditEntrySheet({ open, entry, catalog, onOpenChange, onSave, onDelete, onCloseAutoFocus }: {
  open: boolean;
  entry: EntryView;
  catalog: Catalog;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: EntryPatch) => void;
  onDelete: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const online = useOnline();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={desktop ? 'right' : 'bottom'}
        className={cn('overflow-y-auto shadow-sheet outline-none', !desktop && 'max-h-[90dvh] rounded-t-[14px]')}
        onOpenAutoFocus={(event) => {
          // A la hoja y no al primer campo, que en el móvil sacaría el teclado encima del formulario.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader>
          <SheetTitle className="pr-10">{entry.locked ? entry.name : `Editar ${entry.name}`}</SheetTitle>
          <SheetDescription>{describe(entry)}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {!entry.locked && <EditEntryForm key={entry.id} entry={entry} catalog={catalog} onSave={onSave} onClose={() => onOpenChange(false)} />}
          {entry.deletable && (
            <Button variant="ghost" className="min-h-12 text-base text-alerta hover:text-alerta" disabled={!online} onClick={onDelete}>
              Eliminar
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
