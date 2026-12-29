// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { EntryView } from '@/features/month/domain/month-view';
import { entryView } from '@/test/month-view';
import { DeleteEntryDialog } from './delete-entry-dialog';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);

afterEach(() => { cleanup(); online.useOnline.mockReturnValue(true); });

const spotify = entryView({ id: 'e1', name: 'Spotify', origin: 'recurring', recurringItemId: 'r1' });
const loan = entryView({ id: 'l1', name: 'Préstamo a Juan', kind: 'loan_out', origin: 'loan', loanPerson: 'Juan' });
const repayment = entryView({ ...loan, id: 'l2', name: 'Juan te devuelve', kind: 'loan_repayment', locked: true });

function show(entry: EntryView) {
  const calls = { onDelete: vi.fn(), onOpenChange: vi.fn() };
  render(<DeleteEntryDialog open entry={entry} {...calls} />);
  return calls;
}

it.each([
  ['¿Eliminar Spotify?', spotify, 'Los meses anteriores no cambian.', ['Solo este mes', 'También los siguientes', 'Cancelar']],
  ['¿Eliminar el préstamo de Juan?', loan, 'Se quitará también de los préstamos pendientes.', ['Eliminar', 'Cancelar']],
  ['¿Eliminar la devolución de Juan?', repayment, 'El préstamo volverá a estar pendiente.', ['Eliminar', 'Cancelar']],
])('pregunta «%s»', (title, entry, text, buttons) => {
  show(entry);
  expect(screen.getByRole('dialog', { name: title, description: text })).toBeTruthy();
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([...buttons, 'Cerrar']);
});

it.each([
  ['Solo este mes', spotify, 'month'],
  ['También los siguientes', spotify, 'following'],
  ['Cancelar', spotify, null],
  ['Eliminar', loan, 'month'],
  ['Eliminar', repayment, 'month'],
  ['Cancelar', repayment, null],
])('«%s» en $1.name: cierra y elimina con el alcance que toca', async (name, entry, scope) => {
  const { onDelete, onOpenChange } = show(entry);
  await userEvent.click(screen.getByRole('button', { name }));
  expect(onDelete.mock.calls).toEqual(scope ? [[scope]] : []);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it.each([[spotify, ['Solo este mes', 'También los siguientes']], [loan, ['Eliminar']]])('sin conexión solo deja cancelar', (entry, choices) => {
  online.useOnline.mockReturnValue(false);
  show(entry);
  const disabled = (screen.getAllByRole('button') as HTMLButtonElement[]).filter((b) => b.disabled).map((b) => b.textContent);
  expect(disabled).toEqual(choices);
});
