import { beforeEach, describe, expect, it } from 'vitest';
import { addMonths, currentYearMonth } from '@/lib/year-month';
import { useMonthStore } from './month-store';

describe('useMonthStore', () => {
  it('reset vuelve al mes actual', () => {
    useMonthStore.getState().shift(-2);
    expect(useMonthStore.getState().ym).toBe(addMonths(currentYearMonth(), -2));
    useMonthStore.getState().reset();
    expect(useMonthStore.getState().ym).toBe(currentYearMonth());
  });

  it('goTo fija un mes concreto', () => {
    useMonthStore.getState().goTo('2026-07');
    expect(useMonthStore.getState().ym).toBe('2026-07');
    useMonthStore.getState().reset();
  });
});

describe('syncCurrent', () => {
  const FEB = new Date('2027-02-27T12:00:00Z');
  const MAR = new Date('2027-02-28T12:00:00Z');
  beforeEach(() => useMonthStore.setState({ ym: '2027-02', current: '2027-02' }));
  const state = () => {
    const { ym, current } = useMonthStore.getState();
    return { ym, current };
  };

  it('sin cambio de ciclo no cambia nada', () => {
    useMonthStore.getState().syncCurrent(FEB);
    expect(state()).toEqual({ ym: '2027-02', current: '2027-02' });
  });
  it('si se miraba el mes actual, pasa al nuevo', () => {
    useMonthStore.getState().syncCurrent(MAR);
    expect(state()).toEqual({ ym: '2027-03', current: '2027-03' });
  });
  it('si se miraba otro mes, solo cambia el actual', () => {
    useMonthStore.getState().goTo('2026-12');
    useMonthStore.getState().syncCurrent(MAR);
    expect(state()).toEqual({ ym: '2026-12', current: '2027-03' });
  });
});
