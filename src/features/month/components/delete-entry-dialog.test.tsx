// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { DeleteEntryDialog } from './delete-entry-dialog';

afterEach(cleanup);

it.each([
  ['Solo este mes', 'month'],
  ['También los siguientes', 'following'],
  ['Cancelar', null],
])('«%s» cierra y elimina con alcance %s', async (name, scope) => {
  const [onDelete, onOpenChange] = [vi.fn(), vi.fn()];
  render(<DeleteEntryDialog open name="Spotify" onOpenChange={onOpenChange} onDelete={onDelete} />);
  expect(screen.getByRole('dialog', { name: '¿Eliminar Spotify?' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name }));
  expect(onDelete.mock.calls).toEqual(scope ? [[scope]] : []);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
