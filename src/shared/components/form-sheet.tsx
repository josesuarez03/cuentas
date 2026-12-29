'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/shared/components/ui/sheet';
import { DESKTOP_QUERY, useMediaQuery } from '@/shared/hooks/use-media-query';

/** El foco va a la hoja y no al primer campo, que en el móvil sacaría el teclado encima del formulario. */
export function focusSheet(event: Event) {
  event.preventDefault();
  (event.currentTarget as HTMLElement).focus();
}

/** Hoja para editar algo ya existente: al abrirse no saca el teclado del móvil. */
export function FormSheet({ open, title, description, onOpenChange, onCloseAutoFocus, children }: {
  open: boolean;
  title: string;
  description: string;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={desktop ? 'right' : 'bottom'}
        className={cn('overflow-y-auto shadow-sheet outline-none', !desktop && 'max-h-[90dvh] rounded-t-[14px]')}
        onOpenAutoFocus={focusSheet}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader>
          <SheetTitle className="pr-10">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
