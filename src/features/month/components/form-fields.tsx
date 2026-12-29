'use client';

import type { AnyFieldApi } from '@tanstack/react-form';
import { useId, useLayoutEffect, useRef, type ChangeEvent, type ReactNode } from 'react';
import type { Catalog } from '@/features/catalog/server/catalog';
import { SAVE_ERROR } from '@/features/month/save-error';
import { parseEuros } from '@/lib/money';
import { cn } from '@/lib/utils';
import { AmountInput } from '@/shared/components/amount-input';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/shared/components/ui/toggle-group';

export function FieldError({ field }: { field: AnyFieldApi }) {
  const [first] = field.state.meta.errors;
  return first ? <p role="alert" className="text-[13px] text-alerta">{String(first)}</p> : null;
}

export function TextField({ field, label, inputMode }: { field: AnyFieldApi; label: string; inputMode?: 'decimal' | 'numeric' }) {
  const props = {
    id: field.name,
    className: 'min-h-11',
    value: field.state.value as string,
    onChange: (e: ChangeEvent<HTMLInputElement>) => field.handleChange(e.target.value),
    onBlur: field.handleBlur,
    'aria-invalid': field.state.meta.errors.length > 0,
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={field.name}>{label}</Label>
      {inputMode === 'decimal' ? <AmountInput {...props} /> : <Input {...props} inputMode={inputMode} />}
      <FieldError field={field} />
    </div>
  );
}

export function SelectField({ field, label, options, emptyText, emptyHelp = 'Podrás crearlas en Ajustes.', disabled }: {
  field: AnyFieldApi;
  label: string;
  options: { value: string; label: string }[];
  emptyText: string;
  /** Qué hacer si no hay opciones. */
  emptyHelp?: string;
  /** Radix no hereda el `fieldset` desactivado. */
  disabled?: boolean;
}) {
  if (options.length === 0) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={field.name}>{label}</Label>
        <div
          id={field.name}
          role="textbox"
          aria-readonly="true"
          aria-disabled="true"
          aria-describedby={`${field.name}-help`}
          className="flex min-h-11 w-full items-center rounded-sm border border-line bg-surface-sunk px-3 text-[15px] text-ink-muted"
        >
          {emptyText}
        </div>
        <p id={`${field.name}-help`} className="text-[13px] text-ink-muted">{emptyHelp}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={field.name}>{label}</Label>
      <Select
        disabled={disabled}
        value={field.state.value as string}
        onValueChange={(value) => field.handleChange(value)}
        onOpenChange={(open) => {
          if (!open) field.handleBlur();
        }}
      >
        <SelectTrigger
          id={field.name}
          className="min-h-11 w-full rounded-sm border-line bg-surface px-3 text-[15px] text-ink data-placeholder:text-ink-muted"
          aria-invalid={field.state.meta.errors.length > 0}
        >
          <SelectValue placeholder="Elige…" />
        </SelectTrigger>
        <SelectContent className="bg-surface text-ink">
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="text-[15px]">{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError field={field} />
    </div>
  );
}

/** Dos opciones a la vista. Sin `value`, ninguna está elegida. */
export function ChoiceField<T extends string>({ label, value, options, onChange, error, disabled }: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm leading-none font-medium">{label}</span>
      <ToggleGroup
        type="single"
        variant="outline"
        aria-labelledby={id}
        className="grid w-full grid-cols-2 gap-2"
        disabled={disabled}
        value={value ?? ''}
        onValueChange={(next) => {
          // Radix permite deseleccionar (valor vacío): se ignora.
          if (next) onChange(next as T);
        }}
      >
        {options.map((o) => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            className={cn(
              'min-h-11 w-full rounded-sm text-[15px] font-medium data-[state=on]:bg-transparent',
              value === o.value ? 'border-tinta text-tinta' : 'border-line text-ink',
            )}
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {error && <p role="alert" className="text-[13px] text-alerta">{error}</p>}
    </div>
  );
}

/**
 * Formulario que no se puede tocar mientras guarda. El foco espera en el formulario y, si falla, vuelve a donde estaba.
 */
export function BusyForm({ busy, onSubmit, className, children }: {
  busy: boolean;
  onSubmit: () => void;
  className?: string;
  children: ReactNode;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const form = formRef.current!;
    const active = document.activeElement;
    if (busy) {
      // Un control desactivado pierde el foco.
      if (active === document.body || form.contains(active)) form.focus();
    } else if (active === document.body || (form.contains(active) && !active!.matches('input, button'))) {
      // Si ya está en un control es que un error lo ha llevado allí.
      origin.current?.focus();
    }
  }, [busy]);
  return (
    <form
      ref={formRef}
      tabIndex={-1}
      noValidate
      className={cn('flex flex-col gap-4 outline-none', className)}
      onSubmit={(e) => {
        e.preventDefault();
        origin.current = document.activeElement as HTMLElement | null;
        onSubmit();
      }}
    >
      <fieldset disabled={busy} className="contents">{children}</fieldset>
    </form>
  );
}

/** Error del guardado y botón de enviar, que pasa a «Reintentar» solo si ha fallado la conexión. */
export function SubmitButton({ label, busyLabel, busy, disabled, error }: {
  label: string;
  busyLabel: string;
  busy: boolean;
  disabled: boolean;
  error: string | null;
}) {
  return (
    <>
      {error && <p role="alert" className="text-[13px] text-alerta">{error}</p>}
      <Button type="submit" className="min-h-12 text-base" disabled={busy || disabled}>
        {busy ? busyLabel : error === SAVE_ERROR ? 'Reintentar' : label}
      </Button>
    </>
  );
}

/** El mismo límite que comprueba el servidor. */
const NAME_MAX = 80;

export function nameProblem(value: string, empty = 'Escribe un nombre.'): string | undefined {
  const name = value.trim();
  if (!name) return empty;
  return name.length > NAME_MAX ? 'El nombre es demasiado largo.' : undefined;
}

export function amountProblem(value: string, { positive = false } = {}): string | undefined {
  const cents = parseEuros(value);
  if (cents === null) return 'Escribe un importe, por ejemplo 52,00.';
  return positive && cents === 0 ? 'Escribe un importe mayor que 0.' : undefined;
}

export function categoryOptions(catalog: Catalog, kind: 'income' | 'expense', current?: { id: string; name: string }) {
  const options = catalog.categories.filter((c) => c.kind === kind).map((c) => ({ value: c.id, label: c.name }));
  // El catálogo no lleva subcategorías: sin esto, la que ya tiene se vería vacía.
  return !current || options.some((o) => o.value === current.id)
    ? options
    : [{ value: current.id, label: current.name }, ...options];
}
