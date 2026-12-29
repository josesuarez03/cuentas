// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settingsKey, type SettingsRecurring, type SettingsView } from '@/features/settings/domain/types';
import { DESKTOP_QUERY } from '@/shared/hooks/use-media-query';
import { SettingsScreen } from './settings-screen';

/** Ninguna se llega a llamar. */
const actions = vi.hoisted(() => new Proxy({}, { has: () => true, get: (_, name) => (name === 'then' ? undefined : () => { throw new Error(String(name)); }) }));
vi.mock('@/features/settings/server/templates-actions', () => actions);
vi.mock('@/features/settings/server/general-actions', () => actions);
vi.mock('@/features/month/server/actions', () => actions);
vi.mock('@/features/notifications/server/actions', () => actions);
vi.mock('@/features/auth/server/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const item: SettingsRecurring = {
  id: 'r1', name: 'Luz', kind: 'expense', categoryId: 'c1', categoryLabel: 'Piso', accountId: 'a1', accountName: 'BBVA', amountCents: 6000,
  frequency: 'monthly', startMonth: '2026-01', anchorMonth: null, installmentsTotal: null, paydayDay: null, paydayRule: 'before', active: true,
  currentInstallment: null, remainingInstallments: null,
};
const settings: SettingsView = {
  accounts: [{ id: 'a1', name: 'BBVA', bank: 'BBVA', type: 'checking', defaultSavingsPercent: 0, chargeDay: null, paymentAccountId: null }],
  categories: [{ id: 'c1', name: 'Piso', kind: 'expense', parentId: null }],
  recurring: [
    item, { ...item, id: 'r2', name: 'Gas' },
    { ...item, id: 'p1', name: 'Portátil', frequency: 'installments', installmentsTotal: 6, currentInstallment: 3, remainingInstallments: 3 },
  ],
  purchases: [], pockets: [], funds: [], preferences: { emailNotifications: true, pushNotifications: false },
  access: { email: 'ana@e2e.kuadrix.test', hasPassword: false, hasGoogle: true },
};

let desktop = false;
beforeEach(() => {
  window.matchMedia = ((media: string) => ({
    matches: desktop && media === DESKTOP_QUERY, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); onlineManager.setOnline(true); });

it.each([['móvil', false], ['escritorio', true]])('sin conexión, en Recurrentes solo se puede filtrar y buscar (%s)', async (_, isDesktop) => {
  desktop = isDesktop;
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(settingsKey, settings);
  render(<QueryClientProvider client={qc}><SettingsScreen vapidPublicKey={null} /></QueryClientProvider>);

  await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar partida' }), 'luz');
  expect(screen.getByText('Luz')).toBeTruthy();
  expect(screen.queryByText('Gas')).toBeNull();
  await userEvent.keyboard('{Escape}');
  await userEvent.click(screen.getByRole('radio', { name: 'Cuotas' }));
  expect(screen.getByText('Portátil')).toBeTruthy();

  const writes = [
    screen.getByRole('button', { name: 'Añadir partida' }), ...screen.getAllByRole('switch'),
    ...screen.queryAllByRole('button', { name: /^(Editar|Añadir|Nueva|Guardar)/ }),
  ];
  expect(writes.length).toBeGreaterThan(3);
  for (const control of writes) expect(control.matches(':disabled')).toBe(true);
});
