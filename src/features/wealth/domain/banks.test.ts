import { expect, it } from 'vitest';
import { groupByBank } from './banks';

const acc = (name: string, bank: string) => ({ name, bank });
const shape = (accounts: { name: string; bank: string }[]) =>
  groupByBank(accounts).map((g) => [g.bank, g.grouped, g.accounts.map((a) => a.name)]);

it('junta el mismo banco sin mirar mayúsculas ni espacios, con el primer nombre como título', () => {
  expect(shape([acc('Principal', ' BBVA '), acc('Ahorro', ' bbva '), acc('Conjunta', 'Bbva')]))
    .toEqual([['BBVA', true, ['Ahorro', 'Conjunta', 'Principal']]]);
});

it('tampoco mira los acentos ni los espacios de dentro, pero la ñ es otra letra', () => {
  expect(shape([acc('A', 'Crédito  Andino'), acc('B', 'credito andino'), acc('C', 'CreditoAndino')]))
    .toEqual([['Crédito  Andino', true, ['A', 'B', 'C']]]);
  expect(shape([acc('A', 'Peña'), acc('B', 'Pena')]).map(([, grouped]) => grouped)).toEqual([false, false]);
});

it('no agrupa un banco con una sola cuenta ni las cuentas sin banco', () => {
  expect(shape([acc('Trade', 'Trade'), acc('Efectivo', ''), acc('Hucha', '  ')]))
    .toEqual([['', false, ['Efectivo']], ['', false, ['Hucha']], ['Trade', false, ['Trade']]]);
});

it('ordena por banco, o por cuenta si no está agrupada, y no toca lo que recibe', () => {
  const accounts = [
    acc('Zeta', 'Abanca'), acc('Visa', 'Revolut'), acc('Ábaco', 'Trade'), acc('Diaria', 'Revolut'), acc('caja', ''),
  ];
  const before = structuredClone(accounts);
  expect(shape(accounts).map(([, , names]) => names)).toEqual([['Ábaco'], ['caja'], ['Diaria', 'Visa'], ['Zeta']]);
  expect(accounts).toEqual(before);
});
