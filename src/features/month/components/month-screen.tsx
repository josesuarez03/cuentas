'use client';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PurchaseSheet } from '@/features/cards/components/purchase-sheet';
import { AddEntrySheet, type AddMode } from '@/features/month/components/add-entry-sheet';
import { DeleteEntryDialog } from '@/features/month/components/delete-entry-dialog';
import { EditEntrySheet } from '@/features/month/components/edit-entry-sheet';
import { FundSpendDialog } from '@/features/month/components/fund-spend-dialog';
import { ConfirmIncomeDialog } from '@/features/month/components/confirm-income-dialog';
import { AvailableBar } from '@/features/month/components/available-bar';
import { CategoryList } from '@/features/month/components/category-list';
import { MONTH_TITLE_ID, MonthHeader } from '@/features/month/components/month-header';
import { MonthSkeleton } from '@/features/month/components/month-skeleton';
import { SplitDialog } from '@/features/month/components/split-dialog';
import { confirmTarget } from '@/features/month/domain/confirm-target';
import { isMonthEmpty, type EntryView } from '@/features/month/domain/month-view';
import { EmptyState } from '@/shared/components/empty-state';
import { Button } from '@/shared/components/ui/button';
import {
  MonthFetchError, once, useConfirmIncome, useDeleteEntry, useMonth, useRestoreEntry, useUpdateEntry,
} from '@/features/month/hooks/use-month';
import { useSetMonthStatus } from '@/features/month/hooks/use-month-status';
import { useSyncCurrentMonth } from '@/features/month/hooks/use-sync-current-month';
import type { DeleteScope } from '@/features/month/server/edit-entries';
import type { YearMonth } from '@/lib/year-month';
import { useMonthStore } from '@/features/month/store/month-store';
import { useOnline } from '@/shared/hooks/use-online';

function deletedText(entry: EntryView): string {
  if (entry.kind === 'loan_out') return 'Préstamo eliminado.';
  if (entry.kind === 'loan_repayment') return 'Devolución eliminada.';
  return `${entry.name} eliminada.`;
}

const swipeRowIds = () => [...document.querySelectorAll('[data-slot="swipe-row"]')].map((row) => row.id);

export function MonthScreen({ initialYm, confirmEntryId }: { initialYm?: YearMonth; confirmEntryId?: string | null }) {
  const online = useOnline();
  const [pinned, setPinned] = useState(initialYm);
  const storeYm = useMonthStore((s) => s.ym);
  const current = useMonthStore((s) => s.current);
  useSyncCurrentMonth();
  const ym = pinned ?? storeYm;
  const query = useMonth(ym);
  const update = useUpdateEntry(ym);
  const restore = useRestoreEntry(ym);
  const remove = useDeleteEntry(ym, (entry, deleted) => {
    toast.success(deletedText(entry), deleted
      ? { action: { label: 'Deshacer', onClick: once(() => restore.mutate(deleted)) } }
      : undefined);
  });
  const status = useSetMonthStatus(ym);
  const [splitOpen, setSplitOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<AddMode>('expense');
  const [fundId, setFundId] = useState<string | null>(null);
  // La partida se conserva al cerrar para que la hoja y el diálogo no se vacíen mientras salen.
  const [selected, setSelected] = useState<EntryView | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [purchase, setPurchase] = useState<{ entry: EntryView; intent: 'edit' | 'delete' } | null>(null);
  /** Filas a las que puede volver el foco, por preferencia: la tocada y las que la siguen. */
  const focusRows = useRef<string[]>([]);
  const confirm = useConfirmIncome(ym);
  const router = useRouter();
  const handled = useRef(false);
  const [confirmFor, setConfirmFor] = useState<{ id: string; name: string; amountCents: number } | null>(null);

  useEffect(() => {
    if (initialYm) {
      useMonthStore.getState().goTo(initialYm);
      setPinned(undefined);
    }
  }, [initialYm]);

  const data = query.data;
  const open = data?.view.status === 'open';
  const past = ym < current;

  useEffect(() => {
    if (!confirmEntryId || !data || handled.current) return;
    handled.current = true;
    const t = confirmTarget(data.view, confirmEntryId);
    if (t.kind === 'open') {
      setConfirmFor(t.entry);
    } else {
      toast.info(t.text);
      router.replace('/mes', { scroll: false });
    }
  }, [confirmEntryId, data, router]);

  function rememberRow(entry: EntryView) {
    const rows = swipeRowIds();
    focusRows.current = rows.slice(rows.indexOf(entry.id));
  }

  function select(entry: EntryView) {
    rememberRow(entry);
    setSelected(entry);
  }

  function returnFocus(event?: Event) {
    event?.preventDefault();
    const row = focusRows.current.map((id) => document.getElementById(id)).find((el) => el !== null);
    (row ?? document.getElementById(MONTH_TITLE_ID))?.focus();
  }

  function removeEntry(entry: EntryView, scope: DeleteScope) {
    focusRows.current = focusRows.current.filter((id) => id !== entry.id);
    remove.mutate({ entry, scope });
  }

  /** Dice si pregunta antes: lo hace con lo que no tiene «Deshacer», las recurrentes y los préstamos. */
  function requestDelete(entry: EntryView): boolean {
    if (entry.recurringItemId || entry.origin === 'loan') {
      setDeleteOpen(true);
      return true;
    }
    removeEntry(entry, 'month');
    return false;
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col md:max-w-2xl">
      <MonthHeader nextPrepared={query.data?.nextPrepared ?? false} />
      {query.isPending && <MonthSkeleton />}
      {query.isError && !query.data && (
        <div className="px-4 py-10 text-center">
          <p className="text-[15px]">{query.error.message}</p>
          {!(query.error instanceof MonthFetchError && query.error.status < 500) && (
            <Button variant="outline" className="mt-4 min-h-11" onClick={() => query.refetch()}>Reintentar</Button>
          )}
        </div>
      )}
      {data && (isMonthEmpty(data.view) ? (
        <main className="flex-1 px-4 md:px-6">
          <EmptyState
            title="Este mes aún no tiene partidas"
            action={open && (
              <Button className="min-h-12 w-full gap-2 text-base font-semibold" disabled={!online} onClick={() => {
                setAddMode('expense');
                setAddOpen(true);
              }}>
                <Plus className="size-5" aria-hidden />
                Añadir al mes
              </Button>
            )}
          >
            {open
              ? 'Cada mes se copia solo de tu plantilla de recurrentes; cuando la tengas, aparecerá aquí. Mientras, puedes apuntar un ingreso o un gasto solo para este mes.'
              : 'Este mes se cerró sin partidas. Es de solo lectura.'}
          </EmptyState>
        </main>
      ) : (
        <>
          <main className="flex-1 px-4 pb-4 md:px-6">
            <CategoryList
              view={data.view}
              onEdit={(entry) => {
                select(entry);
                setEditOpen(true);
              }}
              onDelete={(entry) => {
                select(entry);
                if (!requestDelete(entry)) returnFocus();
              }}
              onPurchase={(entry, intent) => {
                rememberRow(entry);
                setPurchase({ entry, intent });
              }}
              onAddPocketExpense={() => {
                setAddMode('pocket');
                setAddOpen(true);
              }}
              onSpendFund={setFundId}
            />
            {open ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-6">
                <Button
                  variant="link"
                  className="min-h-11 px-0 text-[15px] text-tinta"
                  disabled={!online}
                  onClick={() => {
                    setAddMode('expense');
                    setAddOpen(true);
                  }}
                >
                  <Plus className="size-[18px]" aria-hidden />
                  Añadir
                </Button>
                {past && (
                  <Button variant="link" className="min-h-11 px-0 text-[15px] text-tinta" disabled={!online} onClick={() => status.mutate('closed')}>
                    Cerrar mes
                  </Button>
                )}
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-x-4">
                <p className="text-[13px] text-ink-muted">Mes cerrado: solo lectura.</p>
                <Button variant="link" className="min-h-11 px-0 text-[15px] text-tinta" disabled={!online} onClick={() => status.mutate('open')}>
                  Reabrir mes
                </Button>
              </div>
            )}
          </main>
          <AvailableBar view={data.view} onEditSplit={() => setSplitOpen(true)} />
        </>
      ))}
      {data && (
        <>
          {selected && (
            <>
              <EditEntrySheet
                open={editOpen}
                entry={selected}
                catalog={data.catalog}
                ym={ym}
                onOpenChange={setEditOpen}
                onSave={(patch) => update.mutate({ entry: selected, patch })}
                onDelete={() => {
                  if (!editOpen) return; // segundo toque mientras se cierra
                  setEditOpen(false);
                  requestDelete(selected);
                }}
                onCloseAutoFocus={(event) => {
                  // Si se ha abierto el diálogo de eliminar, el foco es suyo.
                  if (deleteOpen) event.preventDefault();
                  else returnFocus(event);
                }}
              />
              <DeleteEntryDialog
                open={deleteOpen}
                entry={selected}
                onOpenChange={setDeleteOpen}
                onDelete={(scope) => removeEntry(selected, scope)}
                onCloseAutoFocus={returnFocus}
              />
            </>
          )}
          {purchase && (
            <PurchaseSheet
              entry={purchase.entry}
              intent={purchase.intent}
              catalog={data.catalog}
              ym={ym}
              onDone={() => {
                setPurchase(null);
                returnFocus();
              }}
            />
          )}
          <SplitDialog
            open={splitOpen}
            onOpenChange={setSplitOpen}
            ym={ym}
            view={data.view}
            accounts={data.catalog.accounts.filter((a) => a.type !== 'credit_card' && a.type !== 'joint')}
          />
          <AddEntrySheet
            open={addOpen}
            onOpenChange={setAddOpen}
            ym={ym}
            catalog={data.catalog}
            pockets={data.view.pockets}
            initialMode={addMode}
          />
          <FundSpendDialog
            open={fundId !== null}
            onOpenChange={(next) => {
              if (!next) setFundId(null);
            }}
            ym={ym}
            fund={data.view.funds.find((x) => x.id === fundId) ?? null}
          />
          <ConfirmIncomeDialog
            entry={confirmFor}
            open={confirmFor !== null}
            onOpenChange={(o) => {
              if (!o) {
                setConfirmFor(null);
                router.replace('/mes', { scroll: false });
              }
            }}
            onConfirm={(c) => {
              const name = confirmFor!.name;
              confirm.mutateAsync({ entryId: confirmFor!.id, amountCents: c }).then(() => toast.success(`${name} confirmada.`), () => undefined);
            }}
          />
        </>
      )}
    </div>
  );
}
