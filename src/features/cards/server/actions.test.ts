import { beforeEach, expect, it, vi } from 'vitest';
import { convertEntryToPurchaseAction, createPurchaseAction, updatePurchaseAction } from './actions';
import { convertEntryToPurchase } from './convert';
import { createPurchase, updatePurchase } from './purchases';

vi.mock('@/db', () => ({ db: {} }));
vi.mock('@/features/auth/session', () => ({ requireUser: async () => ({ id: 'u1' }) }));
vi.mock('./purchases', () => ({
  createPurchase: vi.fn(), updatePurchase: vi.fn(), deletePurchase: vi.fn(), getPurchase: vi.fn(), updateInstallmentAmount: vi.fn(),
}));
vi.mock('./convert', () => ({ convertEntryToPurchase: vi.fn(), convertPurchaseToEntry: vi.fn(), splitPlanIntoPurchases: vi.fn() }));
beforeEach(() => { vi.clearAllMocks(); });

const id = '00000000-0000-4000-8000-000000000001';
const input = (purchaseDate: string) => ({ accountId: id, categoryId: id, name: 'Cena', purchaseDate, totalCents: 5000, installments: 1 });
const INVALID = { ok: false, error: 'Revisa los datos de la compra.' };

it('una compra nueva no admite una fecha anterior a 2016', async () => {
  expect(await createPurchaseAction({ ...input('2015-12-31'), id })).toEqual(INVALID);
  expect(await convertEntryToPurchaseAction(id, input('2015-12-31'))).toEqual(INVALID);
  expect(createPurchase).not.toHaveBeenCalled();
  expect(convertEntryToPurchase).not.toHaveBeenCalled();
  expect(await createPurchaseAction({ ...input('2016-01-01'), id })).toEqual({ ok: true });
});

it('una compra guardada con una fecha más antigua se sigue pudiendo editar', async () => {
  expect(await updatePurchaseAction(id, input('2015-12-31'))).toEqual({ ok: true });
  expect(updatePurchase).toHaveBeenCalledOnce();
});

it('una compra nueva necesita su id', async () => {
  expect(await createPurchaseAction(input('2027-01-10') as never)).toEqual(INVALID);
});
