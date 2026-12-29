import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { ALREADY_SAVED } from '@/features/month/save-error';
import { createPurchase } from '@/features/cards/server/purchases';
import { getCatalog } from '@/features/catalog/server/catalog';
import { updateEntry } from './edit-entries';
import {
  addOneOffEntry, ClosedMonthError, confirmIncome, ID_REJECTED, NotFoundError, setSavingsSplit, type NewOneOffEntry,
} from './entries';
import { ensureMonth, getMonthView } from './months';

let db: Db;
let f: Fixture;
let monthId: string;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  monthId = await ensureMonth(db, f.userId, '2026-10');
});

const gasEntry = async () => {
  const rows = await db.select().from(s.entries).where(eq(s.entries.monthId, monthId));
  return rows.find((r) => r.name === 'Gas')!;
};

const nominaEntry = async () => {
  const rows = await db.select().from(s.entries).where(eq(s.entries.monthId, monthId));
  return rows.find((r) => r.name === 'Nómina')!;
};

describe('confirmIncome', () => {
  it('confirma con el neto real y el mes siguiente lo hereda (5.1)', async () => {
    const monthId = await ensureMonth(db, f.userId, '2026-10');
    const [nomina] = await db.select().from(s.entries).where(and(eq(s.entries.monthId, monthId), eq(s.entries.recurringItemId, f.items.nomina)));
    await confirmIncome(db, f.userId, nomina.id, 179000);
    const [after] = await db.select().from(s.entries).where(eq(s.entries.id, nomina.id));
    expect(after).toMatchObject({ status: 'confirmed', amountCents: 179000 });
    expect(after.confirmedAt).toBeInstanceOf(Date);
    const nov = await ensureMonth(db, f.userId, '2026-11');
    const [next] = await db.select().from(s.entries).where(and(eq(s.entries.monthId, nov), eq(s.entries.recurringItemId, f.items.nomina)));
    expect(next).toMatchObject({ status: 'pending', amountCents: 179000 });
  });

  it('ya confirmada: no cambia el importe; importe no válido: error', async () => {
    const monthId = await ensureMonth(db, f.userId, '2026-10');
    const [nomina] = await db.select().from(s.entries).where(and(eq(s.entries.monthId, monthId), eq(s.entries.recurringItemId, f.items.nomina)));
    await expect(confirmIncome(db, f.userId, nomina.id, -1)).rejects.toBeInstanceOf(RangeError);
    await confirmIncome(db, f.userId, nomina.id);
    await confirmIncome(db, f.userId, nomina.id, 100);
    expect((await db.select().from(s.entries).where(eq(s.entries.id, nomina.id)))[0].amountCents).toBe(187000);
  });

  it('guarda cuándo se confirmó', async () => {
    const before = Date.now();
    await confirmIncome(db, f.userId, (await nominaEntry()).id);
    const at = (await nominaEntry()).confirmedAt;
    expect(at).toBeInstanceOf(Date);
    expect(at!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('pasa el ingreso a confirmado', async () => {
    await confirmIncome(db, f.userId, (await nominaEntry()).id);
    expect((await nominaEntry()).status).toBe('confirmed');
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    const nomina = v.categories.flatMap((c) => c.entries).find((e) => e.name === 'Nómina')!;
    expect(nomina.note.startsWith('Pendiente')).toBe(false);
  });
  it('confirmar dos veces no falla', async () => {
    const id = (await nominaEntry()).id;
    await confirmIncome(db, f.userId, id);
    await expect(confirmIncome(db, f.userId, id)).resolves.toBeUndefined();
    expect((await nominaEntry()).status).toBe('confirmed');
  });
  it('no deja confirmar ingresos de otro usuario', async () => {
    await createFixture(db, 'u2');
    await expect(confirmIncome(db, 'u2', (await nominaEntry()).id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await nominaEntry()).status).toBe('pending');
  });
  it('no confirma un gasto', async () => {
    await expect(confirmIncome(db, f.userId, (await gasEntry()).id)).rejects.toBeInstanceOf(NotFoundError);
  });
  it('no deja tocar un mes cerrado', async () => {
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.id, monthId));
    await expect(confirmIncome(db, f.userId, (await nominaEntry()).id)).rejects.toBeInstanceOf(ClosedMonthError);
  });

  describe('con el mes siguiente preparado (4.1)', () => {
    let january: string;
    let february: string;
    const nominaOf = async (id: string) => (await db.select().from(s.entries)
      .where(and(eq(s.entries.monthId, id), eq(s.entries.recurringItemId, f.items.nomina))))[0];

    beforeEach(async () => {
      january = await ensureMonth(db, f.userId, '2027-01');
      february = await ensureMonth(db, f.userId, '2027-02');
    });

    it('el importe confirmado llega al preparado, que sigue pendiente', async () => {
      await confirmIncome(db, f.userId, (await nominaOf(january)).id, 190000);
      expect(await nominaOf(february)).toMatchObject({ amountCents: 190000, status: 'pending' });
    });
    it('respeta el importe editado en el preparado', async () => {
      const prepared = await nominaOf(february);
      await updateEntry(db, f.userId, prepared.id, { ...prepared, amountCents: 200000 });
      await confirmIncome(db, f.userId, (await nominaOf(january)).id, 190000);
      expect((await nominaOf(february)).amountCents).toBe(200000);
    });
    it('no cambia el preparado si ya está confirmado', async () => {
      await confirmIncome(db, f.userId, (await nominaOf(february)).id);
      await confirmIncome(db, f.userId, (await nominaOf(january)).id, 190000);
      expect((await nominaOf(february)).amountCents).toBe(187000);
    });
    it('sin importe, o si ya estaba confirmado, no cambia nada en el preparado', async () => {
      const { id } = await nominaOf(january);
      await confirmIncome(db, f.userId, id);
      await confirmIncome(db, f.userId, id, 190000);
      expect(await nominaOf(february)).toMatchObject({ amountCents: 187000, status: 'pending' });
    });
  });
});

describe('addOneOffEntry', () => {
  it('un ingreso puntual nace confirmado y con fecha; un gasto sin fecha de confirmación', async () => {
    const income = await addOneOffEntry(db, f.userId, { yearMonth: '2026-10', kind: 'income', name: 'Bizum', categoryId: f.categories.ingresos, accountId: f.accounts.principal, amountCents: 2000 });
    const expense = await addOneOffEntry(db, f.userId, { yearMonth: '2026-10', kind: 'expense', name: 'Cena', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 3000 });
    const rows = await db.select().from(s.entries);
    expect(rows.find((r) => r.id === income)!.confirmedAt).toBeInstanceOf(Date);
    expect(rows.find((r) => r.id === expense)!.confirmedAt).toBeNull();
  });

  it('añade una partida puntual al mes', async () => {
    await addOneOffEntry(db, f.userId, {
      yearMonth: '2026-10', kind: 'expense', name: 'Regalo cumpleaños',
      categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 3500,
    });
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    const piso = v.categories.find((c) => c.name === 'Piso')!;
    expect(piso.entries.find((e) => e.name === 'Regalo cumpleaños')!.note).toBe('Puntual · BBVA principal');
  });
  it('no acepta categorías de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    await expect(addOneOffEntry(db, f.userId, {
      yearMonth: '2026-10', kind: 'expense', name: 'X',
      categoryId: other.categories.piso, accountId: f.accounts.principal, amountCents: 100,
    })).rejects.toBeInstanceOf(NotFoundError);
  });
  it('no acepta una tarjeta: esos gastos son compras', async () => {
    await expect(addOneOffEntry(db, f.userId, {
      yearMonth: '2026-10', kind: 'expense', name: 'Cena',
      categoryId: f.categories.piso, accountId: f.accounts.tarjeta, amountCents: 100,
    })).rejects.toThrow(new RangeError('Las tarjetas solo admiten compras.'));
  });
});

describe('addOneOffEntry repetida con el mismo id', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const gift = (over: Partial<NewOneOffEntry> = {}): NewOneOffEntry => ({
    id, yearMonth: '2026-10', kind: 'expense', name: 'Regalo', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 3500, ...over,
  });
  const saved = () => db.select().from(s.entries).where(eq(s.entries.id, id));

  it('iguales: una sola partida y sin error, también a la vez o con el mes ya cerrado', async () => {
    expect(await Promise.all([1, 2, 3].map(() => addOneOffEntry(db, f.userId, gift())))).toEqual([id, id, id]);
    await db.update(s.months).set({ status: 'closed' });
    expect(await addOneOffEntry(db, f.userId, gift())).toBe(id);
    expect((await db.select().from(s.entries)).filter((e) => e.name === 'Regalo')).toHaveLength(1);
  });

  it('con otros datos: dice que ya estaba guardada y no la cambia', async () => {
    await ensureMonth(db, f.userId, '2026-11');
    await addOneOffEntry(db, f.userId, gift());
    const changes: Partial<NewOneOffEntry>[] = [
      { amountCents: 4000 }, { name: 'Libro' }, { categoryId: f.categories.suscripciones }, { accountId: f.accounts.trade }, { yearMonth: '2026-11' },
    ];
    for (const over of changes) {
      await expect(addOneOffEntry(db, f.userId, gift(over))).rejects.toThrow(new RangeError(ALREADY_SAVED));
    }
    expect(await saved()).toMatchObject([{ name: 'Regalo', amountCents: 3500 }]);
  });

  it('si se guardó como compra y se reintenta con otra cuenta, no crea la partida', async () => {
    await createPurchase(db, f.userId, {
      id, accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name: 'Regalo', purchaseDate: '2026-10-02', totalCents: 3500, installments: 1,
    }, new Date('2026-10-03T12:00:00Z'));
    await expect(addOneOffEntry(db, f.userId, gift())).rejects.toThrow(new RangeError(ALREADY_SAVED));
    expect(await saved()).toEqual([]);
  });

  it('un id de otro usuario se rechaza sin decir que existe', async () => {
    const other = await createFixture(db, 'u2');
    await ensureMonth(db, other.userId, '2026-10');
    await addOneOffEntry(db, f.userId, gift());
    const attempt = addOneOffEntry(db, other.userId, gift({ categoryId: other.categories.piso, accountId: other.accounts.principal }));
    await expect(attempt).rejects.toThrow(new RangeError(ID_REJECTED));
    expect(await saved()).toMatchObject([{ categoryId: f.categories.piso }]);
  });
});

describe('setSavingsSplit', () => {
  it('guarda un nuevo reparto', async () => {
    await setSavingsSplit(db, f.userId, '2026-10', [
      { accountId: f.accounts.trade, percent: 50 },
      { accountId: f.accounts.ahorro, percent: 50 },
      { accountId: f.accounts.principal, percent: 0 },
    ]);
    const v = (await getMonthView(db, f.userId, '2026-10'))!;
    expect(v.split.map((x) => x.percent)).toEqual([50, 50]);
  });
  it('exige que sume 100', async () => {
    await expect(setSavingsSplit(db, f.userId, '2026-10', [{ accountId: f.accounts.trade, percent: 90 }]))
      .rejects.toThrow('El reparto debe sumar 100 %');
  });
});

describe('getCatalog', () => {
  it('lista categorías principales y cuentas del usuario', async () => {
    const c = await getCatalog(db, f.userId);
    expect(c.categories.map((x) => x.name)).toEqual(['Ingresos', 'Piso', 'Suscripciones', 'Tarjeta']);
    expect(c.accounts.map((x) => x.name)).toEqual(['BBVA ahorro', 'BBVA principal', 'Tarjeta BBVA', 'Trade']);
  });

  it('solo las tarjetas llevan día de cobro; sin guardar, el 5', async () => {
    await db.insert(s.bankAccounts).values({ userId: f.userId, name: 'Visa', bank: 'Otro', type: 'credit_card' });
    await db.update(s.bankAccounts).set({ chargeDay: 12 }).where(eq(s.bankAccounts.id, f.accounts.tarjeta));
    const { accounts } = await getCatalog(db, f.userId);
    expect(Object.fromEntries(accounts.map((a) => [a.name, a.chargeDay]))).toEqual({
      'BBVA ahorro': null, 'BBVA principal': null, 'Tarjeta BBVA': 12, Trade: null, Visa: 5,
    });
  });
});
