import { and, asc, eq, isNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { DEFAULT_CHARGE_DAY } from '@/features/cards/domain/schedule';

export interface Catalog {
  categories: { id: string; name: string; kind: 'income' | 'expense' }[];
  accounts: {
    id: string;
    name: string;
    type: 'checking' | 'savings' | 'joint' | 'credit_card' | 'investment';
    /** Lo tienen todas las tarjetas y solo ellas. */
    chargeDay: number | null;
  }[];
}

export async function getCatalog(db: Db, userId: string): Promise<Catalog> {
  const categories = await db.select({ id: s.categories.id, name: s.categories.name, kind: s.categories.kind })
    .from(s.categories)
    .where(and(eq(s.categories.userId, userId), isNull(s.categories.parentId)))
    .orderBy(asc(s.categories.sortOrder), asc(s.categories.name));
  const accounts = await db.select({
    id: s.bankAccounts.id, name: s.bankAccounts.name, type: s.bankAccounts.type, chargeDay: s.bankAccounts.chargeDay,
  }).from(s.bankAccounts).where(eq(s.bankAccounts.userId, userId)).orderBy(asc(s.bankAccounts.name));
  return {
    categories,
    accounts: accounts.map((a) => ({ ...a, chargeDay: a.type === 'credit_card' ? a.chargeDay ?? DEFAULT_CHARGE_DAY : null })),
  };
}
