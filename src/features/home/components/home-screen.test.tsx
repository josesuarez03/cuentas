// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recomputeView } from '@/features/month/domain/month-view';
import type { MonthResponse } from '@/features/month/hooks/use-month';
import { todayIso } from '@/lib/iso-date';
import { entryView } from '@/test/month-view';
import { HomeScreen } from './home-screen';

const { push, useMonth } = vi.hoisted(() => ({ push: vi.fn(), useMonth: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/features/month/hooks/use-month', () => ({ useMonth, useConfirmIncome: () => ({ mutate: vi.fn() }), MonthFetchError: class extends Error {} }));
vi.mock('@/features/month/hooks/use-loans', () => ({ useMarkLoanRepaid: () => ({ mutate: vi.fn() }) }));
vi.mock('@/features/wealth/hooks/use-wealth', () => ({ useWealth: () => ({ data: undefined }), useAddSnapshot: () => ({ mutate: vi.fn() }) }));
vi.mock('@/features/month/components/add-entry-sheet', () => ({ AddEntrySheet: () => null }));
vi.mock('@/features/wealth/components/update-balance-sheet', () => ({ UpdateBalanceSheet: () => null }));

const nomina = entryView({ id: 'e1', kind: 'income', name: 'Extra', amountCents: 5000, status: 'pending' });
const data: MonthResponse = {
  view: recomputeView({
    yearMonth: '2027-02', status: 'open', cards: [], nextStatements: [], pockets: [], funds: [], split: [],
    categories: [{ id: 'ing', name: 'Ingresos', totalCents: 0, entries: [nomina] }],
  }),
  catalog: { categories: [], accounts: [] } as unknown as MonthResponse['catalog'],
  upcoming: null, upcomingLater: null, nextPrepared: true,
  earlyIncomes: [{ entryId: 'n1', recurringItemId: 'r1', name: 'Nómina', amountCents: 187000, yearMonth: '2027-03', paydayDate: todayIso() }],
};
beforeEach(() => { useMonth.mockReturnValue({ data, isPending: false, isError: false }); });
afterEach(() => { cleanup(); push.mockClear(); });

it('un ingreso adelantado lleva a confirmarlo en su mes', async () => {
  render(<HomeScreen />);
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar Nómina' }));
  expect(push).toHaveBeenCalledWith('/mes/2027-03?confirmar=n1');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('uno del mes actual se confirma sin salir de Inicio', async () => {
  render(<HomeScreen />);
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar Extra' }));
  expect(screen.getByRole('dialog', { name: 'Confirmar Extra' })).toBeTruthy();
  expect(push).not.toHaveBeenCalled();
});
