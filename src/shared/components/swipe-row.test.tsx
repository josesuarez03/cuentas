// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SwipeGroup, SwipeRow } from './swipe-row';

let reducedMotion = false;
const scrollTo = vi.fn();

beforeEach(() => {
  reducedMotion = false;
  scrollTo.mockReset();
  // jsdom no desplaza: se imita lo que hace el navegador, posición nueva y evento `scroll`.
  scrollTo.mockImplementation(function (this: HTMLElement, { left }: ScrollToOptions) { swipe(this, left!); });
  Element.prototype.scrollTo = scrollTo as typeof Element.prototype.scrollTo;
  window.matchMedia = ((media: string) => ({ matches: reducedMotion, media })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function swipe(track: HTMLElement, left: number) {
  track.scrollLeft = left;
  fireEvent.scroll(track);
}
const trackOf = (name: string) => screen.getByRole('button', { name }).parentElement!;

function show({ disabled = false } = {}) {
  const calls = { press: vi.fn(), edit: vi.fn(), remove: vi.fn() };
  const row = (id: string, isDisabled: boolean) => (
    <SwipeRow
      id={id}
      label={`Editar ${id}`}
      onPress={() => calls.press(id)}
      disabled={isDisabled}
      actions={[
        { label: 'Editar', tone: 'neutral', onSelect: () => calls.edit(id) },
        { label: 'Eliminar', tone: 'danger', onSelect: () => calls.remove(id) },
      ]}
    >
      <span>{id} −11,99 €</span>
    </SwipeRow>
  );
  const rows = (isDisabled: boolean) => <SwipeGroup>{row('Spotify', isDisabled)}{row('Gym', isDisabled)}</SwipeGroup>;
  const { rerender } = render(rows(disabled));
  return { ...calls, setDisabled: (next: boolean) => rerender(rows(next)) };
}

describe('SwipeRow', () => {
  it('el contenido es un botón con su nombre, que además describe la fila; Intro lo pulsa', async () => {
    const { press } = show();
    const button = screen.getByRole('button', { name: 'Editar Spotify' });
    expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toBe('Spotify −11,99 €');
    await userEvent.tab();
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard('{Enter}');
    expect(press).toHaveBeenCalledExactlyOnceWith('Spotify');
  });

  it('las acciones ocultas no reciben tabulación ni las lee el lector', async () => {
    show();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
    const hidden = screen.getAllByRole('button', { name: 'Eliminar', hidden: true });
    expect(hidden.map((b) => b.tabIndex)).toEqual([-1, -1]);
    expect(hidden[0].closest('[aria-hidden="true"]')).not.toBeNull();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar Gym' }));
  });

  it('desactivada no tiene botón ni acciones', () => {
    show({ disabled: true });
    expect(screen.getByText('Spotify −11,99 €')).toBeTruthy();
    expect(screen.queryAllByRole('button', { hidden: true })).toEqual([]);
  });

  it('si se desactiva abierta, al activarse vuelve cerrada', async () => {
    const { press, setDisabled } = show();
    swipe(trackOf('Editar Spotify'), 160);
    setDisabled(true);
    setDisabled(false);
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Eliminar', hidden: true }).map((b) => b.tabIndex)).toEqual([-1, -1]);
    await userEvent.click(screen.getByRole('button', { name: 'Editar Spotify' }));
    expect(press).toHaveBeenCalledOnce();
  });

  it('abierta ofrece sus acciones; elegir una la cierra', async () => {
    const { remove, press } = show();
    const track = trackOf('Editar Spotify');
    swipe(track, 160);
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(remove).toHaveBeenCalledExactlyOnceWith('Spotify');
    expect(press).not.toHaveBeenCalled();
    expect(track.scrollLeft).toBe(0);
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
  });

  it('abrir una segunda fila cierra la primera', () => {
    show();
    const [first, second] = [trackOf('Editar Spotify'), trackOf('Editar Gym')];
    swipe(first, 160);
    swipe(second, 160);
    expect(first.scrollLeft).toBe(0);
    expect(second.scrollLeft).toBe(160);
    swipe(first, 160);
    expect(second.scrollLeft).toBe(0);
  });

  it('tocar una fila abierta la cierra en lugar de editar', async () => {
    const { press } = show();
    const track = trackOf('Editar Spotify');
    swipe(track, 160);
    await userEvent.click(screen.getByRole('button', { name: 'Editar Spotify' }));
    expect(press).not.toHaveBeenCalled();
    expect(track.scrollLeft).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Editar Spotify' }));
    expect(press).toHaveBeenCalledOnce();
  });

  it.each([[false, 'smooth'], [true, 'auto']])('con prefers-reduced-motion %s se cierra con desplazamiento %s', async (reduced, behavior) => {
    reducedMotion = reduced;
    show();
    swipe(trackOf('Editar Spotify'), 160);
    await userEvent.click(screen.getByRole('button', { name: 'Editar Spotify' }));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 0, behavior });
  });
});
