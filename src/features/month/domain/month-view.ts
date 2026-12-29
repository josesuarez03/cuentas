import type { IsoDate } from '@/lib/iso-date';
import { computeMonth, type EntryKind, type MonthCalc } from './month-calc';

export interface EntryView {
  id: string;
  kind: EntryKind;
  name: string;
  note: string;
  amountCents: number;
  status: 'pending' | 'confirmed' | null;
  paydayDate?: IsoDate | null;
  categoryId: string;
  categoryName: string;
  accountId: string;
  /** `plan` = recurrente a cuotas. */
  origin: 'one_off' | 'recurring' | 'plan' | 'purchase' | 'loan';
  recurringItemId: string | null;
  purchaseId: string | null;
  installmentId: string | null;
  /** Préstamo que no se puede editar. */
  locked: boolean;
  /** Falso en un préstamo ya cobrado o sin enlazar. */
  deletable: boolean;
  /** A quién se prestó; `null` si no es un préstamo o no está enlazado. */
  loanPerson: string | null;
}

export interface CategoryGroup {
  id: string;
  name: string;
  totalCents: number;
  entries: EntryView[];
}

/** Recibo de una tarjeta en el mes. Sus partidas no están en `categories`; el total lleva signo. */
export interface CardGroup { accountId: string; name: string; chargeOn: IsoDate; totalCents: number; entries: EntryView[] }
/** Lo que se cobrará el mes siguiente: no resta del disponible, y el total va sin signo. */
export interface NextStatement { accountId: string; name: string; chargeOn: IsoDate; totalCents: number; entries: EntryView[] }
export interface PocketView { id: string; name: string; limitCents: number; spentCents: number }
export interface FundView { id: string; name: string; allocatedCents: number; balanceCents: number }
export interface SplitView { accountId: string; accountName: string; percent: number; cents: number }

export interface MonthViewBase {
  yearMonth: string;
  status: 'open' | 'closed';
  categories: CategoryGroup[];
  cards: CardGroup[];
  nextStatements: NextStatement[];
  pockets: PocketView[];
  funds: FundView[];
  split: SplitView[];
}

export interface MonthView extends MonthViewBase {
  calc: MonthCalc;
}

export function signOf(kind: EntryKind): 1 | -1 {
  return kind === 'income' || kind === 'loan_repayment' ? 1 : -1;
}

const withSignedTotal = <G extends { entries: EntryView[] }>(group: G) => ({
  ...group,
  totalCents: group.entries.reduce((acc, e) => acc + signOf(e.kind) * e.amountCents, 0),
});

export function recomputeView(base: MonthViewBase): MonthView {
  const categories = base.categories.map(withSignedTotal);
  const cards = base.cards.map(withSignedTotal);
  const nextStatements = base.nextStatements.map((n) => ({
    ...n,
    totalCents: n.entries.reduce((acc, e) => acc + e.amountCents, 0),
  }));
  const calc = computeMonth({
    status: base.status,
    entries: [...categories, ...cards].flatMap((g) => g.entries),
    fundAllocationsCents: base.funds.reduce((acc, f) => acc + f.allocatedCents, 0),
    pockets: base.pockets,
    split: base.split,
  });
  const split = base.split.map((s) => ({
    ...s,
    cents: calc.savings.find((x) => x.accountId === s.accountId)?.cents ?? 0,
  }));
  return { ...base, categories, cards, nextStatements, split, calc };
}

/** Cambia las partidas estén donde estén (categorías, tarjetas y próximo recibo). `null` la quita, y con ella su grupo si se queda vacío. */
export function mapEntries(view: MonthView, fn: (e: EntryView) => EntryView | null): MonthView {
  const mapGroups = <G extends { entries: EntryView[] }>(groups: G[]): G[] => groups
    .map((g) => ({ ...g, entries: g.entries.map(fn).filter((e) => e !== null) }))
    .filter((g) => g.entries.length > 0);
  return recomputeView({
    ...view,
    categories: mapGroups(view.categories),
    cards: mapGroups(view.cards),
    nextStatements: mapGroups(view.nextStatements),
  });
}

export function withEntryAmount(view: MonthView, entryId: string, amountCents: number): MonthView {
  return mapEntries(view, (e) => (e.id === entryId ? { ...e, amountCents } : e));
}

export function withPocketExpense(view: MonthView, pocketId: string, amountCents: number): MonthView {
  return recomputeView({ ...view, pockets: view.pockets.map((p) => (p.id === pocketId ? { ...p, spentCents: p.spentCents + amountCents } : p)) });
}

/** 5.4: el gasto de una hucha no cuenta en Gastos; solo baja su saldo. */
export function withFundSpend(view: MonthView, fundId: string, amountCents: number): MonthView {
  return { ...view, funds: view.funds.map((f) => (f.id === fundId ? { ...f, balanceCents: f.balanceCents - amountCents } : f)) };
}

export function isMonthEmpty(view: MonthViewBase): boolean {
  return [view.categories, view.cards, view.nextStatements, view.pockets, view.funds].every((part) => part.length === 0);
}

/** Optimista: el disponible no cambia (los pendientes ya cuentan como ingreso, 5.4). */
export function withIncomeConfirmed(view: MonthView, entryId: string): MonthView {
  return mapEntries(view, (e) => (e.id === entryId && e.status === 'pending'
    ? { ...e, status: 'confirmed', note: e.note.replace(/^Pendiente · /, '') }
    : e));
}

export interface PocketProgress { pct: number; over: boolean; restCents: number }

export function pocketProgress(p: { limitCents: number; spentCents: number }): PocketProgress {
  return {
    pct: p.limitCents > 0 ? Math.min(100, Math.round((p.spentCents * 100) / p.limitCents)) : 100,
    over: p.spentCents > p.limitCents,
    restCents: p.limitCents - p.spentCents,
  };
}
