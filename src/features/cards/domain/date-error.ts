/** Rechazos que se arreglan cambiando la fecha: la hoja los enseña junto a ella. */
const CHANGE_DATE = 'Cambia la fecha';

export const FUTURE_DATE = 'La fecha no puede ser futura.';
/** Más atrás es un año mal escrito: ni a 120 cuotas quedaría algo por cobrar. */
export const MIN_PURCHASE_DATE = '2016-01-01';
export const OLD_DATE = 'La fecha es demasiado antigua.';
export const ALL_CHARGED = `Todas las cuotas ya se habrían cobrado. ${CHANGE_DATE}.`;
export const closedMonthText = (monthName: string) => `${monthName} está cerrado. ${CHANGE_DATE} o reabre el mes.`;
export const missingMonthText = (monthName: string) => `${monthName} no está en Kuadrix. ${CHANGE_DATE}.`;

export const isDateError = (error: string | null) => error !== null && (error === FUTURE_DATE || error.includes(CHANGE_DATE));
