// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMonthStore } from '@/features/month/store/month-store';
import { MonthHeader } from './month-header';

beforeEach(() => useMonthStore.setState({ ym: '2027-02', current: '2027-02' }));
afterEach(cleanup);
const next = () => screen.getByRole('button', { name: 'Mes siguiente' }) as HTMLButtonElement;

it('en el mes actual, «Mes siguiente» está deshabilitado si no hay mes preparado', () => {
  render(<MonthHeader nextPrepared={false} />);
  expect(next().disabled).toBe(true);
});

it('con el mes siguiente preparado se puede ver, pero no pasar de él', async () => {
  render(<MonthHeader nextPrepared />);
  await userEvent.click(next());
  expect(screen.getByRole('heading', { name: 'Marzo 2027' })).toBeTruthy();
  expect(next().disabled).toBe(true);
});

it('desde un mes pasado se avanza hasta el actual', async () => {
  useMonthStore.setState({ ym: '2027-01' });
  render(<MonthHeader nextPrepared={false} />);
  await userEvent.click(next());
  expect(useMonthStore.getState().ym).toBe('2027-02');
  expect(next().disabled).toBe(true);
});
