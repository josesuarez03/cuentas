import { and, asc, desc, eq, gt, gte, isNotNull, lt, lte, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { DEFAULT_CHARGE_DAY, purchaseNote, statementDate, subscriptionPaysOn } from '@/features/cards/domain/schedule';
import { cardChargeDays, materializeInstallments } from '@/features/cards/server/purchases';
import { cardStatements } from '@/features/cards/server/statements';
import { generateEntries, type GeneratedEntry } from '@/features/month/domain/generation';
import { recomputeView, type CardGroup, type CategoryGroup, type EntryView, type MonthView } from '@/features/month/domain/month-view';
import { todayIso, type IsoDate } from '@/lib/iso-date';
import { addMonths, currentYearMonth, type YearMonth } from '@/lib/year-month';
import { getUserCalendar, pendingPaydays } from './payday';

export async function findMonth(db: Db, userId: string, ym: YearMonth) {
  const [m] = await db.select().from(s.months)
    .where(and(eq(s.months.userId, userId), eq(s.months.yearMonth, ym))).limit(1);
  return m ?? null;
}

export async function lastAmounts(db: Db, userId: string, ym: YearMonth): Promise<Map<string, number>> {
  const rows = await db
    .selectDistinctOn([s.entries.recurringItemId], {
      itemId: s.entries.recurringItemId,
      amountCents: s.entries.amountCents,
    })
    .from(s.entries)
    .innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.months.userId, userId), lt(s.months.yearMonth, ym), isNotNull(s.entries.recurringItemId)))
    .orderBy(s.entries.recurringItemId, desc(s.months.yearMonth));
  return new Map(rows.map((r) => [r.itemId as string, r.amountCents]));
}

/** Meses a los que llegan los cambios de Ajustes: el actual y el preparado. Un mes pasado reabierto queda fuera. */
export async function openMonthsFrom(db: Db, userId: string, current: YearMonth) {
  return db.select().from(s.months)
    .where(and(eq(s.months.userId, userId), eq(s.months.status, 'open'), gte(s.months.yearMonth, current)))
    .orderBy(asc(s.months.yearMonth));
}

/**
 * Pone en fila, hasta el final de la transacción, lo que crea meses o cuotas de un usuario: sin esto, una compra y
 * el mes de una de sus cuotas creados a la vez no se verían entre sí y la cuota se quedaría sin partida.
 */
export async function lockUser(db: Db, userId: string): Promise<void> {
  await db.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, userId)).for('no key update');
}

/** A las suscripciones con tarjeta les pone el día en que se cargan; las recurrentes a cuotas no lo llevan. */
async function withPaysOn(db: Db, userId: string, generated: GeneratedEntry[], ym: YearMonth, now: Date) {
  const chargeDays = await cardChargeDays(db, userId);
  return generated.map((entry) => {
    const isSubscription = entry.kind === 'expense' && entry.installmentNumber === null;
    const chargeDay = isSubscription ? chargeDays.get(entry.accountId) : undefined;
    return { ...entry, paysOn: chargeDay === undefined ? null : subscriptionPaysOn(ym, chargeDay, todayIso(now)) };
  });
}

/** Añade la recurrente a los meses abiertos en los que toque y no esté. */
export async function insertRecurringInOpenMonths(
  db: Db, userId: string, itemId: string, current: YearMonth, now: Date = new Date(),
): Promise<void> {
  const [item] = await db.select().from(s.recurringItems)
    .where(and(eq(s.recurringItems.id, itemId), eq(s.recurringItems.userId, userId))).limit(1);
  if (!item) return;
  for (const month of await openMonthsFrom(db, userId, current)) {
    const generated = generateEntries([item], await lastAmounts(db, userId, month.yearMonth), month.yearMonth);
    const [entry] = await withPaysOn(db, userId, generated, month.yearMonth, now);
    if (entry) await db.insert(s.entries).values({ ...entry, monthId: month.id }).onConflictDoNothing();
  }
}

async function copySplit(db: Db, userId: string, monthId: string, prevMonthId: string | undefined) {
  const previous = prevMonthId
    ? await db.select({ accountId: s.monthSavingsSplit.accountId, percent: s.monthSavingsSplit.percent })
      .from(s.monthSavingsSplit).where(eq(s.monthSavingsSplit.monthId, prevMonthId))
    : [];
  const source = previous.length > 0
    ? previous
    : await db.select({ accountId: s.bankAccounts.id, percent: s.bankAccounts.defaultSavingsPercent })
      .from(s.bankAccounts)
      .where(and(eq(s.bankAccounts.userId, userId), gt(s.bankAccounts.defaultSavingsPercent, 0)));
  if (source.length > 0) {
    await db.insert(s.monthSavingsSplit).values(source.map((r) => ({ monthId, ...r })));
  }
}

async function copyPockets(db: Db, userId: string, monthId: string, prevMonthId: string | undefined) {
  const userPockets = await db.select().from(s.pockets).where(eq(s.pockets.userId, userId));
  if (userPockets.length === 0) return;
  const previous = prevMonthId
    ? await db.select().from(s.monthPockets).where(eq(s.monthPockets.monthId, prevMonthId))
    : [];
  const prevLimit = new Map(previous.map((p) => [p.pocketId, p.limitCents]));
  await db.insert(s.monthPockets).values(userPockets.map((p) => ({
    monthId,
    pocketId: p.id,
    limitCents: prevLimit.get(p.id) ?? p.monthlyLimitCents,
  })));
}

export const FUND_NOTE = 'Asignación mensual';

async function allocateFunds(db: Db, userId: string, monthId: string) {
  const userFunds = await db.select().from(s.funds)
    .where(and(eq(s.funds.userId, userId), gt(s.funds.monthlyAllocationCents, 0)));
  if (userFunds.length === 0) return;
  await db.insert(s.fundMovements).values(userFunds.map((f) => ({
    fundId: f.id,
    monthId,
    amountCents: f.monthlyAllocationCents,
    note: FUND_NOTE,
  })));
}

export async function ensureMonth(db: Db, userId: string, ym: YearMonth, now: Date = new Date()): Promise<string> {
  const existing = await findMonth(db, userId, ym);
  if (existing) return existing.id;

  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [created] = await tx.insert(s.months).values({ userId, yearMonth: ym })
      .onConflictDoNothing().returning({ id: s.months.id });
    if (!created) return (await findMonth(tx, userId, ym))!.id;

    const items = await tx.select().from(s.recurringItems)
      .where(and(eq(s.recurringItems.userId, userId), eq(s.recurringItems.active, true)));
    const generated = generateEntries(items, await lastAmounts(tx, userId, ym), ym);
    if (generated.length > 0) {
      const rows = await withPaysOn(tx, userId, generated, ym, now);
      await tx.insert(s.entries).values(rows.map((g) => ({ ...g, monthId: created.id })));
    }
    await materializeInstallments(tx, userId, ym, created.id);

    const [prev] = await tx.select({ id: s.months.id }).from(s.months)
      .where(and(eq(s.months.userId, userId), lt(s.months.yearMonth, ym)))
      .orderBy(desc(s.months.yearMonth)).limit(1);

    await copySplit(tx, userId, created.id, prev?.id);
    await copyPockets(tx, userId, created.id, prev?.id);
    await allocateFunds(tx, userId, created.id);
    return created.id;
  });
}

const FREQUENCY_LABEL = { monthly: 'Mensual', bimonthly: 'Cada 2 meses', annual: 'Anual' } as const;

type Frequency = typeof s.recurringItems.$inferSelect.frequency;

/** `where` es la cuenta o, dentro de una tarjeta, la categoría. */
function noteFor(r: {
  status: 'pending' | 'confirmed' | null;
  frequency: Frequency | null;
  installmentNumber: number | null;
  installmentsTotal: number | null;
}, where: string): string {
  const when = r.frequency === null
    ? 'Puntual'
    : r.frequency === 'installments'
      ? `Cuota ${r.installmentNumber} de ${r.installmentsTotal}`
      : FREQUENCY_LABEL[r.frequency];
  const pending = r.status === 'pending' ? 'Pendiente · ' : '';
  return `${pending}${when} · ${where}`;
}

const isLoan = (kind: EntryView['kind']) => kind === 'loan_out' || kind === 'loan_repayment';

function originOf(r: { kind: EntryView['kind']; installmentId: string | null; frequency: Frequency | null }): EntryView['origin'] {
  if (r.installmentId) return 'purchase';
  if (isLoan(r.kind)) return 'loan';
  if (r.frequency === null) return 'one_off';
  return r.frequency === 'installments' ? 'plan' : 'recurring';
}

/** `current` decide si lleva el próximo recibo: solo el mes actual lo enseña. */
export async function getMonthView(
  db: Db, userId: string, ym: YearMonth, current: YearMonth = currentYearMonth(),
): Promise<MonthView | null> {
  const month = await findMonth(db, userId, ym);
  if (!month) return null;

  const [cats, rows, pending, pocketRows, spentRows, fundRows, splitRows, nextStatements] = await Promise.all([
    db.select().from(s.categories)
      .where(eq(s.categories.userId, userId))
      .orderBy(asc(s.categories.sortOrder), asc(s.categories.name)),
    db.select({
      id: s.entries.id,
      kind: s.entries.kind,
      name: s.entries.name,
      amountCents: s.entries.amountCents,
      status: s.entries.status,
      installmentNumber: s.entries.installmentNumber,
      categoryId: s.entries.categoryId,
      categoryName: s.categories.name,
      accountId: s.entries.accountId,
      accountName: s.bankAccounts.name,
      accountType: s.bankAccounts.type,
      chargeDay: s.bankAccounts.chargeDay,
      recurringItemId: s.entries.recurringItemId,
      frequency: s.recurringItems.frequency,
      installmentsTotal: s.recurringItems.installmentsTotal,
      installmentId: s.entries.cardInstallmentId,
      installmentChargeOn: s.cardInstallments.chargeOn,
      paysOn: s.entries.paysOn,
      purchase: { id: s.cardPurchases.id, date: s.cardPurchases.purchaseDate, installmentsTotal: s.cardPurchases.installmentsTotal },
      loanId: s.entries.loanId,
      loanRepaidMonthId: s.loans.repaidMonthId,
      loanPerson: s.loans.person,
    })
      .from(s.entries)
      .innerJoin(s.categories, eq(s.entries.categoryId, s.categories.id))
      .innerJoin(s.bankAccounts, eq(s.entries.accountId, s.bankAccounts.id))
      .leftJoin(s.recurringItems, eq(s.entries.recurringItemId, s.recurringItems.id))
      .leftJoin(s.cardInstallments, eq(s.entries.cardInstallmentId, s.cardInstallments.id))
      .leftJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
      .leftJoin(s.loans, eq(s.entries.loanId, s.loans.id))
      .where(eq(s.entries.monthId, month.id))
      .orderBy(asc(s.entries.createdAt), asc(s.entries.name)),
    month.status === 'open'
      ? getUserCalendar(db, userId).then(({ holidayRegion }) => pendingPaydays(db, userId, ym, holidayRegion))
      : Promise.resolve([]),
    db.select({ id: s.pockets.id, name: s.pockets.name, limitCents: s.monthPockets.limitCents })
      .from(s.monthPockets).innerJoin(s.pockets, eq(s.monthPockets.pocketId, s.pockets.id))
      .where(eq(s.monthPockets.monthId, month.id)).orderBy(asc(s.pockets.name)),
    db.select({
      pocketId: s.pocketExpenses.pocketId,
      spent: sql<number>`coalesce(sum(${s.pocketExpenses.amountCents}), 0)::int`,
    }).from(s.pocketExpenses).where(eq(s.pocketExpenses.monthId, month.id)).groupBy(s.pocketExpenses.pocketId),
    db.select({
      id: s.funds.id,
      name: s.funds.name,
      allocated: sql<number>`coalesce(sum(${s.fundMovements.amountCents}) filter (where ${s.fundMovements.monthId} = ${month.id} and ${s.fundMovements.amountCents} > 0), 0)::int`,
      // Solo hasta este mes: uno preparado antes de tiempo no se ve en el actual.
      balance: sql<number>`coalesce(sum(${s.fundMovements.amountCents}) filter (where ${lte(s.months.yearMonth, ym)}), 0)::int`,
    })
      .from(s.funds)
      .leftJoin(s.fundMovements, eq(s.fundMovements.fundId, s.funds.id))
      .leftJoin(s.months, eq(s.fundMovements.monthId, s.months.id))
      .where(eq(s.funds.userId, userId)).groupBy(s.funds.id, s.funds.name).orderBy(asc(s.funds.name)),
    db.select({
      accountId: s.monthSavingsSplit.accountId,
      accountName: s.bankAccounts.name,
      percent: s.monthSavingsSplit.percent,
    })
      .from(s.monthSavingsSplit).innerJoin(s.bankAccounts, eq(s.monthSavingsSplit.accountId, s.bankAccounts.id))
      .where(eq(s.monthSavingsSplit.monthId, month.id))
      .orderBy(desc(s.monthSavingsSplit.percent), asc(s.bankAccounts.name)),
    ym === current ? cardStatements(db, userId, addMonths(ym, 1)) : Promise.resolve([]),
  ]);

  const topOf = new Map(cats.map((c) => [c.id, c.parentId ?? c.id]));
  const groups = new Map<string, CategoryGroup>();
  for (const c of cats) if (!c.parentId) groups.set(c.id, { id: c.id, name: c.name, totalCents: 0, entries: [] });

  const paydays = new Map<string, IsoDate>();
  for (const p of pending) paydays.set(p.entryId, p.paydayDate);

  const isOnCard = (r: (typeof rows)[number]) => r.kind === 'expense' && r.accountType === 'credit_card';
  const cards = new Map<string, CardGroup>();
  const cardOf = (r: (typeof rows)[number]): CardGroup => {
    const existing = cards.get(r.accountId);
    if (existing) return existing;
    const stored = rows.filter((o) => isOnCard(o) && o.accountId === r.accountId).map((o) => o.installmentChargeOn ?? o.paysOn);
    const card = {
      accountId: r.accountId, name: r.accountName, chargeOn: statementDate(stored, ym, r.chargeDay ?? DEFAULT_CHARGE_DAY),
      totalCents: 0, entries: [],
    };
    cards.set(r.accountId, card);
    return card;
  };

  for (const r of rows) {
    const onCard = isOnCard(r);
    const group = onCard ? cardOf(r) : groups.get(topOf.get(r.categoryId) ?? r.categoryId);
    if (!group) continue;
    const note = r.purchase
      ? purchaseNote({
        number: r.installmentNumber ?? 1, total: r.purchase.installmentsTotal, purchaseDate: r.purchase.date, categoryName: r.categoryName,
      })
      : noteFor(r, onCard ? r.categoryName : r.accountName);
    group.entries.push({
      id: r.id, kind: r.kind, name: r.name, note, amountCents: r.amountCents, status: r.status,
      ...(r.kind === 'income' && r.status === 'pending' ? { paydayDate: paydays.get(r.id) ?? null } : {}),
      categoryId: r.categoryId, categoryName: r.categoryName, accountId: r.accountId,
      origin: originOf(r), recurringItemId: r.recurringItemId, purchaseId: r.purchase?.id ?? null, installmentId: r.installmentId,
      // Lo mismo que rechaza `updateEntry`.
      locked: r.kind === 'loan_repayment' || (r.kind === 'loan_out' && (r.loanId === null || r.loanRepaidMonthId !== null)),
      // Lo mismo que rechaza `deleteEntry`.
      deletable: !isLoan(r.kind) || (r.loanId !== null && (r.kind === 'loan_repayment' || r.loanRepaidMonthId === null)),
      loanPerson: r.loanPerson,
    });
  }

  const spentOf = new Map(spentRows.map((r) => [r.pocketId, Number(r.spent)]));

  return recomputeView({
    yearMonth: month.yearMonth,
    status: month.status,
    categories: [...groups.values()].filter((g) => g.entries.length > 0),
    cards: [...cards.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    nextStatements,
    pockets: pocketRows.map((p) => ({ ...p, spentCents: spentOf.get(p.id) ?? 0 })),
    funds: fundRows.map((r) => ({ id: r.id, name: r.name, allocatedCents: Number(r.allocated), balanceCents: Number(r.balance) })),
    split: splitRows.map((r) => ({ ...r, cents: 0 })),
  });
}
