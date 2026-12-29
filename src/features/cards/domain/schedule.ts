import { formatShortIso, todayIso, type IsoDate } from '@/lib/iso-date';
import { addMonths, diffMonths, formatMonthName, type YearMonth } from '@/lib/year-month';

/** Día de cobro de una tarjeta que no lo tiene guardado. */
export const DEFAULT_CHARGE_DAY = 5;
export const MAX_CHARGE_DAY = 27;
export const CHARGE_DAY_ERROR = `Elige un día entre 1 y ${MAX_CHARGE_DAY}.`;
export const isChargeDay = (day: number) => Number.isInteger(day) && day >= 1 && day <= MAX_CHARGE_DAY;
export const MAX_INSTALLMENTS = 120;
/** Al desglosar un pago a plazos. */
export const PARTS_EXCEED = 'Las compras suman más que la cuota.';

/** El saldo guardado de la tarjeta ya incluye su deuda: en otra cuenta se contaría dos veces. */
export const FROM_SPLIT_PLAN = 'Esta compra viene de un pago desglosado y no puede cambiar de cuenta.';

export interface ScheduledInstallment { number: number; chargeOn: IsoDate; amountCents: number }

/** Día de cobro de una tarjeta dentro de `ym`. */
export const chargeIn = (ym: YearMonth, chargeDay: number): IsoDate => `${ym}-${String(chargeDay).padStart(2, '0')}`;

/**
 * Fecha del recibo de `ym` según lo guardado en lo que lista (`null` si no lleva fecha): el día de la tarjeta puede
 * haber cambiado después. Lo que se carga al mes siguiente solo cuenta si no hay nada más.
 */
export function statementDate(stored: (IsoDate | null)[], ym: YearMonth, chargeDay: number): IsoDate {
  const dates = stored.filter((d) => d !== null).sort();
  const own = dates.find((d) => d.startsWith(ym));
  if (own) return own;
  return dates.length > 0 && dates.length === stored.length ? dates[0] : chargeIn(ym, chargeDay);
}

/** Primer cobro posterior a la compra: la del propio día de cobro entra en el siguiente. */
export function chargeOnFor(purchaseDate: IsoDate, chargeDay: number): IsoDate {
  const ym = purchaseDate.slice(0, 7);
  const charge = chargeIn(ym, chargeDay);
  return purchaseDate < charge ? charge : chargeIn(addMonths(ym, 1), chargeDay);
}

export function splitInstallments(totalCents: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS) {
    throw new RangeError(`Las cuotas deben ser entre 1 y ${MAX_INSTALLMENTS}.`);
  }
  if (totalCents < count) throw new RangeError('El importe es demasiado pequeño para esas cuotas.');
  const base = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, i) => (i === 0 ? totalCents - base * (count - 1) : base));
}

export function buildSchedule(p: {
  purchaseDate: IsoDate; totalCents: number; installments: number; chargeDay: number;
}): ScheduledInstallment[] {
  const firstMonth = chargeOnFor(p.purchaseDate, p.chargeDay).slice(0, 7);
  return splitInstallments(p.totalCents, p.installments).map((amountCents, i) => ({
    number: i + 1,
    chargeOn: chargeIn(addMonths(firstMonth, i), p.chargeDay),
    amountCents,
  }));
}

const chargeMonthName = (chargeOn: IsoDate) => formatMonthName(chargeOn.slice(0, 7)).split(' ')[0];

/** `'Se cobra el 5 feb · cuenta en Febrero'`; con el año si algo no es del actual, por si se ha escrito mal. */
export function describeCharge(purchaseDate: IsoDate, chargeDay: number, today: IsoDate = todayIso()): string {
  const chargeOn = chargeOnFor(purchaseDate, chargeDay);
  const thisYear = [purchaseDate, chargeOn].every((d) => d.slice(0, 4) === today.slice(0, 4));
  return `Se cobra el ${formatShortIso(chargeOn)}${thisYear ? '' : ` ${chargeOn.slice(0, 4)}`} · cuenta en ${chargeMonthName(chargeOn)}`;
}

/** Mes en que empieza a contar una compra (`'Febrero'`), o `null` si algo de ella cuenta en `ym`. */
export function otherMonthName(
  p: { purchaseDate: IsoDate; installments: number; chargeDay: number }, ym: YearMonth,
): string | null {
  const first = chargeOnFor(p.purchaseDate, p.chargeDay);
  const position = diffMonths(ym, first.slice(0, 7));
  return position >= 0 && position < p.installments ? null : chargeMonthName(first);
}

/** `'Pago completo · 30 dic'` o `'Cuota 2 de 3 · Otros'` */
export function purchaseNote(p: { number: number; total: number; purchaseDate: IsoDate; categoryName: string }): string {
  return p.total === 1
    ? `Pago completo · ${formatShortIso(p.purchaseDate)}`
    : `Cuota ${p.number} de ${p.total} · ${p.categoryName}`;
}

/** Día en que se carga una suscripción: el cobro de su mes o, si ya había pasado al crearla, el siguiente. */
export function subscriptionPaysOn(ym: YearMonth, chargeDay: number, createdOn: IsoDate): IsoDate {
  const own = chargeIn(ym, chargeDay);
  return createdOn < own ? own : chargeOnFor(createdOn, chargeDay);
}
