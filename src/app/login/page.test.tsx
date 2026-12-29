// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LoginPage from './page';

vi.mock('@/features/auth/components/auth-screen', () => ({
  AuthScreen: ({ next, googleError }: { next: string; googleError: boolean }) => <p>{`${next} ${googleError}`}</p>,
}));
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });
afterEach(() => { cleanup(); setOnline(true); });

const show = async (params: { error?: string; next?: string }) => render(await LoginPage({ searchParams: Promise.resolve(params) }));

it.each([
  [{ next: '/mes/2026-10?confirmar=e1' }, '/mes/2026-10?confirmar=e1 false'],
  [{ next: '//evil.com', error: 'acceso' }, '/inicio true'],
])('valida el destino y pasa el error de Google: %o', async (params, expected) => {
  await show(params);
  expect(screen.getByRole('heading', { name: 'Kuadrix' })).toBeTruthy();
  expect(screen.getByText(expected)).toBeTruthy();
});

it('sin conexión muestra el aviso habitual', async () => {
  setOnline(false);
  await show({});
  expect(screen.getByRole('status').textContent).toMatch(/Sin conexión/);
});
