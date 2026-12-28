import { describe, expect, it } from 'vitest';
import { buildSchedule, chargeOnFor, describeCharge, splitInstallments, subscriptionPaysOn } from './schedule';

describe('chargeOnFor', () => {
  it('antes del día de cobro entra en ese cobro; desde el propio día, en el siguiente', () => {
    expect(chargeOnFor('2026-12-28', 5)).toBe('2027-01-05');
    expect(chargeOnFor('2027-01-04', 5)).toBe('2027-01-05');
    expect(chargeOnFor('2027-01-05', 5)).toBe('2027-02-05');
    expect(chargeOnFor('2027-01-10', 5)).toBe('2027-02-05');
  });
});

describe('splitInstallments', () => {
  it('reparte a partes iguales, con los céntimos sobrantes en la primera', () => {
    expect(splitInstallments(6000, 3)).toEqual([2000, 2000, 2000]);
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitInstallments(11, 3)).toEqual([5, 3, 3]);
  });
  it('cada cuota tiene al menos un céntimo', () => {
    expect(() => splitInstallments(2, 3)).toThrow(RangeError);
  });
  it('admite de 1 a 120 cuotas enteras', () => {
    expect(splitInstallments(12000, 120)).toHaveLength(120);
    for (const count of [0, 1.5, 121]) expect(() => splitInstallments(12100, count)).toThrow(RangeError);
  });
});

describe('buildSchedule', () => {
  it('una cuota por mes desde el primer cobro, también al cambiar de año', () => {
    expect(buildSchedule({ purchaseDate: '2026-11-10', totalCents: 10000, installments: 3, chargeDay: 12 })).toEqual([
      { number: 1, chargeOn: '2026-11-12', amountCents: 3334 },
      { number: 2, chargeOn: '2026-12-12', amountCents: 3333 },
      { number: 3, chargeOn: '2027-01-12', amountCents: 3333 },
    ]);
  });
});

describe('describeCharge', () => {
  it('dice cuándo se cobra y en qué mes cuenta', () => {
    expect(describeCharge('2027-02-05')).toBe('Se cobra el 5 feb · cuenta en Febrero');
  });
});

describe('subscriptionPaysOn', () => {
  it('se paga en el cobro del mes o, si ya ha pasado al crearla, en el siguiente', () => {
    expect(subscriptionPaysOn('2027-01', 5, '2026-12-28')).toBe('2027-01-05');
    expect(subscriptionPaysOn('2027-01', 5, '2027-01-10')).toBe('2027-02-05');
    expect(subscriptionPaysOn('2027-01', 5, '2027-01-05')).toBe('2027-02-05');
  });
  it('en un mes preparado espera al cobro de ese mes', () => {
    expect(subscriptionPaysOn('2027-02', 5, '2027-01-03')).toBe('2027-02-05');
  });
});
