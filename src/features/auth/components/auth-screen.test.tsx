// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLoginNotice, saveLoginNotice } from '@/features/auth/client/login-notice';
import { type PendingCode, readPendingCode, savePendingCode } from '@/features/auth/client/pending-code';
import { SAVED_STEP_SCRIPT } from '@/features/auth/client/saved-step';
import { AuthScreen } from './auth-screen';

const actions = vi.hoisted(() => ({ loginAction: vi.fn(), requestCodeAction: vi.fn(), completeCodeAction: vi.fn() }));
vi.mock('@/features/auth/server/actions', () => actions);
const auth = vi.hoisted(() => ({ getSession: vi.fn(), signIn: { social: vi.fn() } }));
vi.mock('@/features/auth/auth-client', () => ({ authClient: auth }));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const EMAIL = 'ana@e2e.kuadrix.test';
const replace = vi.fn();
const define = (key: string, value: unknown) => Object.defineProperty(navigator, key, { configurable: true, get: () => value });
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  define('onLine', true);
  vi.stubGlobal('location', { ...window.location, replace });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  for (const key of ['onLine', 'userAgent']) delete (navigator as unknown as Record<string, unknown>)[key];
});

const show = (props: { googleError?: boolean } = {}) => render(<AuthScreen next="/mes/2026-10?confirmar=e1" {...props} />);
/** Desde la portada, como quien llega sin nada pendiente. */
function openForm() {
  show();
  fireEvent.click(button('Iniciar sesión'));
}
const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const heading = (name: string) => screen.findByRole('heading', { name });

describe('portada', () => {
  it('solo tiene «Iniciar sesión», que abre Entrar con el foco en su título; «Volver» regresa', async () => {
    show();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Iniciar sesión']);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    await press('Iniciar sesión');
    expect(document.activeElement).toBe(await heading('Entrar'));
    fireEvent.click(button('Volver')); // sin puntero: un toque tan seguido se ignora
    expect(screen.queryByRole('heading')).toBeNull();
    expect(document.activeElement).toBe(button('Iniciar sesión'));
  });

  it('sin conexión también abre Entrar', async () => {
    define('onLine', false);
    show();
    await press('Iniciar sesión');
    expect(await heading('Entrar')).toBeTruthy();
  });

  it('el servidor la pinta, y con error de Google pinta Entrar', () => {
    const html = document.createElement('div');
    html.innerHTML = renderToString(<AuthScreen next="/inicio" />);
    expect(html.textContent).toBe('Iniciar sesión');
    html.innerHTML = renderToString(<AuthScreen next="/inicio" googleError />);
    expect(html.querySelector('h2')?.textContent).toBe('Entrar');
    expect(html.querySelector('form')?.method).toBe('post'); // el formulario nunca iría en la URL
  });
});

describe('doble toque en «Iniciar sesión»', () => {
  const tap = (name: string) => fireEvent.click(button(name), { detail: 1 });

  it('el segundo toque no activa nada del formulario; pasado un momento, sí', async () => {
    show();
    tap('Iniciar sesión');
    for (const name of ['Entrar con Google', 'Crear cuenta', 'Volver']) {
      tap(name);
      expect(screen.getByRole('heading', { name: 'Entrar' })).toBeTruthy();
    }
    expect(button('Entrar con Google').disabled).toBe(false);
    expect(auth.signIn.social).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 450));
    tap('Volver');
    expect(button('Iniciar sesión')).toBeTruthy();
  });

  it('con el teclado se puede seguir enseguida', () => {
    show();
    tap('Iniciar sesión');
    fireEvent.click(button('Volver'), { detail: 0 });
    expect(button('Iniciar sesión')).toBeTruthy();
  });
});

describe('al volver a la app', () => {
  const comeBack = () => act(async () => { window.dispatchEvent(new Event('focus')); });

  it.each([['la portada', show], ['Entrar', openForm]])('con sesión, desde %s entra en el destino pendiente', async (_, open) => {
    auth.getSession.mockResolvedValue({ data: { session: { id: 's1' } }, error: null });
    open();
    await comeBack();
    expect(auth.getSession).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/mes/2026-10?confirmar=e1');
  });

  it('sin sesión, Google deja de estar en «Abriendo Google…»', async () => {
    auth.signIn.social.mockReturnValue(new Promise(() => {}));
    auth.getSession.mockResolvedValue({ data: null, error: null });
    openForm();
    await press('Entrar con Google');
    expect(button('Abriendo Google…').disabled).toBe(true);
    await comeBack();
    expect(button('Entrar con Google').disabled).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('Entrar', () => {
  it('tiene email, contraseña, Google, crear cuenta y contraseña olvidada', () => {
    openForm();
    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeTruthy();
    expect(input('Email').autocomplete).toBe('username');
    expect(input('Contraseña').autocomplete).toBe('current-password');
    expect(input('Contraseña').form).toBe(input('Email').form);
    for (const name of ['Entrar', 'He olvidado mi contraseña', 'Entrar con Google', 'Crear cuenta', 'Volver']) expect(button(name)).toBeTruthy();
  });

  it('la app instalada en iPhone también ofrece Google, y su error lo dice', () => {
    define('userAgent', IPHONE);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    show({ googleError: true });
    expect(button('Entrar con Google')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Este email no tiene acceso. Entra con la cuenta de Google autorizada.');
  });

  it('entra y va al destino pendiente, sin dejar repetir', async () => {
    actions.loginAction.mockResolvedValue({ ok: true });
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    expect(actions.loginAction).toHaveBeenCalledWith({ email: EMAIL, password: 'una-clave-larga' });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/mes/2026-10?confirmar=e1'));
    expect(button('Entrando…').disabled).toBe(true);
  });

  it('antes de entrar borra las copias sin conexión de quien usó antes el dispositivo', async () => {
    let deleted!: (v: boolean) => void;
    const remove = vi.fn(() => new Promise<boolean>((r) => { deleted = r; }));
    vi.stubGlobal('caches', { keys: async () => ['kuadrix-api-v1', 'kuadrix-static-v1'], delete: remove });
    actions.loginAction.mockResolvedValue({ ok: true });
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    await waitFor(() => expect(remove.mock.calls).toEqual([['kuadrix-api-v1']]));
    expect(replace).not.toHaveBeenCalled();
    deleted(true);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  });

  it('si no se pueden borrar las copias, entra igual', async () => {
    const keys = vi.fn().mockRejectedValue(new Error('bloqueado'));
    vi.stubGlobal('caches', { keys });
    actions.loginAction.mockResolvedValue({ ok: true });
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(keys).toHaveBeenCalledTimes(1);
  });

  it('el error se anuncia y conserva lo escrito', async () => {
    actions.loginAction.mockResolvedValue({ ok: false, error: 'El email o la contraseña no son correctos.' });
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'otra-clave');
    await press('Entrar');
    expect((await screen.findByRole('alert')).textContent).toBe('El email o la contraseña no son correctos.');
    expect(input('Email').value).toBe(EMAIL);
    expect(button('He olvidado mi contraseña')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('mientras se envía no deja irse con «Volver» ni «Crear cuenta»', async () => {
    let answer!: (v: unknown) => void;
    actions.loginAction.mockReturnValue(new Promise((r) => { answer = r; }));
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'otra-clave');
    await press('Entrar');
    fireEvent.submit(input('Email').form!); // repetido: no lo desbloquea
    await act(async () => {});
    for (const name of ['Volver', 'Crear cuenta']) expect(button(name).disabled).toBe(true);
    await act(async () => { answer({ ok: false, error: 'El email o la contraseña no son correctos.' }); });
    for (const name of ['Volver', 'Crear cuenta']) expect(button(name).disabled).toBe(false);
  });

  it('si se corta la red avisa y se puede repetir', async () => {
    actions.loginAction.mockRejectedValue(new TypeError('Load failed'));
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Revisa la conexión/);
    expect(button('Entrar').disabled).toBe(false);
    expect(input('Contraseña').value).toBe('una-clave-larga');
  });

  it('«Ver» enseña la contraseña y cambia a «Ocultar»', async () => {
    openForm();
    expect(input('Contraseña').type).toBe('password');
    await press(/^Ver/);
    expect(input('Contraseña').type).toBe('text');
    await press(/^Ocultar/);
    expect(input('Contraseña').type).toBe('password');
  });

  it('sin conexión, desactivados', () => {
    define('onLine', false);
    openForm();
    expect(button('Entrar').disabled).toBe(true);
    expect(button('Entrar con Google').disabled).toBe(true);
  });

  it('el error de Google sale solo aquí', async () => {
    show({ googleError: true });
    expect(screen.getByRole('alert').textContent).toBe('Este email no tiene acceso. Entra con la cuenta de Google autorizada.');
    await press('Crear cuenta');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('aviso de Google', () => {
  it('se quita al enviar la contraseña: solo queda el error nuevo', async () => {
    actions.loginAction.mockResolvedValue({ ok: false, error: 'El email o la contraseña no son correctos.' });
    show({ googleError: true });
    await userEvent.type(input('Email'), EMAIL);
    await userEvent.type(input('Contraseña'), 'otra-clave');
    await press('Entrar');
    expect((await screen.findByText('El email o la contraseña no son correctos.')).getAttribute('role')).toBe('alert');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('tampoco vuelve si se ha enviado otro formulario', async () => {
    actions.requestCodeAction.mockResolvedValue({ ok: false, error: 'No hemos podido enviar el código. Inténtalo de nuevo.' });
    show({ googleError: true });
    await press('He olvidado mi contraseña');
    await userEvent.type(input('Email'), EMAIL);
    await press('Continuar');
    await screen.findByRole('alert');
    await press('Volver a Entrar');
    expect(await heading('Entrar')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Crear cuenta', () => {
  async function open() {
    openForm();
    await press('Crear cuenta');
    expect(document.activeElement).toBe(await heading('Crear cuenta'));
  }

  it('envía el nombre completo, guarda el paso y pide el código', async () => {
    const expiresAt = inMinutes(10);
    actions.requestCodeAction.mockResolvedValue({ ok: true, expiresAt });
    actions.completeCodeAction.mockResolvedValue({ ok: true });
    const remove = vi.fn(async () => true);
    vi.stubGlobal('caches', { keys: async () => ['kuadrix-pages-v1'], delete: remove });
    await open();
    await userEvent.type(input('Nombre'), ' Ana ');
    await userEvent.type(input('Apellido'), 'Pérez');
    await userEvent.type(input('Email'), EMAIL);
    await press('Continuar');
    expect(document.activeElement).toBe(await heading('Revisa tu correo'));
    expect(screen.getByText('an…@e2e.kuadrix.test')).toBeTruthy();
    expect(actions.requestCodeAction).toHaveBeenCalledWith({ mode: 'signup', email: EMAIL });
    expect(readPendingCode()).toEqual({ mode: 'signup', email: EMAIL, name: 'Ana Pérez', expiresAt });

    await userEvent.type(input('Código'), '481902');
    await userEvent.type(input('Contraseña nueva'), 'una-clave-larga');
    expect(JSON.stringify(localStorage)).not.toMatch(/481902|una-clave-larga/);
    await press('Confirmar');
    expect(actions.completeCodeAction).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ana Pérez', email: EMAIL }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/mes/2026-10?confirmar=e1'));
    expect(remove).toHaveBeenCalledWith('kuadrix-pages-v1');
  });

  it.each(['Nombre', 'Apellido', 'Email'])('exige %s', async (missing) => {
    await open();
    const values: Record<string, string> = { Nombre: 'Ana', Apellido: 'Pérez', Email: EMAIL };
    for (const [label, value] of Object.entries(values)) if (label !== missing) await userEvent.type(input(label), value);
    expect(input(missing).required).toBe(true);
    await press('Continuar');
    expect(actions.requestCodeAction).not.toHaveBeenCalled();
  });

  it('un nombre en blanco no vale', async () => {
    await open();
    await userEvent.type(input('Nombre'), '  ');
    await userEvent.type(input('Apellido'), 'Pérez');
    await userEvent.type(input('Email'), EMAIL);
    await press('Continuar');
    expect(screen.getByRole('alert').textContent).toBe('Escribe tu nombre y apellido.');
    expect(actions.requestCodeAction).not.toHaveBeenCalled();
  });

  it('sin conexión no se puede continuar', async () => {
    define('onLine', false);
    await open();
    expect(button('Continuar').disabled).toBe(true);
  });

  it('si el código ya había salido y la respuesta se perdió, sigue en el paso del código', async () => {
    const sentAt = Date.now() - 20_000;
    actions.requestCodeAction.mockResolvedValue({
      ok: false, error: 'Espera un minuto antes de pedir otro código.', retryAt: new Date(sentAt + 60_000).toISOString(),
    });
    await open();
    await userEvent.type(input('Nombre'), 'Ana');
    await userEvent.type(input('Apellido'), 'Pérez');
    await userEvent.type(input('Email'), EMAIL);
    await press('Continuar');
    expect(await heading('Revisa tu correo')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button(/^Reenviar código \(en (40|3\d) s\)$/).disabled).toBe(true);
    expect(readPendingCode()).toEqual({
      mode: 'signup', email: EMAIL, name: 'Ana Pérez', expiresAt: new Date(sentAt + 600_000).toISOString(),
    });
  });

  it('con el cupo agotado no hay código que escribir: lo dice y se queda', async () => {
    actions.requestCodeAction.mockResolvedValue({ ok: false, error: 'Has pedido demasiados códigos. Prueba más tarde.' });
    await open();
    await userEvent.type(input('Nombre'), 'Ana');
    await userEvent.type(input('Apellido'), 'Pérez');
    await userEvent.type(input('Email'), EMAIL);
    await press('Continuar');
    expect((await screen.findByRole('alert')).textContent).toBe('Has pedido demasiados códigos. Prueba más tarde.');
    expect(readPendingCode()).toBeNull();
  });

  it.each([['Crear cuenta', 'Ya tengo cuenta'], ['He olvidado mi contraseña', 'Volver a Entrar']])(
    'en «%s», mientras se envía no deja irse con «%s»', async (screenName, back) => {
      let answer!: (v: unknown) => void;
      actions.requestCodeAction.mockReturnValue(new Promise((r) => { answer = r; }));
      openForm();
      await press(screenName);
      fireEvent.change(input('Email'), { target: { value: EMAIL } });
      if (screenName === 'Crear cuenta') {
        fireEvent.change(input('Nombre'), { target: { value: 'Ana' } });
        fireEvent.change(input('Apellido'), { target: { value: 'Pérez' } });
      }
      expect(button(back).disabled).toBe(false);
      await press('Continuar');
      expect(button('Enviando…').disabled).toBe(true);
      expect(button(back).disabled).toBe(true);
      await act(async () => { answer({ ok: false, error: 'No hemos podido enviar el código. Inténtalo de nuevo.' }); });
      expect(button(back).disabled).toBe(false);
    },
  );

  it('«Ya tengo cuenta» vuelve a Entrar', async () => {
    await open();
    await press('Ya tengo cuenta');
    expect(document.activeElement).toBe(await heading('Entrar'));
  });
});

describe('He olvidado mi contraseña', () => {
  it('conserva el email y, si no hay cuenta, ofrece crearla con él', async () => {
    actions.requestCodeAction.mockResolvedValue({ ok: false, error: 'Todavía no hay ninguna cuenta con este email.', reason: 'no_account' });
    openForm();
    await userEvent.type(input('Email'), EMAIL);
    await press('He olvidado mi contraseña');
    expect(input('Email').value).toBe(EMAIL);
    expect(screen.queryByRole('button', { name: 'Crear cuenta' })).toBeNull();
    await press('Continuar');
    expect((await screen.findByRole('alert')).textContent).toBe('Todavía no hay ninguna cuenta con este email.');
    await press('Crear cuenta');
    expect(document.activeElement).toBe(await heading('Crear cuenta'));
    expect(input('Email').value).toBe(EMAIL);
    expect(input('Nombre').value).toBe('');
  });
});

describe('contraseña guardada, pero sin haber entrado', () => {
  const SAVED = 'La contraseña está guardada, pero no hemos podido entrar. Entra con ella.';

  it('del código pasa a Entrar con el email puesto y el aviso, y olvida el código', async () => {
    actions.completeCodeAction.mockResolvedValue({ ok: false, error: SAVED, reason: 'password_saved' });
    actions.loginAction.mockReturnValue(new Promise(() => {}));
    savePendingCode({ mode: 'reset', email: EMAIL, expiresAt: inMinutes(8) });
    show();
    await userEvent.type(input('Código'), '481902');
    await userEvent.type(input('Contraseña nueva'), 'una-clave-larga');
    await press('Confirmar');
    expect(document.activeElement).toBe(await heading('Entrar'));
    expect(input('Email').value).toBe(EMAIL);
    expect(screen.getByRole('alert').textContent).toBe(SAVED);
    expect(readPendingCode()).toBeNull();

    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('desde Ajustes, Entrar abre con el email y el aviso, también si la página se carga dos veces', () => {
    saveLoginNotice({ email: EMAIL, error: SAVED });
    for (let i = 0; i < 2; i++) {
      render(<StrictMode><AuthScreen next="/inicio" /></StrictMode>);
      expect(input('Email').value).toBe(EMAIL);
      expect(screen.getByRole('alert').textContent).toBe(SAVED);
      cleanup();
    }
  });

  it('después de entrar, el aviso no vuelve a salir', async () => {
    saveLoginNotice({ email: EMAIL, error: SAVED });
    actions.loginAction.mockResolvedValue({ ok: true });
    show();
    await userEvent.type(input('Contraseña'), 'una-clave-larga');
    await press('Entrar');
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(readLoginNotice()).toBeNull();
  });

  it('un aviso ilegible abre la portada', () => {
    for (const stored of ['{', 'null', '{"email":1}']) {
      sessionStorage.setItem('kuadrix.aviso-entrar', stored);
      show();
      expect(button('Iniciar sesión')).toBeTruthy();
      cleanup();
    }
  });
});

describe('código pendiente', () => {
  const pending = (over: Partial<PendingCode> = {}): PendingCode => ({
    mode: 'signup', email: EMAIL, name: 'Ana Pérez García', expiresAt: inMinutes(8), ...over,
  });

  it('al volver a la app sigue en el paso, y «Cambiar email» vuelve atrás y lo borra', async () => {
    savePendingCode(pending());
    show();
    expect(await heading('Revisa tu correo')).toBeTruthy();
    expect(screen.getByText('an…@e2e.kuadrix.test')).toBeTruthy();
    await press('Cambiar email');
    expect(document.activeElement).toBe(await heading('Crear cuenta'));
    expect(input('Nombre').value).toBe('Ana');
    expect(input('Apellido').value).toBe('Pérez García');
    expect(input('Email').value).toBe(EMAIL);
    expect(readPendingCode()).toBeNull();
  });

  it('caducado, abre la portada', () => {
    savePendingCode(pending({ expiresAt: inMinutes(-1) }));
    show();
    expect(button('Iniciar sesión')).toBeTruthy();
  });
});

// El servidor pinta la portada: sin la marca se vería un momento antes del paso guardado.
describe('antes de cargar la app', () => {
  const marked = () => 'pasoGuardado' in document.documentElement.dataset;
  const arrive = () => { (0, eval)(SAVED_STEP_SCRIPT); };

  it('sin nada guardado, la portada se ve desde el principio', () => {
    arrive();
    expect(marked()).toBe(false);
  });

  it.each([
    ['un código', () => savePendingCode({ mode: 'reset', email: EMAIL, expiresAt: inMinutes(8) }), 'Revisa tu correo'],
    ['un aviso', () => saveLoginNotice({ email: EMAIL, error: 'Aviso' }), 'Entrar'],
  ])('con %s guardado, la página espera oculta hasta su paso', async (_, save, title) => {
    save();
    arrive();
    expect(marked()).toBe(true);
    show();
    expect(marked()).toBe(false);
    expect(document.activeElement).toBe(await heading(title));
  });

  it('si la app no llega a cargar, la página se enseña sola a los 4 s', () => {
    vi.useFakeTimers();
    try {
      savePendingCode({ mode: 'reset', email: EMAIL, expiresAt: inMinutes(8) });
      arrive();
      vi.advanceTimersByTime(3_900);
      expect(marked()).toBe(true);
      vi.advanceTimersByTime(100);
      expect(marked()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('con el almacenamiento bloqueado no falla ni oculta nada', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('bloqueado'); } });
    expect(arrive).not.toThrow();
    expect(marked()).toBe(false);
  });
});

it('Intro dos veces seguidas entra una vez', async () => {
  actions.loginAction.mockReturnValue(new Promise(() => {}));
  openForm();
  await userEvent.type(input('Email'), EMAIL);
  await userEvent.type(input('Contraseña'), 'x');
  const form = input('Email').form!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(actions.loginAction).toHaveBeenCalledTimes(1);
});
