// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { AmountInput } from './amount-input';

afterEach(cleanup);

function Field() {
  const [value, setValue] = useState('50,00');
  return <AmountInput aria-label="Importe" value={value} onChange={(e) => setValue(e.target.value)} />;
}
function setup() {
  render(<Field />);
  return screen.getByLabelText('Importe') as HTMLInputElement;
}
const selected = (el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!);
const settle = () => new Promise((r) => setTimeout(r, 10));

it('abre el teclado numérico y selecciona el importe al llegar con el tabulador', async () => {
  const input = setup();
  await userEvent.tab();
  expect(input.inputMode).toBe('decimal');
  expect(selected(input)).toBe('50,00');
});

it('el toque que enfoca no deshace la selección, aunque el cursor se mueva antes o después de soltar', async () => {
  const input = setup();
  input.focus();
  input.setSelectionRange(2, 2);
  expect(fireEvent.mouseUp(input)).toBe(false);
  expect(selected(input)).toBe('50,00');
  input.setSelectionRange(2, 2);
  await settle();
  expect(selected(input)).toBe('50,00');
});

it('un segundo toque coloca el cursor', async () => {
  const input = setup();
  input.focus();
  fireEvent.mouseUp(input);
  await settle();
  input.setSelectionRange(2, 2);
  expect(fireEvent.mouseUp(input)).toBe(true);
  await settle();
  expect(input.selectionStart).toBe(2);
  expect(selected(input)).toBe('');
});

it('si ya se ha escrito, el primer toque coloca el cursor', async () => {
  const input = setup();
  await userEvent.tab();
  await userEvent.keyboard('75');
  input.setSelectionRange(1, 1);
  fireEvent.mouseUp(input);
  await settle();
  expect(input.value).toBe('75');
  expect(input.selectionStart).toBe(1);
  expect(selected(input)).toBe('');
});

it('respeta un trozo seleccionado arrastrando', async () => {
  const input = setup();
  input.focus();
  input.setSelectionRange(0, 2);
  fireEvent.mouseUp(input);
  await settle();
  expect(selected(input)).toBe('50');
});
