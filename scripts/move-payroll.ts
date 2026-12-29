import { db } from '../src/db';
import { currentYearMonth } from '../src/lib/year-month';
import { runMovePayroll } from './move-payroll-core';

const apply = process.argv.includes('--apply');

runMovePayroll(db, { apply, current: currentYearMonth() }, console.log).then(() => process.exit(0)).catch((error) => {
  // El mensaje de Drizzle lleva la consulta y sus datos, y el de conexión puede llevar el servidor: solo el código.
  const code = (error?.cause ?? error)?.code ?? 'desconocido';
  console.error(`No se ha podido terminar (error ${code}). Vuelve a ejecutarlo sin --apply para ver qué queda por mover.`);
  process.exit(1);
});
