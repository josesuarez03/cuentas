// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deletePurchaseAction, getPurchaseAction, splitPlanAction, updatePurchaseAction } from '@/features/cards/server/actions';
import type { Catalog } from '@/features/catalog/server/catalog';
import { mapEntries, recomputeView, type EntryView } from '@/features/month/domain/month-view';
import type { MonthResponse } from '@/features/month/hooks/use-month';
import { confirmIncomeAction, deleteEntryAction, restoreEntryAction, updateEntryAction } from '@/features/month/server/actions';
import type { DeletedEntry } from '@/features/month/server/edit-entries';
import { SAVE_ERROR } from '@/features/month/save-error';
import { useMonthStore } from '@/features/month/store/month-store';
import { settingsKey } from '@/features/settings/domain/types';
import { wealthKey } from '@/features/wealth/domain/types';
import { entryView } from '@/test/month-view';
import { MonthScreen } from './month-screen';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/features/month/server/actions', () => ({
  addOneOffEntryAction: vi.fn(), confirmIncomeAction: vi.fn(), setSavingsSplitAction: vi.fn(),
  updateEntryAction: vi.fn(), deleteEntryAction: vi.fn(), restoreEntryAction: vi.fn(),
}));
vi.mock('@/features/cards/server/actions', () => ({
  createPurchaseAction: vi.fn(), updatePurchaseAction: vi.fn(), updateInstallmentAmountAction: vi.fn(), deletePurchaseAction: vi.fn(),
  getPurchaseAction: vi.fn(), convertEntryToPurchaseAction: vi.fn(), convertPurchaseToEntryAction: vi.fn(), splitPlanAction: vi.fn(),
}));
vi.mock('@/features/month/server/loan-actions', () => ({ lendMoneyAction: vi.fn() }));
vi.mock('@/features/month/server/pocket-actions', () => ({ addPocketExpenseAction: vi.fn(), spendFromFundAction: vi.fn() }));
vi.mock('@/features/month/server/lifecycle-actions', () => ({ closeMonthAction: vi.fn(), reopenMonthAction: vi.fn() }));
const router = { replace: vi.fn(), push: vi.fn() };

const YM = '2027-01';
const catalog: Catalog = {
  categories: [{ id: 'piso', name: 'Piso', kind: 'expense' }, { id: 'ingresos', name: 'Ingresos', kind: 'income' }],
  accounts: [
    { id: 'bbva', name: 'BBVA', type: 'checking', chargeDay: null },
    { id: 'visa', name: 'Tarjeta BBVA', type: 'credit_card', chargeDay: 5 },
  ],
};
const expense = (over: Partial<EntryView> & Pick<EntryView, 'id'>) =>
  entryView({ amountCents: 3000, categoryId: 'piso', categoryName: 'Piso', accountId: 'bbva', ...over });
const deleted: DeletedEntry = {
  id: 'e1', yearMonth: YM, kind: 'expense', name: 'Gym', amountCents: 3000, categoryId: 'piso', accountId: 'bbva',
  status: null, confirmedAt: null, createdAt: '2027-01-02T10:00:00.000Z',
};

/** Lo que devuelve `/api/months/…`; las acciones simuladas lo cambian como haría el servidor. */
let server: MonthResponse;
let qc: QueryClient;
let fetches: number;
const removeOnServer = (id: string) => { server = { ...server, view: mapEntries(server.view, (e) => (e.id === id ? null : e)) }; };

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = ((media: string) => ({
    matches: false, media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo ??= () => {};
  useMonthStore.setState({ ym: YM, current: YM, syncCurrent: () => {} });
  server = {
    catalog, upcoming: null, upcomingLater: null, nextPrepared: false, earlyIncomes: [],
    view: recomputeView({
      yearMonth: YM, status: 'open', cards: [], nextStatements: [], pockets: [], funds: [], split: [],
      categories: [
        { id: 'piso', name: 'Piso', totalCents: 0, entries: [
          expense({ id: 'e1', name: 'Gym' }),
          expense({ id: 'e2', name: 'Spotify', origin: 'recurring', recurringItemId: 'r1' }),
          expense({ id: 'e3', name: 'Préstamo a Juan', kind: 'loan_out', origin: 'loan', locked: true, deletable: false, loanPerson: 'Juan' }),
          expense({ id: 'e4', name: 'Juan te devuelve', kind: 'loan_repayment', origin: 'loan', locked: true, loanPerson: 'Juan' }),
          expense({ id: 'e5', name: 'Préstamo a Ana', kind: 'loan_out', origin: 'loan', loanPerson: 'Ana' }),
        ] },
        { id: 'ingresos', name: 'Ingresos', totalCents: 0, entries: [
          entryView({ id: 'n1', name: 'Nómina', kind: 'income', status: 'pending', amountCents: 187000, categoryId: 'ingresos', categoryName: 'Ingresos', accountId: 'bbva' }),
        ] },
      ],
    }),
  };
  fetches = 0;
  vi.stubGlobal('fetch', vi.fn(async () => { fetches += 1; return new Response(JSON.stringify(server)); }));
  vi.mocked(updateEntryAction).mockResolvedValue({ ok: true });
  vi.mocked(restoreEntryAction).mockResolvedValue({ ok: true });
  vi.mocked(deleteEntryAction).mockImplementation(async (id) => {
    removeOnServer(id);
    return { ok: true, deleted: id === 'e1' ? deleted : null };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function show(group: string | null = 'Piso', props: Parameters<typeof MonthScreen>[0] = {}) {
  qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  render(<QueryClientProvider client={qc}><MonthScreen {...props} /></QueryClientProvider>);
  // La primera carga del archivo pasa de 1 s con la máquina ocupada.
  if (group) await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${group}`) }, { timeout: 10_000 }));
}
const row = (name: string) => screen.queryByRole('button', { name: `Editar ${name}` });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
/** Edita desde la hoja y pulsa Guardar. */
const saveAmount = async (name: string, amount: string) => {
  await press(`Editar ${name}`);
  const input = screen.getByRole('textbox', { name: 'Importe (€)' });
  await userEvent.clear(input);
  await userEvent.type(input, amount);
  await press('Guardar');
};
const deleteFromSheet = async (name: string) => { await press(`Editar ${name}`); await press('Eliminar'); };
const deleteFromSwipe = async (name: string) => {
  const track = row(name)!.parentElement!;
  track.scrollLeft = 160;
  fireEvent.scroll(track);
  await userEvent.click(within(track).getByRole('button', { name: 'Eliminar' }));
};
type Action = { label: string; onClick: () => void };
const lastAction = (fn: typeof toast.success | typeof toast.error) =>
  (vi.mocked(fn).mock.lastCall![1] as unknown as { action: Action }).action;
const invalidated = (key: readonly unknown[]) => qc.getQueryState(key)!.isInvalidated;
/** Consultas sin pantalla: se quedan marcadas como invalidadas en vez de volver a pedirse. */
const seed = (...keys: (readonly unknown[])[]) => keys.forEach((k) => qc.setQueryData(k, {}));

describe('MonthScreen: editar', () => {
  it('guarda el cambio, se ve al momento y el foco vuelve a la fila', async () => {
    let answer!: (r: { ok: true }) => void;
    vi.mocked(updateEntryAction).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await show();
    seed(wealthKey);
    await saveAmount('Gym', '35');
    expect(updateEntryAction).toHaveBeenCalledExactlyOnceWith('e1', { name: 'Gym', amountCents: 3500, categoryId: 'piso', accountId: 'bbva' });
    await waitFor(() => expect(row('Gym')!.textContent).toContain('−35,00'));
    await waitFor(() => expect(document.activeElement).toBe(row('Gym')));
    server = { ...server, view: mapEntries(server.view, (e) => (e.id === 'e1' ? { ...e, amountCents: 3500 } : e)) };
    answer({ ok: true });
    await waitFor(() => expect(invalidated(wealthKey)).toBe(true));
  });

  it('una recurrente invalida todos los meses y Ajustes', async () => {
    await show();
    seed(['month', '2027-02'], settingsKey);
    await saveAmount('Spotify', '12,99');
    await waitFor(() => expect(invalidated(['month', '2027-02'])).toBe(true));
    expect(invalidated(settingsKey)).toBe(true);
  });

  it('si el servidor no la encuentra, lo dice y vuelve a pedir el mes', async () => {
    vi.mocked(updateEntryAction).mockResolvedValue({ ok: false, error: 'Partida no encontrada' });
    await show();
    removeOnServer('e1');
    await saveAmount('Gym', '35');
    await waitFor(() => expect(row('Gym')).toBeNull());
    expect(vi.mocked(toast.error).mock.lastCall![0]).toBe('Partida no encontrada');
    expect(fetches).toBe(2);
  });

  it('un préstamo bloqueado se abre desde la lista sin nada que cambiar', async () => {
    await show();
    await press('Editar Préstamo a Juan');
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText('Este préstamo ya está cobrado. Para cambiarlo, elimina antes la devolución.')).toBeTruthy();
    expect(sheet.queryByRole('textbox')).toBeNull();
    expect(sheet.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cerrar']);
  });

  it('un ingreso pendiente se edita sin confirmarlo, y confirmar sigue disponible', async () => {
    await show('Ingresos');
    await saveAmount('Nómina', '1900');
    expect(updateEntryAction).toHaveBeenCalledOnce();
    expect(confirmIncomeAction).not.toHaveBeenCalled();
    cleanup();
    await show(null, { initialYm: YM, confirmEntryId: 'n1' });
    expect(await screen.findByRole('dialog', { name: 'Confirmar Nómina' })).toBeTruthy();
  });
});

describe('MonthScreen: eliminar', () => {
  it('un puntual desaparece, el foco pasa a la fila siguiente y se puede deshacer', async () => {
    await show();
    seed(wealthKey);
    await deleteFromSheet('Gym');
    await waitFor(() => expect(row('Gym')).toBeNull());
    expect(deleteEntryAction).toHaveBeenCalledExactlyOnceWith('e1', 'month');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Gym eliminada.', expect.anything()));
    await waitFor(() => expect(document.activeElement).toBe(row('Spotify')));
    await waitFor(() => expect(invalidated(wealthKey)).toBe(true));
    expect(lastAction(toast.success).label).toBe('Deshacer');
    lastAction(toast.success).onClick();
    await waitFor(() => expect(restoreEntryAction).toHaveBeenCalledExactlyOnceWith(deleted));
  });

  it('un doble toque en «Deshacer» restaura una sola vez; solo si falla se ofrece «Reintentar», también de un uso', async () => {
    let answer!: (r: { ok: false; error: string }) => void;
    vi.mocked(restoreEntryAction).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await show();
    await deleteFromSheet('Gym');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const undo = lastAction(toast.success);
    undo.onClick();
    undo.onClick();
    await waitFor(() => expect(restoreEntryAction).toHaveBeenCalledOnce());
    undo.onClick();
    expect(toast.error).not.toHaveBeenCalled();

    answer({ ok: false, error: SAVE_ERROR });
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(vi.mocked(toast.error).mock.lastCall![0]).toBe(SAVE_ERROR);
    const retry = lastAction(toast.error);
    expect(retry.label).toBe('Reintentar');
    retry.onClick();
    retry.onClick();
    undo.onClick();
    await waitFor(() => expect(restoreEntryAction).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(qc.isMutating()).toBe(0));
    expect(restoreEntryAction).toHaveBeenCalledTimes(2);
  });

  it('si falla y se reintenta, también ofrece «Deshacer»', async () => {
    vi.mocked(deleteEntryAction).mockResolvedValueOnce({ ok: false, error: SAVE_ERROR });
    await show();
    await deleteFromSheet('Gym');
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(toast.success).not.toHaveBeenCalled();
    lastAction(toast.error).onClick();
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    lastAction(toast.success).onClick();
    await waitFor(() => expect(restoreEntryAction).toHaveBeenCalledExactlyOnceWith(deleted));
  });

  it('«Deshacer» aparece sin esperar a que se vuelva a pedir el mes', async () => {
    await show();
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    await deleteFromSheet('Gym');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Gym eliminada.', expect.anything()));
    expect(qc.isMutating()).toBe(1);
  });

  it('deshacer tras pasar a otro mes refresca el mes de la partida', async () => {
    await show();
    await deleteFromSheet('Gym');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await press('Mes anterior');
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(invalidated(['month', YM])).toBe(false);
    lastAction(toast.success).onClick();
    await waitFor(() => expect(invalidated(['month', YM])).toBe(true));
  });

  it('una recurrente pregunta; «También los siguientes» invalida todos los meses, Ajustes y Patrimonio', async () => {
    await show();
    seed(['month', '2027-02'], settingsKey, wealthKey);
    await deleteFromSheet('Spotify');
    expect(deleteEntryAction).not.toHaveBeenCalled();
    const dialog = within(await screen.findByRole('dialog', { name: '¿Eliminar Spotify?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'También los siguientes' }));
    await waitFor(() => expect(row('Spotify')).toBeNull());
    expect(deleteEntryAction).toHaveBeenCalledExactlyOnceWith('e2', 'following');
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith('Spotify eliminada.', undefined));
    for (const key of [['month', '2027-02'], settingsKey, wealthKey]) await waitFor(() => expect(invalidated(key)).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(row('Préstamo a Juan')));
  });

  it.each([
    ['la hoja', 'Juan te devuelve', '¿Eliminar la devolución de Juan?', 'e4', deleteFromSheet, 'Devolución eliminada.'],
    ['el gesto', 'Juan te devuelve', '¿Eliminar la devolución de Juan?', 'e4', deleteFromSwipe, 'Devolución eliminada.'],
    ['la hoja', 'Préstamo a Ana', '¿Eliminar el préstamo de Ana?', 'e5', deleteFromSheet, 'Préstamo eliminado.'],
    ['el gesto', 'Préstamo a Ana', '¿Eliminar el préstamo de Ana?', 'e5', deleteFromSwipe, 'Préstamo eliminado.'],
  ])('desde %s, «%s» pregunta antes de eliminarse; no hay «Deshacer»', async (_, name, title, id, remove, text) => {
    await show();
    seed(['month', '2026-12'], wealthKey);
    await remove(name);
    const dialog = within(await screen.findByRole('dialog', { name: title }));
    expect(deleteEntryAction).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(row(name)).toBeNull());
    expect(deleteEntryAction).toHaveBeenCalledExactlyOnceWith(id, 'month');
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith(text, undefined));
    // Los préstamos están en Patrimonio, y la salida puede estar en otro mes.
    for (const key of [wealthKey, ['month', '2026-12']]) await waitFor(() => expect(invalidated(key)).toBe(true));
  });

  it('cancelar no elimina y devuelve el foco a la fila', async () => {
    await show();
    await deleteFromSheet('Spotify');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(document.activeElement).toBe(row('Spotify')));
    expect(deleteEntryAction).not.toHaveBeenCalled();
  });

  it('si no queda ninguna fila detrás, el foco va al título del mes', async () => {
    await show('Ingresos');
    await deleteFromSheet('Nómina');
    await waitFor(() => expect(row('Nómina')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
  });
});

describe('MonthScreen: compras con tarjeta', () => {
  const shoes = (id: string, name: string) => entryView({
    id, name, amountCents: 6000, categoryId: 'piso', categoryName: 'Piso', accountId: 'visa',
    origin: 'purchase', purchaseId: `p-${id}`, installmentId: id,
  });
  beforeEach(() => {
    // Aún no hay partida: las filas del próximo recibo llevan el id de su cuota.
    server = { ...server, view: recomputeView({ ...server.view, nextStatements: [
      { accountId: 'visa', name: 'Tarjeta BBVA', chargeOn: '2027-02-05', totalCents: 0, entries: [shoes('i1', 'Zapatillas'), shoes('i2', 'Cena')] },
    ] }) };
    vi.mocked(getPurchaseAction).mockImplementation(async (id) => ({ ok: true, purchase: {
      id, accountId: 'visa', categoryId: 'piso', categoryName: 'Piso', name: 'Zapatillas', purchaseDate: '2026-01-10',
      totalCents: 6000, installmentsTotal: 1, charged: false, hasClosed: false, debtIncluded: false,
      installments: [{ id: 'i1', number: 1, amountCents: 6000, editable: true }],
    } }));
    vi.mocked(updatePurchaseAction).mockResolvedValue({ ok: true });
    vi.mocked(deletePurchaseAction).mockImplementation(async () => {
      removeOnServer('i1');
      return { ok: true, keptPaid: false };
    });
  });

  it('se edita desde la fila, el foco vuelve a ella y se puede abrir otra vez', async () => {
    await show('Próximo recibo');
    await press('Editar Zapatillas');
    const name = await screen.findByRole('textbox', { name: 'Nombre' });
    expect(getPurchaseAction).toHaveBeenCalledExactlyOnceWith('p-i1');
    await userEvent.clear(name);
    await userEvent.type(name, 'Botas');
    await press('Guardar');
    expect(updatePurchaseAction).toHaveBeenCalledExactlyOnceWith('p-i1', expect.objectContaining({ name: 'Botas' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row('Zapatillas')));
    await press('Editar Zapatillas');
    expect(await screen.findByRole('dialog', { name: 'Editar Zapatillas' })).toBeTruthy();
  });

  it('«Eliminar» del gesto pregunta directamente; al eliminar, el foco pasa a la fila siguiente', async () => {
    await show('Próximo recibo');
    await deleteFromSwipe('Zapatillas');
    const dialog = within(await screen.findByRole('dialog', { name: '¿Eliminar Zapatillas?' }));
    await dialog.findByText('Se quitará la compra entera.');
    expect(deletePurchaseAction).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(row('Zapatillas')).toBeNull());
    expect(deletePurchaseAction).toHaveBeenCalledExactlyOnceWith('p-i1');
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Zapatillas eliminada.');
    await waitFor(() => expect(document.activeElement).toBe(row('Cena')));
  });
});

describe('MonthScreen: desglosar un pago a plazos', () => {
  beforeEach(() => {
    server = { ...server, view: mapEntries(server.view, (e) => (
      e.id === 'e2' ? { ...e, name: 'Tarjeta', origin: 'plan', note: 'Cuota 2 de 3 · BBVA' } : e)) };
    vi.mocked(splitPlanAction).mockImplementation(async () => {
      removeOnServer('e2');
      return { ok: true };
    });
  });
  const openSplit = async () => {
    await show();
    await press('Editar Tarjeta');
    await press('Desglosar en compras');
    return within(await screen.findByRole('dialog', { name: 'Desglosar Tarjeta' }));
  };

  it('al cerrarlo sin guardar, el foco vuelve a la fila y se puede abrir otra vez la hoja', async () => {
    const dialog = await openSplit();
    await userEvent.click(dialog.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(document.activeElement).toBe(row('Tarjeta')));
    await press('Editar Tarjeta');
    expect(screen.getByRole('dialog', { name: 'Editar Tarjeta' })).toBeTruthy();
  });

  it('al guardar refresca los meses, Ajustes y Patrimonio, y el foco pasa a la fila siguiente', async () => {
    const dialog = await openSplit();
    seed(['month', '2027-02'], settingsKey, wealthKey);
    await userEvent.type(dialog.getByRole('textbox', { name: 'Nombre' }), 'Móvil');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Importe de la cuota (€)' }), '20');
    await userEvent.click(dialog.getByRole('button', { name: 'Desglosar' }));
    expect(splitPlanAction).toHaveBeenCalledExactlyOnceWith('r1', {
      accountId: 'visa', parts: [{ name: 'Móvil', categoryId: 'piso', amountCents: 2000 }],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(row('Tarjeta')).toBeNull();
    for (const key of [['month', '2027-02'], settingsKey, wealthKey]) expect(invalidated(key)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(row('Préstamo a Juan')));
  });
});
