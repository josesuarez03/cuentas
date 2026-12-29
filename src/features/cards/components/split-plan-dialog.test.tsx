// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitPlanAction } from '@/features/cards/server/actions';
import type { Catalog } from '@/features/catalog/server/catalog';
import { SAVE_ERROR } from '@/features/month/save-error';
import { entryView } from '@/test/month-view';
import { SplitPlanDialog } from './split-plan-dialog';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/month/server/actions', () => ({}));
vi.mock('@/features/cards/server/actions', () => ({ splitPlanAction: vi.fn() }));

beforeAll(() => {
  window.matchMedia ??= ((media: string) => ({
    matches: false, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  vi.resetAllMocks();
  online.useOnline.mockReturnValue(true);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') });
  vi.mocked(splitPlanAction).mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const EXCEED = 'Las compras suman más que la cuota.';
const visa = { id: 'visa', name: 'Visa', type: 'credit_card', chargeDay: 5 } as const;
const catalog: Catalog = {
  categories: [
    { id: 'otros', name: 'Otros', kind: 'expense' }, { id: 'casa', name: 'Casa', kind: 'expense' },
    { id: 'ingresos', name: 'Ingresos', kind: 'income' },
  ],
  accounts: [{ id: 'bbva', name: 'BBVA', type: 'checking', chargeDay: null }, visa],
};
const amex = { ...visa, id: 'amex', name: 'Amex' };
const plan = entryView({
  id: 'e1', name: 'Tarjeta', amountCents: 8966, categoryId: 'otros', categoryName: 'Otros', accountId: 'bbva',
  origin: 'plan', recurringItemId: 'r1',
});

function show(over: Partial<Catalog> = {}, entry = plan) {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SplitPlanDialog open entry={entry} catalog={{ ...catalog, ...over }} ym="2027-01" onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return onOpenChange;
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string) => userEvent.click(button(name));
const purchase = (n: number) => within(screen.getByRole('group', { name: `Compra ${n}` }));
const field = (n: number, name: string) => purchase(n).getByRole('textbox', { name }) as HTMLInputElement;
const AMOUNT = 'Importe de la cuota (€)';
async function fill(n: number, name: string, amount: string) {
  await userEvent.type(field(n, 'Nombre'), name);
  await userEvent.type(field(n, AMOUNT), amount);
}
async function phoneAndChair() {
  await fill(1, 'Móvil', '50');
  await press('Añadir otra compra');
  await fill(2, ' Silla ', '20');
}
const choose = async (box: HTMLElement, option: string) => {
  await userEvent.click(box);
  await userEvent.click(screen.getByRole('option', { name: option }));
};

describe('SplitPlanDialog', () => {
  it('dice desde cuándo se sustituye y no pone el foco en un campo', () => {
    show();
    expect(screen.getByRole('dialog', {
      name: 'Desglosar Tarjeta',
      description: 'Desde enero, este pago recurrente se sustituye por las compras que lo forman. Los meses anteriores no cambian.',
    })).toBe(document.activeElement);
  });

  it('«Sin desglosar» se actualiza al escribir', async () => {
    show();
    expect(screen.getByText(/^Sin desglosar: 89,66\s€$/)).toBeTruthy();
    await phoneAndChair();
    expect(screen.getByText(/^Sin desglosar: 19,66\s€$/)).toBeTruthy();
    await userEvent.clear(field(2, AMOUNT));
    expect(screen.getByText(/^Sin desglosar: 39,66\s€$/)).toBeTruthy();
  });

  it('guarda las compras con su categoría y se cierra', async () => {
    const onOpenChange = show();
    await phoneAndChair();
    await choose(purchase(2).getByRole('combobox', { name: 'Categoría' }), 'Casa');
    await press('Desglosar');
    expect(splitPlanAction).toHaveBeenCalledExactlyOnceWith('r1', {
      accountId: 'visa',
      parts: [{ name: 'Móvil', categoryId: 'otros', amountCents: 5000 }, { name: 'Silla', categoryId: 'casa', amountCents: 2000 }],
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false));
  });

  it('si suman más que la cuota lo dice y no guarda', async () => {
    show();
    await fill(1, 'Móvil', '89,67');
    expect(screen.getByText(EXCEED)).toBeTruthy();
    expect(screen.queryByText(/^Sin desglosar/)).toBeNull();
    await press('Desglosar');
    expect(splitPlanAction).not.toHaveBeenCalled();
    await userEvent.clear(field(1, AMOUNT));
    await userEvent.type(field(1, AMOUNT), '89,66');
    expect(screen.queryByText(EXCEED)).toBeNull();
    await press('Desglosar');
    expect(splitPlanAction).toHaveBeenCalledOnce();
  });

  it('no guarda compras sin nombre o sin importe', async () => {
    show();
    await userEvent.type(field(1, AMOUNT), '0');
    await press('Desglosar');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['Escribe un nombre.', 'Escribe un importe mayor que 0.']);
    expect(splitPlanAction).not.toHaveBeenCalled();
  });

  it('se puede quitar una compra, aunque tuviera errores, y la otra conserva lo escrito', async () => {
    show();
    expect(screen.queryByRole('button', { name: /^Quitar/ })).toBeNull();
    await press('Añadir otra compra');
    await fill(2, 'Silla', '20');
    await press('Desglosar');
    expect(purchase(1).getAllByRole('alert')).toHaveLength(2);
    await press('Quitar compra 1');
    expect(screen.queryByRole('group', { name: 'Compra 2' })).toBeNull();
    expect([field(1, 'Nombre').value, field(1, AMOUNT).value]).toEqual(['Silla', '20']);
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Desglosar');
    expect(vi.mocked(splitPlanAction).mock.calls[0][1].parts).toEqual([{ name: 'Silla', categoryId: 'otros', amountCents: 2000 }]);
  });

  it('con varias tarjetas hay que elegir una, salvo que el pago ya esté en una', async () => {
    show({ accounts: [...catalog.accounts, amex] });
    await fill(1, 'Móvil', '50');
    await press('Desglosar');
    expect(screen.getByRole('alert').textContent).toBe('Elige una tarjeta.');
    await choose(screen.getByRole('combobox', { name: 'Tarjeta' }), 'Amex');
    await press('Desglosar');
    expect(vi.mocked(splitPlanAction).mock.calls[0][1].accountId).toBe('amex');
    cleanup();
    show({ accounts: [...catalog.accounts, amex] }, { ...plan, accountId: 'visa' });
    expect(screen.getByRole('combobox', { name: 'Tarjeta' }).textContent).toBe('Visa');
  });

  it('sin tarjetas o sin conexión no se puede guardar', () => {
    show({ accounts: [catalog.accounts[0]] });
    expect(screen.getByText('Aún no tienes tarjetas')).toBeTruthy();
    expect(button('Desglosar').disabled).toBe(true);
    cleanup();
    online.useOnline.mockReturnValue(false);
    show();
    expect(button('Desglosar').disabled).toBe(true);
  });

  it('mientras guarda no se puede tocar nada; si falla, el error queda dentro con lo escrito', async () => {
    let fail!: (e: Error) => void;
    vi.mocked(splitPlanAction).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const onOpenChange = show();
    await phoneAndChair();
    await press('Desglosar');
    await waitFor(() => expect(field(1, 'Nombre').matches('fieldset:disabled *')).toBe(true));
    for (const box of screen.getAllByRole('combobox')) expect((box as HTMLButtonElement).disabled).toBe(true);
    expect(button('Añadir otra compra').matches('fieldset:disabled *')).toBe(true);
    fail(new Error('red'));
    expect((await screen.findByRole('alert')).textContent).toBe(SAVE_ERROR);
    expect(field(1, 'Nombre').value).toBe('Móvil');
    expect(onOpenChange).not.toHaveBeenCalled();
    await press('Reintentar');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false));
  });

  it('un rechazo del servidor se quita al cambiar algo', async () => {
    vi.mocked(splitPlanAction).mockResolvedValue({ ok: false, error: 'Este pago a plazos ya no está activo.' });
    show();
    await fill(1, 'Móvil', '50');
    await press('Desglosar');
    expect((await screen.findByRole('alert')).textContent).toBe('Este pago a plazos ya no está activo.');
    await userEvent.type(field(1, 'Nombre'), '!');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
