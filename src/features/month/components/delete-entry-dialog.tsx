'use client';

import type { DeleteScope } from '@/features/month/server/edit-entries';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';

/** Pregunta el alcance al eliminar una recurrente. */
export function DeleteEntryDialog({ open, name, onOpenChange, onDelete, onCloseAutoFocus }: {
  open: boolean;
  name: string;
  onOpenChange: (open: boolean) => void;
  onDelete: (scope: DeleteScope) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const choose = (scope: DeleteScope) => {
    onDelete(scope);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="pr-10 leading-snug">¿Eliminar {name}?</DialogTitle>
          <DialogDescription>Los meses anteriores no cambian.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Button variant="outline" className="min-h-12 text-base" onClick={() => choose('month')}>Solo este mes</Button>
          <Button variant="outline" className="min-h-12 text-base" onClick={() => choose('following')}>También los siguientes</Button>
          <Button variant="ghost" className="min-h-12 text-base" onClick={() => onOpenChange(false)}>Cancelar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
