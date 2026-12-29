import { and, asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { ALREADY_SAVED } from '@/features/month/save-error';
import { updateEntry } from '@/features/month/server/edit-entries';
import { addOneOffEntry, ClosedMonthError, ID_REJECTED, NotFoundError } from '@/features/month/server/entries';
import { reopenMonth } from '@/features/month/server/lifecycle';
import { ensureMonth } from '@/features/month/server/months';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { FUTURE_DATE } from '../domain/date-error';
import {
  createPurchase, deletePurchase, getPurchase, updateInstallmentAmount, updatePurchase, type PurchaseInput,
} from './purchases';

const now = new Date('2027-01-10T12:00:00Z');
const jan3 = new Date('2027-01-03T12:00:00Z');
const CHARGED = 'Ya se ha cobrado una parte: solo puedes cambiar el nombre, la categoría y el importe de las cuotas.';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
  await ensureMonth(db, f.userId, '2027-01');
});

const shoes = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
  accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name: 'Zapatillas',
  purchaseDate: '2027-01-10', totalCents: 6000, installments: 3, ...over,
});
const dinner = (over: Partial<PurchaseInput> = {}) =>
  shoes({ name: 'Cena', purchaseDate: '2026-12-30', totalCents: 5000, installments: 1, ...over });
const create = (input: PurchaseInput & { id?: string }, at = now) => createPurchase(db, f.userId, input, at);
const open = async (...yms: string[]) => { for (const ym of yms) await ensureMonth(db, f.userId, ym); };
const close = async (ym: string) => {
  await open(ym);
  await db.update(s.months).set({ status: 'closed' }).where(and(eq(s.months.userId, f.userId), eq(s.months.yearMonth, ym)));
};
const purchases = () => db.select().from(s.cardPurchases);
const installments = () => db.select().from(s.cardInstallments).orderBy(asc(s.cardInstallments.number));
/** Partidas de compras: [mes, nombre, número de cuota, importe]. */
const cardEntries = async () => (await db.select({
  ym: s.months.yearMonth, name: s.entries.name, number: s.entries.installmentNumber, cents: s.entries.amountCents,
}).from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
  .innerJoin(s.cardInstallments, eq(s.entries.cardInstallmentId, s.cardInstallments.id))
  .orderBy(asc(s.months.yearMonth), asc(s.entries.name))).map((r) => [r.ym, r.name, r.number, r.cents]);

describe('createPurchase', () => {
  it('a cuotas: cada una aparece al generarse su mes', async () => {
    await create(shoes());
    expect(await cardEntries()).toEqual([]);
    await open('2027-02', '2027-03', '2027-04', '2027-05');
    expect(await cardEntries()).toEqual([
      ['2027-02', 'Zapatillas', 1, 2000], ['2027-03', 'Zapatillas', 2, 2000], ['2027-04', 'Zapatillas', 3, 2000],
    ]);
  });

  it('pago completo en un mes abierto: crea la partida', async () => {
    await create(dinner());
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 5000]]);
    const [entry] = await db.select().from(s.entries).where(eq(s.entries.name, 'Cena'));
    expect(entry).toMatchObject({
      kind: 'expense', categoryId: f.categories.piso, accountId: f.accounts.tarjeta, recurringItemId: null, status: null, paysOn: null,
    });
  });

  it('también crea la partida en el mes siguiente si ya está preparado', async () => {
    await open('2027-02');
    await create(shoes());
    expect(await cardEntries()).toEqual([['2027-02', 'Zapatillas', 1, 2000]]);
  });

  it('pago completo en un mes cerrado: se rechaza y no guarda nada', async () => {
    await close('2026-12');
    const attempt = create(dinner({ purchaseDate: '2026-12-02' }));
    await expect(attempt).rejects.toBeInstanceOf(ClosedMonthError);
    await expect(attempt).rejects.toThrow('Diciembre 2026 está cerrado. Cambia la fecha o reabre el mes.');
    expect(await purchases()).toEqual([]);
  });

  it('a cuotas con un mes cerrado: esa se da por pagada y la siguiente entra en enero', async () => {
    await close('2026-12');
    await create(dinner({ purchaseDate: '2026-12-02', totalCents: 6000, installments: 3 }));
    expect((await installments()).map((i) => [i.chargeOn, i.assumedPaid])).toEqual([
      ['2026-12-05', true], ['2027-01-05', false], ['2027-02-05', false],
    ]);
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 2, 2000]]);
  });

  it('pago completo en un mes pasado que no existe: se rechaza y no guarda nada', async () => {
    await expect(create(dinner({ purchaseDate: '2026-11-02' })))
      .rejects.toThrow(new RangeError('Noviembre 2026 no está en Kuadrix. Cambia la fecha.'));
    expect(await purchases()).toEqual([]);
  });

  it('las cuotas de meses pasados que no existen se dan por pagadas', async () => {
    await create(shoes({ purchaseDate: '2026-11-02' }));
    expect((await installments()).map((i) => i.assumedPaid)).toEqual([true, true, false]);
  });

  it('rechaza fechas futuras, repartos imposibles y cuentas que no son tarjeta', async () => {
    await expect(create(shoes({ purchaseDate: '2027-01-11' }))).rejects.toThrow(new RangeError('La fecha no puede ser futura.'));
    await expect(create(shoes({ totalCents: 2 }))).rejects.toThrow(new RangeError('El importe es demasiado pequeño para esas cuotas.'));
    await expect(create(shoes({ installments: 121, totalCents: 50000 }))).rejects.toBeInstanceOf(RangeError);
    await expect(create(shoes({ accountId: f.accounts.principal }))).rejects.toBeInstanceOf(RangeError);
    expect(await purchases()).toEqual([]);
  });

  it('hoy es el día de Madrid, no el de UTC', async () => {
    await create(shoes({ purchaseDate: '2027-01-11' }), new Date('2027-01-10T23:30:00Z'));
    expect(await purchases()).toHaveLength(1);
  });

  it('no acepta tarjetas ni categorías de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    await expect(create(shoes({ accountId: other.accounts.tarjeta }))).rejects.toBeInstanceOf(NotFoundError);
    await expect(create(shoes({ categoryId: other.categories.piso }))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('una tarjeta sin día de cobro cobra el 5', async () => {
    await db.update(s.bankAccounts).set({ chargeDay: null }).where(eq(s.bankAccounts.id, f.accounts.tarjeta));
    await create(dinner());
    expect((await installments())[0].chargeOn).toBe('2027-01-05');
  });
});

describe('año equivocado', () => {
  const PAID = new RangeError('Todas las cuotas ya se habrían cobrado. Cambia la fecha.');

  it('rechaza una compra a cuotas a la que no le queda nada por cobrar', async () => {
    await expect(create(shoes({ purchaseDate: '2026-01-10' }))).rejects.toThrow(PAID);
    expect(await purchases()).toEqual([]);
  });

  it('tampoco deja mover ahí una compra sin cobrar', async () => {
    const id = await create(shoes());
    await expect(updatePurchase(db, f.userId, id, shoes({ purchaseDate: '2026-01-10' }), now)).rejects.toThrow(PAID);
    expect(await installments()).toHaveLength(3);
  });

  it('una compra ya pagada del todo se sigue pudiendo editar', async () => {
    const id = await create(shoes());
    const later = new Date('2027-12-10T12:00:00Z');
    await db.update(s.cardInstallments).set({ assumedPaid: true });
    await updatePurchase(db, f.userId, id, shoes({ name: 'Botas' }), later);
    expect((await purchases())[0].name).toBe('Botas');
  });
});

describe('compras de un pago desglosado', () => {
  /** El plan empieza en marzo: su fecha de compra, un mes antes, aún no ha llegado. */
  const planned = (over: Partial<PurchaseInput> = {}) => shoes({ purchaseDate: '2027-02-05', ...over });
  let id: string;
  beforeEach(async () => {
    id = await create(planned(), new Date('2027-02-05T12:00:00Z'));
    await db.update(s.cardPurchases).set({ debtIncluded: true });
  });
  const visa = async () => (await db.insert(s.bankAccounts)
    .values({ userId: f.userId, name: 'Visa', bank: 'ING', type: 'credit_card' }).returning())[0].id;

  it('no cambian de tarjeta', async () => {
    await expect(updatePurchase(db, f.userId, id, planned({ accountId: await visa() }), new Date('2027-02-06T12:00:00Z')))
      .rejects.toThrow(new RangeError('Esta compra viene de un pago desglosado y no puede cambiar de cuenta.'));
    expect((await purchases())[0].accountId).toBe(f.accounts.tarjeta);
    expect(await getPurchase(db, f.userId, id, now)).toMatchObject({ debtIncluded: true });
  });

  it('con la fecha futura que ya tenían se cambian el total y las cuotas', async () => {
    await updatePurchase(db, f.userId, id, planned({ totalCents: 8000, installments: 4 }), now);
    expect((await installments()).map((i) => [i.chargeOn, i.amountCents])).toEqual([
      ['2027-03-05', 2000], ['2027-04-05', 2000], ['2027-05-05', 2000], ['2027-06-05', 2000],
    ]);
  });

  it('otra fecha futura, o la misma con otra tarjeta, se rechaza', async () => {
    await expect(updatePurchase(db, f.userId, id, planned({ purchaseDate: '2027-02-06' }), now)).rejects.toThrow(new RangeError(FUTURE_DATE));
    await db.update(s.cardPurchases).set({ debtIncluded: false });
    await expect(updatePurchase(db, f.userId, id, planned({ accountId: await visa() }), now)).rejects.toThrow(new RangeError(FUTURE_DATE));
  });
});

describe('createPurchase repetida con el mismo id', () => {
  const id = '00000000-0000-4000-8000-000000000001';

  it('igual: una sola compra y sin error, también a la vez', async () => {
    expect(await Promise.all([1, 2, 3].map(() => create({ ...dinner(), id })))).toEqual([id, id, id]);
    expect(await create({ ...dinner(), id })).toBe(id);
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 5000]]);
    expect(await purchases()).toHaveLength(1);
  });

  it('con otros datos: dice que ya estaba guardada y no la cambia', async () => {
    await create({ ...dinner(), id });
    for (const over of [
      { name: 'Comida' }, { totalCents: 5001 }, { installments: 2 }, { purchaseDate: '2026-12-31' }, { categoryId: f.categories.suscripciones },
    ]) {
      await expect(create({ ...dinner(over), id })).rejects.toThrow(new RangeError(ALREADY_SAVED));
    }
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 5000]]);
  });

  it('si se guardó como gasto puntual y se reintenta con la tarjeta, no crea la compra', async () => {
    await addOneOffEntry(db, f.userId, {
      id, yearMonth: '2027-01', kind: 'expense', name: 'Cena', categoryId: f.categories.piso, accountId: f.accounts.principal, amountCents: 5000,
    });
    await expect(create({ ...dinner(), id })).rejects.toThrow(new RangeError(ALREADY_SAVED));
    expect(await purchases()).toEqual([]);
  });

  it('un id de otro usuario se rechaza sin decir que existe', async () => {
    const other = await createFixture(db, 'u2');
    await create({ ...dinner(), id });
    const mine = { ...dinner({ accountId: other.accounts.tarjeta, categoryId: other.categories.piso, installments: 3 }), id };
    await expect(createPurchase(db, other.userId, mine, now)).rejects.toThrow(new RangeError(ID_REJECTED));
    expect(await purchases()).toMatchObject([{ userId: f.userId }]);
    expect(await installments()).toHaveLength(1);
  });
});

describe('materializeInstallments', () => {
  it('generar el mes en paralelo no duplica cuotas', async () => {
    await create(shoes());
    await Promise.all([1, 2, 3].map(() => ensureMonth(db, f.userId, '2027-02')));
    expect(await cardEntries()).toEqual([['2027-02', 'Zapatillas', 1, 2000]]);
  });

  it('un mes solo recibe las cuotas de su usuario', async () => {
    const other = await createFixture(db, 'u2');
    await create(shoes());
    await ensureMonth(db, other.userId, '2027-02');
    expect(await cardEntries()).toEqual([]);
  });

  it('reabrir un mes no crea la cuota que se dio por pagada', async () => {
    await close('2026-12');
    await create(dinner({ purchaseDate: '2026-12-02', installments: 3 }));
    await reopenMonth(db, f.userId, '2026-12', '2027-01');
    await open('2026-12');
    expect((await cardEntries()).map((r) => r[0])).toEqual(['2027-01']);
  });
});

describe('updatePurchase', () => {
  it('antes del primer cobro pasa de 1 a 3 cuotas y rehace las partidas', async () => {
    const id = await create(dinner(), jan3);
    await updatePurchase(db, f.userId, id, dinner({ installments: 3, totalCents: 10000 }), jan3);
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 3334]]);
    await open('2027-02', '2027-03', '2027-04');
    expect((await cardEntries()).map((r) => r[0])).toEqual(['2027-01', '2027-02', '2027-03']);
    expect((await purchases())[0].installmentsTotal).toBe(3);
  });

  it('el propio día de cobro ya cuenta como cobrada', async () => {
    const id = await create(dinner(), jan3);
    await updatePurchase(db, f.userId, id, dinner({ totalCents: 5100 }), new Date('2027-01-04T12:00:00Z'));
    await expect(updatePurchase(db, f.userId, id, dinner({ totalCents: 5200 }), new Date('2027-01-05T00:30:00+01:00')))
      .rejects.toThrow(new RangeError(CHARGED));
  });

  it('con una parte cobrada no cambia fecha, total, cuotas ni tarjeta', async () => {
    const [visa] = await db.insert(s.bankAccounts)
      .values({ userId: f.userId, name: 'Visa', bank: 'ING', type: 'credit_card' }).returning();
    const id = await create(dinner());
    for (const over of [{ purchaseDate: '2026-12-31' }, { totalCents: 5001 }, { installments: 2 }, { accountId: visa.id }]) {
      await expect(updatePurchase(db, f.userId, id, dinner(over), now)).rejects.toThrow(new RangeError(CHARGED));
    }
  });

  it('una cuota dada por pagada también cuenta como cobrada', async () => {
    const id = await create(shoes());
    await db.update(s.cardInstallments).set({ assumedPaid: true }).where(eq(s.cardInstallments.number, 1));
    await expect(updatePurchase(db, f.userId, id, shoes({ totalCents: 9000 }), now)).rejects.toThrow(new RangeError(CHARGED));
  });

  it('nombre y categoría cambian siempre, menos en los meses cerrados', async () => {
    const id = await create(dinner({ installments: 2 }));
    await open('2027-02');
    await close('2027-01');
    const patch = { name: 'Cena de empresa', categoryId: f.categories.suscripciones };
    await updatePurchase(db, f.userId, id, dinner({ installments: 2, ...patch }), now);
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 2500], ['2027-02', 'Cena de empresa', 2, 2500]]);
    expect((await purchases())[0]).toMatchObject(patch);
    const [feb] = await db.select().from(s.entries).where(eq(s.entries.name, patch.name));
    expect(feb.categoryId).toBe(patch.categoryId);
  });

  it('un cambio rechazado deja la compra como estaba', async () => {
    const id = await create(dinner(), jan3);
    await expect(updatePurchase(db, f.userId, id, dinner({ totalCents: 2, installments: 3 }), jan3)).rejects.toBeInstanceOf(RangeError);
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 5000]]);
  });

  it('no pasa a un pago completo de un mes que no existe', async () => {
    const id = await create(shoes());
    await expect(updatePurchase(db, f.userId, id, shoes({ purchaseDate: '2026-11-02', installments: 1 }), now))
      .rejects.toThrow(new RangeError('Noviembre 2026 no está en Kuadrix. Cambia la fecha.'));
    expect((await purchases())[0]).toMatchObject({ purchaseDate: '2027-01-10', installmentsTotal: 3 });
    expect(await installments()).toHaveLength(3);
  });

  it('no toca compras de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    const id = await create(dinner());
    await expect(updatePurchase(db, other.userId, id, dinner(), now)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('updateInstallmentAmount', () => {
  let ids: string[];
  beforeEach(async () => {
    await create(shoes());
    await open('2027-02', '2027-03');
    ids = (await installments()).map((i) => i.id);
  });
  const amounts = async () => (await installments()).map((i) => i.amountCents);

  it('«solo esta» cambia la cuota y su partida', async () => {
    await updateInstallmentAmount(db, f.userId, ids[0], 2100, 'one');
    expect(await amounts()).toEqual([2100, 2000, 2000]);
    expect((await cardEntries()).map((r) => r[3])).toEqual([2100, 2000]);
  });

  it('«esta y las siguientes» no toca las anteriores y llega a las que aún no tienen mes', async () => {
    await updateInstallmentAmount(db, f.userId, ids[1], 2100, 'following');
    expect(await amounts()).toEqual([2000, 2100, 2100]);
    await open('2027-04');
    expect((await cardEntries()).map((r) => r[3])).toEqual([2000, 2100, 2100]);
  });

  it('no cambia cuotas de meses cerrados', async () => {
    await close('2027-03');
    await expect(updateInstallmentAmount(db, f.userId, ids[1], 1, 'one')).rejects.toBeInstanceOf(ClosedMonthError);
    await updateInstallmentAmount(db, f.userId, ids[0], 2100, 'following');
    expect(await amounts()).toEqual([2100, 2000, 2100]);
  });

  it('rechaza importes no válidos y cuotas de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    for (const cents of [0, -1, 1.5]) {
      await expect(updateInstallmentAmount(db, f.userId, ids[0], cents, 'one')).rejects.toBeInstanceOf(RangeError);
    }
    await expect(updateInstallmentAmount(db, other.userId, ids[0], 100, 'one')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('el importe de una cuota no se cambia desde la partida, que se quedaría sin su cuota', async () => {
    const [entry] = await db.select().from(s.entries).where(eq(s.entries.cardInstallmentId, ids[0]));
    await expect(updateEntry(db, f.userId, entry.id, { ...entry, amountCents: 1 })).rejects.toBeInstanceOf(RangeError);
  });
});

describe('deletePurchase', () => {
  it('sin cuotas en meses cerrados lo borra todo', async () => {
    const id = await create(shoes());
    await open('2027-02');
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: false });
    expect(await purchases()).toEqual([]);
    expect(await installments()).toEqual([]);
    expect(await db.select().from(s.entries).where(eq(s.entries.name, 'Zapatillas'))).toEqual([]);
  });

  it('con cuotas en meses cerrados las conserva, quita las demás y la da por cancelada', async () => {
    const id = await create(dinner({ installments: 3, totalCents: 6000 }));
    await open('2027-02');
    await close('2027-01');
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: true });
    expect(await cardEntries()).toEqual([['2027-01', 'Cena', 1, 2000]]);
    expect(await installments()).toHaveLength(1);
    expect((await purchases())[0].cancelledAt).toBeInstanceOf(Date);
    await open('2027-03');
    expect(await cardEntries()).toHaveLength(1);
  });

  it('conserva las que se dieron por pagadas al crearla', async () => {
    await close('2026-12');
    const id = await create(dinner({ purchaseDate: '2026-12-02', installments: 3 }));
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: true });
    expect((await installments()).map((i) => i.number)).toEqual([1]);
    expect(await cardEntries()).toEqual([]);
  });

  it('si las cobradas son de meses que nunca existieron, lo borra todo', async () => {
    const id = await create(shoes({ purchaseDate: '2026-11-02' }));
    expect((await installments()).map((i) => i.assumedPaid)).toEqual([true, true, false]);
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: false });
    expect(await purchases()).toEqual([]);
    expect(await installments()).toEqual([]);
    expect(await cardEntries()).toEqual([]);
  });

  it('de las dadas por pagadas solo conserva las de un mes cerrado que existe', async () => {
    await close('2026-12');
    const id = await create(shoes({ purchaseDate: '2026-11-02' }));
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: true });
    expect((await installments()).map((i) => i.chargeOn)).toEqual(['2026-12-05']);
    expect((await purchases())[0].cancelledAt).toBeInstanceOf(Date);
  });

  it('no borra compras de otro usuario', async () => {
    const other = await createFixture(db, 'u2');
    const id = await create(shoes());
    await expect(deletePurchase(db, other.userId, id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('getPurchase', () => {
  const read = async (id: string, at = now) => {
    const p = await getPurchase(db, f.userId, id, at);
    return { ...p, installments: p.installments.map((i) => [i.number, i.amountCents, i.editable]) };
  };

  it('sin cobros: la compra entera, todo por pagar', async () => {
    const id = await create(shoes({ totalCents: 10000 }));
    expect(await read(id)).toEqual({
      id, accountId: f.accounts.tarjeta, categoryId: f.categories.piso, categoryName: 'Piso', name: 'Zapatillas',
      purchaseDate: '2027-01-10', totalCents: 10000, installmentsTotal: 3, charged: false, hasClosed: false, debtIncluded: false,
      installments: [[1, 3334, true], [2, 3333, true], [3, 3333, true]],
    });
  });

  it('cobrada en un mes abierto: nada está en un mes cerrado', async () => {
    expect(await read(await create(dinner(), jan3))).toMatchObject({ charged: true, hasClosed: false, installments: [[1, 5000, true]] });
  });

  it('con una cuota en un mes cerrado, lo dice y esa no se edita', async () => {
    const id = await create(shoes());
    await close('2027-02');
    expect(await read(id, new Date('2027-03-01T12:00:00Z'))).toMatchObject({
      charged: true, hasClosed: true, installments: [[1, 2000, false], [2, 2000, true], [3, 2000, true]],
    });
  });

  it('la compra de otro usuario no se encuentra', async () => {
    const id = await create(shoes());
    await createFixture(db, 'u2');
    await expect(getPurchase(db, 'u2', id, now)).rejects.toThrow(NotFoundError);
  });
});
