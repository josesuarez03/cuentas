import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createPurchase } from '@/features/cards/server/purchases';
import { createTestDb } from '@/test/db';
import { createFixture, type Fixture } from '@/test/fixtures';
import { ensureMonth } from './months';
import { getUpcoming } from './upcoming';

let db: Db;
let f: Fixture;

beforeEach(async () => {
  db = await createTestDb();
  f = await createFixture(db);
});

describe('getUpcoming', () => {
  it('hereda el último importe registrado', async () => {
    const oct = await ensureMonth(db, f.userId, '2026-10');
    await db.update(s.entries).set({ amountCents: 3100 })
      .where(and(eq(s.entries.monthId, oct), eq(s.entries.recurringItemId, f.items.gas)));
    const up = await getUpcoming(db, f.userId, '2026-12');
    expect(up.items).toEqual([
      { id: f.items.gas, name: 'Gas', note: 'cada 2 meses', signedCents: -3100 },
      { id: f.items.portatil, name: 'Portátil', note: 'cuota 3 de 6', signedCents: -10000 },
    ]);
    expect(up.totalCents).toBe(-13100);
  });
  it('solo mira la plantilla del usuario', async () => {
    await createFixture(db, 'u2');
    const up = await getUpcoming(db, f.userId, '2026-11');
    expect(up.items).toEqual([{ id: f.items.portatil, name: 'Portátil', note: 'cuota 2 de 6', signedCents: -10000 }]);
  });
  it('añade una línea por tarjeta con su recibo', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const buy = (name: string, purchaseDate: string, totalCents: number) => createPurchase(db, f.userId, {
      accountId: f.accounts.tarjeta, categoryId: f.categories.piso, name, purchaseDate, totalCents, installments: 3,
    }, now);
    await buy('Móvil', '2026-11-10', 26898);
    await buy('Zapatillas', '2027-01-10', 6000);
    const up = await getUpcoming(db, f.userId, '2027-02');
    expect(up.items).toEqual([
      { id: f.items.gas, name: 'Gas', note: 'cada 2 meses', signedCents: -2800 },
      { id: f.items.portatil, name: 'Portátil', note: 'cuota 5 de 6', signedCents: -10000 },
      { id: f.accounts.tarjeta, name: 'Tarjeta BBVA', note: 'recibo del 5 feb', signedCents: -10966 },
    ]);
    expect(up.totalCents).toBe(-23766);
  });
});
