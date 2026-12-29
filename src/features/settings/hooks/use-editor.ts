'use client';

import { useRef, useState } from 'react';

/**
 * Hoja que edita una fila o crea una nueva. Al cerrarse, el foco vuelve a lo que la abrió: la fila (`id` del elemento) o el
 * botón de añadir (`addId`). Lo editado se conserva para que la hoja no se vacíe mientras sale.
 */
export function useEditor<T extends { id: string }>(addId: string) {
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<T | null>(null);
  const origin = useRef(addId);
  const start = (next: T | null) => {
    origin.current = next?.id ?? addId;
    setItem(next);
    setOpen(true);
  };
  return {
    /** Lo que se edita; `null` al crear. */
    item,
    add: () => start(null),
    edit: (next: T) => start(next),
    close: () => setOpen(false),
    sheet: {
      open,
      onOpenChange: setOpen,
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault();
        document.getElementById(origin.current)?.focus();
      },
    },
  };
}
