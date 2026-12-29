// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SettingsView } from '@/features/settings/domain/types';
import { renameCategoryAction } from '@/features/settings/server/general-actions';
import { updateFundAction, updatePocketAction } from '@/features/settings/server/templates-actions';
import { CategoriesSection } from './categories-section';
import { PocketsFundsSection } from './pockets-funds-section';

vi.mock('@/features/settings/server/general-actions', () => ({
  createCategoryAction: vi.fn(), renameCategoryAction: vi.fn(), updatePreferencesAction: vi.fn(),
}));
vi.mock('@/features/settings/server/templates-actions', () => ({
  createFundAction: vi.fn(), createPocketAction: vi.fn(), updateFundAction: vi.fn(), updatePocketAction: vi.fn(),
}));
vi.mock('@/features/month/server/actions', () => ({}));

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
  window.matchMedia = ((media: string) => ({
    matches: false, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const settings: SettingsView = {
  accounts: [{ id: 'a1', name: 'BBVA', bank: 'BBVA', type: 'checking', defaultSavingsPercent: 0, chargeDay: null, paymentAccountId: null }],
  categories: [{ id: 'c1', name: 'Piso', kind: 'expense', parentId: null }, { id: 'c2', name: 'Luz', kind: 'expense', parentId: 'c1' }],
  recurring: [], purchases: [],
  pockets: [{ id: 'p1', name: 'Ocio', accountId: 'a1', monthlyLimitCents: 15000 }],
  funds: [{ id: 'f1', name: 'Regalos', accountId: 'a1', monthlyAllocationCents: 5000, balanceCents: 5000 }],
  preferences: { emailNotifications: true, pushNotifications: false },
  access: { email: 'jose@e2e.kuadrix.test', hasPassword: false, hasGoogle: true },
};

it.each([
  { name: 'Luz', title: 'Editar categoría', action: renameCategoryAction, saved: ['c2', 'Luz nuevo'] },
  { name: 'Ocio', title: 'Editar bolsa', action: updatePocketAction, saved: ['p1', { name: 'Ocio nuevo', accountId: 'a1', monthlyLimitCents: 15000 }] },
  { name: 'Regalos', title: 'Editar hucha', action: updateFundAction, saved: ['f1', { name: 'Regalos nuevo', accountId: 'a1', monthlyAllocationCents: 5000 }] },
])('$name: tocar la fila la edita; si falla conserva lo escrito y, al guardar, el foco vuelve a la fila', async ({ name, title, action, saved }) => {
  vi.mocked(action).mockResolvedValueOnce({ ok: false, error: 'No encontrada' }).mockResolvedValueOnce({ ok: true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CategoriesSection categories={settings.categories} />
      <PocketsFundsSection settings={settings} />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: `Editar ${name}` }));
  const dialog = screen.getByRole('dialog', { name: title });
  await waitFor(() => expect(document.activeElement).toBe(dialog));
  await userEvent.type(screen.getByLabelText('Nombre'), ' nuevo');
  await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText('No encontrada')).toBeTruthy();
  expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).toBe(`${name} nuevo`);
  await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(vi.mocked(action).mock.calls).toEqual([saved, saved]);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `Editar ${name}` })));
});
