import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { createTestDb } from '@/test/db';
import { createFixture } from '@/test/fixtures';
import { GET } from './route';

const ctx = vi.hoisted(() => ({ db: null as unknown, today: '' }));
vi.mock('@/db', () => ({ get db() { return ctx.db; } }));
vi.mock('@/lib/iso-date', async (original) => ({ ...await original<typeof import('@/lib/iso-date')>(), todayIso: () => ctx.today }));
vi.mock('@/features/auth/session', () => ({ getUserOrNull: async () => ({ id: 'u1' }) }));

const get = async (ym: string) => {
  const res = await GET(new Request(`https://k.test/api/months/${ym}`), { params: Promise.resolve({ ym }) });
  return { status: res.status, body: await res.json() };
};

beforeEach(async () => {
  const db: Db = await createTestDb();
  ctx.db = db;
  const f = await createFixture(db);
  await db.update(s.recurringItems).set({ paydayDay: 28 }).where(eq(s.recurringItems.id, f.items.nomina));
});

describe('GET /api/months/[ym]', () => {
  it('antes del cobro el mes siguiente no existe', async () => {
    ctx.today = '2027-02-25';
    expect((await get('2027-02')).body).toMatchObject({ nextPrepared: false, earlyIncomes: [] });
    expect((await get('2027-03')).status).toBe(404);
  });
  it('el día de cobro lo prepara, lo anuncia en el actual y lo sirve', async () => {
    ctx.today = '2027-02-26';
    expect((await get('2027-02')).body).toMatchObject({
      nextPrepared: true,
      earlyIncomes: [{ name: 'Nómina', yearMonth: '2027-03', paydayDate: '2027-02-26' }],
    });
    const next = await get('2027-03');
    expect(next.status).toBe(200);
    expect(next.body).toMatchObject({ view: { yearMonth: '2027-03', status: 'open' }, nextPrepared: false, earlyIncomes: [] });
    expect((await get('2027-04')).status).toBe(404);
  });
});
