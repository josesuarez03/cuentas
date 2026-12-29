'use client';

import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import Link from 'next/link';
import { createContext, useContext, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useMonthStore } from '@/features/month/store/month-store';
import { filterRecurringByName, installmentRows, recurringRows, type RecurringRow } from '@/features/settings/domain/recurring-view';
import type { SettingsRecurring, SettingsView } from '@/features/settings/domain/types';
import { useEditor } from '@/features/settings/hooks/use-editor';
import { useSettingsAction } from '@/features/settings/hooks/use-settings';
import { setRecurringActiveAction } from '@/features/settings/server/templates-actions';
import { formatEuros } from '@/lib/money';
import { cn } from '@/lib/utils';
import { SwipeRow } from '@/shared/components/swipe-row';
import { DESKTOP_QUERY, useMediaQuery } from '@/shared/hooks/use-media-query';
import { useOnline } from '@/shared/hooks/use-online';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import { Switch } from '@/shared/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/shared/components/ui/toggle-group';
import { RecurringFormDialog } from './recurring-form-dialog';
import { SettingsSection } from './settings-section';

const ADD_ID = 'ajustes-recurrentes-anadir';
const TABS = [
  { value: 'recurring', label: 'Recurrentes', empty: 'Sin partidas recurrentes todavía.' },
  { value: 'installments', label: 'Cuotas', empty: 'Sin compras ni pagos a cuotas.' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const EditContext = createContext<(item: SettingsRecurring) => void>(() => {});

function signedAmount(r: RecurringRow): string {
  return formatEuros(r.kind === 'income' ? r.amountCents : -r.amountCents, { sign: true });
}

function useSetActive(item: SettingsRecurring) {
  const { mutate, isPending } = useSettingsAction(
    ({ active }: { active: boolean; announce?: boolean }) => setRecurringActiveAction(item.id, active),
    {
      onSaved: ({ announce }) => { if (announce) toast.success(`${item.name} desactivada desde el mes que viene.`); },
      onError: (error) => toast.error(error.message),
    },
  );
  return { mutate, isPending };
}

/** Un pago a plazos desglosado se queda desactivado, y nada lo enlaza con sus compras: antes de reactivarlo, pregunta. */
function ReactivateDialog({ item, open, onOpenChange, onReactivate }: {
  item: SettingsRecurring;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReactivate: () => void;
}) {
  const online = useOnline();
  const reactivated = useRef(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Mientras se reactiva, el interruptor no admite el foco.
          document.getElementById(reactivated.current ? item.id : switchId(item))?.focus();
          reactivated.current = false;
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-10 leading-snug">{`¿Reactivar ${item.name}?`}</DialogTitle>
          <DialogDescription>Si lo desglosaste en compras, se contará dos veces.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            className="min-h-12 text-base"
            disabled={!online}
            onClick={() => {
              if (!open) return; // segundo toque mientras se cierra
              reactivated.current = true;
              onReactivate();
              onOpenChange(false);
            }}
          >
            Reactivar
          </Button>
          <Button variant="ghost" className="min-h-12 text-base" onClick={() => onOpenChange(false)}>Cancelar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const switchId = (item: SettingsRecurring) => `activa-${item.id}`;

function ActiveSwitch({ item, setActive }: { item: SettingsRecurring; setActive: ReturnType<typeof useSetActive> }) {
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  return (
    <span className="inline-flex min-h-11 min-w-11 items-center justify-center">
      <Switch
        id={switchId(item)}
        aria-label={`Activa: ${item.name}`}
        checked={item.active}
        disabled={!online || setActive.isPending}
        className="after:-inset-y-3.5"
        onCheckedChange={(active) => {
          if (active && item.frequency === 'installments') setAsking(true);
          else setActive.mutate({ active });
        }}
      />
      {item.frequency === 'installments' && (
        <ReactivateDialog item={item} open={asking} onOpenChange={setAsking} onReactivate={() => setActive.mutate({ active: true })} />
      )}
    </span>
  );
}

function ActiveCell({ item }: { item: SettingsRecurring }) {
  return <ActiveSwitch item={item} setActive={useSetActive(item)} />;
}

/** Un enlace y no un botón, que sin conexión estaría desactivado: abrir el mes es solo leer. */
function PurchaseLink({ row, ...props }: { row: RecurringRow } & Omit<React.ComponentProps<typeof Link>, 'href'>) {
  const online = useOnline();
  const month = row.month!;
  return (
    <Link
      {...props}
      // Sin conexión, la pantalla guardada es `/mes`, que enseña el mes del store.
      href={online ? `/mes/${month}` : '/mes'}
      aria-label={`Ver ${row.name} en Mes`}
      onClick={() => useMonthStore.getState().goTo(month)}
    />
  );
}

function OpenCell({ row }: { row: RecurringRow }) {
  const online = useOnline();
  const onEdit = useContext(EditContext);
  const { item } = row;
  if (!item) {
    return (
      <Button asChild variant="ghost" className="min-h-11 text-[15px]">
        <PurchaseLink row={row}>Ver</PurchaseLink>
      </Button>
    );
  }
  return (
    <Button
      id={item.id} variant="ghost" className="min-h-11 text-[15px]" disabled={!online}
      aria-label={`Editar ${item.name}`} onClick={() => onEdit(item)}
    >
      Editar
    </Button>
  );
}

function NameCell({ row }: { row: RecurringRow }) {
  return (
    <div className="min-w-0">
      <p className={cn('truncate text-[15px]', row.active ? 'text-ink' : 'text-ink-muted')}>{row.name}</p>
      <p className="truncate text-[13px] text-ink-muted">{row.active ? row.categoryLabel : `${row.categoryLabel} · Desactivada`}</p>
    </div>
  );
}

function AmountText({ row }: { row: RecurringRow }) {
  return (
    <span className={cn('text-[15px] whitespace-nowrap tabular-nums', !row.active ? 'text-ink-muted' : row.kind === 'income' ? 'text-positivo' : 'text-ink')}>
      {signedAmount(row)}
    </span>
  );
}

/** Va dentro de un botón: solo admite `span`. */
function RowText({ row }: { row: RecurringRow }) {
  return (
    <span className="flex min-h-14 items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[15px] leading-[22px]', row.active ? 'text-ink' : 'text-ink-muted')}>{row.name}</span>
        <span className="block text-[13px] leading-[18px] text-ink-muted">{row.note} · {row.accountName}{row.active ? '' : ' · Desactivada'}</span>
      </span>
      <AmountText row={row} />
    </span>
  );
}

function RecurringItemRow({ row, item }: { row: RecurringRow; item: SettingsRecurring }) {
  const online = useOnline();
  const onEdit = useContext(EditContext);
  const setActive = useSetActive(item);
  const edit = () => onEdit(item);
  const deactivate = () => {
    document.getElementById(item.id)?.focus();
    if (!setActive.isPending) setActive.mutate({ active: false, announce: true });
  };
  return (
    <li className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <SwipeRow
          id={item.id}
          label={`Editar ${item.name}`}
          onPress={edit}
          disabled={!online}
          actions={[
            { label: 'Editar', tone: 'neutral', onSelect: edit },
            ...(item.active ? [{ label: 'Eliminar', tone: 'danger' as const, onSelect: deactivate }] : []),
          ]}
        >
          <RowText row={row} />
        </SwipeRow>
      </div>
      <ActiveSwitch item={item} setActive={setActive} />
    </li>
  );
}

function PurchaseRow({ row }: { row: RecurringRow }) {
  const contentId = useId();
  return (
    // A la derecha, el hueco del interruptor de los pagos a plazos: así los importes quedan alineados.
    <li className="pr-13">
      <PurchaseLink row={row} aria-describedby={contentId} className="block rounded-sm focus-visible:-outline-offset-2">
        <span id={contentId} className="block"><RowText row={row} /></span>
      </PurchaseLink>
    </li>
  );
}

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, RecurringRow>();
const columns = helper.columns([
  helper.display({ id: 'name', header: 'Partida', cell: ({ row }) => <NameCell row={row.original} /> }),
  helper.display({
    id: 'frequency',
    header: 'Frecuencia',
    cell: ({ row }) => <span className="text-[15px] text-ink-muted">{row.original.note}</span>,
  }),
  helper.display({
    id: 'accountName',
    header: 'Cuenta',
    cell: ({ row }) => <span className="text-[15px] text-ink-muted">{row.original.accountName}</span>,
  }),
  helper.display({ id: 'amountCents', header: 'Importe', cell: ({ row }) => <AmountText row={row.original} /> }),
  helper.display({ id: 'active', header: 'Activo', cell: ({ row }) => row.original.item && <ActiveCell item={row.original.item} /> }),
  helper.display({ id: 'edit', header: () => <span className="sr-only">Editar</span>, cell: ({ row }) => <OpenCell row={row.original} /> }),
]);

export function RecurringSection({ settings }: { settings: SettingsView }) {
  const online = useOnline();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const { item, add, edit, sheet, formKey } = useEditor<SettingsRecurring>(ADD_ID);
  const [tab, setTab] = useState<Tab>('recurring');
  const [query, setQuery] = useState('');
  const all = useMemo<RecurringRow[]>(() => (tab === 'recurring' ? recurringRows(settings) : installmentRows(settings)), [settings, tab]);
  const visible = useMemo(() => filterRecurringByName(all, query), [all, query]);
  const table = useTable({ features, columns, data: visible, getRowId: (row) => row.id });
  const rows = table.getRowModel().rows;

  return (
    <SettingsSection
      id="ajustes-recurrentes"
      title="Recurrentes"
      description="Las altas y los cambios de importe valen ya para este mes; las bajas, desde el mes que viene."
      action={<Button id={ADD_ID} variant="outline" className="min-h-11 text-[15px]" disabled={!online} onClick={add}>Añadir partida</Button>}
    >
      <EditContext.Provider value={edit}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label="Qué partidas se ven"
          className="grid w-full grid-cols-2 gap-2 pt-3"
          value={tab}
          onValueChange={(v) => { if (v) setTab(v as Tab); }}
        >
          {TABS.map((o) => (
            <ToggleGroupItem
              key={o.value}
              value={o.value}
              className={cn(
                'min-h-11 w-full rounded-sm text-[15px] font-medium data-[state=on]:bg-transparent',
                tab === o.value ? 'border-tinta text-tinta' : 'border-line text-ink',
              )}
            >
              {o.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {all.length === 0 && <p className="py-3 text-[15px] text-ink-muted">{TABS.find((o) => o.value === tab)!.empty}</p>}
        {all.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-3 pb-1">
            <Label htmlFor="recurrentes-buscar" className="sr-only">Buscar partida</Label>
            <Input
              id="recurrentes-buscar"
              type="search"
              placeholder="Buscar…"
              autoComplete="off"
              enterKeyHint="search"
              className="min-h-11 text-[15px]"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
            />
          </div>
        )}
        {all.length > 0 && rows.length === 0 && (
          <p role="status" className="py-3 text-[15px] text-ink-muted">Ninguna partida coincide con «{query.trim()}».</p>
        )}
        {rows.length > 0 && desktop && (
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id}>
                  {group.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className={cn('h-11 text-[13px] font-medium text-ink-muted', header.column.id === 'amountCents' && 'text-right')}
                    >
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className="min-h-14">
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id} className={cn('py-1 whitespace-normal', cell.column.id === 'amountCents' && 'text-right')}>
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {rows.length > 0 && !desktop && (
          <ul className="divide-y divide-line">
            {rows.map(({ original: row }) => (
              row.item ? <RecurringItemRow key={row.id} row={row} item={row.item} /> : <PurchaseRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </EditContext.Provider>
      <RecurringFormDialog {...sheet} formKey={formKey} item={item} settings={settings} />
    </SettingsSection>
  );
}
