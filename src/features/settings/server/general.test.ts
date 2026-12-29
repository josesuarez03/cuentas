import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { createPurchase, deletePurchase } from '@/features/cards/server/purchases';
import { NotFoundError } from '@/features/month/server/entries';
import { ensureMonth, findMonth, getMonthView } from '@/features/month/server/months';
import { createAccount, createCategory, renameCategory, setDefaultSplit, updateAccount } from './general';
import { getSettings } from './settings';

const noCard = { chargeDay: null, paymentAccountId: null };

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

describe('cuentas', () => {
  it('crea una cuenta con saldo inicial (snapshot) y la edita', async () => {
    const id = await createAccount(db, f.userId, { name: 'Revolut', bank: 'Revolut', type: 'joint', ...noCard, balanceCents: 12000 });
    expect(await db.select().from(s.balanceSnapshots).where(eq(s.balanceSnapshots.accountId, id))).toHaveLength(1);
    await updateAccount(db, f.userId, id, { name: 'Revolut conjunta', bank: 'Revolut', type: 'joint', ...noCard });
    expect((await getSettings(db, f.userId)).accounts.find((a) => a.id === id)!.name).toBe('Revolut conjunta');
  });
  it('sin saldo inicial no crea snapshot; no edita cuentas ajenas', async () => {
    const id = await createAccount(db, f.userId, { name: 'X', bank: 'Y', type: 'checking', ...noCard, balanceCents: null });
    expect(await db.select().from(s.balanceSnapshots).where(eq(s.balanceSnapshots.accountId, id))).toHaveLength(0);
    const other = await createFixture(db, 'u2');
    await expect(updateAccount(db, f.userId, other.accounts.principal, { name: 'Z', bank: 'Z', type: 'checking', ...noCard })).rejects.toThrow(NotFoundError);
  });
});

describe('cambio de tipo', () => {
  it('al pasar a tarjeta o conjunta se pone a 0 su porcentaje de ahorro por defecto', async () => {
    await setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 100 }], '2026-10');
    await updateAccount(db, f.userId, f.accounts.trade, { name: 'Trade', bank: 'Trade', type: 'credit_card', ...noCard });
    const a = (await getSettings(db, f.userId)).accounts.find((x) => x.id === f.accounts.trade)!;
    expect(a.defaultSavingsPercent).toBe(0);
  });
});

describe('tarjetas', () => {
  const jan10 = new Date('2027-01-10T12:00:00Z');
  const visa = (over = {}) => ({ name: 'Visa', bank: 'BBVA', type: 'credit_card' as const, chargeDay: 5, paymentAccountId: f.accounts.principal, ...over });
  const account = async (id: string) => (await db.select().from(s.bankAccounts).where(eq(s.bankAccounts.id, id)))[0];
  const card = () => account(f.accounts.tarjeta);
  const buy = (purchaseDate: string, installments: number, name = 'Móvil') => createPurchase(db, f.userId, {
    accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name, purchaseDate, totalCents: 9000, installments,
  }, jan10);
  const charges = async () => (await db.select().from(s.cardInstallments).orderBy(asc(s.cardInstallments.chargeOn))).map((i) => i.chargeOn);
  const addSpotify = async () => {
    await db.insert(s.recurringItems).values({
      userId: f.userId, name: 'Spotify', kind: 'expense', categoryId: f.categories.suscripciones, accountId: f.accounts.tarjeta,
      amountCents: 1199, frequency: 'monthly', startMonth: '2026-10',
    });
  };
  const paysOn = async () => (await db.select({ ym: s.months.yearMonth, paysOn: s.entries.paysOn })
    .from(s.entries).innerJoin(s.months, eq(s.entries.monthId, s.months.id))
    .where(eq(s.entries.name, 'Spotify')).orderBy(asc(s.months.yearMonth))).map((e) => [e.ym, e.paysOn]);

  it('se crea con su día y la cuenta que la paga; sin día, cobra el 5', async () => {
    const id = await createAccount(db, f.userId, { ...visa({ chargeDay: 12 }), balanceCents: null });
    expect(await account(id)).toMatchObject({ chargeDay: 12, paymentAccountId: f.accounts.principal });
    const other = await createAccount(db, f.userId, { ...visa(noCard), balanceCents: null });
    expect(await account(other)).toMatchObject({ chargeDay: 5, paymentAccountId: null });
    const views = (await getSettings(db, f.userId)).accounts;
    expect(views.find((a) => a.id === id)).toMatchObject({ chargeDay: 12, paymentAccountId: f.accounts.principal });
    expect(views.find((a) => a.id === f.accounts.principal)).toMatchObject(noCard);
  });

  it('otro tipo de cuenta no guarda ni día ni cuenta pagadora', async () => {
    const id = await createAccount(db, f.userId, { ...visa({ type: 'savings' }), balanceCents: null });
    expect(await account(id)).toMatchObject(noCard);
  });

  it.each([0, 28, 5.5])('rechaza el día %s, al crear y al editar', async (chargeDay) => {
    await expect(createAccount(db, f.userId, { ...visa({ chargeDay }), balanceCents: null })).rejects.toThrow('Elige un día entre 1 y 27.');
    await expect(updateAccount(db, f.userId, f.accounts.tarjeta, visa({ chargeDay }))).rejects.toThrow('Elige un día entre 1 y 27.');
  });

  it('la cuenta pagadora es del usuario y no es una tarjeta, ni ella misma', async () => {
    const other = await createFixture(db, 'u2');
    const pay = (id: string, paymentAccountId: string) => updateAccount(db, f.userId, id, visa({ paymentAccountId }));
    await expect(pay(f.accounts.tarjeta, other.accounts.principal)).rejects.toThrow(NotFoundError);
    await expect(createAccount(db, f.userId, { ...visa({ paymentAccountId: other.accounts.principal }), balanceCents: null })).rejects.toThrow(NotFoundError);
    const second = await createAccount(db, f.userId, { ...visa(), balanceCents: null });
    await expect(pay(f.accounts.tarjeta, second)).rejects.toThrow('Una tarjeta no puede pagar a otra tarjeta.');
    await expect(pay(f.accounts.trade, f.accounts.trade)).rejects.toThrow('Una tarjeta no puede pagar a otra tarjeta.');
    expect((await card()).paymentAccountId).toBe(f.accounts.principal);
  });

  it('una cuenta que paga una tarjeta no puede pasar a ser tarjeta', async () => {
    const toCard = () => updateAccount(db, f.userId, f.accounts.principal, visa({ paymentAccountId: null }));
    await expect(toCard()).rejects.toThrow('Desde esta cuenta se paga una tarjeta. Elige antes otra cuenta para pagarla.');
    expect((await account(f.accounts.principal)).type).toBe('checking');
    await updateAccount(db, f.userId, f.accounts.tarjeta, visa({ paymentAccountId: null }));
    await toCard();
    expect(await account(f.accounts.principal)).toMatchObject({ type: 'credit_card', chargeDay: 5 });
  });

  const CLOSED_CHARGES = 'Esta tarjeta ya tiene cobros en meses cerrados y no puede cambiar de tipo.';
  const toChecking = () => updateAccount(db, f.userId, f.accounts.tarjeta, visa({ type: 'checking' }), jan10);
  const closeMonths = () => db.update(s.months).set({ status: 'closed' });

  it('con compras no puede dejar de ser tarjeta; sin ellas pierde el día, la cuenta y el cobro de sus suscripciones', async () => {
    await ensureMonth(db, f.userId, '2026-12', new Date('2026-11-28T12:00:00Z')); // cerrado, pero sin cobros de la tarjeta
    await closeMonths();
    await addSpotify();
    await ensureMonth(db, f.userId, '2027-01', new Date('2026-12-28T12:00:00Z'));
    const id = await buy('2027-01-10', 3);
    await expect(toChecking()).rejects.toThrow('Esta tarjeta tiene compras. Elimínalas antes de cambiar el tipo.');
    expect(await card()).toMatchObject({ type: 'credit_card', chargeDay: 5, paymentAccountId: f.accounts.principal });
    expect(await paysOn()).toEqual([['2027-01', '2027-01-05']]);
    await deletePurchase(db, f.userId, id);
    await toChecking();
    expect(await card()).toMatchObject({ type: 'checking', ...noCard });
    expect(await paysOn()).toEqual([['2027-01', null]]);
  });

  it('con una suscripción cobrada en un mes cerrado no puede dejar de ser tarjeta', async () => {
    await addSpotify();
    await ensureMonth(db, f.userId, '2026-12', new Date('2026-11-28T12:00:00Z'));
    await closeMonths();
    await ensureMonth(db, f.userId, '2027-01', new Date('2026-12-28T12:00:00Z'));
    await expect(toChecking()).rejects.toThrow(CLOSED_CHARGES);
    expect(await card()).toMatchObject({ type: 'credit_card', chargeDay: 5, paymentAccountId: f.accounts.principal });
    expect(await paysOn()).toEqual([['2026-12', '2026-12-05'], ['2027-01', '2027-01-05']]);
  });

  it('con cuotas conservadas de una compra eliminada tampoco', async () => {
    await ensureMonth(db, f.userId, '2027-02', jan10);
    const id = await buy('2027-01-10', 3);
    await closeMonths();
    expect(await deletePurchase(db, f.userId, id)).toEqual({ keptPaid: true });
    await expect(toChecking()).rejects.toThrow(CLOSED_CHARGES);
    expect((await card()).type).toBe('credit_card');
  });

  it('al pasar a tarjeta, sus suscripciones de meses abiertos toman el día en que se cargan', async () => {
    const add = (name: string, over = {}) => db.insert(s.recurringItems).values({
      userId: f.userId, name, kind: 'expense', categoryId: f.categories.suscripciones, accountId: f.accounts.trade,
      amountCents: 1199, frequency: 'monthly', startMonth: '2026-10', ...over,
    });
    await add('Spotify');
    await add('Sofá', { frequency: 'installments', installmentsTotal: 12 });
    await ensureMonth(db, f.userId, '2026-12');
    await closeMonths();
    await ensureMonth(db, f.userId, '2027-01');
    await ensureMonth(db, f.userId, '2027-02');
    await db.update(s.entries).set({ createdAt: jan10 });
    await updateAccount(db, f.userId, f.accounts.trade, visa({ chargeDay: 8 }), jan10);
    // En enero se dio de alta con el cobro ya pasado: se carga en el siguiente.
    expect(await paysOn()).toEqual([['2026-12', null], ['2027-01', '2027-02-08'], ['2027-02', '2027-02-08']]);
    const others = (await db.select().from(s.entries)).filter((e) => e.name !== 'Spotify');
    expect(others.some((e) => e.name === 'Sofá')).toBe(true);
    expect(others.every((e) => e.paysOn === null)).toBe(true);
  });

  it('al cambiar el día, solo se mueven los cobros de los meses siguientes, cada uno en su mes', async () => {
    await buy('2026-12-10', 4); // 5 ene, 5 feb, 5 mar y 5 abr
    const other = await createFixture(db, 'u2');
    await createPurchase(db, other.userId, {
      accountId: other.accounts.tarjeta, categoryId: other.categories.piso, name: 'Ajena', purchaseDate: '2027-01-10', totalCents: 100, installments: 1,
    }, jan10);
    await updateAccount(db, f.userId, f.accounts.tarjeta, visa({ chargeDay: 20 }), jan10);
    expect(await charges()).toEqual(['2027-01-05', '2027-02-05', '2027-02-20', '2027-03-20', '2027-04-20']);
    expect((await card()).chargeDay).toBe(20);
  });

  it('manda el mes natural de Madrid, no el mes de la app', async () => {
    await buy('2026-12-10', 3);
    // Es 31 de enero en UTC, pero ya es 1 de febrero en Madrid: el cobro de febrero es de este mes.
    await updateAccount(db, f.userId, f.accounts.tarjeta, visa({ chargeDay: 20 }), new Date('2027-01-31T23:30:00Z'));
    expect(await charges()).toEqual(['2027-01-05', '2027-02-05', '2027-03-20']);
  });

  it('las suscripciones de meses abiertos siguen al día nuevo; las de este mes y las cerradas, no', async () => {
    await addSpotify();
    await ensureMonth(db, f.userId, '2027-01', new Date('2026-12-28T12:00:00Z'));
    await ensureMonth(db, f.userId, '2027-02', jan10);
    await ensureMonth(db, f.userId, '2027-03', jan10);
    await db.update(s.months).set({ status: 'closed' }).where(eq(s.months.yearMonth, '2027-03'));
    await updateAccount(db, f.userId, f.accounts.tarjeta, visa({ chargeDay: 20 }), jan10);
    expect(await paysOn()).toEqual([['2027-01', '2027-01-05'], ['2027-02', '2027-02-20'], ['2027-03', '2027-03-05']]);
  });

  it('el mes y el próximo recibo enseñan la fecha guardada', async () => {
    await ensureMonth(db, f.userId, '2027-01');
    await buy('2026-12-10', 3);
    await updateAccount(db, f.userId, f.accounts.tarjeta, visa({ name: 'Tarjeta BBVA', chargeDay: 20 }), jan10);
    const v = (await getMonthView(db, f.userId, '2027-01', '2027-01'))!;
    expect(v.cards.map((c) => c.chargeOn)).toEqual(['2027-01-05']);
    expect(v.nextStatements.map((n) => n.chargeOn)).toEqual(['2027-02-20']);
  });
});

describe('categorías', () => {
  it('crea subcategorías de un solo nivel y del mismo tipo', async () => {
    const luz = await createCategory(db, f.userId, { name: 'Luz', kind: 'expense', parentId: f.categories.piso });
    await expect(createCategory(db, f.userId, { name: 'Valle', kind: 'expense', parentId: luz })).rejects.toThrow('Solo hay un nivel de subcategorías.');
    await expect(createCategory(db, f.userId, { name: 'Extra', kind: 'income', parentId: f.categories.piso })).rejects.toThrow('La subcategoría debe ser del mismo tipo.');
    const other = await createFixture(db, 'u2');
    await expect(createCategory(db, f.userId, { name: 'X', kind: 'expense', parentId: other.categories.piso })).rejects.toThrow(NotFoundError);
  });
  it('las nuevas van al final y se pueden renombrar', async () => {
    const id = await createCategory(db, f.userId, { name: 'Ocio y compras', kind: 'expense', parentId: null });
    const cats = (await getSettings(db, f.userId)).categories;
    expect(cats.at(-1)!.id).toBe(id);
    await renameCategory(db, f.userId, id, 'Ocio');
    expect((await getSettings(db, f.userId)).categories.find((c) => c.id === id)!.name).toBe('Ocio');
  });
});

describe('setDefaultSplit', () => {
  it('guarda los porcentajes (el resto a 0) y el reparto por defecto cambia también el del mes abierto', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    await setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 70 }, { accountId: f.accounts.ahorro, percent: 30 }], '2026-10');
    const accounts = (await getSettings(db, f.userId)).accounts;
    expect(Object.fromEntries(accounts.map((a) => [a.name, a.defaultSavingsPercent]))).toEqual({ 'BBVA ahorro': 30, 'BBVA principal': 0, 'Tarjeta BBVA': 0, Trade: 70 });
    expect((await getMonthView(db, f.userId, '2026-10'))!.split.map((x) => x.percent)).toEqual([70, 30]);
  });
  it('cambia el reparto del mes actual y del preparado, no el de un diciembre reabierto', async () => {
    for (const ym of ['2026-12', '2027-02', '2027-03']) await ensureMonth(db, f.userId, ym);
    await setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 60 }, { accountId: f.accounts.ahorro, percent: 40 }], '2027-02');
    const percents = async (ym: string) => (await getMonthView(db, f.userId, ym))!.split.map((x) => x.percent);
    expect(await percents('2027-02')).toEqual([60, 40]);
    expect(await percents('2027-03')).toEqual([60, 40]);
    expect(await percents('2026-12')).toEqual([80, 20]);
  });
  it('exige que sume 100 y rechaza tarjetas', async () => {
    await expect(setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 90 }])).rejects.toThrow('El reparto debe sumar 100 %');
    const card = await createAccount(db, f.userId, { name: 'Tarjeta', bank: 'BBVA', type: 'credit_card', ...noCard, balanceCents: null });
    await expect(setDefaultSplit(db, f.userId, [{ accountId: card, percent: 100 }])).rejects.toThrow('Esa cuenta no puede recibir ahorro.');
  });
  it('rechaza cuentas repetidas sin tocar nada', async () => {
    await ensureMonth(db, f.userId, '2026-10');
    const before = (await getSettings(db, f.userId)).accounts.map((a) => [a.id, a.defaultSavingsPercent]);
    await expect(setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 50 }, { accountId: f.accounts.trade, percent: 50 }], '2026-10')).rejects.toThrow('Reparto no válido');
    expect((await getSettings(db, f.userId)).accounts.map((a) => [a.id, a.defaultSavingsPercent])).toEqual(before);
  });
  it('si el mes actual está cerrado o no existe, solo cambia el defecto', async () => {
    await setDefaultSplit(db, f.userId, [{ accountId: f.accounts.trade, percent: 100 }], '2026-10');
    expect(await findMonth(db, f.userId, '2026-10')).toBeNull();
  });
});
