import { db } from '../src/db';
import { currentYearMonth } from '../src/lib/year-month';
import { failureMessage, runMovePayroll } from './move-payroll-core';

const apply = process.argv.includes('--apply');

runMovePayroll(db, { apply, current: currentYearMonth() }, console.log).then(() => process.exit(0)).catch((error) => {
  console.error(failureMessage(error));
  process.exit(1);
});
