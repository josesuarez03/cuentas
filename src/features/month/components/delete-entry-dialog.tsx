'use client';

import type { EntryView } from '@/features/month/domain/month-view';
import type { DeleteScope } from '@/features/month/server/edit-entries';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import { useOnline } from '@/shared/hooks/use-online';

function question(entry: EntryView): { title: string; text: string; choices: { label: string; scope: DeleteScope }[] } {
  const confirm = [{ label: 'Eliminar', scope: 'month' as const }];
  if (entry.kind === 'loan_out') {
    return { title: `¿Eliminar el préstamo de ${entry.loanPerson}?`, text: 'Se quitará también de los préstamos pendientes.', choices: confirm };
  }
  if (entry.kind === 'loan_repayment') {
    return { title: `¿Eliminar la devolución de ${entry.loanPerson}?`, text: 'El préstamo volverá a estar pendiente.', choices: confirm };
  }
  return {
    title: `¿Eliminar ${entry.name}?`,
    text: 'Los meses anteriores no cambian.',
    choices: [{ label: 'Solo este mes', scope: 'month' }, { label: 'También los siguientes', scope: 'following' }],
  };
}

/** Pregunta antes de eliminar lo que no tiene «Deshacer»: una recurrente (con su alcance), un préstamo o su devolución. */
export function DeleteEntryDialog({ open, entry, onOpenChange, onDelete, onCloseAutoFocus }: {
  open: boolean;
  entry: EntryView;
  onOpenChange: (open: boolean) => void;
  onDelete: (scope: DeleteScope) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const online = useOnline();
  const { title, text, choices } = question(entry);
  const choose = (scope: DeleteScope) => {
    // Un segundo toque mientras se cierra no elimina otra vez.
    if (!open) return;
    onDelete(scope);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="pr-10 leading-snug">{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {choices.map(({ label, scope }) => (
            <Button key={scope} variant="outline" className="min-h-12 text-base" disabled={!online} onClick={() => choose(scope)}>{label}</Button>
          ))}
          <Button variant="ghost" className="min-h-12 text-base" onClick={() => onOpenChange(false)}>Cancelar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
