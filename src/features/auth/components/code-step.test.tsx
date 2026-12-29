// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type PendingCode, readPendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { CodeStep } from './code-step';

const actions = vi.hoisted(() => ({ requestCodeAction: vi.fn(), completeCodeAction: vi.fn() }));
vi.mock('@/features/auth/server/actions', () => actions);

const PENDING: PendingCode = { mode: 'signup', email: 'jose@e2e.kuadrix.test', name: 'José Pérez', expiresAt: '2026-12-28T10:10:00.000Z' };
const PASSWORD = 'una-clave-larga';
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00Z') });
  localStorage.clear();
  setOnline(true);
  actions.completeCodeAction.mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); setOnline(true); });

const code = () => screen.getByLabelText<HTMLInputElement>('Código');
const password = () => screen.getByLabelText<HTMLInputElement>('Contraseña nueva');
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
function fill(c = '481902', p = PASSWORD) {
  fireEvent.change(code(), { target: { value: c } });
  fireEvent.change(password(), { target: { value: p } });
}
function show(props: Partial<React.ComponentProps<typeof CodeStep>> = {}) {
  const onDone = vi.fn();
  render(<CodeStep pending={PENDING} onDone={onDone} onPasswordSaved={vi.fn()} {...props} />);
  return { onDone };
}

describe('confirmar', () => {
  it('envía el código pegado con espacio, borra lo pendiente y avisa', async () => {
    savePendingCode(PENDING);
    const { onDone } = show();
    expect(screen.getByText('jo…@e2e.kuadrix.test')).toBeTruthy();
    fill('481 902');
    await press('Confirmar');
    expect(actions.completeCodeAction).toHaveBeenCalledWith({
      mode: 'signup', email: PENDING.email, name: 'José Pérez', code: '481902', password: PASSWORD,
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(readPendingCode()).toBeNull();
  });

  it('los campos sirven al teclado numérico, al código recibido y al gestor de contraseñas', () => {
    show();
    expect(code().inputMode).toBe('numeric');
    expect(code().autocomplete).toBe('one-time-code');
    expect(password().autocomplete).toBe('new-password');
    const form = code().form!;
    expect(password().form).toBe(form);
    const username = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    expect(username.value).toBe(PENDING.email);
    expect(username.readOnly).toBe(true);
    expect(screen.queryByRole('textbox', { name: /email/i })).toBeNull();
  });

  it('un doble toque envía una vez', async () => {
    actions.completeCodeAction.mockReturnValue(new Promise(() => {}));
    show();
    fill();
    const form = code().form!;
    await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(actions.completeCodeAction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['48190', PASSWORD, 'Escribe las 6 cifras del código.'],
    ['481902', 'corta', 'La contraseña debe tener entre 10 y 128 caracteres.'],
  ])('con %s y %s avisa sin gastar un intento', async (c, p, message) => {
    show();
    fill(c, p);
    await press('Confirmar');
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(actions.completeCodeAction).not.toHaveBeenCalled();
  });

  it('código agotado: lo dice, conserva lo escrito y deja pedir otro', async () => {
    actions.completeCodeAction.mockResolvedValue({ ok: false, error: 'Este código ya no vale. Pide otro.' });
    const { onDone } = show();
    fill();
    await advance(60_000);
    await press('Confirmar');
    expect(screen.getByRole('alert').textContent).toBe('Este código ya no vale. Pide otro.');
    expect(onDone).not.toHaveBeenCalled();
    expect(password().value).toBe(PASSWORD);
    expect(button('Reenviar código').disabled).toBe(false);
  });

  it('si se corta la red avisa, conserva lo escrito y se puede repetir', async () => {
    actions.completeCodeAction.mockRejectedValueOnce(new TypeError('Load failed'));
    const { onDone } = show();
    fill();
    await press('Confirmar');
    expect(screen.getByRole('alert').textContent).toMatch(/Revisa la conexión/);
    expect(code().value).toBe('481902');
    await press('Confirmar');
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('reenviar', () => {
  it('espera 60 s desde el envío, también tras recargar', async () => {
    vi.setSystemTime(new Date('2026-12-28T10:00:20Z'));
    show();
    expect(button('Reenviar código (en 40 s)').disabled).toBe(true);
    await advance(39_000);
    expect(button('Reenviar código (en 1 s)').disabled).toBe(true);
    await advance(1_000);
    expect(button('Reenviar código').disabled).toBe(false);
  });

  it('pide otro, guarda la caducidad nueva y vuelve a contar', async () => {
    savePendingCode(PENDING);
    show();
    await advance(60_000);
    const expiresAt = '2026-12-28T10:11:00.000Z';
    actions.requestCodeAction.mockResolvedValue({ ok: true, expiresAt });
    fill();
    await press('Reenviar código');
    expect(actions.requestCodeAction).toHaveBeenCalledWith({ mode: 'signup', email: PENDING.email });
    expect(readPendingCode()).toEqual({ ...PENDING, expiresAt });
    expect(screen.getByRole('status').textContent).toBe('Te hemos enviado otro código.');
    expect(code().value).toBe('');
    expect(password().value).toBe(PASSWORD);
    expect(button('Reenviar código (en 60 s)').disabled).toBe(true);
  });

  it('si se cierra antes de la respuesta, no vuelve a guardar el código', async () => {
    let answer!: (v: unknown) => void;
    actions.requestCodeAction.mockReturnValue(new Promise((r) => { answer = r; }));
    const view = render(<CodeStep pending={PENDING} onDone={vi.fn()} onPasswordSaved={vi.fn()} />);
    await advance(60_000);
    await press('Reenviar código');
    view.unmount();
    await act(async () => { answer({ ok: true, expiresAt: '2026-12-28T10:11:00.000Z' }); });
    expect(localStorage.length).toBe(0);
  });

  it('lo guarda también con los efectos dobles de React en desarrollo', async () => {
    render(<StrictMode><CodeStep pending={PENDING} onDone={vi.fn()} onPasswordSaved={vi.fn()} /></StrictMode>);
    await advance(60_000);
    const expiresAt = '2026-12-28T10:11:00.000Z';
    actions.requestCodeAction.mockResolvedValue({ ok: true, expiresAt });
    await press('Reenviar código');
    expect(readPendingCode()).toEqual({ ...PENDING, expiresAt });
  });

  it('usa la espera que indica el servidor', async () => {
    show();
    await advance(60_000);
    actions.requestCodeAction.mockResolvedValue({
      ok: false, error: 'Espera un minuto antes de pedir otro código.', retryAt: '2026-12-28T10:01:30.000Z',
    });
    await press('Reenviar código');
    expect(screen.getByRole('alert').textContent).toBe('Espera un minuto antes de pedir otro código.');
    expect(button('Reenviar código (en 30 s)').disabled).toBe(true);
  });

  it('si no se ha podido enviar, se puede repetir', async () => {
    show();
    await advance(60_000);
    actions.requestCodeAction.mockRejectedValue(new TypeError('Load failed'));
    await press('Reenviar código');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(button('Reenviar código').disabled).toBe(false);
  });
});

it('«Cambiar email» solo sale si se puede cambiar', async () => {
  show();
  expect(screen.queryByRole('button', { name: 'Cambiar email' })).toBeNull();
  cleanup();
  const onChangeEmail = vi.fn();
  show({ onChangeEmail });
  await press('Cambiar email');
  expect(onChangeEmail).toHaveBeenCalledTimes(1);
});

it('sin conexión no deja confirmar ni reenviar', async () => {
  setOnline(false);
  show();
  await advance(60_000);
  expect(button('Confirmar').disabled).toBe(true);
  expect(button('Reenviar código').disabled).toBe(true);
});
