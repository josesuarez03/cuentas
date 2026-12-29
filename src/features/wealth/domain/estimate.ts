import type { EntryKind } from '@/features/month/domain/month-calc';
import { startOfDay, todayIso, type IsoDate } from '@/lib/iso-date';
import { addMonths, currentYearMonth, startOfMonth, type YearMonth } from '@/lib/year-month';
import type { AccountType, PendingLoan, WealthPoint, WealthView } from './types';

export interface Snapshot { accountId: string; balanceCents: number; date: Date }
export interface Flow { accountId: string; cents: number; at: Date }
export interface AccountRef { id: string; name: string; bank: string; type: AccountType }

interface BuildInput {
  accounts: AccountRef[];
  snapshots: Snapshot[];
  flows: Flow[];
  loans: PendingLoan[];
  now: Date;
}

/** El recibo: baja de la cuenta que paga, si la hay, y reduce la deuda de la tarjeta en lo mismo. */
function flowsOfCharge(accountId: string, payerAccountId: string | null, cents: number, chargeOn: IsoDate): Flow[] {
  const at = startOfDay(chargeOn);
  const card = { accountId, cents, at };
  return payerAccountId ? [card, { accountId: payerAccountId, cents: -cents, at }] : [card];
}

export function flowsOfEntry(e: {
  accountId: string;
  payerAccountId: string | null;
  kind: EntryKind;
  amountCents: number;
  yearMonth: YearMonth;
  status: 'pending' | 'confirmed' | null;
  cardInstallmentId: string | null;
  paysOn: IsoDate | null;
  createdAt: Date;
  confirmedAt: Date | null;
}): Flow[] {
  if (e.cardInstallmentId) return []; // sale de su compra: flowsOfPurchase
  switch (e.kind) {
    case 'income':
      return e.status === 'confirmed'
        ? [{ accountId: e.accountId, cents: e.amountCents, at: e.confirmedAt ?? e.createdAt }]
        : [];
    case 'expense':
    case 'loan_out': {
      // Un mes preparado no gasta hasta que empieza.
      const at = new Date(Math.max(e.createdAt.getTime(), startOfMonth(e.yearMonth).getTime()));
      const spent = { accountId: e.accountId, cents: -e.amountCents, at };
      return e.paysOn ? [spent, ...flowsOfCharge(e.accountId, e.payerAccountId, e.amountCents, e.paysOn)] : [spent];
    }
    case 'loan_repayment':
      return [{ accountId: e.accountId, cents: e.amountCents, at: e.createdAt }];
  }
}

export function flowsOfPurchase(p: {
  accountId: string;
  payerAccountId: string | null;
  purchaseDate: IsoDate;
  createdAt: Date;
  debtIncluded: boolean;
  installments: { chargeOn: IsoDate; amountCents: number; assumedPaid: boolean }[];
}): Flow[] {
  const owed = p.installments.filter((i) => !i.assumedPaid);
  const charges = owed.flatMap((i) => flowsOfCharge(p.accountId, p.payerAccountId, i.amountCents, i.chargeOn));
  if (p.debtIncluded || owed.length === 0) return charges;
  // Apuntada el mismo día, la hora dice si va antes o después del saldo guardado ese día.
  const at = todayIso(p.createdAt) === p.purchaseDate ? p.createdAt : startOfDay(p.purchaseDate);
  return [{ accountId: p.accountId, cents: -owed.reduce((acc, i) => acc + i.amountCents, 0), at }, ...charges];
}

export function estimateAt(
  accounts: AccountRef[],
  snapshots: Snapshot[],
  flows: Flow[],
  at: Date,
): { account: AccountRef; snapshot: Snapshot | null; estimatedCents: number | null }[] {
  return accounts.map((account) => {
    let snapshot: Snapshot | null = null;
    for (const sn of snapshots) {
      if (sn.accountId !== account.id || sn.date.getTime() > at.getTime()) continue;
      if (!snapshot || sn.date.getTime() > snapshot.date.getTime()) snapshot = sn;
    }
    if (!snapshot) return { account, snapshot: null, estimatedCents: null };
    const from = snapshot.date.getTime();
    const sum = flows
      .filter((f) => f.accountId === account.id && f.at.getTime() > from && f.at.getTime() <= at.getTime())
      .reduce((acc, f) => acc + f.cents, 0);
    return { account, snapshot, estimatedCents: snapshot.balanceCents + sum };
  });
}

const DAY = 86_400_000;
const total = (rows: { estimatedCents: number | null }[]) => rows.reduce((acc, r) => acc + (r.estimatedCents ?? 0), 0);

/** Último instante antes de `ym`: lo que cuenta desde las 00:00 del día 28 ya es de `ym`. */
const justBefore = (ym: YearMonth) => new Date(startOfMonth(ym).getTime() - 1);

export function buildWealth({ accounts, snapshots, flows, loans, now }: BuildInput): WealthView {
  const ym = currentYearMonth(now);
  const current = estimateAt(accounts, snapshots, flows, now);
  const atStart = estimateAt(accounts, snapshots, flows, justBefore(ym));
  const comparable = current.some((r) => r.estimatedCents !== null)
    && current.every((r, i) => r.estimatedCents === null || atStart[i].estimatedCents !== null);

  const history: WealthPoint[] = [];
  for (let i = 5; i >= 0; i--) {
    const m = addMonths(ym, -i);
    const rows = estimateAt(accounts, snapshots, flows, i === 0 ? now : justBefore(addMonths(m, 1)));
    if (rows.some((r) => r.estimatedCents !== null)) history.push({ yearMonth: m, totalCents: total(rows) });
  }

  return {
    accounts: current.map(({ account, snapshot, estimatedCents }) => ({
      accountId: account.id,
      name: account.name,
      bank: account.bank,
      type: account.type,
      realCents: snapshot?.balanceCents ?? null,
      realDate: snapshot?.date.toISOString() ?? null,
      estimatedCents,
      diffCents: snapshot && estimatedCents !== null ? estimatedCents - snapshot.balanceCents : null,
      stale: snapshot ? now.getTime() - snapshot.date.getTime() > 30 * DAY : false,
    })),
    totalCents: total(current),
    variationCents: comparable ? total(current) - total(atStart) : null,
    previousYearMonth: addMonths(ym, -1),
    loans,
    history,
  };
}
