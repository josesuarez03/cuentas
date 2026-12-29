// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_ERROR } from '@/features/month/save-error';
import type { SettingsAccount } from '@/features/settings/domain/types';
import { createAccountAction, updateAccountAction } from '@/features/settings/server/general-actions';
import { AccountsSection } from './accounts-section';

vi.mock('@/features/settings/server/general-actions', () => ({
  createAccountAction: vi.fn(), updateAccountAction: vi.fn(), updatePreferencesAction: vi.fn(),
}));
vi.mock('@/features/month/server/actions', () => ({}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createAccountAction).mockResolvedValue({ ok: true });
  vi.mocked(updateAccountAction).mockResolvedValue({ ok: true });
  // Lo que jsdom no trae y usan los desplegables de Radix y las filas.
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  window.matchMedia = ((media: string) => ({
    matches: false, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onlineManager.setOnline(true); // recuerda el último aviso de conexión
});

const bbva: SettingsAccount = {
  id: 'bbva', name: 'BBVA principal', bank: 'BBVA', type: 'checking', defaultSavingsPercent: 0, chargeDay: null, paymentAccountId: null,
};
const visa: SettingsAccount = { ...bbva, id: 'visa', name: 'Visa', type: 'credit_card', chargeDay: 12, paymentAccountId: 'bbva' };
const amex: SettingsAccount = { ...visa, id: 'amex', name: 'Amex', chargeDay: 5, paymentAccountId: null };
const NOTICE = 'Elige desde qué cuenta se paga';

function ui(accounts = [bbva, visa, amex]) {
  render(<QueryClientProvider client={new QueryClient()}><AccountsSection accounts={accounts} /></QueryClientProvider>);
}
async function open(name: string) {
  await userEvent.click(screen.getByRole('button', { name }));
  return within(screen.getByRole('dialog'));
}
async function choose(label: string, option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}
async function fill(label: string, value: string) {
  const input = screen.getByLabelText(label);
  await userEvent.clear(input);
  if (value) await userEvent.type(input, value);
}
const save = () => userEvent.click(screen.getByRole('button', { name: /Guardar|Reintentar/ }));

describe('lista de cuentas', () => {
  it('avisa solo en la tarjeta sin cuenta pagadora', () => {
    ui();
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
    expect(within(screen.getByRole('button', { name: 'Editar Amex' })).getByText(NOTICE)).toBeTruthy();
  });

  it('tocar la fila abre la edición sin sacar el teclado y, al cerrar, el foco vuelve a ella', async () => {
    ui();
    await open('Editar Visa');
    const dialog = screen.getByRole('dialog', { name: 'Editar cuenta' });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar Visa' })));
  });

  it('sin conexión no se puede editar', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    ui();
    expect(screen.queryByRole('button', { name: 'Editar Visa' })).toBeNull();
    expect(screen.getByText('Visa')).toBeTruthy();
  });
});

describe('cuentas por banco', () => {
  const trade: SettingsAccount = { ...bbva, id: 'trade', name: 'Trade', bank: 'Trade' };

  it('junta las del mismo banco bajo su nombre, sin importe, y deja sueltas las demás', () => {
    ui([bbva, visa, trade]);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['BBVA · 2 cuentas']);
    const group = within(screen.getByRole('list', { name: 'BBVA · 2 cuentas' }));
    expect(group.getAllByRole('button', { name: /^Editar ./ }).map((b) => b.id)).toEqual(['bbva', 'visa']);
    expect(screen.getByRole('button', { name: 'Editar Trade' })).toBeTruthy();
    expect(screen.queryByText(/€/)).toBeNull();
  });

  it('si al guardar la cuenta entra en un grupo, el foco vuelve a su fila', async () => {
    const client = new QueryClient();
    const tree = (accounts: SettingsAccount[]) => (
      <QueryClientProvider client={client}><AccountsSection accounts={accounts} /></QueryClientProvider>
    );
    const { rerender } = render(tree([bbva, trade]));
    vi.mocked(updateAccountAction).mockImplementation(async () => {
      rerender(tree([bbva, { ...trade, bank: 'bbva' }]));
      return { ok: true };
    });
    await open('Editar Trade');
    await fill('Banco', 'bbva');
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const group = within(screen.getByRole('list', { name: 'BBVA · 2 cuentas' }));
    await waitFor(() => expect(document.activeElement).toBe(group.getByRole('button', { name: 'Editar Trade' })));
  });
});

describe('formulario de cuenta', () => {
  it('solo una tarjeta tiene «Día de cobro» y «Se paga desde»', async () => {
    ui();
    const dialog = await open('Añadir cuenta');
    expect(dialog.queryByLabelText('Día de cobro')).toBeNull();
    expect(dialog.queryByLabelText('Se paga desde')).toBeNull();
    await choose('Tipo', 'Tarjeta de crédito');
    expect((dialog.getByLabelText('Día de cobro') as HTMLInputElement).value).toBe('5');
    expect(dialog.getByLabelText('Se paga desde')).toBeTruthy();
  });

  it('crea la tarjeta con su día y su cuenta; al terminar, el foco vuelve a «Añadir cuenta»', async () => {
    ui();
    await open('Añadir cuenta');
    await fill('Nombre', 'Oro');
    await choose('Tipo', 'Tarjeta de crédito');
    await fill('Día de cobro', '20');
    await userEvent.click(screen.getByRole('combobox', { name: 'Se paga desde' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Ninguna', 'BBVA principal']);
    await userEvent.click(screen.getByRole('option', { name: 'BBVA principal' }));
    await fill('Lo que debes (€)', '10');
    await save();
    expect(vi.mocked(createAccountAction).mock.calls[0][0]).toEqual({
      name: 'Oro', bank: '', type: 'credit_card', chargeDay: 20, paymentAccountId: 'bbva', balanceCents: -1000,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Añadir cuenta' })));
  });

  it('«Ninguna» quita la cuenta pagadora', async () => {
    ui();
    await open('Editar Visa');
    await choose('Se paga desde', 'Ninguna');
    await save();
    expect(vi.mocked(updateAccountAction).mock.calls[0][1]).toMatchObject({ type: 'credit_card', paymentAccountId: null });
  });

  it('sin otras cuentas, dice qué hacer', async () => {
    ui([amex]);
    const dialog = await open('Editar Amex');
    expect(dialog.getByText('Añade antes la cuenta desde la que se paga.')).toBeTruthy();
    expect(dialog.queryByText('Podrás crearlas en Ajustes.')).toBeNull();
    await save();
    expect(vi.mocked(updateAccountAction).mock.calls[0][1]).toMatchObject({ paymentAccountId: null });
  });

  it.each([['otra fila', 'amex', 'Amex'], ['la misma', 'visa', 'Visa']])('al abrir %s mientras la hoja se cierra, empieza limpia', async (_, id, expected) => {
    // Con animaciones, la hoja sigue montada hasta que terminan.
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => Object.defineProperty(real(el), 'animationName', {
      get: () => (el.getAttribute('data-state') === 'closed' ? 'sale' : 'entra'),
    }));
    ui();
    await open('Editar Visa');
    await fill('Nombre', 'A medias');
    await userEvent.keyboard('{Escape}');
    expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).toBe('A medias'); // aún se está cerrando
    fireEvent.click(document.getElementById(id)!);
    expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).toBe(expected);
    fireEvent.submit(screen.getByLabelText('Nombre').closest('form')!);
    await waitFor(() => expect(updateAccountAction).toHaveBeenCalledWith(id, expect.objectContaining({ name: expected })));
  });

  it('al editar trae lo guardado', async () => {
    ui();
    const dialog = await open('Editar Visa');
    expect((dialog.getByLabelText('Día de cobro') as HTMLInputElement).value).toBe('12');
    expect(dialog.getByLabelText('Se paga desde').textContent).toBe('BBVA principal');
    await fill('Nombre', 'Visa Oro');
    await save();
    expect(vi.mocked(updateAccountAction).mock.calls[0]).toEqual(['visa', {
      name: 'Visa Oro', bank: 'BBVA', type: 'credit_card', chargeDay: 12, paymentAccountId: 'bbva',
    }]);
  });

  it.each(['28', '0', '', '5,5'])('no guarda el día «%s»', async (day) => {
    ui();
    await open('Editar Visa');
    await fill('Día de cobro', day);
    await save();
    expect(screen.getByText('Elige un día entre 1 y 27.')).toBeTruthy();
    expect(updateAccountAction).not.toHaveBeenCalled();
  });

  it('un día incorrecto no impide guardar si deja de ser tarjeta, y entonces no manda ni día ni cuenta', async () => {
    ui();
    await open('Editar Visa');
    await fill('Día de cobro', '28');
    await save();
    await choose('Tipo', 'Ahorro');
    await save();
    expect(vi.mocked(updateAccountAction).mock.calls[0][1]).toMatchObject({ type: 'savings', chargeDay: null, paymentAccountId: null });
  });

  it('si falla, enseña el error y conserva lo escrito', async () => {
    vi.mocked(updateAccountAction).mockResolvedValueOnce({ ok: false, error: 'Esta tarjeta tiene compras. Elimínalas antes de cambiar el tipo.' });
    vi.mocked(updateAccountAction).mockResolvedValueOnce({ ok: false, error: SAVE_ERROR });
    ui();
    await open('Editar Visa');
    await fill('Nombre', 'Otra');
    await save();
    expect(await screen.findByText('Esta tarjeta tiene compras. Elimínalas antes de cambiar el tipo.')).toBeTruthy();
    expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).toBe('Otra');
    await save();
    expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('si se queda sin conexión con la hoja abierta, no deja guardar', async () => {
    ui();
    await open('Editar Visa');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement).disabled).toBe(true));
  });
});
