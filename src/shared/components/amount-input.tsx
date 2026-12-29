'use client';

import { useRef, type ComponentProps } from 'react';
import { Input } from '@/shared/components/ui/input';

/** Si el cursor está puesto sin seleccionar nada, selecciona todo. Un trozo elegido arrastrando se respeta. */
function selectAll(input: HTMLInputElement) {
  if (input.selectionStart === input.selectionEnd) input.select();
}

/** Campo de importe: teclado numérico y, al entrar, todo seleccionado para escribir encima. */
export function AmountInput(props: Omit<ComponentProps<typeof Input>, 'inputMode' | 'type' | 'onFocus' | 'onBlur' | 'onMouseUp' | 'onKeyDown' | 'onInput'> & {
  onBlur?: () => void;
}) {
  // Desde que recibe el foco hasta el primer toque o la primera tecla.
  const justFocused = useRef(false);
  const settled = () => { justFocused.current = false; };
  return (
    <Input
      {...props}
      inputMode="decimal"
      onFocus={(e) => {
        justFocused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        settled();
        props.onBlur?.();
      }}
      onKeyDown={settled}
      onInput={settled}
      onMouseUp={(e) => {
        // El toque que enfoca coloca el cursor después del foco; en iOS, incluso después de soltar.
        if (!justFocused.current) return;
        settled();
        e.preventDefault();
        const input = e.currentTarget;
        selectAll(input);
        setTimeout(() => {
          if (document.activeElement === input) selectAll(input);
        });
      }}
    />
  );
}
