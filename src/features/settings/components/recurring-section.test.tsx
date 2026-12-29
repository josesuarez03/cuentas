// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMonthStore } from '@/features/month/store/month-store';
import type { SettingsPurchase, SettingsRecurring, SettingsView } from '@/features/settings/domain/types';
import { setRecurringActiveAction } from '@/features/settings/server/templates-actions';
import { DESKTOP_QUERY } from '@/shared/hooks/use-media-query';
import { RecurringSection } from './recurring-section';

vi.mock('@/features/settings/server/templates-actions', () => ({
  createRecurringAction: vi.fn(), updateRecurringAction: vi.fn(), setRecurringActiveAction: vi.fn(),
}));
vi.mock('@/features/settings/server/general-actions', () => ({ updatePreferencesAction: vi.fn() }));
vi.mock('@/features/month/server/actions', () => ({ confirmIncomeAction: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let desktop = false;
beforeEach(() => {
  desktop = false;
  vi.clearAllMocks();
  vi.mocked(setRecurringActiveAction).mockResolvedValue({ ok: true });
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
  window.matchMedia = ((media: string) => ({
    matches: desktop && media === DESKTOP_QUERY, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onlineManager.setOnline(true); // recuerda el último aviso de conexión
});

const base: SettingsRecurring = {
  id: 'r1', name: 'Luz', kind: 'expense', categoryId: 'c1', categoryLabel: 'Piso › Luz',
  accountId: 'a1', accountName: 'BBVA principal', amountCents: 6000, frequency: 'monthly', startMonth: '2026-01',
  anchorMonth: null, installmentsTotal: null, paydayDay: null, paydayRule: 'before', active: true,
  currentInstallment: null, remainingInstallments: null,
};
const recurring: SettingsRecurring[] = [
  { ...base, id: 'r1', name: 'Nómina', kind: 'income', amountCents: 187000 },
  { ...base, id: 'r2', name: 'Luz' },
  { ...base, id: 'r3', name: 'agua' },
  { ...base, id: 'r4', name: 'Ágata' },
];
const settings: SettingsView = {
  accounts: [{ id: 'a1', name: 'BBVA principal', bank: 'BBVA', type: 'checking', defaultSavingsPercent: 0, chargeDay: null, paymentAccountId: null }],
  categories: [{ id: 'c1', name: 'Luz', kind: 'expense', parentId: null }],
  recurring, purchases: [], pockets: [], funds: [], preferences: { emailNotifications: true, pushNotifications: false },
  access: { email: 'jose@e2e.kuadrix.test', hasPassword: false, hasGoogle: true },
};

function ui(over: Partial<SettingsView> = {}) {
  return render(<QueryClientProvider client={new QueryClient()}><RecurringSection settings={{ ...settings, ...over }} /></QueryClientProvider>);
}
const names = () => screen.getAllByRole('listitem').map((li) => within(li).getAllByText(/./)[0]!.textContent);

describe('RecurringSection', () => {
  it('lista las partidas por nombre, sin distinguir acentos ni mayúsculas', () => {
    ui();
    expect(names()).toEqual(['Ágata', 'agua', 'Luz', 'Nómina']);
  });

  it('explica desde cuándo valen los cambios', () => {
    ui();
    expect(screen.getByText('Las altas y los cambios de importe valen ya para este mes; las bajas, desde el mes que viene.')).toBeTruthy();
  });

  it('busca por nombre sin distinguir acentos ni mayúsculas', async () => {
    ui();
    const search = screen.getByRole('searchbox', { name: 'Buscar partida' });
    expect(search.getAttribute('placeholder')).toBe('Buscar…');
    await userEvent.type(search, 'NOMINA');
    expect(names()).toEqual(['Nómina']);
    await userEvent.clear(search);
    await userEvent.type(search, 'ag');
    expect(names()).toEqual(['Ágata', 'agua']);
  });

  it('sin coincidencias lo dice, y Escape vacía la búsqueda', async () => {
    ui();
    const search = screen.getByRole('searchbox', { name: 'Buscar partida' });
    await userEvent.type(search, 'gimnasio');
    expect(screen.getByText('Ninguna partida coincide con «gimnasio».')).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    expect((search as HTMLInputElement).value).toBe('');
    expect(names()).toEqual(['Ágata', 'agua', 'Luz', 'Nómina']);
  });
});

const plan: SettingsRecurring = {
  ...base, id: 'p1', name: 'Portátil', frequency: 'installments', installmentsTotal: 6, currentInstallment: 3, remainingInstallments: 3,
};
const phone: SettingsPurchase = {
  id: 'c1', name: 'Móvil', categoryLabel: 'Otros', accountName: 'Tarjeta BBVA', amountCents: 8966,
  installmentsTotal: 3, startMonth: '2026-12', currentInstallment: 2, remainingInstallments: 1, month: '2027-01',
};
const mixed = { recurring: [...recurring, plan], purchases: [phone] };
const tab = (name: string) => userEvent.click(screen.getByRole('radio', { name }));
/** jsdom no desplaza: se imita lo que hace el navegador. */
function swipe(name: string) {
  const track = screen.getByRole('button', { name }).parentElement!;
  track.scrollLeft = 160;
  fireEvent.scroll(track);
  return within(track);
}

describe('filtro «Recurrentes | Cuotas»', () => {
  it('empieza en Recurrentes, sin planes ni compras; en Cuotas salen ambos', async () => {
    ui(mixed);
    expect(screen.getByRole('radio', { name: 'Recurrentes' }).getAttribute('aria-checked')).toBe('true');
    expect(names()).toEqual(['Ágata', 'agua', 'Luz', 'Nómina']);
    await tab('Cuotas');
    expect(names()).toEqual(['Móvil', 'Portátil']);
    expect(screen.getByText('Cuota 2 de 3 · quedan 1 · Tarjeta BBVA')).toBeTruthy();
    expect(screen.getByText('−89,66 €')).toBeTruthy();
  });

  it('pulsar la pestaña activa no la quita', async () => {
    ui(mixed);
    await tab('Recurrentes');
    expect(names()).toEqual(['Ágata', 'agua', 'Luz', 'Nómina']);
  });

  it('busca solo en la pestaña activa', async () => {
    ui(mixed);
    await userEvent.type(screen.getByRole('searchbox'), 'movil');
    expect(screen.getByText('Ninguna partida coincide con «movil».')).toBeTruthy();
    await tab('Cuotas');
    expect(names()).toEqual(['Móvil']);
  });

  it('dice si una pestaña está vacía', async () => {
    ui();
    await tab('Cuotas');
    expect(screen.getByText('Sin compras ni pagos a cuotas.')).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('tocar una compra lleva al mes donde se ve; no se desliza ni se desactiva', async () => {
    ui(mixed);
    await tab('Cuotas');
    expect(screen.getByRole('link', { name: 'Ver Móvil en Mes' }).getAttribute('href')).toBe('/mes/2027-01');
    expect(screen.queryByRole('button', { name: /Móvil/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Activa: Móvil' })).toBeNull();
  });
});

describe('gestos', () => {
  it('tocar la fila abre la edición sin sacar el teclado y, al cerrar, el foco vuelve a ella', async () => {
    ui();
    await userEvent.click(screen.getByRole('button', { name: 'Editar Luz' }));
    const dialog = screen.getByRole('dialog', { name: 'Editar partida' });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar Luz' })));
  });

  it('«Eliminar» desactiva y dice desde cuándo', async () => {
    ui({ recurring: [{ ...base, name: 'Spotify' }] });
    await userEvent.click(swipe('Editar Spotify').getByRole('button', { name: 'Eliminar' }));
    expect(setRecurringActiveAction).toHaveBeenCalledWith('r1', false);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Spotify desactivada desde el mes que viene.'));
  });

  it('si no se puede desactivar, lo dice', async () => {
    vi.mocked(setRecurringActiveAction).mockResolvedValue({ ok: false, error: 'Partida no encontrada' });
    ui();
    await userEvent.click(swipe('Editar Luz').getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Partida no encontrada'));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('una ya desactivada solo ofrece «Editar»', () => {
    ui({ recurring: [{ ...base, active: false }] });
    expect(swipe('Editar Luz').queryByRole('button', { name: 'Eliminar' })).toBeNull();
  });

  it('sin conexión no hay gestos ni edición', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    ui();
    expect(screen.queryByRole('button', { name: 'Editar Luz' })).toBeNull();
    expect(names()).toContain('Luz');
  });

  it('sin conexión, una compra sigue llevando a Mes, a la pantalla que está guardada; un pago a plazos no se edita', async () => {
    ui(mixed);
    await tab('Cuotas');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    const link = screen.getByRole('link', { name: 'Ver Móvil en Mes' });
    expect(link.getAttribute('href')).toBe('/mes');
    link.addEventListener('click', (e) => e.preventDefault()); // jsdom no navega
    await userEvent.click(link);
    expect(useMonthStore.getState().ym).toBe('2027-01');
    expect(screen.queryByRole('button', { name: 'Editar Portátil' })).toBeNull();
  });

  it('en escritorio la tabla conserva «Editar», y una compra enlaza a Mes', async () => {
    desktop = true;
    ui(mixed);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Editar Luz' }).textContent).toBe('Editar');
    await tab('Cuotas');
    expect(screen.getByRole('link', { name: 'Ver Móvil en Mes' }).getAttribute('href')).toBe('/mes/2027-01');
    await userEvent.click(screen.getByRole('button', { name: 'Editar Portátil' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar Portátil' })));
  });
});

describe('reactivar', () => {
  const off = { ...plan, active: false };
  const toggle = (name: string) => userEvent.click(screen.getByRole('switch', { name: `Activa: ${name}` }));

  it('un pago a plazos pregunta antes', async () => {
    ui({ recurring: [off] });
    await tab('Cuotas');
    await toggle('Portátil');
    const dialog = screen.getByRole('dialog', { name: '¿Reactivar Portátil?' });
    expect(within(dialog).getByText('Si lo desglosaste en compras, se contará dos veces.')).toBeTruthy();
    expect(setRecurringActiveAction).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reactivar' }));
    expect(setRecurringActiveAction).toHaveBeenCalledExactlyOnceWith('p1', true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('«Cancelar» no lo reactiva y devuelve el foco al interruptor', async () => {
    ui({ recurring: [off] });
    await tab('Cuotas');
    await toggle('Portátil');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(setRecurringActiveAction).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Activa: Portátil' })));
  });

  it('desactivar un pago a plazos, o reactivar otra recurrente, no pregunta', async () => {
    ui({ recurring: [plan, { ...base, active: false }] });
    await toggle('Luz');
    expect(setRecurringActiveAction).toHaveBeenLastCalledWith('r1', true);
    await tab('Cuotas');
    await toggle('Portátil');
    expect(setRecurringActiveAction).toHaveBeenLastCalledWith('p1', false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('RecurringFormDialog', () => {
  it('el cuerpo del formulario hace scroll y «Guardar» queda fuera, siempre visible', async () => {
    ui();
    await userEvent.click(screen.getByRole('button', { name: 'Editar Luz' }));
    const dialog = screen.getByRole('dialog', { name: 'Editar partida' });
    const body = within(dialog).getByTestId('recurring-form-body');
    expect(body.className).toContain('overflow-y-auto');
    expect(body.className).toContain('overscroll-contain');
    const save = within(dialog).getByRole('button', { name: 'Guardar' });
    expect(body.contains(save)).toBe(false);
    expect(within(body).getByText('Tipo')).toBeTruthy();
    const month = within(body).getByLabelText('Empieza en');
    expect(month.getAttribute('type')).toBe('month');
    expect(month.className).toContain('appearance-none');
  });
});
