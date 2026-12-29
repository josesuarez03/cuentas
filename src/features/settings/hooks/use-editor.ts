'use client';

import { useRef, useState } from 'react';

/**
 * Hoja que edita una fila o crea una nueva. Al cerrarse, el foco vuelve a lo que la abrió: la fila (`id` del elemento) o el
 * botón de añadir (`addId`). Lo editado se conserva para que la hoja no se vacíe mientras sale.
 */
export function useEditor<T extends { id: string }>(addId: string) {
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<T | null>(null);
  const [formKey, setFormKey] = useState(0);
  const origin = useRef(addId);
  const start = (next: T | null) => {
    origin.current = next?.id ?? addId;
    setItem(next);
    setFormKey((k) => k + 1);
    setOpen(true);
  };
  return {
    /** Lo que se edita; `null` al crear. */
    item,
    /** `key` del formulario: si se abre otra vez mientras se cierra, no arrastra lo escrito. */
    formKey,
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
