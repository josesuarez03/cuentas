// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountBalance } from '@/features/wealth/domain/types';
import { AccountList } from './account-list';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);
beforeEach(() => { online.useOnline.mockReturnValue(true); });
afterEach(cleanup);

const account: AccountBalance = { accountId: 'a1', name: 'BBVA principal', bank: 'BBVA', type: 'checking', realCents: 100000, realDate: '2026-10-01', estimatedCents: 100000, diffCents: 0, stale: false };

it('con conexión se puede actualizar el saldo', () => {
  render(<AccountList accounts={[account]} onUpdate={vi.fn()} />);
  expect((screen.getByRole('button', { name: 'Actualizar saldo de BBVA principal' }) as HTMLButtonElement).disabled).toBe(false);
});

it('sin conexión, Actualizar está desactivado', () => {
  online.useOnline.mockReturnValue(false);
  render(<AccountList accounts={[account]} onUpdate={vi.fn()} />);
  expect((screen.getByRole('button', { name: 'Actualizar saldo de BBVA principal' }) as HTMLButtonElement).disabled).toBe(true);
});

const savings: AccountBalance = { ...account, accountId: 'a2', name: 'BBVA ahorro', bank: 'bbva', type: 'savings', estimatedCents: 50000 };
const card: AccountBalance = { ...account, accountId: 'a3', name: 'Tarjeta BBVA', type: 'credit_card', estimatedCents: -30000 };
const trade: AccountBalance = { ...account, accountId: 'a4', name: 'Trade', bank: 'Trade', estimatedCents: 7000 };
const unknown = { realCents: null, realDate: null, estimatedCents: null, diffCents: null };
const text = (el: Element | null) => el?.textContent?.replace(/\u00a0/g, ' ');

it('junta las cuentas del mismo banco con la suma de sus saldos; la deuda resta', () => {
  const onUpdate = vi.fn();
  render(<AccountList accounts={[account, savings, card, trade]} onUpdate={onUpdate} />);
  expect(screen.getAllByRole('heading').map((h) => [h.tagName, h.textContent])).toEqual([['H3', 'BBVA · 3 cuentas']]);
  const group = screen.getByRole('list', { name: 'BBVA · 3 cuentas' });
  expect(within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
    'Actualizar saldo de BBVA ahorro', 'Actualizar saldo de BBVA principal', 'Actualizar saldo de Tarjeta BBVA',
  ]);
  expect(text(screen.getByText('Suma estimada:').parentElement)).toBe('Suma estimada: 1.200,00 €');
  expect(screen.queryByText(/Falta el saldo/)).toBeNull();
  within(group).getByRole('button', { name: 'Actualizar saldo de Tarjeta BBVA' }).click();
  expect(onUpdate).toHaveBeenCalledWith(card);
});

it('si falta algún saldo, lo dice junto a la suma de los que hay', () => {
  const { rerender } = render(<AccountList accounts={[account, { ...savings, ...unknown }, card]} onUpdate={vi.fn()} />);
  expect(screen.getByText('Falta el saldo de BBVA ahorro')).toBeTruthy();
  expect(text(screen.getByText('Suma estimada:').parentElement)).toBe('Suma estimada: 700,00 €');
  rerender(<AccountList accounts={[account, { ...savings, ...unknown }, { ...card, ...unknown }]} onUpdate={vi.fn()} />);
  expect(screen.getByText('Falta el saldo de BBVA ahorro y Tarjeta BBVA')).toBeTruthy();
});

it('sin ningún saldo no enseña una suma de cero', () => {
  render(<AccountList accounts={[{ ...account, ...unknown }, { ...savings, ...unknown }]} onUpdate={vi.fn()} />);
  expect(text(screen.getByText('Suma estimada:').parentElement)).toBe('Suma estimada: —');
});
