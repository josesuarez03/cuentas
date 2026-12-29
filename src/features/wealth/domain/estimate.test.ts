import { describe, expect, it } from 'vitest';
import { buildWealth, estimateAt, flowsOfEntry, flowsOfPurchase, type AccountRef, type Flow } from './estimate';

const principal: AccountRef = { id: 'p', name: 'BBVA principal', bank: 'BBVA', type: 'checking' };
const tarjeta: AccountRef = { id: 't', name: 'Tarjeta BBVA', bank: 'BBVA', type: 'credit_card' };
const d = (iso: string) => new Date(iso);
const NOW = d('2026-10-27T12:00:00Z');

describe('flowsOfEntry', () => {
  const base = {
    accountId: 'p', payerAccountId: null, amountCents: 1000, yearMonth: '2026-10', cardInstallmentId: null, paysOn: null,
    status: null, createdAt: d('2026-10-01T00:00:00Z'), confirmedAt: null,
  };
  it('ingreso pendiente no cuenta; confirmado cuenta en su fecha de confirmación', () => {
    expect(flowsOfEntry({ ...base, kind: 'income', status: 'pending' })).toEqual([]);
    expect(flowsOfEntry({ ...base, kind: 'income', status: 'confirmed', confirmedAt: d('2026-10-27T08:00:00Z') }))
      .toEqual([{ accountId: 'p', cents: 1000, at: d('2026-10-27T08:00:00Z') }]);
    expect(flowsOfEntry({ ...base, kind: 'income', status: 'confirmed' })[0].at).toEqual(base.createdAt);
  });
  it('gastos y préstamos restan; los cobros suman', () => {
    expect(flowsOfEntry({ ...base, kind: 'expense' })).toEqual([{ accountId: 'p', cents: -1000, at: base.createdAt }]);
    expect(flowsOfEntry({ ...base, kind: 'loan_out' })).toEqual([{ accountId: 'p', cents: -1000, at: base.createdAt }]);
    expect(flowsOfEntry({ ...base, kind: 'loan_repayment' })).toEqual([{ accountId: 'p', cents: 1000, at: base.createdAt }]);
  });
  it('en un mes preparado, el gasto cuenta desde su día 28 y la nómina desde que se confirma', () => {
    const march = { ...base, yearMonth: '2027-03', createdAt: d('2027-02-26T09:00:00Z') };
    expect(flowsOfEntry({ ...march, kind: 'expense' })[0].at).toEqual(d('2027-02-27T23:00:00Z'));
    expect(flowsOfEntry({ ...march, kind: 'loan_out' })[0].at).toEqual(d('2027-02-27T23:00:00Z'));
    const confirmedAt = d('2027-02-26T10:00:00Z');
    expect(flowsOfEntry({ ...march, kind: 'income', status: 'confirmed', confirmedAt })[0].at).toEqual(confirmedAt);
  });
  it('la cuota de una compra no cuenta aquí: sale de la compra', () => {
    expect(flowsOfEntry({ ...base, kind: 'expense', accountId: 't', payerAccountId: 'p', cardInstallmentId: 'c1' })).toEqual([]);
  });
  it('suscripción con tarjeta: deuda al crearla y pago el día del cobro', () => {
    const subscription = { ...base, kind: 'expense' as const, accountId: 't', payerAccountId: 'p', paysOn: '2026-11-05' };
    const paid = d('2026-11-04T23:00:00Z');
    expect(flowsOfEntry(subscription)).toEqual([
      { accountId: 't', cents: -1000, at: base.createdAt },
      { accountId: 't', cents: 1000, at: paid },
      { accountId: 'p', cents: -1000, at: paid },
    ]);
    expect(flowsOfEntry({ ...subscription, payerAccountId: null }).map((f) => f.accountId)).toEqual(['t', 't']);
  });
  it('partida de tarjeta antigua: solo resta de la tarjeta', () => {
    expect(flowsOfEntry({ ...base, kind: 'expense', accountId: 't', payerAccountId: 'p' }))
      .toEqual([{ accountId: 't', cents: -1000, at: base.createdAt }]);
  });
});

describe('flowsOfPurchase', () => {
  const installment = (chargeOn: string, over = {}) => ({ chargeOn, amountCents: 2000, assumedPaid: false, ...over });
  const purchase = {
    accountId: 't', payerAccountId: 'p', purchaseDate: '2027-01-10', createdAt: d('2027-01-10T17:00:00Z'), debtIncluded: false,
    installments: [installment('2027-02-05'), installment('2027-03-05'), installment('2027-04-05')],
  };
  const saved = (iso: string) => [
    { accountId: 'p', balanceCents: 100000, date: d(iso) },
    { accountId: 't', balanceCents: -5000, date: d(iso) },
  ];
  /** Estimado de [principal, tarjeta] en `at`. */
  const balances = (flows: Flow[], savedAt: string, at: string) =>
    estimateAt([principal, tarjeta], saved(savedAt), flows, d(at)).map((r) => r.estimatedCents);

  it('la deuda sube al comprar y cada recibo la pasa a la cuenta que paga, sin cambiar el total', () => {
    const at = (iso: string) => balances(flowsOfPurchase(purchase), '2027-01-09T12:00:00Z', iso);
    expect(at('2027-01-10T12:00:00Z')).toEqual([100000, -5000]);
    expect(at('2027-01-11T12:00:00Z')).toEqual([100000, -11000]);
    expect(at('2027-02-04T12:00:00Z')).toEqual([100000, -11000]);
    expect(at('2027-02-05T12:00:00Z')).toEqual([98000, -9000]);
    expect(at('2027-04-05T12:00:00Z')).toEqual([94000, -5000]);
  });
  it('fechada antes del último saldo: la deuda ya está en él, pero su cobro cuenta', () => {
    const flows = flowsOfPurchase({ ...purchase, createdAt: d('2027-01-13T10:00:00Z') });
    expect(balances(flows, '2027-01-12T12:00:00Z', '2027-01-14T12:00:00Z')).toEqual([100000, -5000]);
    expect(balances(flows, '2027-01-12T12:00:00Z', '2027-02-05T12:00:00Z')).toEqual([98000, -3000]);
  });
  it('apuntada el mismo día después de guardar el saldo: cuenta', () => {
    expect(balances(flowsOfPurchase(purchase), '2027-01-10T12:00:00Z', '2027-01-11T12:00:00Z')).toEqual([100000, -11000]);
  });
  it('el día de la compra es el de Madrid', () => {
    const createdAt = d('2027-01-09T23:30:00Z'); // 00:30 del día 10 en Madrid
    expect(flowsOfPurchase({ ...purchase, createdAt })[0].at).toEqual(createdAt);
  });
  it('con la deuda ya incluida en el saldo, solo cuentan los cobros', () => {
    const flows = flowsOfPurchase({ ...purchase, debtIncluded: true });
    expect(balances(flows, '2027-01-09T12:00:00Z', '2027-02-04T12:00:00Z')).toEqual([100000, -5000]);
    expect(balances(flows, '2027-01-09T12:00:00Z', '2027-02-05T12:00:00Z')).toEqual([98000, -3000]);
  });
  it('una cuota dada por pagada no suma deuda ni cobro', () => {
    const [first, ...rest] = purchase.installments;
    const flows = flowsOfPurchase({ ...purchase, installments: [{ ...first, assumedPaid: true }, ...rest] });
    expect(balances(flows, '2027-01-09T12:00:00Z', '2027-02-06T12:00:00Z')).toEqual([100000, -9000]);
    expect(flowsOfPurchase({ ...purchase, installments: [{ ...first, assumedPaid: true }] })).toEqual([]);
  });
  it('sin cuenta que pague, solo se mueve la tarjeta', () => {
    const flows = flowsOfPurchase({ ...purchase, payerAccountId: null });
    expect(balances(flows, '2027-01-09T12:00:00Z', '2027-02-05T12:00:00Z')).toEqual([100000, -9000]);
  });
});

describe('estimateAt', () => {
  it('real + flujos posteriores al saldo y no posteriores a «at»', () => {
    const rows = estimateAt([principal], [
      { accountId: 'p', balanceCents: 100000, date: d('2026-09-10T00:00:00Z') },
      { accountId: 'p', balanceCents: 200000, date: d('2026-10-15T00:00:00Z') },
    ], [
      { accountId: 'p', cents: -5000, at: d('2026-10-01T00:00:00Z') }, // antes del saldo: fuera
      { accountId: 'p', cents: 187000, at: d('2026-10-27T00:00:00Z') },
      { accountId: 'p', cents: -999, at: d('2026-11-02T00:00:00Z') },  // después de «at»: fuera
    ], NOW);
    expect(rows[0].snapshot!.balanceCents).toBe(200000);
    expect(rows[0].estimatedCents).toBe(387000);
  });
  it('sin saldo: null', () => {
    expect(estimateAt([principal], [], [{ accountId: 'p', cents: 5, at: NOW }], NOW)[0].estimatedCents).toBeNull();
  });
});

describe('buildWealth', () => {
  const snapshots = [
    { accountId: 'p', balanceCents: 300000, date: d('2026-09-20T00:00:00Z') },
    { accountId: 't', balanceCents: -40000, date: d('2026-10-20T00:00:00Z') },
  ];
  it('la tarjeta resta del total y la diferencia es estimado − real', () => {
    const w = buildWealth({ accounts: [principal, tarjeta], snapshots, flows: [{ accountId: 'p', cents: -10000, at: d('2026-10-05T00:00:00Z') }], loans: [], now: NOW });
    expect(w.totalCents).toBe(290000 - 40000);
    expect(w.accounts[0]).toMatchObject({ bank: 'BBVA', realCents: 300000, estimatedCents: 290000, diffCents: -10000, stale: true });
    expect(w.accounts[1]).toMatchObject({ estimatedCents: -40000, diffCents: 0, stale: false });
  });
  it('variación null si una cuenta no tenía saldo al empezar el mes', () => {
    const w = buildWealth({ accounts: [principal, tarjeta], snapshots, flows: [], loans: [], now: NOW });
    expect(w.variationCents).toBeNull();
    expect(w.previousYearMonth).toBe('2026-09');
  });
  it('variación desde el inicio del mes cuando todas son comparables', () => {
    const w = buildWealth({ accounts: [principal], snapshots: [snapshots[0]], flows: [{ accountId: 'p', cents: 187000, at: d('2026-10-27T00:00:00Z') }], loans: [], now: NOW });
    expect(w.variationCents).toBe(187000);
  });
  it('sin saldos: total 0, sin variación ni historia y sin NaN', () => {
    const w = buildWealth({ accounts: [principal], snapshots: [], flows: [], loans: [], now: NOW });
    expect(w).toMatchObject({ totalCents: 0, variationCents: null, history: [] });
    expect(w.accounts[0]).toMatchObject({ realCents: null, estimatedCents: null, diffCents: null, stale: false });
  });
  it('historia de hasta 6 meses, saltando los que no tienen datos', () => {
    const w = buildWealth({ accounts: [principal], snapshots: [snapshots[0]], flows: [], loans: [], now: NOW });
    expect(w.history).toEqual([{ yearMonth: '2026-09', totalCents: 300000 }, { yearMonth: '2026-10', totalCents: 300000 }]);
  });
  it('lo que cuenta desde el día 28 es del mes que empieza, no del que acaba', () => {
    const rent = { accountId: 'p', cents: -10000, at: d('2026-09-27T22:00:00Z') }; // 28/09 a las 00:00 en Madrid
    const w = buildWealth({ accounts: [principal], snapshots: [snapshots[0]], flows: [rent], loans: [], now: NOW });
    expect(w.variationCents).toBe(-10000);
    expect(w.history).toEqual([{ yearMonth: '2026-09', totalCents: 300000 }, { yearMonth: '2026-10', totalCents: 290000 }]);
  });
  it('30 días justos no es «sin actualizar»; 31 sí', () => {
    const at = (days: number) => buildWealth({ accounts: [principal], snapshots: [{ accountId: 'p', balanceCents: 1, date: new Date(NOW.getTime() - days * 86_400_000) }], flows: [], loans: [], now: NOW }).accounts[0].stale;
    expect(at(30)).toBe(false);
    expect(at(31)).toBe(true);
  });
});
