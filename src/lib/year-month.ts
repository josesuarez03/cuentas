import { formatShortIso, startOfDay, todayIso, type IsoDate } from './iso-date';

export type YearMonth = string;

const PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isYearMonth(s: string): boolean {
  return PATTERN.test(s);
}

function toIndex(ym: YearMonth): number {
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + (m - 1);
}

function fromIndex(i: number): YearMonth {
  const y = Math.floor(i / 12);
  const m = (i % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function addMonths(ym: YearMonth, n: number): YearMonth {
  return fromIndex(toIndex(ym) + n);
}

export function diffMonths(a: YearMonth, b: YearMonth): number {
  return toIndex(a) - toIndex(b);
}

export function monthOf(ym: YearMonth): number {
  return Number(ym.slice(5, 7));
}

/** Día del mes natural anterior en que empieza cada mes: enero va del 28 de diciembre al 27 de enero. */
export const CYCLE_START_DAY = 28;

/** Mes de la app al que pertenece una fecha. */
export function yearMonthOf(d: IsoDate): YearMonth {
  const ym = d.slice(0, 7);
  return Number(d.slice(8, 10)) >= CYCLE_START_DAY ? addMonths(ym, 1) : ym;
}

/** Primer y último día de `ym`. */
export function monthRange(ym: YearMonth): { start: IsoDate; end: IsoDate } {
  return { start: `${addMonths(ym, -1)}-${CYCLE_START_DAY}`, end: `${ym}-${CYCLE_START_DAY - 1}` };
}

/** `'28 dic – 27 ene'` */
export function formatMonthRange(ym: YearMonth): string {
  const { start, end } = monthRange(ym);
  return `${formatShortIso(start)} – ${formatShortIso(end)}`;
}

export function currentYearMonth(now: Date = new Date(), timeZone = 'Europe/Madrid'): YearMonth {
  return yearMonthOf(todayIso(now, timeZone));
}

const monthName = new Intl.DateTimeFormat('es-ES', { month: 'long', timeZone: 'UTC' });

export function formatMonthName(ym: YearMonth): string {
  const [y, m] = ym.split('-').map(Number);
  const name = monthName.format(new Date(Date.UTC(y, m - 1, 1)));
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

export function formatWeekdayDay(now: Date = new Date(), timeZone = 'Europe/Madrid'): string {
  return new Intl.DateTimeFormat('es-ES', { timeZone, weekday: 'long', day: 'numeric' }).format(now);
}

export function formatMonthNameOnly(ym: YearMonth): string {
  const [y, m] = ym.split('-').map(Number);
  return monthName.format(new Date(Date.UTC(y, m - 1, 1)));
}

/** Instante en que empieza `ym` en `timeZone`. */
export function startOfMonth(ym: YearMonth, timeZone = 'Europe/Madrid'): Date {
  return startOfDay(monthRange(ym).start, timeZone);
}

export function formatShortDate(d: Date, timeZone = 'Europe/Madrid'): string {
  return new Intl.DateTimeFormat('es-ES', { timeZone, day: 'numeric', month: 'short' }).format(d).replace('.', '');
}
