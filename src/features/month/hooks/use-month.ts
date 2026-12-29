'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { confirmIncomeAction, deleteEntryAction, restoreEntryAction, updateEntryAction } from '@/features/month/server/actions';
import type { ActionResult } from '@/features/month/server/action-result';
import type { DeletedEntry, DeleteScope, EntryPatch } from '@/features/month/server/edit-entries';
import { mapEntries, withEntryAmount, withIncomeConfirmed, type EntryView, type MonthView } from '@/features/month/domain/month-view';
import type { Upcoming } from '@/features/month/domain/upcoming';
import type { PendingPayday } from '@/features/month/server/payday';
import type { Catalog } from '@/features/catalog/server/catalog';
import { settingsKey } from '@/features/settings/domain/types';
import { wealthKey } from '@/features/wealth/domain/types';
import { SAVE_ERROR } from '@/features/month/save-error';
import { addMonths } from '@/lib/year-month';

export type MonthResponse = {
  view: MonthView;
  catalog: Catalog;
  upcoming: Upcoming | null;
  upcomingLater: Upcoming | null;
  /** El mes siguiente ya existe porque se ha adelantado un cobro. Solo en el mes actual. */
  nextPrepared: boolean;
  /** Ingresos pendientes de ese mes siguiente. */
  earlyIncomes: PendingPayday[];
};

export class MonthFetchError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const monthKey = (ym: string) => ['month', ym] as const;

async function fetchMonth(ym: string): Promise<MonthResponse> {
  let res: Response;
  try {
    res = await fetch(`/api/months/${ym}`);
    if (res.ok) return (await res.json()) as MonthResponse;
  } catch {
    throw new MonthFetchError(503, 'No se ha podido cargar el mes. Revisa la conexión.');
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  throw new MonthFetchError(res.status, body.error ?? 'No se ha podido cargar el mes.');
}

export function useMonth(ym: string) {
  return useQuery({
    queryKey: monthKey(ym),
    queryFn: () => fetchMonth(ym),
    retry: (count, error) => !(error instanceof MonthFetchError && error.status < 500) && count < 2,
  });
}

/** Error con texto ya pensado para el usuario (viene del `ActionResult`). */
export class SaveError extends Error {}

export async function runAction<R extends ActionResult>(action: () => Promise<R>): Promise<Extract<R, { ok: true }>> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new SaveError(SAVE_ERROR);
  let result: R;
  try {
    result = await action();
  } catch {
    throw new SaveError(SAVE_ERROR);
  }
  if (!result.ok) throw new SaveError(result.error);
  return result as Extract<R, { ok: true }>;
}

/** Para los botones de un aviso, que admiten un segundo toque mientras se cierra. */
export function once(fn: () => void): () => void {
  let used = false;
  return () => {
    if (used) return;
    used = true;
    fn();
  };
}

type QueryKeys = readonly (readonly unknown[])[];

export function useMonthMutation<V, R extends ActionResult>(
  ym: string,
  action: (vars: V) => Promise<R>,
  apply: (view: MonthView, vars: V) => MonthView,
  options: { alsoInvalidate?: QueryKeys | ((vars: V) => QueryKeys) } = {},
) {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (vars: V) => runAction(() => action(vars)),
    onMutate: async (vars: V) => {
      await qc.cancelQueries({ queryKey: monthKey(ym) });
      const previous = qc.getQueryData<MonthResponse>(monthKey(ym));
      if (previous) qc.setQueryData<MonthResponse>(monthKey(ym), { ...previous, view: apply(previous.view, vars) });
      return { previous };
    },
    onError: (error, vars, context) => {
      if (context?.previous) qc.setQueryData(monthKey(ym), context.previous);
      toast.error(error instanceof SaveError ? error.message : SAVE_ERROR, {
        action: { label: 'Reintentar', onClick: once(() => mutation.mutate(vars)) },
      });
    },
    onSettled: (_data, _error, vars) => Promise.all([
      qc.invalidateQueries({ queryKey: monthKey(ym) }),
      // La respuesta del mes anterior incluye los ingresos adelantados de este (`earlyIncomes`).
      qc.invalidateQueries({ queryKey: monthKey(addMonths(ym, -1)) }),
      qc.invalidateQueries({ queryKey: wealthKey }),
      ...(typeof options.alsoInvalidate === 'function' ? options.alsoInvalidate(vars) : options.alsoInvalidate ?? []).map((queryKey) => qc.invalidateQueries({ queryKey })),
    ]),
  });
  return mutation;
}

/** Una recurrente puede estar en cualquier mes, y su plantilla en Ajustes. */
const recurringKeys: QueryKeys = [['month'], settingsKey];

export function useUpdateEntry(ym: string) {
  return useMonthMutation(
    ym,
    ({ entry, patch }: { entry: EntryView; patch: EntryPatch }) => updateEntryAction(entry.id, patch),
    (view, { entry, patch }) => mapEntries(view, (e) => (e.id === entry.id ? { ...e, ...patch } : e)),
    { alsoInvalidate: ({ entry }) => (entry.recurringItemId ? recurringKeys : []) },
  );
}

export function useDeleteEntry(ym: string) {
  return useMonthMutation(
    ym,
    ({ entry, scope }: { entry: EntryView; scope: DeleteScope }) => deleteEntryAction(entry.id, scope),
    (view, { entry }) => mapEntries(view, (e) => (e.id === entry.id ? null : e)),
    {
      alsoInvalidate: ({ entry }) => {
        if (entry.recurringItemId) return recurringKeys;
        // Al eliminar la devolución, la salida vuelve a editarse, y puede estar en otro mes.
        return entry.origin === 'loan' ? [['month']] : [];
      },
    },
  );
}

/** Sin cambio optimista: la partida vuelve con otro id. */
export function useRestoreEntry(ym: string) {
  return useMonthMutation(
    ym,
    (deleted: DeletedEntry) => restoreEntryAction(deleted),
    (view) => view,
    // Se puede deshacer después de pasar a otro mes.
    { alsoInvalidate: (deleted) => [monthKey(deleted.yearMonth)] },
  );
}

export function useConfirmIncome(ym: string) {
  return useMonthMutation(
    ym,
    ({ entryId, amountCents }: { entryId: string; amountCents: number }) => confirmIncomeAction(entryId, amountCents),
    (view, { entryId, amountCents }) => withIncomeConfirmed(withEntryAmount(view, entryId, amountCents), entryId),
  );
}
