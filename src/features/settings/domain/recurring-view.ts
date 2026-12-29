import { formatMonthNameOnly } from '@/lib/year-month';
import type { Frequency, SettingsRecurring, SettingsView } from './types';

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  monthly: 'Mensual',
  bimonthly: 'Cada 2 meses',
  annual: 'Anual',
  installments: 'A plazos',
};

type Installments = Pick<SettingsRecurring, 'currentInstallment' | 'remainingInstallments' | 'installmentsTotal' | 'startMonth'>;

function installmentNote(r: Installments): string {
  if (r.currentInstallment !== null) {
    return `Cuota ${r.currentInstallment} de ${r.installmentsTotal} · quedan ${r.remainingInstallments ?? 0}`;
  }
  if (r.remainingInstallments === 0) return `${FREQUENCY_LABEL.installments} · terminada`;
  if (r.remainingInstallments !== null && r.remainingInstallments === r.installmentsTotal) {
    return `${FREQUENCY_LABEL.installments} · empieza en ${formatMonthNameOnly(r.startMonth)}`;
  }
  return FREQUENCY_LABEL.installments;
}

/** Frecuencia con sus detalles, sin la cuenta (columna «Frecuencia»). */
export function recurringFrequencyNote(r: SettingsRecurring): string {
  switch (r.frequency) {
    case 'monthly':
      return r.kind === 'income' && r.paydayDay !== null
        ? `${FREQUENCY_LABEL.monthly} · cobro el día ${r.paydayDay} o el hábil ${r.paydayRule === 'after' ? 'siguiente' : 'anterior'}`
        : FREQUENCY_LABEL.monthly;
    case 'bimonthly':
      return FREQUENCY_LABEL.bimonthly;
    case 'annual':
      return r.anchorMonth === null
        ? FREQUENCY_LABEL.annual
        : `${FREQUENCY_LABEL.annual}, en ${formatMonthNameOnly(`2000-${String(r.anchorMonth).padStart(2, '0')}`)}`;
    case 'installments':
      return installmentNote(r);
  }
}

/** Lo que enseña cada fila de «Recurrentes» y de «Cuotas». */
export interface RecurringRow {
  id: string; name: string; kind: 'income' | 'expense'; categoryLabel: string; accountName: string;
  amountCents: number; note: string; active: boolean;
  /** La recurrente que se edita; `null` en una compra, que se cambia en Mes. */
  item: SettingsRecurring | null;
  /** Mes donde se ve la compra; `null` en una recurrente. */
  month: string | null;
}
export type InstallmentRow = RecurringRow & { finished: boolean };

function rowOf(item: SettingsRecurring): RecurringRow {
  const { id, name, kind, categoryLabel, accountName, amountCents, active } = item;
  return { id, name, kind, categoryLabel, accountName, amountCents, active, note: recurringFrequencyNote(item), item, month: null };
}

const isPlan = (r: SettingsRecurring) => r.frequency === 'installments';
const isFinished = (r: Installments) => r.currentInstallment === null && r.remainingInstallments === 0;

/** Mensuales, cada 2 meses y anuales, por nombre. */
export function recurringRows(view: SettingsView): RecurringRow[] {
  return sortRecurringByName(view.recurring.filter((r) => !isPlan(r)).map(rowOf));
}

/** Compras y recurrentes a plazos, por nombre y con las terminadas al final. */
export function installmentRows(view: SettingsView): InstallmentRow[] {
  const plans = view.recurring.filter(isPlan).map((r) => ({ ...rowOf(r), finished: isFinished(r) }));
  // Una respuesta guardada para usar sin conexión puede ser anterior a las compras.
  const purchases = (view.purchases ?? []).map((p): InstallmentRow => ({
    id: p.id, name: p.name, kind: 'expense', categoryLabel: p.categoryLabel, accountName: p.accountName,
    amountCents: p.amountCents, note: installmentNote(p), active: true, item: null, month: p.month, finished: isFinished(p),
  }));
  return sortRecurringByName([...plans, ...purchases]).sort((a, b) => Number(a.finished) - Number(b.finished));
}

/** Por nombre, en español y sin distinguir acentos ni mayúsculas («Ágata» junto a «Agua»). */
export function sortRecurringByName<T extends { id: string; name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').trim();
}

/** Partidas cuyo nombre contiene el texto, sin distinguir acentos ni mayúsculas. */
export function filterRecurringByName<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const q = searchable(query);
  if (q === '') return [...items];
  return items.filter((r) => searchable(r.name).includes(q));
}
