// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountBalance } from '@/features/wealth/domain/types';
import { UpdateBalanceSheet } from './update-balance-sheet';

const online = vi.hoisted(() => ({ useOnline: vi.fn(() => true) }));
vi.mock('@/shared/hooks/use-online', () => online);

beforeAll(() => {
  // Radix mide el interruptor cuando está dentro de un formulario.
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); online.useOnline.mockReturnValue(true); });

const card: AccountBalance = { accountId: 't', name: 'Tarjeta BBVA', bank: 'BBVA', type: 'credit_card', realCents: -40000, realDate: '2026-10-20T00:00:00.000Z', estimatedCents: -40000, diffCents: 0, stale: false };
const checking: AccountBalance = { ...card, accountId: 'p', name: 'BBVA principal', type: 'checking', realCents: 100000, estimatedCents: 120000 };

const overdraft = () => screen.getByRole('switch', { name: 'En descubierto' }) as HTMLButtonElement;
const save = () => userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));

describe('UpdateBalanceSheet', () => {
  it('cuenta normal: «Saldo de hoy» precargado con el estimado', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Saldo de hoy (€)') as HTMLInputElement;
    expect(input.value).toBe('1.200,00');
    await userEvent.clear(input);
    await userEvent.type(input, '1.150,50');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(onSave).toHaveBeenCalledWith(115050);
  });
  it('tarjeta: pide lo que debes en positivo y guarda en negativo', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={card} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Lo que debes (€)') as HTMLInputElement;
    expect(input.value).toBe('400,00');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(onSave).toHaveBeenCalledWith(-40000);
  });
  it('importe no válido: mensaje y no guarda', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={onSave} />);
    await userEvent.clear(screen.getByLabelText('Saldo de hoy (€)'));
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(screen.getByRole('alert').textContent).toBe('Escribe un importe, por ejemplo 1.250,00.');
    expect(onSave).not.toHaveBeenCalled();
  });
  it('cuenta en descubierto: abre con el interruptor activado y guarda el negativo', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...checking, estimatedCents: -50000 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    expect((screen.getByLabelText('Saldo de hoy (€)') as HTMLInputElement).value).toBe('500,00');
    expect(overdraft().getAttribute('aria-checked')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(onSave).toHaveBeenCalledWith(-50000);
  });
  it('tarjeta con −300 real: precarga «300,00» y «250» guarda −25000', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...card, realCents: -30000, estimatedCents: null }} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Lo que debes (€)') as HTMLInputElement;
    expect(input.value).toBe('300,00');
    await userEvent.clear(input);
    await userEvent.type(input, '250');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(onSave).toHaveBeenCalledWith(-25000);
  });
  it('cuenta de ahorro: «-12,5» guarda −1250', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...checking, type: 'savings' }} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Saldo de hoy (€)');
    await userEvent.clear(input);
    await userEvent.type(input, '-12,5');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar saldo' }));
    expect(onSave).toHaveBeenCalledWith(-1250);
  });
  it('sin conexión, Actualizar saldo está desactivado', () => {
    online.useOnline.mockReturnValue(false);
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Actualizar saldo' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('saldo 0: teclado numérico, «0,00» seleccionado y se escribe encima', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...checking, realCents: 0, estimatedCents: 0 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Saldo de hoy (€)') as HTMLInputElement;
    expect(input.inputMode).toBe('decimal');
    await userEvent.click(input);
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('0,00');
    await userEvent.keyboard('1250');
    await save();
    expect(onSave).toHaveBeenCalledWith(125000);
  });
  it('«En descubierto» se activa con el teclado y guarda el importe en negativo', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={onSave} />);
    expect(overdraft().getAttribute('aria-checked')).toBe('false');
    const input = screen.getByLabelText('Saldo de hoy (€)');
    await userEvent.click(input);
    await userEvent.keyboard('50,00');
    await userEvent.tab();
    expect(document.activeElement).toBe(overdraft());
    await userEvent.keyboard(' ');
    await save();
    expect(onSave).toHaveBeenCalledWith(-5000);
  });
  it('al desactivar «En descubierto» guarda en positivo', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...checking, estimatedCents: -5000 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    await userEvent.click(overdraft());
    await save();
    expect(onSave).toHaveBeenCalledWith(5000);
  });
  it.each(['\u221250,00', '-50,00', ' \u2212 50,00 €'])('pegar «%s» activa el interruptor, quita el signo y guarda −5000', async (text) => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Saldo de hoy (€)') as HTMLInputElement;
    await userEvent.click(input);
    await userEvent.paste(text);
    expect(input.value).not.toMatch(/[-\u2212]/);
    expect(overdraft().getAttribute('aria-checked')).toBe('true');
    await save();
    expect(onSave).toHaveBeenCalledWith(-5000);
  });
  it('escribir − con el interruptor ya activado no lo desactiva', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...checking, estimatedCents: -50000 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    await userEvent.click(screen.getByLabelText('Saldo de hoy (€)'));
    await userEvent.keyboard('-20');
    await save();
    expect(onSave).toHaveBeenCalledWith(-2000);
  });
  it.each([['cuenta', checking], ['tarjeta', card]])('0,00 en negativo guarda 0 (%s)', async (_, account) => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...account, estimatedCents: 0 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    if (account === checking) await userEvent.click(overdraft());
    await save();
    // toHaveBeenCalledWith distingue 0 de −0.
    expect(onSave).toHaveBeenCalledWith(0);
  });
  it('en las tarjetas no hay «En descubierto»', () => {
    render(<UpdateBalanceSheet account={card} open onOpenChange={vi.fn()} onSave={vi.fn()} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });
  it('sin conexión, «En descubierto» está desactivado', () => {
    online.useOnline.mockReturnValue(false);
    render(<UpdateBalanceSheet account={checking} open onOpenChange={vi.fn()} onSave={vi.fn()} />);
    expect(overdraft().disabled).toBe(true);
  });
  it('mientras guarda esta cuenta, todo está desactivado y el botón lo dice', () => {
    render(<UpdateBalanceSheet account={checking} open savingId="p" onOpenChange={vi.fn()} onSave={vi.fn()} />);
    expect(overdraft().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Guardando…' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('mientras guarda otra cuenta, todo está desactivado sin decir «Guardando…»', () => {
    render(<UpdateBalanceSheet account={checking} open savingId="t" onOpenChange={vi.fn()} onSave={vi.fn()} />);
    expect(overdraft().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Actualizar saldo' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('Guardando…')).toBeNull();
  });
  it('tarjeta a favor: precarga «0,00» y aceptarlo no crea deuda', async () => {
    const onSave = vi.fn();
    render(<UpdateBalanceSheet account={{ ...card, estimatedCents: 2000 }} open onOpenChange={vi.fn()} onSave={onSave} />);
    expect((screen.getByLabelText('Lo que debes (€)') as HTMLInputElement).value).toBe('0,00');
    await save();
    expect(onSave).toHaveBeenCalledWith(0);
  });
  it('en descubierto avisa del importe negativo que se guardará', async () => {
    render(<UpdateBalanceSheet account={{ ...checking, estimatedCents: -5000 }} open onOpenChange={vi.fn()} onSave={vi.fn()} />);
    const note = screen.getByText(/^Se guardará/);
    const text = () => note.textContent!.replace(/\u00a0/g, ' ');
    expect(note.getAttribute('aria-live')).toBe('polite');
    expect(text()).toBe('Se guardará \u221250,00 €');
    const input = screen.getByLabelText('Saldo de hoy (€)');
    await userEvent.click(input);
    await userEvent.keyboard('1250');
    expect(text()).toBe('Se guardará \u22121.250,00 €');
    await userEvent.click(overdraft());
    expect(text()).toBe('');
    await userEvent.click(overdraft());
    for (const value of ['0', 'abc']) {
      await userEvent.clear(input);
      await userEvent.type(input, value);
      expect(text()).toBe('');
    }
  });
});
