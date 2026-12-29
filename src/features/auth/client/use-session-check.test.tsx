// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionCheck } from './use-session-check';

const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/features/auth/auth-client', () => ({ authClient: auth }));

const replace = vi.fn();
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, replace });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  visibility = 'visible';
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

const SIGNED_IN = { data: { session: { id: 's1' }, user: { id: 'u1' } }, error: null };
const SIGNED_OUT = { data: null, error: null };

function showAgain() {
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
}

const onSignedOut = vi.fn();
const mount = (next: string, active = true) => renderHook(() => useSessionCheck(next, active, onSignedOut));

it('al volver a la PWA con sesión (cerrada la ventana de Google), entra en el destino pendiente', async () => {
  auth.getSession.mockResolvedValue(SIGNED_IN);
  mount('/mes/2026-10?confirmar=e1');
  act(() => showAgain());
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/mes/2026-10?confirmar=e1'));
});

it('también comprueba en pageshow restaurado y en focus', async () => {
  auth.getSession.mockResolvedValue(SIGNED_IN);
  mount('/inicio');
  const restored = new Event('pageshow') as PageTransitionEvent;
  Object.defineProperty(restored, 'persisted', { value: true });
  act(() => { window.dispatchEvent(restored); });
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  act(() => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
});

it('pageshow no restaurado y ocultarse no comprueban', () => {
  mount('/inicio');
  act(() => {
    window.dispatchEvent(new Event('pageshow'));
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(auth.getSession).not.toHaveBeenCalled();
});

it('no apila comprobaciones a la vez', async () => {
  let resolve!: (v: typeof SIGNED_OUT) => void;
  auth.getSession.mockReturnValue(new Promise((r) => { resolve = r; }));
  mount('/inicio');
  act(() => {
    showAgain();
    window.dispatchEvent(new Event('focus'));
    showAgain();
  });
  expect(auth.getSession).toHaveBeenCalledTimes(1);
  await act(async () => { resolve(SIGNED_OUT); });
  auth.getSession.mockResolvedValue(SIGNED_OUT);
  act(() => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(auth.getSession).toHaveBeenCalledTimes(2));
});

it('si getSession falla (sin red), se queda en /login sin romper', async () => {
  auth.getSession.mockRejectedValue(new TypeError('Failed to fetch'));
  mount('/inicio');
  act(() => showAgain());
  await waitFor(() => expect(auth.getSession).toHaveBeenCalled());
  expect(replace).not.toHaveBeenCalled();
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});

it('sin activar no comprueba', () => {
  mount('/inicio', false);
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(auth.getSession).not.toHaveBeenCalled();
});
