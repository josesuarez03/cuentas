'use client';

import type { AnyFieldApi } from '@tanstack/react-form';
import { useEffect, useRef } from 'react';
import { FUTURE_DATE, isDateError, MIN_PURCHASE_DATE, OLD_DATE } from '@/features/cards/domain/date-error';
import { describeCharge, MAX_INSTALLMENTS, otherMonthName, splitInstallments } from '@/features/cards/domain/schedule';
import type { PurchaseInput } from '@/features/cards/server/purchases';
import type { Catalog } from '@/features/catalog/server/catalog';
import { ChoiceField } from '@/features/month/components/form-fields';
import { todayIso, type IsoDate } from '@/lib/iso-date';
import { formatEuros, parseEuros } from '@/lib/money';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';

/** Cuándo y cómo se paga, tal como se escribe. */
export interface PurchaseTerms { purchaseDate: IsoDate; split: boolean; count: string }

/** Descripción de la hoja con una tarjeta elegida. */
export const CARD_DESCRIPTION = 'La compra cuenta en el mes en que se cobra.';

export const todayTerms = (): PurchaseTerms => ({ purchaseDate: todayIso(), split: false, count: '' });

/** Día de cobro de la tarjeta, o `null` si la cuenta no es una tarjeta. */
export const chargeDayOf = (catalog: Catalog, accountId: string) =>
  catalog.accounts.find((a) => a.id === accountId)?.chargeDay ?? null;

/** Número de cuotas, o `null` si lo escrito no vale. */
export function installmentsOf({ split, count }: PurchaseTerms): number | null {
  if (!split) return 1;
  const n = /^\d+$/.test(count.trim()) ? Number(count) : 0;
  return n >= 2 && n <= MAX_INSTALLMENTS ? n : null;
}

/** `stored` es la fecha que ya tiene la compra, que vale aunque sea futura o muy antigua. */
function dateProblem(date: IsoDate, stored?: IsoDate): string | undefined {
  if (!date) return 'Elige la fecha de la compra.';
  if (date === stored) return undefined;
  if (date < MIN_PURCHASE_DATE) return OLD_DATE;
  return date > todayIso() ? FUTURE_DATE : undefined;
}

type TermsProblem = { date?: string; count?: string };

export function termsProblem(terms: PurchaseTerms, storedDate?: IsoDate): TermsProblem | undefined {
  const date = dateProblem(terms.purchaseDate, storedDate);
  const count = installmentsOf(terms) === null ? `Escribe entre 2 y ${MAX_INSTALLMENTS} cuotas.` : undefined;
  return date || count ? { date, count } : undefined;
}

/** Lo escrito en el formulario, ya validado. */
export const toPurchaseInput = (value: {
  name: string; amount: string; categoryId: string; accountId: string; terms: PurchaseTerms;
}): PurchaseInput => ({
  accountId: value.accountId,
  categoryId: value.categoryId,
  name: value.name.trim(),
  purchaseDate: value.terms.purchaseDate,
  totalCents: parseEuros(value.amount) ?? 0,
  installments: installmentsOf(value.terms) ?? 1,
});

function describeInstallments(totalCents: number, count: number): string {
  let amounts: number[];
  try {
    amounts = splitInstallments(totalCents, count);
  } catch (error) {
    if (error instanceof RangeError) return error.message;
    throw error;
  }
  const [first, rest] = amounts;
  if (first === rest) return `${count} cuotas de ${formatEuros(first)}`;
  return `La primera de ${formatEuros(first)}; ${count === 2 ? 'la otra' : 'las demás'}, de ${formatEuros(rest)}`;
}

/** Fecha, forma de pago y resultado de una compra con tarjeta. El campo guarda un `PurchaseTerms`. */
export function PurchaseFields({ field, chargeDay, totalCents, saveError, busy, onEdited, storedDate, movedFrom, onShown }: {
  field: AnyFieldApi;
  chargeDay: number;
  /** `null` mientras no se entienda el importe. */
  totalCents: number | null;
  saveError: string | null;
  busy: boolean;
  /** Al cambiar algo, el error del servidor ya no vale. */
  onEdited: () => void;
  /** Fecha guardada de la compra, si sigue en la misma tarjeta. */
  storedDate?: IsoDate;
  /** Mes del que saldría la partida, para avisar si pasa a otro. */
  movedFrom?: string;
  /** Dice si hay una tarjeta elegida, para la descripción de la hoja. Debe ser estable. */
  onShown?: (shown: boolean) => void;
}) {
  const terms = field.state.value as PurchaseTerms;
  const problem = field.state.meta.errors[0] as TermsProblem | undefined;
  const dateError = problem?.date ?? (isDateError(saveError) ? saveError : null);
  const count = installmentsOf(terms);
  const dateRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // El botón queda lejos de la fecha: sin esto, el error podría salir fuera de la pantalla.
    // `problem` es nuevo en cada intento, así que también vuelve si se repite el mismo error.
    if (dateError && !busy) dateRef.current?.focus();
  }, [dateError, problem, busy]);

  useEffect(() => {
    onShown?.(true);
    return () => onShown?.(false);
  }, [onShown]);

  const change = (patch: Partial<PurchaseTerms>) => {
    field.handleChange({ ...terms, ...patch });
    onEdited();
  };
  const today = todayIso();
  const validDate = !dateProblem(terms.purchaseDate, storedDate);
  const otherMonth = movedFrom && validDate
    ? otherMonthName({ purchaseDate: terms.purchaseDate, installments: count ?? 1, chargeDay }, movedFrom)
    : null;

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="purchase-date">Fecha de la compra</Label>
        <Input
          ref={dateRef}
          id="purchase-date"
          type="date"
          className="min-h-11"
          min={storedDate && storedDate < MIN_PURCHASE_DATE ? storedDate : MIN_PURCHASE_DATE}
          max={storedDate && storedDate > today ? storedDate : today}
          value={terms.purchaseDate}
          onChange={(e) => change({ purchaseDate: e.target.value })}
          aria-invalid={Boolean(dateError)}
          aria-describedby={dateError ? 'purchase-date-error' : undefined}
        />
        {dateError && <p id="purchase-date-error" role="alert" className="text-[13px] text-alerta">{dateError}</p>}
      </div>

      <ChoiceField
        label="Forma de pago"
        value={terms.split ? 'split' : 'full'}
        options={[{ value: 'full', label: 'Pago completo' }, { value: 'split', label: 'Fraccionar' }]}
        onChange={(value) => change({ split: value === 'split' })}
        disabled={busy}
      />

      {terms.split && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="purchase-count">Número de cuotas</Label>
          <Input
            id="purchase-count"
            className="min-h-11"
            inputMode="numeric"
            value={terms.count}
            onChange={(e) => change({ count: e.target.value })}
            aria-invalid={Boolean(problem?.count)}
            aria-describedby={problem?.count ? 'purchase-count-error' : undefined}
          />
          {problem?.count && <p id="purchase-count-error" role="alert" className="text-[13px] text-alerta">{problem.count}</p>}
        </div>
      )}

      <div aria-live="polite" className="flex flex-col gap-0.5 text-[13px] text-ink-muted tabular-nums empty:hidden">
        {validDate && <p>{describeCharge(terms.purchaseDate, chargeDay)}</p>}
        {terms.split && count !== null && totalCents !== null && totalCents > 0 && <p>{describeInstallments(totalCents, count)}</p>}
        {otherMonth && <p className="text-aviso">{`Pasará a ${otherMonth}`}</p>}
      </div>
    </>
  );
}
