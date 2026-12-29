'use client';

import { createContext, useContext, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

type RowOpened = (id: string, close: () => void) => void;
const SwipeGroupContext = createContext<RowOpened | null>(null);

/** Solo deja una fila abierta a la vez entre las que contiene. */
export function SwipeGroup({ children }: { children: ReactNode }) {
  const openRow = useRef<{ id: string; close: () => void } | null>(null);
  const rowOpened = useMemo<RowOpened>(() => (id, close) => {
    if (openRow.current && openRow.current.id !== id) openRow.current.close();
    openRow.current = { id, close };
  }, []);
  return <SwipeGroupContext value={rowOpened}>{children}</SwipeGroupContext>;
}

export interface SwipeAction { label: string; tone: 'neutral' | 'danger'; onSelect: () => void }

interface SwipeRowProps {
  id: string;
  label: string;
  onPress: () => void;
  actions: SwipeAction[];
  children: ReactNode;
}

/**
 * Fila que se pulsa y que, al deslizarla con el desplazamiento del navegador, descubre acciones.
 * Con teclado o lector se usa la pulsación, así que quien la use debe ofrecer ahí las mismas acciones.
 * `id` es también el del botón, para poder devolverle el foco.
 */
export function SwipeRow({ disabled, ...props }: SwipeRowProps & { disabled: boolean }) {
  // Al desactivarse se desmonta: si estaba abierta, vuelve cerrada.
  return disabled ? <div>{props.children}</div> : <ActiveRow {...props} />;
}

function ActiveRow({ id, label, onPress, actions, children }: SwipeRowProps) {
  const track = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const rowOpened = useContext(SwipeGroupContext);
  const contentId = useId();

  function close() {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.current?.scrollTo({ left: 0, behavior: reduced ? 'auto' : 'smooth' });
  }

  function onScroll(scrollLeft: number) {
    const next = scrollLeft > 0;
    if (next === open) return;
    setOpen(next);
    if (next) rowOpened?.(id, close);
  }

  return (
    <div
      ref={track}
      onScroll={(e) => onScroll(e.currentTarget.scrollLeft)}
      className="flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <button
        type="button"
        id={id}
        data-slot="swipe-row"
        aria-label={label}
        aria-describedby={contentId}
        onClick={open ? close : onPress}
        className="w-full shrink-0 snap-start rounded-sm text-left focus-visible:-outline-offset-2"
      >
        <span id={contentId} className="block">{children}</span>
      </button>
      {actions.length > 0 && (
        <div aria-hidden={!open} className="flex shrink-0 snap-end">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              tabIndex={open ? 0 : -1}
              onClick={() => {
                close();
                action.onSelect();
              }}
              className={cn(
                'min-h-11 min-w-20 px-3 text-[15px] font-medium focus-visible:-outline-offset-4 focus-visible:outline-current',
                action.tone === 'danger' ? 'bg-alerta text-primary-foreground' : 'bg-surface-sunk text-ink',
              )}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
