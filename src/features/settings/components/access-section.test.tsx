// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLoginNotice } from '@/features/auth/client/login-notice';
import { readPendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { settingsKey, type SettingsView } from '@/features/settings/domain/types';
import { AccessSection } from './access-section';

const actions = vi.hoisted(() => ({ requestCodeAction: vi.fn(), completeCodeAction: vi.fn() }));
vi.mock('@/features/auth/server/actions', () => actions);
const toast = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const EMAIL = 'jose@e2e.kuadrix.test';
const ACCESS: SettingsView['access'] = { email: EMAIL, hasPassword: false, hasGoogle: true };
const soon = () => new Date(Date.now() + 600_000).toISOString();
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setOnline(true);
  actions.requestCodeAction.mockImplementation(async () => ({ ok: true, expiresAt: soon() }));
  actions.completeCodeAction.mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); setOnline(true); });

function show(access: SettingsView['access'] | undefined = ACCESS) {
  const qc = new QueryClient();
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const view = render(<QueryClientProvider client={qc}><AccessSection access={access} /></QueryClientProvider>);
  return { ...view, invalidate };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = () => screen.queryByRole('dialog', { name: 'Revisa tu correo' });
const open = async () => {
  await userEvent.click(button('Poner contraseña'));
  return screen.findByRole('dialog', { name: 'Revisa tu correo' });
};

describe('lo que muestra', () => {
  it('email, sin contraseña y con Google', () => {
    show();
    expect(screen.getByRole('region', { name: 'Acceso' })).toBeTruthy();
    expect(screen.getByText(EMAIL)).toBeTruthy();
    expect(screen.getByText('Contraseña: sin poner')).toBeTruthy();
    expect(screen.getByText('Google: conectado')).toBeTruthy();
    expect(button('Poner contraseña')).toBeTruthy();
    expect(dialog()).toBeNull();
  });

  it('con contraseña y sin Google', () => {
    show({ email: EMAIL, hasPassword: true, hasGoogle: false });
    expect(screen.getByText('Contraseña: puesta')).toBeTruthy();
    expect(screen.getByText('Google: sin conectar')).toBeTruthy();
    expect(button('Cambiar contraseña')).toBeTruthy();
  });

  it('con una respuesta guardada sin `access`, espera sin romperse', () => {
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><AccessSection access={undefined} /></QueryClientProvider>);
    expect(screen.getByRole('region', { name: 'Acceso' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Contraseña:/)).toBeNull();
  });
});

describe('pedir el código', () => {
  it('lo pide para el email de la sesión, lo recuerda y abre el diálogo sin «Cambiar email»', async () => {
    show();
    const box = await open();
    expect(actions.requestCodeAction).toHaveBeenCalledWith({ mode: 'reset', email: EMAIL });
    expect(readPendingCode()).toMatchObject({ mode: 'reset', email: EMAIL });
    expect(within(box).getByLabelText('Código')).toBeTruthy();
    expect(within(box).queryByRole('button', { name: 'Cambiar email' })).toBeNull();
    expect(within(box).getAllByRole('heading')).toHaveLength(1);
  });

  it('un doble toque pide uno', async () => {
    actions.requestCodeAction.mockReturnValue(new Promise(() => {}));
    show();
    await userEvent.dblClick(button('Poner contraseña'));
    expect(actions.requestCodeAction).toHaveBeenCalledTimes(1);
    expect(button('Enviando…').disabled).toBe(true);
  });

  it('si no se puede, lo dice en la sección y deja volver a intentarlo', async () => {
    actions.requestCodeAction.mockResolvedValue({ ok: false, error: 'Has pedido demasiados códigos. Prueba más tarde.' });
    show();
    await userEvent.click(button('Poner contraseña'));
    expect((await screen.findByRole('alert')).textContent).toBe('Has pedido demasiados códigos. Prueba más tarde.');
    expect(button('Poner contraseña').disabled).toBe(false);
    expect(dialog()).toBeNull();
    expect(readPendingCode()).toBeNull();
  });

  it('si se cierra y se vuelve a pedir antes de 60 s, sigue con el código que ya salió', async () => {
    show();
    await open();
    await userEvent.click(button('Cerrar'));
    await waitFor(() => expect(dialog()).toBeNull());
    const sentAt = Date.now() - 20_000;
    actions.requestCodeAction.mockResolvedValue({
      ok: false, error: 'Espera un minuto antes de pedir otro código.', retryAt: new Date(sentAt + 60_000).toISOString(),
    });
    const box = await open();
    expect(within(box).getByRole<HTMLButtonElement>('button', { name: /^Reenviar código \(en/ }).disabled).toBe(true);
    expect(screen.queryByText(/Espera un minuto/)).toBeNull();
    expect(readPendingCode()).toEqual({ mode: 'reset', email: EMAIL, expiresAt: new Date(sentAt + 600_000).toISOString() });
  });

  it('sin conexión, el botón está desactivado', () => {
    setOnline(false);
    show();
    expect(button('Poner contraseña').disabled).toBe(true);
  });
});

describe('el diálogo', () => {
  it('vuelve a abrirse si la app se recargó al ir a mirar el correo', () => {
    savePendingCode({ mode: 'reset', email: EMAIL, expiresAt: soon() });
    show();
    expect(dialog()).toBeTruthy();
    expect(actions.requestCodeAction).not.toHaveBeenCalled();
  });

  it.each([
    ['de otro email', { mode: 'reset' as const, email: 'otra@e2e.kuadrix.test' }],
    ['de crear cuenta', { mode: 'signup' as const, email: EMAIL, name: 'José' }],
  ])('no se abre con un código %s', (_, pending) => {
    savePendingCode({ ...pending, expiresAt: soon() });
    show();
    expect(dialog()).toBeNull();
  });

  it('un toque fuera no lo cierra', async () => {
    show();
    await open();
    await userEvent.click(document.querySelector('[data-slot="dialog-overlay"]')!, { pointerEventsCheck: 0 });
    expect(dialog()).toBeTruthy();
    expect(readPendingCode()).not.toBeNull();
  });

  it('al cerrarlo olvida el código y devuelve el foco al botón', async () => {
    show();
    await open();
    await userEvent.click(button('Cerrar'));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(readPendingCode()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button('Poner contraseña')));
  });

  it('si la guarda pero no puede entrar, va a /login con el email y el aviso', async () => {
    const error = 'La contraseña está guardada, pero no hemos podido entrar. Entra con ella.';
    actions.completeCodeAction.mockResolvedValue({ ok: false, error, reason: 'password_saved' });
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    show();
    const box = await open();
    await userEvent.type(within(box).getByLabelText('Código'), '481902');
    await userEvent.type(within(box).getByLabelText('Contraseña nueva'), 'una-clave-larga');
    await userEvent.click(within(box).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(readLoginNotice()).toEqual({ email: EMAIL, error });
    expect(readPendingCode()).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('al guardar se cierra, avisa y refresca los ajustes', async () => {
    const { invalidate } = show();
    const box = await open();
    await userEvent.type(within(box).getByLabelText('Código'), '481902');
    await userEvent.type(within(box).getByLabelText('Contraseña nueva'), 'una-clave-larga');
    await userEvent.click(within(box).getByRole('button', { name: 'Confirmar' }));
    expect(actions.completeCodeAction).toHaveBeenCalledWith({
      mode: 'reset', email: EMAIL, code: '481902', password: 'una-clave-larga',
    });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(toast.success).toHaveBeenCalledWith('Contraseña guardada. Se han cerrado tus otras sesiones.');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: settingsKey });
    expect(readPendingCode()).toBeNull();
  });
});
