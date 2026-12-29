import { and, eq, inArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { editableEntry, type EntryPatch } from '@/features/month/server/edit-entries';
import { addOneOffEntry, assertAmount, NotFoundError } from '@/features/month/server/entries';
import { lockUser } from '@/features/month/server/months';
import { assertRefs } from '@/features/settings/server/templates';
import { addMonths, currentYearMonth, type YearMonth } from '@/lib/year-month';
import { chargeIn, PARTS_EXCEED } from '../domain/schedule';
import {
  cardChargeDays, createPurchase, deletePurchase, findPurchase, isCharged, materializeInstallments, type PurchaseInput,
} from './purchases';

export interface SplitPlanInput {
  accountId: string;
  /** `amountCents` es lo que se paga al mes por cada una. */
  parts: { name: string; categoryId: string; amountCents: number }[];
}

export async function convertEntryToPurchase(
  db: Db, userId: string, entryId: string, input: PurchaseInput, now: Date = new Date(),
): Promise<string> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { entry } = await editableEntry(tx, userId, entryId);
    if (entry.kind !== 'expense' || entry.recurringItemId) {
      throw new RangeError('Solo un gasto puntual se puede pasar a compra con tarjeta.');
    }
    await tx.delete(s.entries).where(eq(s.entries.id, entryId));
    return createPurchase(tx, userId, input, now);
  });
}

export async function convertPurchaseToEntry(
  db: Db, userId: string, purchaseId: string, patch: EntryPatch, now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { purchase, installments } = await findPurchase(tx, userId, purchaseId);
    if (purchase.installmentsTotal !== 1 || installments.some((i) => isCharged(i, now))) {
      throw new RangeError('Solo un pago completo sin cobrar se puede pasar a gasto puntual.');
    }
    if (purchase.debtIncluded) {
      // El saldo guardado de la tarjeta ya incluye su deuda: como gasto de otra cuenta se restaría dos veces.
      throw new RangeError('Esta compra viene de un pago desglosado y no puede cambiar de cuenta.');
    }
    await assertRefs(tx, userId, 'expense', patch.categoryId, patch.accountId);
    await addOneOffEntry(tx, userId, { ...patch, yearMonth: currentYearMonth(now), kind: 'expense' });
    await deletePurchase(tx, userId, purchaseId);
  });
}

/** Reparte la cuota de un mes entre las compras, en orden. Lo que sobra queda sin desglosar. */
function shareOut(totalCents: number, partCents: number[]): { shares: number[]; restCents: number } {
  let restCents = totalCents;
  const shares = partCents.map((cents) => {
    const share = Math.min(cents, restCents);
    restCents -= share;
    return share;
  });
  return { shares, restCents };
}

/**
 * Sustituye una recurrente a cuotas por las compras que la forman, desde `current`. El total de cada mes no cambia,
 * tampoco donde se editó a mano; los meses pasados conservan su partida.
 */
export async function splitPlanIntoPurchases(
  db: Db, userId: string, recurringItemId: string, input: SplitPlanInput, current: YearMonth = currentYearMonth(),
): Promise<void> {
  const { accountId, parts } = input;
  if (parts.length === 0) throw new RangeError('Añade al menos una compra.');
  for (const { amountCents } of parts) {
    assertAmount(amountCents);
    if (amountCents < 1) throw new RangeError('Importe no válido');
  }
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [plan] = await tx.select().from(s.recurringItems)
      .where(and(eq(s.recurringItems.id, recurringItemId), eq(s.recurringItems.userId, userId))).for('update');
    if (!plan) throw new NotFoundError('Partida no encontrada');
    if (plan.kind !== 'expense' || plan.frequency !== 'installments' || plan.installmentsTotal === null) {
      throw new RangeError('Solo un gasto a plazos se puede desglosar en compras.');
    }
    if (!plan.active) throw new RangeError('Este pago a plazos ya no está activo.');
    for (const { categoryId } of parts) await assertRefs(tx, userId, 'expense', categoryId, accountId);
    const chargeDay = (await cardChargeDays(tx, userId)).get(accountId);
    if (chargeDay === undefined) throw new RangeError('Elige una tarjeta.');

    const yms = Array.from({ length: plan.installmentsTotal }, (_, i) => addMonths(plan.startMonth, i));
    const existing = await tx.select().from(s.months).where(and(eq(s.months.userId, userId), inArray(s.months.yearMonth, yms)));
    const open = existing.filter((m) => m.status === 'open' && m.yearMonth >= current);
    const removed = open.length === 0 ? [] : await tx.delete(s.entries)
      .where(and(eq(s.entries.recurringItemId, plan.id), inArray(s.entries.monthId, open.map((m) => m.id))))
      .returning({ monthId: s.entries.monthId, amountCents: s.entries.amountCents });

    /** Lo que queda por cobrar en cada mes; sin él, la cuota ya está pagada o se eliminó de su mes. */
    const pending = new Map<YearMonth, number>();
    for (const ym of yms) {
      const month = existing.find((m) => m.yearMonth === ym);
      const cents = month ? removed.find((e) => e.monthId === month.id)?.amountCents : plan.amountCents;
      if (ym >= current && cents !== undefined) pending.set(ym, cents);
    }
    if (pending.size === 0) throw new RangeError('Este pago a plazos ya ha terminado.');

    const partCents = parts.map((p) => p.amountCents);
    const sum = partCents.reduce((acc, cents) => acc + cents, 0);
    const highest = Math.max(...pending.values());
    if (sum > highest) throw new RangeError(PARTS_EXCEED);

    const months = yms.map((ym) => ({ ym, ...shareOut(pending.get(ym) ?? plan.amountCents, partCents) }));
    const purchases = parts.map(({ name, categoryId }, i) => ({ name, categoryId, amounts: months.map((m) => m.shares[i]) }));
    if (sum < highest) {
      purchases.push({ name: 'Sin desglosar', categoryId: plan.categoryId, amounts: months.map((m) => m.restCents) });
    }
    for (const { name, categoryId, amounts } of purchases) {
      const [purchase] = await tx.insert(s.cardPurchases).values({
        userId, accountId, categoryId, name,
        // Como si se hubiera comprado un mes antes: con esa fecha, la primera cuota cae en el primer mes del plan.
        purchaseDate: chargeIn(addMonths(plan.startMonth, -1), chargeDay),
        installmentsTotal: plan.installmentsTotal,
        debtIncluded: true,
      }).returning({ id: s.cardPurchases.id });
      await tx.insert(s.cardInstallments).values(months.map(({ ym }, i) => ({
        purchaseId: purchase.id,
        number: i + 1,
        chargeOn: chargeIn(ym, chargeDay),
        amountCents: amounts[i],
        // Una cuota de 0 € no tiene nada que cobrar: así no deja una partida vacía en su mes.
        assumedPaid: !pending.has(ym) || amounts[i] === 0,
      })));
    }
    await tx.update(s.recurringItems).set({ active: false }).where(eq(s.recurringItems.id, plan.id));
    for (const month of open) await materializeInstallments(tx, userId, month.yearMonth, month.id);
  });
}
