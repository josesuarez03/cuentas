import { and, asc, eq, gte, lt } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import type { NextStatement } from '@/features/month/domain/month-view';
import { addMonths, type YearMonth } from '@/lib/year-month';
import { purchaseNote } from '../domain/schedule';

/**
 * Recibo de cada tarjeta en `ym`, exista o no el mes. Sale de las cuotas, no de las partidas, así que el `id` de
 * cada fila es el de su cuota. Sin suscripciones.
 */
export async function cardStatements(db: Db, userId: string, ym: YearMonth): Promise<NextStatement[]> {
  const due = await db.select({
    installmentId: s.cardInstallments.id,
    number: s.cardInstallments.number,
    amountCents: s.cardInstallments.amountCents,
    purchaseId: s.cardPurchases.id,
    name: s.cardPurchases.name,
    purchaseDate: s.cardPurchases.purchaseDate,
    total: s.cardPurchases.installmentsTotal,
    categoryId: s.cardPurchases.categoryId,
    categoryName: s.categories.name,
    accountId: s.cardPurchases.accountId,
    accountName: s.bankAccounts.name,
    chargeOn: s.cardInstallments.chargeOn,
  })
    .from(s.cardInstallments)
    .innerJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
    .innerJoin(s.categories, eq(s.cardPurchases.categoryId, s.categories.id))
    .innerJoin(s.bankAccounts, eq(s.cardPurchases.accountId, s.bankAccounts.id))
    .where(and(
      eq(s.cardPurchases.userId, userId),
      eq(s.cardInstallments.assumedPaid, false),
      gte(s.cardInstallments.chargeOn, `${ym}-01`),
      lt(s.cardInstallments.chargeOn, `${addMonths(ym, 1)}-01`),
    ))
    .orderBy(asc(s.bankAccounts.name), asc(s.cardPurchases.purchaseDate), asc(s.cardPurchases.name));

  const statements = new Map<string, NextStatement>();
  for (const i of due) {
    const statement = statements.get(i.accountId) ?? {
      accountId: i.accountId,
      name: i.accountName,
      chargeOn: i.chargeOn,
      totalCents: 0,
      entries: [],
    };
    statements.set(i.accountId, statement);
    if (i.chargeOn < statement.chargeOn) statement.chargeOn = i.chargeOn;
    statement.totalCents += i.amountCents;
    statement.entries.push({
      id: i.installmentId, kind: 'expense', name: i.name, note: purchaseNote(i), amountCents: i.amountCents, status: null,
      categoryId: i.categoryId, categoryName: i.categoryName, accountId: i.accountId,
      origin: 'purchase', recurringItemId: null, purchaseId: i.purchaseId, installmentId: i.installmentId, locked: false, deletable: true, loanPerson: null,
    });
  }
  return [...statements.values()];
}
