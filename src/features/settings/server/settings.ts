import { and, asc, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { DEFAULT_CHARGE_DAY } from '@/features/cards/domain/schedule';
import { currentYearMonth, type YearMonth } from '@/lib/year-month';
import { installmentProgress } from '../domain/installments';
import type { Access, Preferences, SettingsPurchase, SettingsView } from '../domain/types';

export async function getPreferences(db: Db, userId: string): Promise<Preferences> {
  await db.insert(s.userSettings).values({ userId }).onConflictDoNothing();
  const [row] = await db.select({
    emailNotifications: s.userSettings.emailNotifications,
    pushNotifications: s.userSettings.pushNotifications,
  }).from(s.userSettings).where(eq(s.userSettings.userId, userId));
  return row;
}

export async function updatePreferences(db: Db, userId: string, patch: Partial<Preferences>): Promise<void> {
  await getPreferences(db, userId);
  await db.update(s.userSettings).set({ ...patch, updatedAt: new Date() }).where(eq(s.userSettings.userId, userId));
}

/** La contraseña y los tokens no salen de la base de datos: solo si hay contraseña. */
async function getAccess(db: Db, userId: string): Promise<Access> {
  const rows = await db.select({
    email: s.user.email,
    providerId: s.account.providerId,
    withPassword: sql<boolean>`${s.account.password} is not null`,
  }).from(s.user).leftJoin(s.account, eq(s.account.userId, s.user.id)).where(eq(s.user.id, userId));
  return {
    email: rows[0].email,
    hasPassword: rows.some((r) => r.providerId === 'credential' && r.withPassword),
    hasGoogle: rows.some((r) => r.providerId === 'google'),
  };
}

export async function getSettings(db: Db, userId: string, ym: YearMonth = currentYearMonth()): Promise<SettingsView> {
  const [accounts, categories, items, installments, months, pockets, funds, preferences, access] = await Promise.all([
    db.select({
      id: s.bankAccounts.id, name: s.bankAccounts.name, bank: s.bankAccounts.bank,
      type: s.bankAccounts.type, defaultSavingsPercent: s.bankAccounts.defaultSavingsPercent,
      chargeDay: s.bankAccounts.chargeDay, paymentAccountId: s.bankAccounts.paymentAccountId,
    }).from(s.bankAccounts).where(eq(s.bankAccounts.userId, userId)).orderBy(asc(s.bankAccounts.name)),
    db.select({
      id: s.categories.id, name: s.categories.name, kind: s.categories.kind, parentId: s.categories.parentId,
    }).from(s.categories).where(eq(s.categories.userId, userId)).orderBy(asc(s.categories.sortOrder), asc(s.categories.name)),
    db.select({
      id: s.recurringItems.id, name: s.recurringItems.name, kind: s.recurringItems.kind,
      categoryId: s.recurringItems.categoryId, accountId: s.recurringItems.accountId, accountName: s.bankAccounts.name,
      amountCents: s.recurringItems.amountCents, frequency: s.recurringItems.frequency, startMonth: s.recurringItems.startMonth,
      anchorMonth: s.recurringItems.anchorMonth, installmentsTotal: s.recurringItems.installmentsTotal,
      paydayDay: s.recurringItems.paydayDay, paydayRule: s.recurringItems.paydayRule, active: s.recurringItems.active,
    }).from(s.recurringItems)
      .innerJoin(s.bankAccounts, eq(s.recurringItems.accountId, s.bankAccounts.id))
      .where(eq(s.recurringItems.userId, userId))
      .orderBy(desc(s.recurringItems.kind), asc(s.recurringItems.name)),
    db.select({
      id: s.cardPurchases.id, name: s.cardPurchases.name, categoryId: s.cardPurchases.categoryId, accountName: s.bankAccounts.name,
      installmentsTotal: s.cardPurchases.installmentsTotal,
      chargeOn: s.cardInstallments.chargeOn, amountCents: s.cardInstallments.amountCents,
    }).from(s.cardInstallments)
      .innerJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
      .innerJoin(s.bankAccounts, eq(s.cardPurchases.accountId, s.bankAccounts.id))
      .where(and(eq(s.cardPurchases.userId, userId), gt(s.cardPurchases.installmentsTotal, 1), isNull(s.cardPurchases.cancelledAt)))
      .orderBy(asc(s.cardPurchases.name), asc(s.cardPurchases.id), asc(s.cardInstallments.number)),
    db.select({ yearMonth: s.months.yearMonth }).from(s.months).where(eq(s.months.userId, userId)),
    db.select({
      id: s.pockets.id, name: s.pockets.name, accountId: s.pockets.accountId, monthlyLimitCents: s.pockets.monthlyLimitCents,
    }).from(s.pockets).where(eq(s.pockets.userId, userId)).orderBy(asc(s.pockets.name)),
    db.select({
      id: s.funds.id, name: s.funds.name, accountId: s.funds.accountId, monthlyAllocationCents: s.funds.monthlyAllocationCents,
      // Solo hasta este mes: uno preparado antes de tiempo no cuenta todavía.
      balanceCents: sql<number>`coalesce(sum(${s.fundMovements.amountCents}) filter (where ${lte(s.months.yearMonth, ym)}), 0)`.mapWith(Number),
    }).from(s.funds)
      .leftJoin(s.fundMovements, eq(s.fundMovements.fundId, s.funds.id))
      .leftJoin(s.months, eq(s.fundMovements.monthId, s.months.id))
      .where(eq(s.funds.userId, userId))
      .groupBy(s.funds.id)
      .orderBy(asc(s.funds.name)),
    getPreferences(db, userId),
    getAccess(db, userId),
  ]);

  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const labelOf = (id: string) => {
    const c = categoryById.get(id);
    if (!c) return '';
    const parent = c.parentId ? categoryById.get(c.parentId) : undefined;
    return parent ? `${parent.name} › ${c.name}` : c.name;
  };
  const recurring = items.map((r) => {
    const progress = installmentProgress(r, ym);
    return {
      ...r,
      categoryLabel: labelOf(r.categoryId),
      currentInstallment: progress.current,
      remainingInstallments: progress.remaining,
    };
  });

  const existing = new Set(months.map((m) => m.yearMonth));
  const purchases = [...Map.groupBy(installments, (i) => i.id).values()].map((parts): SettingsPurchase => {
    const [{ id, name, categoryId, accountName, installmentsTotal, chargeOn }] = parts;
    const startMonth = chargeOn.slice(0, 7);
    const { current, remaining } = installmentProgress({ frequency: 'installments', startMonth, installmentsTotal }, ym);
    const shown = current ?? (remaining === 0 ? installmentsTotal : 1);
    const shownMonth = parts[shown - 1].chargeOn.slice(0, 7);
    return {
      id, name, categoryLabel: labelOf(categoryId), accountName, amountCents: parts[shown - 1].amountCents,
      installmentsTotal, startMonth, currentInstallment: current, remainingInstallments: remaining ?? 0,
      month: existing.has(shownMonth) ? shownMonth : ym,
    };
  });

  return {
    accounts: accounts.map((a) => ({ ...a, chargeDay: a.type === 'credit_card' ? a.chargeDay ?? DEFAULT_CHARGE_DAY : null })),
    categories, recurring, purchases, pockets, funds, preferences, access,
  };
}
