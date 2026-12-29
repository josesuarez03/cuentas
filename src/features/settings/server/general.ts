import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { CHARGE_DAY_ERROR, DEFAULT_CHARGE_DAY, isChargeDay, subscriptionPaysOn } from '@/features/cards/domain/schedule';
import { todayIso } from '@/lib/iso-date';
import { addMonths, currentYearMonth, type YearMonth } from '@/lib/year-month';
import type { AccountType } from '@/features/wealth/domain/types';
import { NotFoundError, setSavingsSplit } from '@/features/month/server/entries';
import { lockUser, openMonthsFrom } from '@/features/month/server/months';
import { SAVINGS_TARGET } from '../domain/types';

export interface AccountInput {
  name: string;
  bank: string;
  type: AccountType;
  /** Solo cuentan en una tarjeta. Sin día, cobra el 5. */
  chargeDay: number | null;
  paymentAccountId: string | null;
}

/** Día de cobro y cuenta pagadora, ya comprobados. `id` es la cuenta que se edita. */
async function cardFields(db: Db, userId: string, input: AccountInput, id: string | null) {
  if (input.type !== 'credit_card') return { chargeDay: null, paymentAccountId: null };
  const { chargeDay, paymentAccountId } = input;
  if (chargeDay !== null && !isChargeDay(chargeDay)) throw new RangeError(CHARGE_DAY_ERROR);
  if (paymentAccountId) {
    const [payer] = await db.select({ type: s.bankAccounts.type }).from(s.bankAccounts)
      .where(and(eq(s.bankAccounts.id, paymentAccountId), eq(s.bankAccounts.userId, userId)));
    if (!payer) throw new NotFoundError('Cuenta no encontrada');
    if (payer.type === 'credit_card' || paymentAccountId === id) throw new RangeError('Una tarjeta no puede pagar a otra tarjeta.');
  }
  return { chargeDay: chargeDay ?? DEFAULT_CHARGE_DAY, paymentAccountId };
}

const openMonthIds = (db: Db, userId: string) => db.select({ id: s.months.id }).from(s.months)
  .where(and(eq(s.months.userId, userId), eq(s.months.status, 'open')));

async function assertPaysNoCard(db: Db, userId: string, id: string) {
  const [card] = await db.select({ id: s.bankAccounts.id }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.paymentAccountId, id), eq(s.bankAccounts.userId, userId))).limit(1);
  if (card) throw new RangeError('Desde esta cuenta se paga una tarjeta. Elige antes otra cuenta para pagarla.');
}

/** Deja de ser tarjeta: sus suscripciones de meses abiertos ya no esperan al cobro. */
async function leaveCard(db: Db, userId: string, id: string) {
  const purchases = await db.select({ cancelledAt: s.cardPurchases.cancelledAt }).from(s.cardPurchases)
    .where(and(eq(s.cardPurchases.accountId, id), eq(s.cardPurchases.userId, userId)));
  if (purchases.some((p) => p.cancelledAt === null)) {
    throw new RangeError('Esta tarjeta tiene compras. Elimínalas antes de cambiar el tipo.');
  }
  const [charged] = await db.select({ id: s.entries.id }).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.entries.accountId, id), eq(s.months.userId, userId), eq(s.months.status, 'closed'), isNotNull(s.entries.paysOn)))
    .limit(1);
  // Una compra cancelada solo existe si conserva cuotas de meses cerrados. Sin cuenta pagadora, esos cobros
  // bajarían la deuda sin salir de ninguna cuenta.
  if (charged || purchases.length > 0) {
    throw new RangeError('Esta tarjeta ya tiene cobros en meses cerrados y no puede cambiar de tipo.');
  }
  await db.update(s.entries).set({ paysOn: null })
    .where(and(eq(s.entries.accountId, id), inArray(s.entries.monthId, openMonthIds(db, userId))));
}

/** Pasa a ser tarjeta: sus suscripciones de meses abiertos toman el día en que se cargan, como en un mes nuevo. */
async function becomeCard(db: Db, userId: string, id: string, chargeDay: number) {
  const subscriptions = await db.select({ id: s.entries.id, createdAt: s.entries.createdAt, yearMonth: s.months.yearMonth })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(
      eq(s.entries.accountId, id), eq(s.months.userId, userId), eq(s.months.status, 'open'),
      eq(s.entries.kind, 'expense'), isNotNull(s.entries.recurringItemId), isNull(s.entries.installmentNumber),
    ));
  for (const e of subscriptions) {
    await db.update(s.entries).set({ paysOn: subscriptionPaysOn(e.yearMonth, chargeDay, todayIso(e.createdAt)) }).where(eq(s.entries.id, e.id));
  }
}

/** Pasa al día nuevo los cobros de los meses naturales siguientes, cada uno en su mes. Los de este y los pasados no cambian. */
async function moveCharges(db: Db, userId: string, id: string, chargeDay: number, now: Date) {
  const from = `${addMonths(todayIso(now).slice(0, 7), 1)}-01`;
  const moved = (column: AnyPgColumn) =>
    sql`make_date(extract(year from ${column})::int, extract(month from ${column})::int, ${chargeDay}::int)`;
  const purchases = db.select({ id: s.cardPurchases.id }).from(s.cardPurchases)
    .where(and(eq(s.cardPurchases.accountId, id), eq(s.cardPurchases.userId, userId)));
  await db.update(s.cardInstallments).set({ chargeOn: moved(s.cardInstallments.chargeOn) })
    .where(and(inArray(s.cardInstallments.purchaseId, purchases), gte(s.cardInstallments.chargeOn, from)));
  await db.update(s.entries).set({ paysOn: moved(s.entries.paysOn) })
    .where(and(eq(s.entries.accountId, id), inArray(s.entries.monthId, openMonthIds(db, userId)), gte(s.entries.paysOn, from)));
}

export async function createAccount(
  db: Db,
  userId: string,
  { balanceCents, ...input }: AccountInput & { balanceCents: number | null },
): Promise<string> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const card = await cardFields(tx, userId, input, null);
    const [account] = await tx.insert(s.bankAccounts)
      .values({ userId, name: input.name, bank: input.bank, type: input.type, ...card })
      .returning({ id: s.bankAccounts.id });
    if (balanceCents !== null) {
      await tx.insert(s.balanceSnapshots).values({ accountId: account.id, balanceCents });
    }
    return account.id;
  });
}

export async function updateAccount(
  db: Db, userId: string, id: string, input: AccountInput, now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const owned = and(eq(s.bankAccounts.id, id), eq(s.bankAccounts.userId, userId));
    const [before] = await tx.select().from(s.bankAccounts).where(owned);
    if (!before) throw new NotFoundError('Cuenta no encontrada');
    const card = await cardFields(tx, userId, input, id);
    if (before.type !== 'credit_card') {
      if (card.chargeDay !== null) {
        await assertPaysNoCard(tx, userId, id);
        await becomeCard(tx, userId, id, card.chargeDay);
      }
    } else if (card.chargeDay === null) {
      await leaveCard(tx, userId, id);
    } else if (card.chargeDay !== (before.chargeDay ?? DEFAULT_CHARGE_DAY)) {
      await moveCharges(tx, userId, id, card.chargeDay, now);
    }
    await tx.update(s.bankAccounts).set({
      name: input.name, bank: input.bank, type: input.type, ...card,
      ...(SAVINGS_TARGET(input.type) ? {} : { defaultSavingsPercent: 0 }),
    }).where(owned);
  });
}

export async function createCategory(
  db: Db,
  userId: string,
  input: { name: string; kind: 'income' | 'expense'; parentId: string | null },
): Promise<string> {
  if (input.parentId) {
    const [parent] = await db.select({ parentId: s.categories.parentId, kind: s.categories.kind }).from(s.categories)
      .where(and(eq(s.categories.id, input.parentId), eq(s.categories.userId, userId)));
    if (!parent) throw new NotFoundError('Categoría no encontrada');
    if (parent.parentId) throw new RangeError('Solo hay un nivel de subcategorías.');
    if (parent.kind !== input.kind) throw new RangeError('La subcategoría debe ser del mismo tipo.');
  }
  const [last] = await db.select({ max: sql<number>`coalesce(max(${s.categories.sortOrder}), -1)`.mapWith(Number) })
    .from(s.categories).where(eq(s.categories.userId, userId));
  const [created] = await db.insert(s.categories)
    .values({ userId, name: input.name, kind: input.kind, parentId: input.parentId, sortOrder: last.max + 1 })
    .returning({ id: s.categories.id });
  return created.id;
}

export async function renameCategory(db: Db, userId: string, id: string, name: string): Promise<void> {
  const rows = await db.update(s.categories).set({ name })
    .where(and(eq(s.categories.id, id), eq(s.categories.userId, userId)))
    .returning({ id: s.categories.id });
  if (rows.length === 0) throw new NotFoundError('Categoría no encontrada');
}

export async function setDefaultSplit(
  db: Db,
  userId: string,
  split: { accountId: string; percent: number }[],
  ym: YearMonth = currentYearMonth(),
): Promise<void> {
  if (split.some((p) => !Number.isInteger(p.percent) || p.percent < 0 || p.percent > 100)) {
    throw new RangeError('Porcentaje no válido');
  }
  const parts = split.filter((p) => p.percent > 0);
  if (new Set(parts.map((p) => p.accountId)).size !== parts.length) throw new RangeError('Reparto no válido');
  if (parts.reduce((acc, p) => acc + p.percent, 0) !== 100) throw new RangeError('El reparto debe sumar 100 %');

  const owned = await db.select({ id: s.bankAccounts.id, type: s.bankAccounts.type }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.userId, userId), inArray(s.bankAccounts.id, parts.map((p) => p.accountId))));
  if (owned.length !== new Set(parts.map((p) => p.accountId)).size) throw new NotFoundError('Cuenta no encontrada');
  if (owned.some((a) => !SAVINGS_TARGET(a.type))) throw new RangeError('Esa cuenta no puede recibir ahorro.');

  await db.transaction(async (tx) => {
    await tx.update(s.bankAccounts).set({ defaultSavingsPercent: 0 }).where(eq(s.bankAccounts.userId, userId));
    for (const p of parts) {
      await tx.update(s.bankAccounts).set({ defaultSavingsPercent: p.percent })
        .where(and(eq(s.bankAccounts.id, p.accountId), eq(s.bankAccounts.userId, userId)));
    }
    for (const month of await openMonthsFrom(tx, userId, ym)) {
      await setSavingsSplit(tx, userId, month.yearMonth, parts);
    }
  });
}
