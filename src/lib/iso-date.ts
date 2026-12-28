export type IsoDate = string; // 'YYYY-MM-DD'

const DAY_MS = 86_400_000;

function toUtc(d: IsoDate): number {
  const [y, m, day] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, day);
}

export function todayIso(now: Date = new Date(), timeZone = 'Europe/Madrid'): IsoDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  return new Date(toUtc(d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** `to − from` en días naturales. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

function offsetMinutes(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at).find((p) => p.type === 'timeZoneName')!.value; // 'GMT+01:00' o 'GMT'
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

/** Instante en que empieza el día `d` en `timeZone` (dos pasadas por si el cambio de hora cae cerca). */
export function startOfDay(d: IsoDate, timeZone = 'Europe/Madrid'): Date {
  const utc = toUtc(d);
  const guess = utc - offsetMinutes(new Date(utc), timeZone) * 60_000;
  return new Date(utc - offsetMinutes(new Date(guess), timeZone) * 60_000);
}

/** `'5 feb'` */
export function formatShortIso(d: IsoDate): string {
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'short' })
    .format(new Date(toUtc(d))).replace('.', '');
}

/** `'jueves 24'` */
export function formatIsoWeekdayDay(d: IsoDate): string {
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
  }).format(new Date(toUtc(d)));
}
