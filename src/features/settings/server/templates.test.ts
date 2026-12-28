import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { updateEntry } from '@/features/month/server/edit-entries';
import { confirmIncome, NotFoundError } from '@/features/month/server/entries';
import { ensureMonth, findMonth, getMonthView, insertRecurringInOpenMonths } from '@/features/month/server/months';
import { getSettings } from './settings';
import type { RecurringInput } from '../domain/recurring-schema';
import {
  createFund, createPocket, createRecurring, setRecurringActive, updateFund, updatePocket, updateRecurring,
} from './templates';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

const input = (over: Partial<RecurringInput> = {}): RecurringInput => ({
  name: 'Alquiler', kind: 'expense', categoryId: f.categories.piso, accountId: f.accounts.principal,
  amountCents: 10000, frequency: 'monthly', startMonth: '2026-10', anchorMonth: null, installmentsTotal: null, paydayDay: null, paydayRule: 'before',
  ...over,
});

const entriesOf = async (ym: string) => (await getMonthView(db, f.userId, ym))!.categories.flatMap((c) => c.entries);

describe('recurrentes', () => {
  it('crea una partida que aparece al generar el mes siguiente; guarda solo los campos de su frecuencia', async () => {
    const id = await createRecurring(db, f.userId, { ...input(), name: 'Luz', amountCents: 4500, anchorMonth: 5, paydayDay: 3 });
    const [row] = await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, id));
    expect(row).toMatchObject({ anchorMonth: null, installmentsTotal: null, paydayDay: null });
    await ensureMonth(db, f.userId, '2026-10');
    expect((await entriesOf('2026-10')).some((e) => e.name === 'Luz')).toBe(true);
  });
  it('editar el importe cambia también el mes abierto (y así lo hereda el siguiente)', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    await updateRecurring(db, f.userId, f.items.nomina, { ...input(), name: 'Nómina', kind: 'income', categoryId: f.categories.ingresos, amountCents: 179000, paydayDay: 27 }, '2026-10');
    const oct = (await entriesOf('2026-10')).find((e) => e.name === 'Nómina')!;
    expect(oct.amountCents).toBe(179000);
    await ensureMonth(db, f.userId, '2026-11');
    const nov = (await entriesOf('2026-11')).find((e) => e.name === 'Nómina')!;
    expect(nov.amountCents).toBe(179000);
  });
  it('guarda la regla de cobro en ingresos y la ignora en gastos', async () => {
    await updateRecurring(db, f.userId, f.items.nomina, { ...input(), name: 'Nómina', kind: 'income', categoryId: f.categories.ingresos, amountCents: 187000, paydayDay: 27, paydayRule: 'after' }, '2026-10');
    const [nomina] = await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, f.items.nomina));
    expect(nomina.paydayRule).toBe('after');
    const id = await createRecurring(db, f.userId, { ...input(), name: 'Luz', paydayRule: 'after' });
    const [luz] = await db.select().from(s.recurringItems).where(eq(s.recurringItems.id, id));
    expect(luz.paydayRule).toBe('before');
    expect((await getSettings(db, f.userId, '2026-10')).recurring.find((r) => r.id === f.items.nomina)!.paydayRule).toBe('after');
  });
  it('desactivar deja fuera la partida de los meses nuevos', async () => {
    await setRecurringActive(db, f.userId, f.items.nomina, false);
    await ensureMonth(db, f.userId, '2026-10');
    expect((await entriesOf('2026-10')).some((e) => e.name === 'Nómina')).toBe(false);
  });
  it('rechaza categoría de otro tipo, cuenta ajena y partidas ajenas', async () => {
    await expect(createRecurring(db, f.userId, { ...input(), categoryId: f.categories.ingresos })).rejects.toThrow('La categoría debe ser de gasto.');
    const other = await createFixture(db, 'u2');
    await expect(createRecurring(db, f.userId, { ...input(), accountId: other.accounts.principal })).rejects.toThrow(NotFoundError);
    await expect(setRecurringActive(db, f.userId, other.items.nomina, false)).rejects.toThrow(NotFoundError);
  });
});

describe('bolsas y huchas', () => {
  it('crear una bolsa la añade al mes abierto', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    await createPocket(db, f.userId, { name: 'Viajes', accountId: f.accounts.principal, monthlyLimitCents: 20000 }, '2026-10');
    expect((await getMonthView(db, f.userId, '2026-10'))!.pockets.map((p) => p.name)).toEqual(['Ocio', 'Viajes']);
  });
  it('editar el límite cambia el del mes abierto y la plantilla', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    await updatePocket(db, f.userId, f.pocketId, { name: 'Ocio', accountId: f.accounts.principal, monthlyLimitCents: 18000 }, '2026-10');
    expect((await getMonthView(db, f.userId, '2026-10'))!.pockets[0].limitCents).toBe(18000);
    await ensureMonth(db, f.userId, '2026-11');
    expect((await getMonthView(db, f.userId, '2026-11'))!.pockets[0].limitCents).toBe(18000);
  });
  it('crea y edita huchas; la aportación vale para los meses nuevos', async () => {
    const id = await createFund(db, f.userId, { name: 'Coche', accountId: f.accounts.ahorro, monthlyAllocationCents: 3000 });
    await updateFund(db, f.userId, id, { name: 'Coche', accountId: f.accounts.ahorro, monthlyAllocationCents: 4000 });
    await ensureMonth(db, f.userId, '2026-10');
    expect((await getMonthView(db, f.userId, '2026-10'))!.funds.find((x) => x.name === 'Coche')!.allocatedCents).toBe(4000);
  });
  it('no toca bolsas ni huchas ajenas', async () => {
    const other = await createFixture(db, 'u2');
    await expect(updatePocket(db, f.userId, other.pocketId, { name: 'X', accountId: f.accounts.principal, monthlyLimitCents: 1 })).rejects.toThrow(NotFoundError);
    await expect(updateFund(db, f.userId, other.fundId, { name: 'X', accountId: f.accounts.principal, monthlyAllocationCents: 1 })).rejects.toThrow(NotFoundError);
  });
});

const open = async (...yms: string[]) => { for (const ym of yms) await ensureMonth(db, f.userId, ym); };
const named = async (ym: string, name: string) => (await entriesOf(ym)).filter((e) => e.name === name);
const reopenedDecember = async () => {
  await open('2026-12');
  await db.update(s.months).set({ reopenedAt: new Date() })
    .where(and(eq(s.months.userId, f.userId), eq(s.months.yearMonth, '2026-12')));
};

describe('recurrentes en los meses abiertos', () => {
  const netflix = (over: Partial<RecurringInput> = {}) => input({ name: 'Netflix', amountCents: 1299, startMonth: '2027-01', ...over });

  it('una nueva entra en el mes actual y en el preparado', async () => {
    await open('2027-01', '2027-02');
    await createRecurring(db, f.userId, netflix(), '2027-01');
    for (const ym of ['2027-01', '2027-02']) {
      expect((await named(ym, 'Netflix')).map((e) => e.amountCents)).toEqual([1299]);
    }
  });
  it('solo entra donde toca', async () => {
    await open('2027-01', '2027-02');
    await createRecurring(db, f.userId, netflix({ name: 'Anual', frequency: 'annual', anchorMonth: 3 }), '2027-01');
    await createRecurring(db, f.userId, netflix({ startMonth: '2027-02' }), '2027-01');
    expect(await named('2027-01', 'Anual')).toHaveLength(0);
    expect(await named('2027-02', 'Anual')).toHaveLength(0);
    expect(await named('2027-01', 'Netflix')).toHaveLength(0);
    expect(await named('2027-02', 'Netflix')).toHaveLength(1);
  });
  it('un diciembre reabierto y los meses cerrados no la reciben', async () => {
    await reopenedDecember();
    await open('2027-01', '2027-02');
    await db.update(s.months).set({ status: 'closed' })
      .where(and(eq(s.months.userId, f.userId), eq(s.months.yearMonth, '2027-02')));
    await createRecurring(db, f.userId, netflix({ startMonth: '2026-10' }), '2027-01');
    expect(await named('2026-12', 'Netflix')).toHaveLength(0);
    expect(await named('2027-01', 'Netflix')).toHaveLength(1);
    expect(await named('2027-02', 'Netflix')).toHaveLength(0);
  });
  it('desactivar conserva la partida del mes; reactivar no la duplica y repone la eliminada', async () => {
    await open('2027-01');
    const id = await createRecurring(db, f.userId, netflix(), '2027-01');
    await setRecurringActive(db, f.userId, id, false, '2027-01');
    expect(await named('2027-01', 'Netflix')).toHaveLength(1);
    await setRecurringActive(db, f.userId, id, true, '2027-01');
    expect(await named('2027-01', 'Netflix')).toHaveLength(1);
    await db.delete(s.entries).where(eq(s.entries.recurringItemId, id));
    await setRecurringActive(db, f.userId, id, true, '2027-01');
    expect(await named('2027-01', 'Netflix')).toHaveLength(1);
  });
  it('desactivar la quita del preparado si no está confirmada; reactivar la devuelve', async () => {
    await reopenedDecember();
    await open('2027-02', '2027-03');
    await setRecurringActive(db, f.userId, f.items.nomina, false, '2027-02');
    expect(await named('2026-12', 'Nómina')).toHaveLength(1);
    expect(await named('2027-02', 'Nómina')).toHaveLength(1);
    expect(await named('2027-03', 'Nómina')).toHaveLength(0);
    await setRecurringActive(db, f.userId, f.items.nomina, true, '2027-02');
    expect(await named('2027-03', 'Nómina')).toHaveLength(1);
  });
  it('desactivar quita del preparado los gastos y conserva un ingreso ya confirmado', async () => {
    await open('2027-02', '2027-03');
    const gym = await createRecurring(db, f.userId, netflix({ name: 'Gym' }), '2027-02');
    await confirmIncome(db, f.userId, (await named('2027-03', 'Nómina'))[0].id);
    await setRecurringActive(db, f.userId, gym, false, '2027-02');
    await setRecurringActive(db, f.userId, f.items.nomina, false, '2027-02');
    expect(await named('2027-03', 'Gym')).toHaveLength(0);
    expect(await named('2027-02', 'Gym')).toHaveLength(1);
    expect(await named('2027-03', 'Nómina')).toHaveLength(1);
  });
  it('cambiar el importe llega al mes actual y al preparado, no a un diciembre reabierto', async () => {
    await reopenedDecember();
    await open('2027-02', '2027-03');
    await updateRecurring(db, f.userId, f.items.nomina, input({ name: 'Nómina', kind: 'income', categoryId: f.categories.ingresos, amountCents: 179000, paydayDay: 27 }), '2027-02');
    expect((await named('2027-02', 'Nómina'))[0].amountCents).toBe(179000);
    expect((await named('2027-03', 'Nómina'))[0].amountCents).toBe(179000);
    expect((await named('2026-12', 'Nómina'))[0].amountCents).toBe(187000);
  });
  describe('cambio de importe con el mes siguiente preparado', () => {
    const amounts = async (name: string) =>
      Promise.all(['2027-02', '2027-03'].map(async (ym) => (await named(ym, name))[0]?.amountCents));
    const gym = (over: Partial<RecurringInput> = {}) => netflix({ name: 'Gym', amountCents: 3000, startMonth: '2027-02', ...over });
    const nomina = (amountCents: number) =>
      input({ name: 'Nómina', kind: 'income', categoryId: f.categories.ingresos, amountCents, paydayDay: 27 });
    const editIn = async (ym: string, name: string, amountCents: number) => {
      const [entry] = await named(ym, name);
      await updateEntry(db, f.userId, entry.id, { ...entry, amountCents });
    };

    it('llega al preparado si allí no se ha tocado', async () => {
      await open('2027-02', '2027-03');
      const id = await createRecurring(db, f.userId, gym(), '2027-02');
      await updateRecurring(db, f.userId, id, gym({ amountCents: 3500 }), '2027-02');
      expect(await amounts('Gym')).toEqual([3500, 3500]);
    });
    it('respeta el importe editado en el preparado', async () => {
      await open('2027-02', '2027-03');
      const id = await createRecurring(db, f.userId, gym(), '2027-02');
      await editIn('2027-03', 'Gym', 3200);
      await updateRecurring(db, f.userId, id, gym({ amountCents: 3500 }), '2027-02');
      expect(await amounts('Gym')).toEqual([3500, 3200]);
    });
    it('compara con el importe que tenía el mes actual, no con la plantilla', async () => {
      await open('2027-02', '2027-03');
      const id = await createRecurring(db, f.userId, gym(), '2027-02');
      await editIn('2027-02', 'Gym', 3100);
      await editIn('2027-03', 'Gym', 3100);
      await updateRecurring(db, f.userId, id, gym({ amountCents: 3500 }), '2027-02');
      expect(await amounts('Gym')).toEqual([3500, 3500]);
    });
    it('no cambia una nómina ya confirmada en el preparado', async () => {
      await open('2027-02', '2027-03');
      await confirmIncome(db, f.userId, (await named('2027-03', 'Nómina'))[0].id, 179000);
      await updateRecurring(db, f.userId, f.items.nomina, nomina(190000), '2027-02');
      expect(await amounts('Nómina')).toEqual([190000, 179000]);
      expect((await named('2027-03', 'Nómina'))[0].status).toBe('confirmed');
    });
    it('no cambia un ingreso confirmado aunque conserve el importe, tampoco en el mes actual', async () => {
      await open('2027-02', '2027-03');
      for (const ym of ['2027-02', '2027-03']) await confirmIncome(db, f.userId, (await named(ym, 'Nómina'))[0].id);
      await updateRecurring(db, f.userId, f.items.nomina, nomina(190000), '2027-02');
      expect(await amounts('Nómina')).toEqual([187000, 187000]);
    });
    it('una segunda corrección llega al preparado aunque la nómina actual esté confirmada', async () => {
      await open('2027-02', '2027-03');
      await confirmIncome(db, f.userId, (await named('2027-02', 'Nómina'))[0].id);
      await updateRecurring(db, f.userId, f.items.nomina, nomina(19000), '2027-02');
      await updateRecurring(db, f.userId, f.items.nomina, nomina(190000), '2027-02');
      expect(await amounts('Nómina')).toEqual([187000, 190000]);
    });
    it('sin partida en el mes actual compara con la plantilla anterior', async () => {
      await open('2027-02', '2027-03');
      const bimonthly = gym({ frequency: 'bimonthly', startMonth: '2027-03' });
      const id = await createRecurring(db, f.userId, bimonthly, '2027-02');
      await updateRecurring(db, f.userId, id, { ...bimonthly, amountCents: 3500 }, '2027-02');
      expect(await amounts('Gym')).toEqual([undefined, 3500]);
    });
  });
  it('insertar dos veces deja una sola partida y no toca partidas ajenas', async () => {
    await open('2027-01');
    const [row] = await db.insert(s.recurringItems).values({
      userId: f.userId, name: 'Netflix', kind: 'expense', categoryId: f.categories.piso, accountId: f.accounts.principal,
      amountCents: 1299, frequency: 'monthly', startMonth: '2027-01',
    }).returning();
    await insertRecurringInOpenMonths(db, f.userId, row.id, '2027-01');
    await insertRecurringInOpenMonths(db, f.userId, row.id, '2027-01');
    expect(await named('2027-01', 'Netflix')).toHaveLength(1);
    await createFixture(db, 'u2');
    await ensureMonth(db, 'u2', '2027-01');
    await insertRecurringInOpenMonths(db, 'u2', row.id, '2027-01');
    expect(await db.select().from(s.entries).where(eq(s.entries.recurringItemId, row.id))).toHaveLength(1);
  });
});

describe('bolsas y huchas en los meses abiertos', () => {
  const pocketsOf = async (ym: string) =>
    (await getMonthView(db, f.userId, ym))!.pockets.map((p) => [p.name, p.limitCents]);
  const allocationsOf = async (ym: string, fundId: string) => {
    const month = (await findMonth(db, f.userId, ym))!;
    return db.select({ amountCents: s.fundMovements.amountCents, note: s.fundMovements.note }).from(s.fundMovements)
      .where(and(eq(s.fundMovements.monthId, month.id), eq(s.fundMovements.fundId, fundId)));
  };

  it('crear una bolsa y cambiar su límite vale en el actual y en el preparado, no en un diciembre reabierto', async () => {
    await reopenedDecember();
    await open('2027-02', '2027-03');
    const id = await createPocket(db, f.userId, { name: 'Viajes', accountId: f.accounts.principal, monthlyLimitCents: 20000 }, '2027-02');
    for (const ym of ['2027-02', '2027-03']) expect(await pocketsOf(ym)).toEqual([['Ocio', 15000], ['Viajes', 20000]]);
    await updatePocket(db, f.userId, id, { name: 'Viajes', accountId: f.accounts.principal, monthlyLimitCents: 25000 }, '2027-02');
    for (const ym of ['2027-02', '2027-03']) expect(await pocketsOf(ym)).toEqual([['Ocio', 15000], ['Viajes', 25000]]);
    expect(await pocketsOf('2026-12')).toEqual([['Ocio', 15000]]);
  });
  it('una hucha nueva aporta una sola vez al mes preparado y nada al actual', async () => {
    await reopenedDecember();
    await open('2027-02', '2027-03');
    const id = await createFund(db, f.userId, { name: 'Coche', accountId: f.accounts.ahorro, monthlyAllocationCents: 3000 }, '2027-02');
    expect(await allocationsOf('2027-03', id)).toEqual([{ amountCents: 3000, note: 'Asignación mensual' }]);
    expect(await allocationsOf('2027-02', id)).toEqual([]);
    expect(await allocationsOf('2026-12', id)).toEqual([]);
  });
  it('cambiar la aportación la sustituye en el preparado, y a 0 la quita', async () => {
    await reopenedDecember();
    await open('2027-02', '2027-03');
    const change = (monthlyAllocationCents: number) => updateFund(
      db, f.userId, f.fundId, { name: 'Regalos', accountId: f.accounts.ahorro, monthlyAllocationCents }, '2027-02');
    await change(7000);
    expect(await allocationsOf('2027-03', f.fundId)).toEqual([{ amountCents: 7000, note: 'Asignación mensual' }]);
    expect((await allocationsOf('2027-02', f.fundId)).map((m) => m.amountCents)).toEqual([5000]);
    expect((await allocationsOf('2026-12', f.fundId)).map((m) => m.amountCents)).toEqual([5000]);
    await change(0);
    expect(await allocationsOf('2027-03', f.fundId)).toEqual([]);
    expect((await allocationsOf('2027-02', f.fundId)).map((m) => m.amountCents)).toEqual([5000]);
  });
});
