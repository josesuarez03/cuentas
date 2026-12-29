import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import * as s from '../src/db/schema';
import type { Db } from '../src/db/types';
import { occursIn } from '../src/features/month/domain/generation';
import { notConfirmed } from '../src/features/month/server/entries';
import { ensureMonth, insertRecurringInOpenMonths, lockUser } from '../src/features/month/server/months';
import { formatEuros } from '../src/lib/money';
import { addMonths, CYCLE_START_DAY, formatMonthName, type YearMonth } from '../src/lib/year-month';

/** El primer mes que va del 28 al 27: solo mientras es el actual se sabe que lo anterior se guardó con la regla antigua. */
export const FIRST_NEW_MONTH: YearMonth = '2027-01';

export class WrongMonthError extends Error {}

function assertFirstNewMonth(current: YearMonth) {
  if (current === FIRST_NEW_MONTH) return;
  throw new WrongMonthError(
    `Este script solo vale mientras el mes actual es ${formatMonthName(FIRST_NEW_MONTH)}: después movería nóminas que ya están bien.`,
  );
}

export interface MoveOptions { apply: boolean; current: YearMonth }

export type Effect =
  | { kind: 'creates'; ym: YearMonth }
  | { kind: 'replaces' | 'removes' | 'adds'; ym: YearMonth; amountCents: number };

export interface PayrollMoves {
  item: string;
  /** Del mes más reciente al más antiguo. */
  moves: { from: YearMonth; to: YearMonth; amountCents: number }[];
  problem: string | null;
  /** Solo en los no mensuales: la plantilla también adelanta un mes. */
  shiftsTemplate?: true;
  /** Lo que cambia además de los movimientos; falta si no hay nada o si algún problema impide aplicar. */
  effects?: Effect[];
}

const CONFIRMED = 'ya tiene esta nómina confirmada.';

type Item = typeof s.recurringItems.$inferSelect;

/** La plantilla con la regla nueva. En las mensuales no cambia: tocan todos los meses. */
function shifted(item: Item): Item {
  if (item.frequency === 'monthly') return item;
  return {
    ...item,
    startMonth: addMonths(item.startMonth, 1),
    anchorMonth: item.anchorMonth === null ? null : (item.anchorMonth % 12) + 1,
  };
}

/** Ingresos de día 28 o posterior y sus partidas, bloqueados hasta el final de la transacción. */
async function loadPayrolls(tx: Db, userId: string) {
  const items = await tx.select().from(s.recurringItems)
    .where(and(
      eq(s.recurringItems.userId, userId),
      eq(s.recurringItems.kind, 'income'),
      gte(s.recurringItems.paydayDay, CYCLE_START_DAY),
    ))
    .orderBy(asc(s.recurringItems.createdAt), asc(s.recurringItems.name), asc(s.recurringItems.id))
    .for('update');
  if (items.length === 0) return [];
  const entries = await tx.select({
    id: s.entries.id,
    itemId: s.entries.recurringItemId,
    ym: s.months.yearMonth,
    amountCents: s.entries.amountCents,
    status: s.entries.status,
    installmentNumber: s.entries.installmentNumber,
  })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.months.userId, userId), inArray(s.entries.recurringItemId, items.map((i) => i.id))))
    .orderBy(desc(s.months.yearMonth))
    .for('update', { of: s.entries });
  return items.map((item) => ({ item, entries: entries.filter((e) => e.itemId === item.id) }));
}

type Payroll = Awaited<ReturnType<typeof loadPayrolls>>[number];

/** Lo anterior a `current` se guardó con la regla antigua; de `current` en adelante, con la nueva. */
function planOf({ item, entries }: Payroll, months: ReadonlySet<YearMonth>, current: YearMonth) {
  const old = entries.filter((e) => e.ym < current);
  const shiftsTemplate = item.frequency !== 'monthly';

  // Una no mensual confirmada desde `current` se generó con la plantilla sin adelantar: no se sabe qué cobro es.
  const taken = entries.find((e) => e.status === 'confirmed' && e.ym >= current
    && (shiftsTemplate || old.some((o) => addMonths(o.ym, 1) === e.ym)));
  const orphan = old.find((e) => addMonths(e.ym, 1) !== current && !months.has(addMonths(e.ym, 1)));
  let problem: string | null = null;
  if (taken) problem = `${formatMonthName(taken.ym)} ${CONFIRMED}`;
  else if (orphan) problem = `Falta ${formatMonthName(addMonths(orphan.ym, 1))}: no se puede mover la nómina de ${formatMonthName(orphan.ym)}.`;

  const result: PayrollMoves = {
    item: item.name,
    moves: old.map((e) => ({ from: e.ym, to: addMonths(e.ym, 1), amountCents: e.amountCents })),
    problem,
    ...(shiftsTemplate && { shiftsTemplate }),
  };
  return { item, old, later: entries.filter((e) => e.ym >= current), result };
}

/** Hace los cambios y anota en cada resultado lo que cambia además de los movimientos. */
async function applyPlans(tx: Db, userId: string, plans: ReturnType<typeof planOf>[], current: YearMonth, currentExists: boolean) {
  // Antes de crear `current`, para que se genere ya con las plantillas nuevas.
  for (const { item } of plans) {
    const { startMonth, anchorMonth } = shifted(item);
    await tx.update(s.recurringItems).set({ startMonth, anchorMonth })
      .where(and(eq(s.recurringItems.id, item.id), eq(s.recurringItems.userId, userId)));
  }
  const intoCurrent = (p: (typeof plans)[number]) => p.old.some((e) => addMonths(e.ym, 1) === current);
  const creator = currentExists ? undefined : plans.find(intoCurrent);
  if (creator) await ensureMonth(tx, userId, current);

  const rows = await tx.select({ id: s.months.id, ym: s.months.yearMonth }).from(s.months).where(eq(s.months.userId, userId));
  const monthIds = new Map(rows.map((m) => [m.ym, m.id]));
  const inOwnMonth = inArray(s.entries.monthId, rows.map((m) => m.id));

  for (const plan of plans) {
    const { item, old, later, result } = plan;
    const effects: Effect[] = plan === creator ? [{ kind: 'creates', ym: current }] : [];
    const replaced = intoCurrent(plan) ? later.find((e) => e.ym === current) : undefined;
    if (replaced) effects.push({ kind: 'replaces', ym: current, amountCents: replaced.amountCents });

    // Del más reciente al más antiguo: cada destino ha quedado libre en el paso anterior.
    for (const entry of old) {
      const to = addMonths(entry.ym, 1);
      const monthId = monthIds.get(to)!;
      if (to === current) {
        await tx.delete(s.entries).where(and(eq(s.entries.monthId, monthId), eq(s.entries.recurringItemId, item.id), notConfirmed));
      }
      await tx.update(s.entries).set({ monthId }).where(and(eq(s.entries.id, entry.id), inOwnMonth));
    }
    if (item.frequency !== 'monthly') {
      effects.push(...await rebuildLater(tx, userId, item, later.filter((e) => e !== replaced), [...old, ...later], current));
    }
    if (effects.length > 0) result.effects = effects;
  }
}

/** Desde `current`, deja las pendientes de una no mensual como tocan con la plantilla ya adelantada. */
async function rebuildLater(
  tx: Db, userId: string, item: Item, later: Payroll['entries'], known: Payroll['entries'], current: YearMonth,
): Promise<Effect[]> {
  const stale = later.filter((e) => {
    const { occurs, installmentNumber } = occursIn({ ...shifted(item), active: true }, e.ym);
    return !occurs || installmentNumber !== e.installmentNumber;
  });
  if (stale.length > 0) {
    const ownMonths = tx.select({ id: s.months.id }).from(s.months).where(eq(s.months.userId, userId));
    await tx.delete(s.entries)
      .where(and(inArray(s.entries.id, stale.map((e) => e.id)), inArray(s.entries.monthId, ownMonths), notConfirmed));
  }
  await insertRecurringInOpenMonths(tx, userId, item.id, current);
  const now = await tx.select({ id: s.entries.id, ym: s.months.yearMonth, amountCents: s.entries.amountCents })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(and(eq(s.months.userId, userId), eq(s.entries.recurringItemId, item.id), gte(s.months.yearMonth, current)))
    .orderBy(asc(s.months.yearMonth));
  const added = now.filter((e) => !known.some((k) => k.id === e.id));
  return [
    ...stale.map((e) => ({ kind: 'removes' as const, ym: e.ym, amountCents: e.amountCents })),
    ...added.map((e) => ({ kind: 'adds' as const, ym: e.ym, amountCents: e.amountCents })),
  ];
}

/** Deshace la transacción de la prueba con el resultado ya calculado. */
class PreviewRollback extends Error {
  constructor(readonly results: PayrollMoves[]) { super('Prueba'); }
}

/**
 * Pasa al mes que abren los cobros de día 28 o posterior guardados por meses naturales (spec 4.2).
 * Es todo o nada por usuario, y `payrollMovedAt` impide que se repita.
 * Sin `apply` hace lo mismo y deshace la transacción: así enseña exactamente lo que luego pasará.
 */
export async function movePayroll(db: Db, userId: string, { apply, current }: MoveOptions): Promise<PayrollMoves[]> {
  assertFirstNewMonth(current);
  try {
    return await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const [settings] = await tx.select({ movedAt: s.userSettings.payrollMovedAt }).from(s.userSettings)
        .where(eq(s.userSettings.userId, userId));
      if (settings?.movedAt) return [];

      const months = await tx.select({ ym: s.months.yearMonth }).from(s.months).where(eq(s.months.userId, userId));
      const known = new Set(months.map((m) => m.ym));
      const plans = (await loadPayrolls(tx, userId)).map((p) => planOf(p, known, current));
      const results = plans.map((p) => p.result).filter((r) => r.moves.length > 0 || r.problem !== null || r.shiftsTemplate);
      if (results.some((r) => r.problem !== null)) return results;

      await applyPlans(tx, userId, plans, current, known.has(current));
      if (!apply) throw new PreviewRollback(results);
      const payrollMovedAt = new Date();
      await tx.insert(s.userSettings).values({ userId, payrollMovedAt })
        .onConflictDoUpdate({ target: s.userSettings.userId, set: { payrollMovedAt } });
      return results;
    });
  } catch (error) {
    if (error instanceof PreviewRollback) return error.results;
    throw error;
  }
}

function effectLine(effect: Effect): string {
  const month = formatMonthName(effect.ym);
  if (effect.kind === 'creates') return `Se crea ${month}.`;
  const amount = formatEuros(effect.amountCents, { sign: true });
  switch (effect.kind) {
    case 'replaces': return `Sustituye la pendiente de ${month}: ${amount}`;
    case 'removes': return `Se quita la pendiente de ${month}: ${amount}`;
    case 'adds': return `Se añade una pendiente en ${month}: ${amount}`;
  }
}

/** Recorre los usuarios y enseña meses e importes; a los usuarios los numera, sin email ni id. */
export async function runMovePayroll(db: Db, opts: MoveOptions, print: (line: string) => void): Promise<void> {
  assertFirstNewMonth(opts.current);
  print(opts.apply ? 'Aplicando los cambios.' : 'Modo de prueba: no se cambia nada. Para aplicarlo: pnpm move-payroll --apply');
  const users = await db.select({ id: s.user.id }).from(s.user).orderBy(asc(s.user.createdAt), asc(s.user.id));
  for (const [i, { id }] of users.entries()) {
    print(`Usuario ${i + 1}`);
    const results = await movePayroll(db, id, opts);
    for (const { item, moves, problem, shiftsTemplate, effects = [] } of results) {
      print(`  ${item}`);
      for (const m of moves) {
        print(`    ${formatMonthName(m.from)} → ${formatMonthName(m.to)}: ${formatEuros(m.amountCents, { sign: true })}`);
      }
      for (const effect of effects) print(`    ${effectLine(effect)}`);
      if (shiftsTemplate) print('    No es mensual: su plantilla también pasa al mes siguiente.');
      if (problem) print(`    Problema: ${problem}`);
      if (problem?.endsWith(CONFIRMED)) {
        print('    Para arreglarlo: elimina en la app la que sobre y vuelve a ejecutarlo. Si su mes está cerrado, reábrelo antes.');
      }
    }
    if (results.length === 0) print('  Nada que mover.');
    else if (results.some((r) => r.problem !== null)) print('  Con algún problema no se cambia nada de este usuario.');
    else if (opts.apply) print('  Hecho.');
  }
}

/** El mensaje de Drizzle lleva la consulta y sus datos, y el de conexión puede llevar el servidor: solo el código. */
export function failureMessage(error: unknown): string {
  if (error instanceof WrongMonthError) return error.message;
  const { code, cause } = (error ?? {}) as { code?: string; cause?: { code?: string } };
  return `No se ha podido terminar (error ${cause?.code ?? code ?? 'desconocido'}). Vuelve a ejecutarlo sin --apply para ver qué queda por mover.`;
}
