/** Rechazos que se arreglan cambiando la fecha: la hoja los enseña junto a ella. */
const CHANGE_DATE = 'Cambia la fecha';

export const FUTURE_DATE = 'La fecha no puede ser futura.';
export const closedMonthText = (monthName: string) => `${monthName} está cerrado. ${CHANGE_DATE} o reabre el mes.`;
export const missingMonthText = (monthName: string) => `${monthName} no está en Kuadrix. ${CHANGE_DATE}.`;

export const isDateError = (error: string | null) => error !== null && (error === FUTURE_DATE || error.includes(CHANGE_DATE));
