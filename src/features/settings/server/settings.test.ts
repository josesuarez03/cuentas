import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createPurchase } from '@/features/cards/server/purchases';
import { ensureMonth, getMonthView } from '@/features/month/server/months';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { getPreferences, getSettings, updatePreferences } from './settings';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

describe('getSettings', () => {
  it('lee todo lo del usuario con cuotas restantes y etiqueta de subcategoría', async () => {
    const [luz] = await db.insert(s.categories).values({ userId: f.userId, name: 'Luz', kind: 'expense', parentId: f.categories.piso }).returning();
    await db.insert(s.recurringItems).values({ userId: f.userId, name: 'Luz', kind: 'expense', categoryId: luz.id, accountId: f.accounts.principal, amountCents: 4500, frequency: 'monthly', startMonth: '2026-10' });
    await createFixture(db, 'u2');
    const v = await getSettings(db, f.userId, '2026-12');
    expect(v.accounts).toHaveLength(4);
    expect(v.recurring.find((r) => r.name === 'Portátil')).toMatchObject({ currentInstallment: 3, remainingInstallments: 3 });
    expect(v.recurring.find((r) => r.name === 'Luz')!.categoryLabel).toBe('Piso › Luz');
    expect(v.funds[0]).toMatchObject({ name: 'Regalos', balanceCents: 0 });
    expect(v.preferences).toEqual({ emailNotifications: true, pushNotifications: false });
  });

  it('el saldo de una hucha no cuenta la aportación de un mes preparado', async () => {
    await ensureMonth(db, f.userId, '2026-12');
    await ensureMonth(db, f.userId, '2027-01');
    expect((await getSettings(db, f.userId, '2026-12')).funds.map((x) => x.balanceCents)).toEqual([5000]);
    expect((await getSettings(db, f.userId, '2027-01')).funds.map((x) => x.balanceCents)).toEqual([10000]);
  });

  it('trae las compras a cuotas del usuario, con la cuota del mes como en Mes', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const buy = (fx: Fixture, name: string, purchaseDate: string, installments: number) => createPurchase(db, fx.userId, {
      accountId: fx.accounts.tarjeta, categoryId: fx.categories.piso, name, purchaseDate, totalCents: 10000, installments,
    }, now);
    await ensureMonth(db, f.userId, '2027-01');
    const movil = await buy(f, 'Móvil', '2026-11-10', 3);
    await buy(f, 'Cena', '2026-12-30', 1);
    const cancelled = await buy(f, 'Silla', '2026-11-10', 3);
    await db.update(s.cardPurchases).set({ cancelledAt: now }).where(eq(s.cardPurchases.id, cancelled));
    await buy(await createFixture(db, 'u2'), 'Ajena', '2026-11-10', 3);

    const purchases = async (ym: string) => (await getSettings(db, f.userId, ym)).purchases;
    expect(await purchases('2027-01')).toEqual([{
      id: movil, name: 'Móvil', categoryLabel: 'Piso', accountName: 'Tarjeta BBVA', amountCents: 3333,
      installmentsTotal: 3, currentInstallment: 2, remainingInstallments: 1, startMonth: '2026-12', month: '2027-01',
    }]);
    const month = (await getMonthView(db, f.userId, '2027-01'))!;
    expect(month.cards[0].entries.find((e) => e.name === 'Móvil')!.note).toBe('Cuota 2 de 3 · Piso');
    // Antes de empezar, la primera cuota; al terminar, la última.
    expect((await purchases('2026-11'))[0]).toMatchObject({ amountCents: 3334, currentInstallment: null, remainingInstallments: 3 });
    expect((await purchases('2027-03'))[0]).toMatchObject({ amountCents: 3333, currentInstallment: null, remainingInstallments: 0 });
  });

  it('cada compra dice en qué mes se ve, y ese mes existe', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    await ensureMonth(db, f.userId, '2027-01');
    await createPurchase(db, f.userId, {
      accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name: 'Bici', purchaseDate: '2027-01-10', totalCents: 9000, installments: 3,
    }, now); // febrero, marzo y abril
    const month = async (ym: string) => (await getSettings(db, f.userId, ym)).purchases[0].month;
    expect(await month('2027-01')).toBe('2027-01'); // febrero no existe: está en «Próximo recibo»
    await ensureMonth(db, f.userId, '2027-02');
    expect(await month('2027-01')).toBe('2027-02'); // ya preparado
    expect(await month('2027-03')).toBe('2027-03');
    expect(await month('2027-06')).toBe('2027-06'); // terminada en abril, que no existe
    await ensureMonth(db, f.userId, '2027-04');
    expect(await month('2027-06')).toBe('2027-04');
  });

  it('dice cómo entra el usuario, solo con sus filas y sin mandar el hash', async () => {
    const other = await createFixture(db, 'u2');
    const account = (id: string, userId: string, providerId: string, password?: string) =>
      db.insert(s.account).values({ id, accountId: id, providerId, userId, password, accessToken: `token-${id}` });
    await account('g2', other.userId, 'google');
    await account('c2', other.userId, 'credential', 'hash-ajeno');
    const [{ email }] = await db.select({ email: s.user.email }).from(s.user).where(eq(s.user.id, f.userId));

    expect((await getSettings(db, f.userId)).access).toEqual({ email, hasPassword: false, hasGoogle: false });
    await account('g1', f.userId, 'google');
    expect((await getSettings(db, f.userId)).access).toEqual({ email, hasPassword: false, hasGoogle: true });
    await account('c1', f.userId, 'credential', 'hash-propio');
    const view = await getSettings(db, f.userId);
    expect(view.access).toEqual({ email, hasPassword: true, hasGoogle: true });
    expect(JSON.stringify(view)).not.toMatch(/hash-|token-/);
  });

  it('crea las preferencias al leerlas y guarda los cambios solo para ese usuario', async () => {
    const other = await createFixture(db, 'u2');
    expect(await getPreferences(db, f.userId)).toEqual({ emailNotifications: true, pushNotifications: false });
    expect(await getPreferences(db, f.userId)).toEqual({ emailNotifications: true, pushNotifications: false });
    await updatePreferences(db, f.userId, { emailNotifications: false });
    expect(await getPreferences(db, f.userId)).toEqual({ emailNotifications: false, pushNotifications: false });
    expect(await getPreferences(db, other.userId)).toEqual({ emailNotifications: true, pushNotifications: false });
    expect(await db.select().from(s.userSettings)).toHaveLength(2);
  });
});
