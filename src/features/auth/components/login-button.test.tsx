// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LoginButton } from './login-button';

const auth = vi.hoisted(() => ({ signIn: { social: vi.fn() } }));
vi.mock('@/features/auth/auth-client', () => ({ authClient: auth }));

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

function Google() {
  const [opening, setOpening] = useState(false);
  return <LoginButton callbackURL="/inicio" opening={opening} onOpening={setOpening} />;
}

it('antes de ir a Google borra las copias sin conexión de quien usó antes el dispositivo', async () => {
  let deleted!: (v: boolean) => void;
  const remove = vi.fn(() => new Promise<boolean>((r) => { deleted = r; }));
  vi.stubGlobal('caches', { keys: async () => ['kuadrix-pages-v1', 'kuadrix-static-v1'], delete: remove });
  auth.signIn.social.mockReturnValue(new Promise(() => {}));
  render(<Google />);
  await userEvent.click(screen.getByRole('button', { name: 'Entrar con Google' }));
  await waitFor(() => expect(remove.mock.calls).toEqual([['kuadrix-pages-v1']]));
  expect(auth.signIn.social).not.toHaveBeenCalled();
  await act(async () => { deleted(true); });
  expect(auth.signIn.social).toHaveBeenCalledTimes(1);
});

it('si no se pueden borrar las copias, va a Google igual', async () => {
  vi.stubGlobal('caches', { keys: vi.fn().mockRejectedValue(new Error('bloqueado')) });
  auth.signIn.social.mockResolvedValue({ error: null });
  render(<Google />);
  await userEvent.click(screen.getByRole('button', { name: 'Entrar con Google' }));
  await waitFor(() => expect(auth.signIn.social).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('si Google no se puede abrir (sin red), avisa y se puede repetir', async () => {
  auth.signIn.social.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<Google />);
  await userEvent.click(screen.getByRole('button', { name: 'Entrar con Google' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Revisa la conexión/);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Entrar con Google' }).disabled).toBe(false);
});
