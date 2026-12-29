import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { ensureMonth, findMonth, insertRecurringInOpenMonths } from '@/features/month/server/months';
import { completeOnboarding } from '@/features/onboarding/server/onboarding';
import { getWealth } from '@/features/wealth/server/wealth';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { failureMessage, FIRST_NEW_MONTH, movePayroll, runMovePayroll } from './move-payroll-core';

const CURRENT = FIRST_NEW_MONTH;
const PAID_NOV = new Date('2026-11-27T09:00:00Z');
const PAID_DEC = new Date('2026-12-28T09:00:00Z');

let db: Db;
let f: Fixture;

type Item = typeof s.recurringItems.$inferInsert;

const setItem = (id: string, values: Partial<Item>) => db.update(s.recurringItems).set(values).where(eq(s.recurringItems.id, id));

async function addIncome(values: Partial<Item>): Promise<string> {
  const [row] = await db.insert(s.recurringItems).values({
    userId: f.userId, name: 'Paga', kind: 'income', categoryId: f.categories.ingresos, accountId: f.accounts.principal,
    amountCents: 50000, frequency: 'monthly', startMonth: '2026-10', paydayDay: 28, ...values,
  }).returning({ id: s.recurringItems.id });
  return row.id;
}

/** Las partidas de una recurrente, del mes más antiguo al más reciente. */
const entriesOf = (itemId: string) => db.select({
  ym: s.months.yearMonth, id: s.entries.id, status: s.entries.status, amountCents: s.entries.amountCents, confirmedAt: s.entries.confirmedAt,
}).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
  .where(eq(s.entries.recurringItemId, itemId)).orderBy(s.months.yearMonth);

const monthsOf = async (itemId: string) => (await entriesOf(itemId)).map((e) => e.ym);

async function confirm(itemId: string, ym: string, amountCents: number, confirmedAt: Date) {
  const month = await findMonth(db, f.userId, ym);
  await db.update(s.entries).set({ status: 'confirmed', confirmedAt, amountCents })
    .where(and(eq(s.entries.monthId, month!.id), eq(s.entries.recurringItemId, itemId)));
}

/** Todo lo que el script puede tocar, para comprobar que no ha cambiado nada. */
const dump = async () => ({
  months: await db.select().from(s.months).orderBy(s.months.id),
  entries: await db.select().from(s.entries).orderBy(s.entries.id),
  items: await db.select().from(s.recurringItems).orderBy(s.recurringItems.id),
  settings: await db.select().from(s.userSettings),
});

const itemOf = async (id: string) => (await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, id)))[0];
const movedAt = async (userId = f.userId) =>
  (await db.select().from(s.userSettings).where(eq(s.userSettings.userId, userId)))[0]?.payrollMovedAt ?? null;

const apply = () => movePayroll(db, f.userId, { apply: true, current: CURRENT });
const preview = () => movePayroll(db, f.userId, { apply: false, current: CURRENT });

const MOVES = [
  { from: '2026-12', to: '2027-01', amountCents: 190000 },
  { from: '2026-11', to: '2026-12', amountCents: 187000 },
];
const CREATES = { kind: 'creates', ym: '2027-01' };

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await setItem(f.items.nomina, { paydayDay: 28, startMonth: '2026-11' });
  await ensureMonth(db, f.userId, '2026-11');
  await ensureMonth(db, f.userId, '2026-12');
  await confirm(f.items.nomina, '2026-11', 187000, PAID_NOV);
  await confirm(f.items.nomina, '2026-12', 190000, PAID_DEC);
});

describe('fuera del mes del cambio', () => {
  const MESSAGE = 'Este script solo vale mientras el mes actual es Enero 2027: después movería nóminas que ya están bien.';

  it.each(['2027-02', '2026-12'])('con %s no hace nada, tampoco enseñar los cambios', async (current) => {
    const before = await dump();
    const lines: string[] = [];
    for (const applyChanges of [true, false]) {
      await expect(movePayroll(db, f.userId, { apply: applyChanges, current })).rejects.toThrow(MESSAGE);
      await expect(runMovePayroll(db, { apply: applyChanges, current }, (l) => lines.push(l))).rejects.toThrow(MESSAGE);
    }
    expect(lines).toEqual([]);
    expect(await dump()).toEqual(before);
  });

  it('el CLI enseña ese motivo; de los demás errores, solo el código', async () => {
    const wrongMonth = await movePayroll(db, f.userId, { apply: false, current: '2027-02' }).catch((e: unknown) => e);
    expect(failureMessage(wrongMonth)).toBe(MESSAGE);
    const query = Object.assign(new Error('Failed query: params: u1@example.com'), { cause: { code: '23505' } });
    expect(failureMessage(query)).toBe(
      'No se ha podido terminar (error 23505). Vuelve a ejecutarlo sin --apply para ver qué queda por mover.',
    );
  });
});

describe('movePayroll sin aplicar', () => {
  it('enseña los cambios, del más reciente al más antiguo, y no cambia nada', async () => {
    const before = await dump();
    expect(await preview()).toEqual([{ item: 'Nómina', moves: MOVES, problem: null, effects: [CREATES] }]);
    expect(await dump()).toEqual(before);
  });
});

describe('movePayroll al aplicar', () => {
  const expectMoved = async (ids: string[]) => {
    expect(await entriesOf(f.items.nomina)).toEqual([
      { ym: '2026-12', id: ids[0], status: 'confirmed', amountCents: 187000, confirmedAt: PAID_NOV },
      { ym: '2027-01', id: ids[1], status: 'confirmed', amountCents: 190000, confirmedAt: PAID_DEC },
    ]);
  };
  const ids = async () => (await entriesOf(f.items.nomina)).map((e) => e.id);

  it('crea enero con el resto de sus partidas y mueve las nóminas ya confirmadas', async () => {
    const before = await ids();
    expect(await apply()).toEqual([{ item: 'Nómina', moves: MOVES, problem: null, effects: [CREATES] }]);
    await expectMoved(before);
    expect(await monthsOf(f.items.portatil)).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(await movedAt()).toBeInstanceOf(Date);
  });

  it('sustituye la nómina pendiente de enero', async () => {
    const before = await ids();
    await ensureMonth(db, f.userId, CURRENT);
    await apply();
    await expectMoved(before);
  });

  it('funciona con diciembre cerrado y lo deja cerrado', async () => {
    const before = await ids();
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.yearMonth, '2026-12'));
    await apply();
    await expectMoved(before);
    expect((await findMonth(db, f.userId, '2026-12'))!.status).toBe('closed');
  });

  it('una nómina sin confirmar se mueve sin confirmar', async () => {
    await db.update(s.entries).set({ status: 'pending', confirmedAt: null }).where(eq(s.entries.confirmedAt, PAID_DEC));
    await apply();
    expect((await entriesOf(f.items.nomina)).map((e) => [e.ym, e.status])).toEqual([['2026-12', 'confirmed'], ['2027-01', 'pending']]);
  });

  it('no toca el mes siguiente ya preparado', async () => {
    await ensureMonth(db, f.userId, CURRENT);
    await ensureMonth(db, f.userId, '2027-02');
    const february = (await entriesOf(f.items.nomina)).at(-1);
    await apply();
    expect((await entriesOf(f.items.nomina)).at(-1)).toEqual(february);
  });

  it('no cambia el patrimonio estimado', async () => {
    await ensureMonth(db, f.userId, CURRENT);
    await db.insert(s.balanceSnapshots).values({ accountId: f.accounts.principal, balanceCents: 100000, date: new Date('2026-11-01T10:00:00Z') });
    const now = new Date('2027-01-02T10:00:00Z');
    const before = await getWealth(db, f.userId, now);
    await apply();
    expect(await getWealth(db, f.userId, now)).toEqual(before);
  });

  it('la segunda vez no hace nada', async () => {
    await apply();
    const before = await dump();
    expect(await apply()).toEqual([]);
    expect(await preview()).toEqual([]);
    expect(await dump()).toEqual(before);
  });

  it('dos ejecuciones a la vez mueven una sola vez', async () => {
    const before = await ids();
    const results = await Promise.all([apply(), apply()]);
    expect(results.map((r) => r.length).sort()).toEqual([0, 1]);
    await expectMoved(before);
  });

  it('si falla al final, no queda nada a medias', async () => {
    await db.execute(sql`alter table user_settings add constraint sin_marca check (payroll_moved_at is null)`);
    const before = await dump();
    await expect(apply()).rejects.toThrow();
    expect(await dump()).toEqual(before);
  });

  it('conserva los ajustes que ya hubiera', async () => {
    await db.insert(s.userSettings).values({ userId: f.userId, holidayRegion: 'ES-CT', emailNotifications: false });
    await apply();
    const [settings] = await db.select().from(s.userSettings);
    expect(settings).toMatchObject({ holidayRegion: 'ES-CT', emailNotifications: false });
    expect(settings.payrollMovedAt).toBeInstanceOf(Date);
  });

  it('sin nada que mover también queda marcado y no crea meses', async () => {
    await setItem(f.items.nomina, { paydayDay: 27 });
    expect(await apply()).toEqual([]);
    expect(await monthsOf(f.items.nomina)).toEqual(['2026-11', '2026-12']);
    expect(await findMonth(db, f.userId, CURRENT)).toBeNull();
    expect(await movedAt()).toBeInstanceOf(Date);
  });

  it('no toca los datos de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    await setItem(other.items.nomina, { paydayDay: 28 });
    await ensureMonth(db, 'u2', '2026-12');
    await apply();
    expect(await monthsOf(other.items.nomina)).toEqual(['2026-12']);
    expect(await movedAt('u2')).toBeNull();
  });
});

describe('usuario que se da de alta después', () => {
  it('ya queda marcado y sus nóminas no se mueven', async () => {
    await db.insert(s.user).values({ id: 'u2', name: 'Otra', email: 'u2@example.com' });
    await completeOnboarding(db, 'u2', {
      accounts: [{ name: 'Principal', bank: 'BBVA', type: 'checking', balanceCents: null }],
      salary: { amountCents: 150000, accountIndex: 0, paydayDay: 28 }, items: [],
    }, '2026-12');
    await ensureMonth(db, 'u2', '2026-12');
    const before = await dump();
    expect(await movePayroll(db, 'u2', { apply: true, current: CURRENT })).toEqual([]);
    expect(await dump()).toEqual(before);
  });
});

describe('movePayroll con problemas', () => {
  it('diciembre pendiente y enero confirmada: lo informa y no cambia nada', async () => {
    await ensureMonth(db, f.userId, CURRENT);
    await confirm(f.items.nomina, CURRENT, 190000, PAID_DEC);
    const december = (await findMonth(db, f.userId, '2026-12'))!.id;
    await db.update(s.entries).set({ status: 'pending', confirmedAt: null })
      .where(and(eq(s.entries.monthId, december), eq(s.entries.recurringItemId, f.items.nomina)));
    const before = await dump();
    const expected = [{ item: 'Nómina', moves: MOVES, problem: 'Enero 2027 ya tiene esta nómina confirmada.' }];
    expect(await preview()).toEqual(expected);
    expect(await apply()).toEqual(expected);
    expect(await dump()).toEqual(before);
  });

  it('enero ya confirmada: lo informa y no cambia nada, tampoco las demás nóminas', async () => {
    const paga = await addIncome({ startMonth: '2026-12' });
    await db.insert(s.entries).values({
      monthId: (await findMonth(db, f.userId, '2026-12'))!.id, recurringItemId: paga, kind: 'income', name: 'Paga',
      categoryId: f.categories.ingresos, accountId: f.accounts.principal, amountCents: 50000, status: 'pending',
    });
    await ensureMonth(db, f.userId, CURRENT);
    await confirm(f.items.nomina, CURRENT, 190000, PAID_DEC);
    const before = await dump();

    const expected = [
      { item: 'Nómina', moves: MOVES, problem: 'Enero 2027 ya tiene esta nómina confirmada.' },
      { item: 'Paga', moves: [{ from: '2026-12', to: '2027-01', amountCents: 50000 }], problem: null },
    ];
    expect(await preview()).toEqual(expected);
    expect(await apply()).toEqual(expected);
    expect(await dump()).toEqual(before);
  });

  it('falta un mes intermedio: lo informa y no cambia nada', async () => {
    await setItem(f.items.nomina, { startMonth: '2026-09' });
    await ensureMonth(db, f.userId, '2026-09');
    const before = await dump();
    const [result] = await apply();
    expect(result.problem).toBe('Falta Octubre 2026: no se puede mover la nómina de Septiembre 2026.');
    expect(await dump()).toEqual(before);
  });
});

describe('plantilla de los ingresos', () => {
  it('la anual de diciembre pasa a enero, también sin partidas', async () => {
    const extra = await addIncome({ name: 'Extra', frequency: 'annual', startMonth: '2026-10', anchorMonth: 12 });
    expect(await preview()).toContainEqual({
      item: 'Extra', moves: [], problem: null, shiftsTemplate: true, effects: [{ kind: 'adds', ym: '2027-01', amountCents: 50000 }],
    });
    expect(await itemOf(extra)).toMatchObject({ startMonth: '2026-10', anchorMonth: 12 });
    await apply();
    expect(await itemOf(extra)).toMatchObject({ startMonth: '2026-11', anchorMonth: 1 });
  });

  it('la bimestral adelanta su mes de inicio', async () => {
    const paga = await addIncome({ frequency: 'bimonthly', startMonth: '2026-12' });
    await apply();
    expect(await itemOf(paga)).toMatchObject({ startMonth: '2027-01', anchorMonth: null });
  });

  it('las mensuales y las de día 27 o menos no cambian', async () => {
    const annual = await addIncome({ frequency: 'annual', anchorMonth: 12, paydayDay: 27 });
    const before = [await itemOf(f.items.nomina), await itemOf(annual)];
    await apply();
    expect([await itemOf(f.items.nomina), await itemOf(annual)]).toEqual(before);
  });

  it('quita de enero la pendiente que ahora toca en febrero', async () => {
    const paga = await addIncome({ frequency: 'bimonthly', startMonth: '2027-01' });
    await ensureMonth(db, f.userId, CURRENT);
    expect(await monthsOf(paga)).toEqual(['2027-01']);
    await apply();
    expect(await monthsOf(paga)).toEqual([]);
    await ensureMonth(db, f.userId, '2027-02');
    expect(await monthsOf(paga)).toEqual(['2027-02']);
  });

  it('la añade a febrero si ya estaba preparado', async () => {
    const paga = await addIncome({ frequency: 'bimonthly', startMonth: '2027-01' });
    await ensureMonth(db, f.userId, CURRENT);
    await ensureMonth(db, f.userId, '2027-02');
    await apply();
    expect(await monthsOf(paga)).toEqual(['2027-02']);
  });

  it('a plazos: cada cobro conserva su número y el preparado se rehace', async () => {
    const paga = await addIncome({ frequency: 'installments', startMonth: '2026-11', installmentsTotal: 4 });
    await insertRecurringInOpenMonths(db, f.userId, paga, '2026-11');
    await ensureMonth(db, f.userId, CURRENT);
    await ensureMonth(db, f.userId, '2027-02');
    await apply();
    const rows = await db.select({ ym: s.months.yearMonth, number: s.entries.installmentNumber })
      .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
      .where(eq(s.entries.recurringItemId, paga)).orderBy(s.months.yearMonth);
    expect(rows).toEqual([{ ym: '2026-12', number: 1 }, { ym: '2027-01', number: 2 }, { ym: '2027-02', number: 3 }]);
  });

  it('una no mensual ya confirmada en enero es un problema', async () => {
    const paga = await addIncome({ frequency: 'bimonthly', startMonth: '2027-01' });
    await ensureMonth(db, f.userId, CURRENT);
    await confirm(paga, CURRENT, 50000, PAID_DEC);
    const before = await dump();
    expect((await apply()).find((r) => r.item === 'Paga')?.problem).toBe('Enero 2027 ya tiene esta nómina confirmada.');
    expect(await dump()).toEqual(before);
  });
});

describe('runMovePayroll', () => {
  const run = async (applyChanges: boolean) => {
    const lines: string[] = [];
    await runMovePayroll(db, { apply: applyChanges, current: CURRENT }, (line) => lines.push(line));
    return lines;
  };

  beforeEach(async () => {
    await db.update(s.user).set({ createdAt: new Date('2026-10-01T10:00:00Z') }).where(eq(s.user.id, f.userId));
    await db.insert(s.user).values({ id: 'u2', name: 'Otra', email: 'u2@example.com', createdAt: new Date('2026-10-02T10:00:00Z') });
    await addIncome({ name: 'Extra', frequency: 'annual', anchorMonth: 6 });
  });

  it('por defecto solo enseña los cambios', async () => {
    const before = await dump();
    expect(await run(false)).toEqual([
      'Modo de prueba: no se cambia nada. Para aplicarlo: pnpm move-payroll --apply',
      'Usuario 1',
      '  Nómina',
      '    Diciembre 2026 → Enero 2027: +1.900,00 €',
      '    Noviembre 2026 → Diciembre 2026: +1.870,00 €',
      '    Se crea Enero 2027.',
      '  Extra',
      '    No es mensual: su plantilla también pasa al mes siguiente.',
      'Usuario 2',
      '  Nada que mover.',
    ].map((l) => l.replace(' €', '\u00A0€')));
    expect(await dump()).toEqual(before);
  });

  it('enseña lo mismo que luego hace: sustituidas, quitadas y añadidas', async () => {
    const paga = await addIncome({ name: 'Paga', frequency: 'bimonthly', startMonth: '2027-01' });
    await ensureMonth(db, f.userId, CURRENT);
    await ensureMonth(db, f.userId, '2027-02');
    const january = (await findMonth(db, f.userId, CURRENT))!.id;
    await db.update(s.entries).set({ amountCents: 200000 })
      .where(and(eq(s.entries.monthId, january), eq(s.entries.recurringItemId, f.items.nomina)));
    const details = (lines: string[]) => lines.filter((l) => l.startsWith('    ')).map((l) => l.replace('\u00A0', ' '));

    const before = await dump();
    const previewed = details(await run(false));
    expect(await dump()).toEqual(before);
    expect(previewed).toEqual([
      '    Diciembre 2026 → Enero 2027: +1.900,00 €',
      '    Noviembre 2026 → Diciembre 2026: +1.870,00 €',
      '    Sustituye la pendiente de Enero 2027: +2.000,00 €',
      '    No es mensual: su plantilla también pasa al mes siguiente.',
      '    Se quita la pendiente de Enero 2027: +500,00 €',
      '    Se añade una pendiente en Febrero 2027: +500,00 €',
      '    No es mensual: su plantilla también pasa al mes siguiente.',
    ]);
    expect(details(await run(true))).toEqual(previewed);
    expect(await monthsOf(paga)).toEqual(['2027-02']);
  });

  it('con apply cambia a todos los usuarios y lo dice', async () => {
    const lines = await run(true);
    expect(lines[0]).toBe('Aplicando los cambios.');
    expect(lines).toContain('  Hecho.');
    expect(await monthsOf(f.items.nomina)).toEqual(['2026-12', '2027-01']);
    expect(await movedAt('u2')).toBeInstanceOf(Date);
    expect(await run(true)).toEqual(['Aplicando los cambios.', 'Usuario 1', '  Nada que mover.', 'Usuario 2', '  Nada que mover.']);
  });

  it('un usuario con problemas se queda como estaba', async () => {
    await ensureMonth(db, f.userId, CURRENT);
    await confirm(f.items.nomina, CURRENT, 190000, PAID_DEC);
    const lines = await run(true);
    const problem = lines.indexOf('    Problema: Enero 2027 ya tiene esta nómina confirmada.');
    expect(problem).toBeGreaterThan(0);
    expect(lines[problem + 1])
      .toBe('    Para arreglarlo: elimina en la app la que sobre y vuelve a ejecutarlo. Si su mes está cerrado, reábrelo antes.');
    expect(lines).toContain('  Con algún problema no se cambia nada de este usuario.');
    expect(lines).not.toContain('  Hecho.');
    expect(await movedAt()).toBeNull();
  });
});
