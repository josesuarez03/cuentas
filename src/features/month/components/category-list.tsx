'use client';

import { pocketProgress, signOf, type CategoryGroup, type EntryView, type MonthView, type PocketView } from '@/features/month/domain/month-view';
import { formatShortIso } from '@/lib/iso-date';
import { formatEuros } from '@/lib/money';
import { cn } from '@/lib/utils';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/shared/components/ui/accordion';
import { Button } from '@/shared/components/ui/button';
import { Progress } from '@/shared/components/ui/progress';
import { SwipeGroup, SwipeRow } from '@/shared/components/swipe-row';
import { useOnline } from '@/shared/hooks/use-online';

/** Alto libre: el que fija el acordeón al abrirse dejaría un hueco al eliminar una fila. */
const ROWS = 'h-auto pb-0';

const listFormat = new Intl.ListFormat('es', { type: 'conjunction' });

function Summary({ title, note, noteTone = 'muted', amount, signed = true }: {
  title: string; note: string; noteTone?: 'muted' | 'aviso' | 'alerta'; amount: number; signed?: boolean;
}) {
  return (
    <AccordionTrigger className="min-h-14 items-center gap-2 rounded-none py-0 text-base font-normal text-ink hover:no-underline **:data-[slot=accordion-trigger-icon]:ml-0 **:data-[slot=accordion-trigger-icon]:size-[18px] **:data-[slot=accordion-trigger-icon]:text-ink-muted">
      <span className="flex-1 text-base leading-[22px]">
        {title}
        <span className={cn('block text-[13px] leading-[18px]', {
          'text-ink-muted': noteTone === 'muted', 'text-aviso': noteTone === 'aviso', 'text-alerta': noteTone === 'alerta',
        })}>{note}</span>
      </span>
      <span className={cn('text-base font-semibold', signed && amount > 0 && 'text-positivo')}>{formatEuros(amount, { sign: signed })}</span>
    </AccordionTrigger>
  );
}

function categoryNote(c: CategoryGroup): { note: string; tone: 'muted' | 'aviso' } {
  const pending = c.entries.filter((e) => e.status === 'pending');
  if (pending.length > 0) return { note: `${pending.map((e) => e.name).join(', ')} pendiente`, tone: 'aviso' };
  if (c.entries.length === 1) return { note: c.entries[0].note, tone: 'muted' };
  return { note: `${c.entries.length} partidas`, tone: 'muted' };
}

/** Va dentro de un botón: solo admite `span`. */
function EntryLine({ entry, amount }: { entry: EntryView; amount: string }) {
  return (
    <span className="flex min-h-12 items-center gap-2 py-1">
      <span className="flex-1 text-[15px] leading-[22px]">
        {entry.name}
        <span className={cn('block text-[13px] leading-[18px]', entry.status === 'pending' ? 'text-aviso' : 'text-ink-muted')}>{entry.note}</span>
      </span>
      <span className={cn('text-[15px] font-medium', signOf(entry.kind) > 0 && 'text-positivo')}>{amount}</span>
    </span>
  );
}

function PocketRow({ pocket }: { pocket: PocketView }) {
  const { pct, over, restCents: rest } = pocketProgress(pocket);
  return (
    <div className="flex flex-col gap-1.5 border-t border-line py-2.5">
      <div className="flex justify-between text-[15px]">
        <span>{pocket.name}</span>
        <span className="font-medium">
          {formatEuros(pocket.spentCents)} <span className="font-normal text-ink-muted">de {formatEuros(pocket.limitCents)}</span>
        </span>
      </div>
      <Progress
        value={pct}
        aria-label={`Gastado en ${pocket.name}`}
        className={cn(
          'h-1.5 bg-surface-sunk',
          over ? '*:data-[slot=progress-indicator]:bg-alerta' : '*:data-[slot=progress-indicator]:bg-ink',
        )}
      />
      <span className={cn('text-[13px]', over ? 'text-alerta' : 'text-ink-muted')}>
        {over ? `Te has pasado ${formatEuros(-rest)}` : `Te quedan ${formatEuros(rest)}`}
      </span>
    </div>
  );
}

export function CategoryList({ view, onEdit, onDelete, onPurchase, onAddPocketExpense, onSpendFund }: {
  view: MonthView;
  onEdit: (entry: EntryView) => void;
  onDelete: (entry: EntryView) => void;
  /** Las compras se editan y eliminan enteras, no por su partida. */
  onPurchase: (entry: EntryView, intent: 'edit' | 'delete') => void;
  onAddPocketExpense?: () => void;
  onSpendFund?: (fundId: string) => void;
}) {
  const online = useOnline();
  const editable = view.status === 'open' && online;
  const pocketsLeft = view.pockets.reduce((acc, p) => acc + p.limitCents - p.spentCents, 0);

  const entryRow = (e: EntryView, amount = formatEuros(signOf(e.kind) * e.amountCents, { sign: true })) => {
    const edit = () => (e.purchaseId ? onPurchase(e, 'edit') : onEdit(e));
    const remove = () => (e.purchaseId ? onPurchase(e, 'delete') : onDelete(e));
    return (
      <div key={e.id} className="border-t border-line">
        <SwipeRow
          id={e.id}
          label={`Editar ${e.name}`}
          onPress={edit}
          disabled={!editable}
          actions={[
            ...(e.locked ? [] : [{ label: 'Editar', tone: 'neutral' as const, onSelect: edit }]),
            ...(e.deletable ? [{ label: 'Eliminar', tone: 'danger' as const, onSelect: remove }] : []),
          ]}
        >
          <EntryLine entry={e} amount={amount} />
        </SwipeRow>
      </div>
    );
  };

  return (
    <SwipeGroup>
      <Accordion type="multiple" className="flex flex-col">
        {view.categories.map((c) => {
          const { note, tone } = categoryNote(c);
          return (
            <AccordionItem key={c.id} value={`category-${c.id}`} className="border-b border-line">
              <Summary title={c.name} note={note} noteTone={tone} amount={c.totalCents} />
              <AccordionContent className={ROWS}>
                {c.entries.map((e) => entryRow(e))}
              </AccordionContent>
            </AccordionItem>
          );
        })}

        {view.cards.map((c) => (
          <AccordionItem key={c.accountId} value={`card-${c.accountId}`} className="border-b border-line">
            <Summary title={c.name} note={`Se cobra el ${formatShortIso(c.chargeOn)}`} amount={c.totalCents} />
            <AccordionContent className={ROWS}>{c.entries.map((e) => entryRow(e))}</AccordionContent>
          </AccordionItem>
        ))}

        {view.nextStatements.map((n) => (
          <AccordionItem key={n.accountId} value={`next-${n.accountId}`} className="border-b border-line">
            <Summary
              title={view.nextStatements.length > 1 ? `Próximo recibo · ${n.name}` : 'Próximo recibo'}
              note={`${formatShortIso(n.chargeOn)} · no resta aún`}
              amount={n.totalCents}
              signed={false}
            />
            <AccordionContent className={ROWS}>
              {n.entries.map((e) => entryRow(e, formatEuros(e.amountCents)))}
            </AccordionContent>
          </AccordionItem>
        ))}

        {view.pockets.length > 0 && (
          <AccordionItem value="pockets" className="border-b border-line">
            <Summary
              title={listFormat.format(view.pockets.map((p) => p.name))}
              note={pocketsLeft < 0 ? `Te has pasado ${formatEuros(-pocketsLeft)}` : `Te quedan ${formatEuros(pocketsLeft)}`}
              noteTone={pocketsLeft < 0 ? 'alerta' : 'muted'}
              amount={-view.calc.pocketsCents}
            />
            <AccordionContent className="pb-0">
              {view.pockets.map((p) => <PocketRow key={p.id} pocket={p} />)}
              {editable && onAddPocketExpense && (
                <Button variant="link" className="min-h-11 px-0 text-tinta" onClick={onAddPocketExpense}>Apuntar gasto</Button>
              )}
            </AccordionContent>
          </AccordionItem>
        )}

        {view.funds.map((f) => (
          <AccordionItem key={f.id} value={`fund-${f.id}`} className="border-b border-line">
            <Summary title={f.name} note={`Hucha: ${formatEuros(f.balanceCents)}`} amount={-f.allocatedCents} />
            <AccordionContent className="pb-0">
              <p className="border-t border-line py-3 text-[15px]">Este mes apartas {formatEuros(f.allocatedCents)}.</p>
              {editable && f.balanceCents > 0 && onSpendFund && (
                <Button
                  variant="link"
                  className="min-h-11 px-0 text-tinta"
                  aria-label={`Gastar de la hucha ${f.name}`}
                  onClick={() => onSpendFund(f.id)}
                >
                  Gastar de la hucha
                </Button>
              )}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </SwipeGroup>
  );
}
