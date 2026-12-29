import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { ALREADY_SAVED } from '@/features/month/save-error';
import { assertAmount, ClosedMonthError, ID_REJECTED, NotFoundError } from '@/features/month/server/entries';
import { lockUser } from '@/features/month/server/months';
import { assertRefs } from '@/features/settings/server/templates';
import { todayIso, type IsoDate } from '@/lib/iso-date';
import { addMonths, currentYearMonth, formatMonthName, type YearMonth } from '@/lib/year-month';
import { ALL_CHARGED, closedMonthText, FUTURE_DATE, missingMonthText } from '../domain/date-error';
import { buildSchedule, DEFAULT_CHARGE_DAY, FROM_SPLIT_PLAN, type ScheduledInstallment } from '../domain/schedule';

export interface PurchaseInput {
  accountId: string;
  categoryId: string;
  name: string;
  purchaseDate: IsoDate;
  totalCents: number;
  installments: number;
}
export type InstallmentScope = 'one' | 'following';

/** Lo que necesita la hoja de una compra. */
export interface PurchaseDetail {
  id: string;
  accountId: string;
  categoryId: string;
  categoryName: string;
  name: string;
  purchaseDate: IsoDate;
  totalCents: number;
  installmentsTotal: number;
  /** Se ha cobrado al menos una parte. */
  charged: boolean;
  /** Tiene cuotas en meses cerrados, que se conservan al eliminarla. */
  hasClosed: boolean;
  /** Viene de un pago desglosado: no puede cambiar de cuenta. */
  debtIncluded: boolean;
  installments: { id: string; number: number; amountCents: number; editable: boolean }[];
}

/** Día de cobro de cada tarjeta del usuario. Una cuenta que no está no es una tarjeta. */
export async function cardChargeDays(db: Db, userId: string): Promise<Map<string, number>> {
  const cards = await db.select({ id: s.bankAccounts.id, chargeDay: s.bankAccounts.chargeDay }).from(s.bankAccounts)
    .where(and(eq(s.bankAccounts.userId, userId), eq(s.bankAccounts.type, 'credit_card')));
  return new Map(cards.map((c) => [c.id, c.chargeDay ?? DEFAULT_CHARGE_DAY]));
}

/** Crea en el mes las partidas de sus cuotas que falten. */
export async function materializeInstallments(db: Db, userId: string, ym: YearMonth, monthId: string): Promise<void> {
  const due = await db.select({
    cardInstallmentId: s.cardInstallments.id,
    installmentNumber: s.cardInstallments.number,
    amountCents: s.cardInstallments.amountCents,
    name: s.cardPurchases.name,
    categoryId: s.cardPurchases.categoryId,
    accountId: s.cardPurchases.accountId,
  })
    .from(s.cardInstallments).innerJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
    .where(and(
      eq(s.cardPurchases.userId, userId),
      eq(s.cardInstallments.assumedPaid, false),
      gte(s.cardInstallments.chargeOn, `${ym}-01`),
      lt(s.cardInstallments.chargeOn, `${addMonths(ym, 1)}-01`),
    ));
  if (due.length === 0) return;
  await db.insert(s.entries).values(due.map((i) => ({ ...i, monthId, kind: 'expense' as const })))
    .onConflictDoNothing({ target: s.entries.cardInstallmentId });
}

/** `stored` es la compra que se edita. */
async function scheduleFor(
  db: Db, userId: string, input: PurchaseInput, now: Date, stored?: { accountId: string; purchaseDate: IsoDate },
): Promise<ScheduledInstallment[]> {
  assertAmount(input.totalCents);
  await assertRefs(db, userId, 'expense', input.categoryId, input.accountId);
  const chargeDay = (await cardChargeDays(db, userId)).get(input.accountId);
  if (chargeDay === undefined) throw new RangeError('Elige una tarjeta.');
  // Un pago desglosado que aún no ha empezado lleva una fecha futura: vale mientras no se toque.
  const keepsDate = stored?.purchaseDate === input.purchaseDate && stored.accountId === input.accountId;
  if (!keepsDate && input.purchaseDate > todayIso(now)) throw new RangeError(FUTURE_DATE);
  return buildSchedule({ ...input, chargeDay });
}

const purchaseValues = (input: PurchaseInput) => ({
  accountId: input.accountId,
  categoryId: input.categoryId,
  name: input.name,
  purchaseDate: input.purchaseDate,
  installmentsTotal: input.installments,
});

/** Guarda las cuotas: en los meses abiertos crea su partida; las de meses cerrados o pasados se dan por pagadas. */
async function insertInstallments(
  db: Db, userId: string, purchaseId: string, schedule: ScheduledInstallment[], now: Date,
): Promise<void> {
  const monthOfCharge = (i: ScheduledInstallment) => i.chargeOn.slice(0, 7);
  const existing = await db.select().from(s.months)
    .where(and(eq(s.months.userId, userId), inArray(s.months.yearMonth, schedule.map(monthOfCharge))));
  const statusOf = new Map(existing.map((m) => [m.yearMonth, m.status]));

  const current = currentYearMonth(now);
  if (schedule.length === 1) {
    const ym = monthOfCharge(schedule[0]);
    const status = statusOf.get(ym);
    if (status === 'closed') {
      throw new ClosedMonthError(closedMonthText(formatMonthName(ym)));
    }
    if (status === undefined && ym < current) {
      throw new RangeError(missingMonthText(formatMonthName(ym)));
    }
  }
  const rows = schedule.map((i) => {
    const ym = monthOfCharge(i);
    const status = statusOf.get(ym);
    return { ...i, purchaseId, assumedPaid: status === 'closed' || (status === undefined && ym < current) };
  });
  if (rows.every((i) => i.assumedPaid)) throw new RangeError(ALL_CHARGED);
  await db.insert(s.cardInstallments).values(rows);
  for (const month of existing) {
    if (month.status === 'open') await materializeInstallments(db, userId, month.yearMonth, month.id);
  }
}

/** Si un intento anterior con este id sí se guardó. Con el usuario bloqueado: así no hay otro a la vez. */
async function purchaseAlreadySaved(db: Db, userId: string, id: string, input: PurchaseInput): Promise<boolean> {
  const [stored] = await db.select().from(s.cardPurchases).where(and(eq(s.cardPurchases.id, id), eq(s.cardPurchases.userId, userId)));
  if (stored) {
    const sent = purchaseValues(input);
    const { installments } = await findPurchase(db, userId, id);
    const same = (Object.keys(sent) as (keyof typeof sent)[]).every((key) => stored[key] === sent[key]);
    if (same && totalOf(installments) === input.totalCents) return true;
    throw new RangeError(ALREADY_SAVED);
  }
  // Se guardó como gasto puntual y se reintenta con la tarjeta.
  const [entry] = await db.select({ id: s.entries.id }).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.entries.id, id), eq(s.months.userId, userId)));
  if (entry) throw new RangeError(ALREADY_SAVED);
  return false;
}

/** El `id` lo pone el cliente: repetirla con el mismo y los mismos datos no hace nada. */
export async function createPurchase(
  db: Db, userId: string, { id, ...input }: PurchaseInput & { id?: string }, now: Date = new Date(),
): Promise<string> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    if (id && await purchaseAlreadySaved(tx, userId, id, input)) return id;
    const schedule = await scheduleFor(tx, userId, input, now);
    const [purchase] = await tx.insert(s.cardPurchases).values({ id, userId, ...purchaseValues(input) })
      .onConflictDoNothing({ target: s.cardPurchases.id }).returning({ id: s.cardPurchases.id });
    if (!purchase) throw new RangeError(ID_REJECTED);
    await insertInstallments(tx, userId, purchase.id, schedule, now);
    return purchase.id;
  });
}

/** La compra con sus cuotas y el estado del mes en que se cobra cada una (`null` si ese mes no existe). */
export async function findPurchase(db: Db, userId: string, purchaseId: string) {
  const [purchase] = await db.select().from(s.cardPurchases)
    .where(and(eq(s.cardPurchases.id, purchaseId), eq(s.cardPurchases.userId, userId)));
  if (!purchase) throw new NotFoundError('Compra no encontrada');
  const installments = await db.select({
    id: s.cardInstallments.id,
    number: s.cardInstallments.number,
    chargeOn: s.cardInstallments.chargeOn,
    amountCents: s.cardInstallments.amountCents,
    assumedPaid: s.cardInstallments.assumedPaid,
    monthStatus: s.months.status,
  })
    .from(s.cardInstallments)
    .leftJoin(s.months, and(
      eq(s.months.userId, userId),
      eq(s.months.yearMonth, sql`to_char(${s.cardInstallments.chargeOn}, 'YYYY-MM')`),
    ))
    .where(eq(s.cardInstallments.purchaseId, purchaseId))
    .orderBy(asc(s.cardInstallments.number));
  return { purchase, installments };
}

type InstallmentRow = Awaited<ReturnType<typeof findPurchase>>['installments'][number];

export const isCharged = (i: InstallmentRow, now: Date) => i.assumedPaid || i.chargeOn <= todayIso(now);
const totalOf = (installments: InstallmentRow[]) => installments.reduce((acc, i) => acc + i.amountCents, 0);
const inClosedMonth = (i: InstallmentRow) => i.monthStatus === 'closed';
/** Ya no se puede cambiar su importe. */
const isSettled = (i: InstallmentRow) => i.assumedPaid || inClosedMonth(i);

export async function getPurchase(db: Db, userId: string, purchaseId: string, now: Date = new Date()): Promise<PurchaseDetail> {
  const { purchase, installments } = await findPurchase(db, userId, purchaseId);
  const [category] = await db.select({ name: s.categories.name }).from(s.categories).where(eq(s.categories.id, purchase.categoryId));
  return {
    id: purchase.id,
    accountId: purchase.accountId,
    categoryId: purchase.categoryId,
    categoryName: category.name,
    name: purchase.name,
    purchaseDate: purchase.purchaseDate,
    totalCents: totalOf(installments),
    installmentsTotal: purchase.installmentsTotal,
    charged: installments.some((i) => isCharged(i, now)),
    hasClosed: installments.some(inClosedMonth),
    debtIncluded: purchase.debtIncluded,
    installments: installments.map((i) => ({ id: i.id, number: i.number, amountCents: i.amountCents, editable: !isSettled(i) })),
  };
}

async function deleteInstallments(db: Db, installments: InstallmentRow[]) {
  if (installments.length === 0) return;
  const ids = installments.map((i) => i.id);
  await db.delete(s.entries).where(inArray(s.entries.cardInstallmentId, ids));
  await db.delete(s.cardInstallments).where(inArray(s.cardInstallments.id, ids));
}

export async function updatePurchase(
  db: Db, userId: string, purchaseId: string, input: PurchaseInput, now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { purchase, installments } = await findPurchase(tx, userId, purchaseId);
    const reschedules = input.accountId !== purchase.accountId
      || input.purchaseDate !== purchase.purchaseDate
      || input.installments !== purchase.installmentsTotal
      || input.totalCents !== totalOf(installments);

    if (reschedules) {
      if (installments.some((i) => isCharged(i, now))) {
        throw new RangeError('Ya se ha cobrado una parte: solo puedes cambiar el nombre, la categoría y el importe de las cuotas.');
      }
      if (purchase.debtIncluded && input.accountId !== purchase.accountId) throw new RangeError(FROM_SPLIT_PLAN);
      const schedule = await scheduleFor(tx, userId, input, now, purchase);
      await deleteInstallments(tx, installments);
      await tx.update(s.cardPurchases).set(purchaseValues(input)).where(eq(s.cardPurchases.id, purchaseId));
      await insertInstallments(tx, userId, purchaseId, schedule, now);
      return;
    }

    const { name, categoryId } = input;
    await assertRefs(tx, userId, 'expense', categoryId, input.accountId);
    await tx.update(s.cardPurchases).set({ name, categoryId }).where(eq(s.cardPurchases.id, purchaseId));
    const editable = installments.filter((i) => !isSettled(i)).map((i) => i.id);
    if (editable.length > 0) {
      await tx.update(s.entries).set({ name, categoryId }).where(inArray(s.entries.cardInstallmentId, editable));
    }
  });
}

export async function updateInstallmentAmount(
  db: Db, userId: string, installmentId: string, amountCents: number, scope: InstallmentScope,
): Promise<void> {
  assertAmount(amountCents);
  if (amountCents < 1) throw new RangeError('Importe no válido');
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [owner] = await tx.select({ purchaseId: s.cardPurchases.id })
      .from(s.cardInstallments).innerJoin(s.cardPurchases, eq(s.cardInstallments.purchaseId, s.cardPurchases.id))
      .where(and(eq(s.cardInstallments.id, installmentId), eq(s.cardPurchases.userId, userId)));
    if (!owner) throw new NotFoundError('Cuota no encontrada');
    const { installments } = await findPurchase(tx, userId, owner.purchaseId);
    const target = installments.find((i) => i.id === installmentId)!;
    if (isSettled(target)) throw new ClosedMonthError('El mes está cerrado');

    const ids = scope === 'one'
      ? [target.id]
      : installments.filter((i) => i.number >= target.number && !isSettled(i)).map((i) => i.id);
    await tx.update(s.cardInstallments).set({ amountCents }).where(inArray(s.cardInstallments.id, ids));
    await tx.update(s.entries).set({ amountCents }).where(inArray(s.entries.cardInstallmentId, ids));
  });
}

/** Quita la compra. Las cuotas de meses cerrados se conservan (`keptPaid`) y la compra queda cancelada. */
export async function deletePurchase(db: Db, userId: string, purchaseId: string): Promise<{ keptPaid: boolean }> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const { installments } = await findPurchase(tx, userId, purchaseId);
    await deleteInstallments(tx, installments.filter((i) => !inClosedMonth(i)));
    const keptPaid = installments.some(inClosedMonth);
    if (keptPaid) {
      await tx.update(s.cardPurchases).set({ cancelledAt: new Date() }).where(eq(s.cardPurchases.id, purchaseId));
    } else {
      await tx.delete(s.cardPurchases).where(eq(s.cardPurchases.id, purchaseId));
    }
    return { keptPaid };
  });
}
