import { expect, it } from 'vitest';
import { closedMonthText, FUTURE_DATE, isDateError, missingMonthText } from './date-error';

it('reconoce los rechazos que se arreglan cambiando la fecha', () => {
  expect(closedMonthText('Diciembre 2026')).toBe('Diciembre 2026 está cerrado. Cambia la fecha o reabre el mes.');
  expect(missingMonthText('Noviembre 2026')).toBe('Noviembre 2026 no está en Kuadrix. Cambia la fecha.');
  expect([closedMonthText('Enero 2027'), missingMonthText('Enero 2027'), FUTURE_DATE].map(isDateError)).toEqual([true, true, true]);
  // Nombrar la fecha no basta.
  expect(['Compra no encontrada', 'No se ha podido leer la fecha', null].map(isDateError)).toEqual([false, false, false]);
});
