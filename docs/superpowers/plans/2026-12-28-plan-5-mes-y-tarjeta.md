# Plan 5 — Mes del 28 al 27 y tarjeta desglosada

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el mes de Kuadrix vaya del 28 al 27, con partidas editables por gestos y cada compra de tarjeta contada en el mes en que la cobra el banco.

**Architecture:** El ciclo se resuelve en `src/lib/year-month.ts`; las claves `YYYY-MM` no cambian. Las compras viven en `card_purchases` con un calendario de cuotas en `card_installments`, y cada cuota genera una partida (`entries`) en su mes. La deuda y los pagos de Patrimonio se calculan desde ese calendario.

**Tech Stack:** Next.js 15, TypeScript estricto, Drizzle + Neon (PGlite en pruebas), TanStack Query/Form, Tailwind, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-mes-y-tarjeta-design.md` (léela entera antes de empezar)

## Global Constraints

- Importes en céntimos enteros; meses `YYYY-MM`; fechas `YYYY-MM-DD`; zona `Europe/Madrid`.
- Toda función de servidor recibe `userId` y filtra por él; cada acción valida con Zod y usa `requireUser()` y `toResult()`.
- Un mes cerrado no se modifica: `ClosedMonthError`. Un id ajeno se trata como inexistente: `NotFoundError`.
- UI en español, 390 px, objetivos ≥ 44 px, foco visible, contraste ≥ 4.5:1, colores solo de `src/app/globals.css`, `tabular-nums`. Gastos con `−` (U+2212).
- Sin conexión: solo lectura (`useOnline()` desactiva guardar, gestos y acciones).
- Sin dependencias nuevas.
- El mes empieza el día 28, fijo. Día de cobro de tarjeta: 5 por defecto, de 1 a 27.
- Ejecuta `tsc`, `test`, `build` y `e2e` de uno en uno.
- Trabaja en la rama `plan-5-mes-tarjeta`. **No la fusiones en `main` por partes**: `main` despliega a producción.
- Los commits terminan con la línea `Co-Authored-By` que indique la sesión.

## Review Focus

1. **La app sigue abierta al pasar del 27 al 28:** al volver a ella se ve el mes nuevo, no el viejo (Task 3).
2. **Dos cargas a la vez** (móvil y ordenador, o cron y app) preparan el mismo mes: ninguna partida duplicada (Tasks 3 y 6).
3. **Partida ya borrada en otro dispositivo:** al editarla sale «Partida no encontrada» y la lista se refresca (Tasks 5 y 9).
4. **Compra con fecha futura, o con menos céntimos que cuotas:** se rechaza con un mensaje claro (Task 6).
5. **«También los siguientes» desde un diciembre reabierto:** quita la partida de diciembre y enero, y no toca noviembre (Task 5).

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `src/lib/year-month.ts`, `src/lib/iso-date.ts`, `src/lib/payday.ts` | Ciclo 28–27, rango, inicio del día, fecha de nómina |
| `src/db/schema.ts`, `drizzle/0003_*.sql` | Tablas y columnas nuevas, relleno de datos |
| `src/features/month/server/lifecycle.ts` | Preparar el mes siguiente |
| `src/features/month/server/edit-entries.ts` (nuevo) | Editar, eliminar y restaurar partidas |
| `src/features/cards/domain/schedule.ts` (nuevo) | Corte y reparto en cuotas (puro) |
| `src/features/cards/server/{purchases,convert,actions}.ts` (nuevos) | Compras, conversiones y acciones |
| `src/features/cards/components/*` (nuevos) | Campos y hojas de compra, desglose |
| `src/features/month/domain/month-view.ts` | Grupos de tarjeta y próximo recibo |
| `src/features/wealth/domain/estimate.ts` | Flujos de tarjeta y mes preparado |
| `src/shared/components/swipe-row.tsx` (nuevo) | Gesto de deslizar |
| `src/features/month/components/edit-entry-sheet.tsx` (nuevo) | Hoja de edición |
| `src/features/wealth/domain/banks.ts` (nuevo) | Agrupar por banco |
| `scripts/move-payroll{,-core}.ts` (nuevos) | Mover las nóminas ya guardadas |

---

### Task 1: El ciclo del 28 al 27

**Files:**
- Modify: `src/lib/year-month.ts`, `src/lib/iso-date.ts`, `src/lib/payday.ts`, `src/features/month/components/month-header.tsx`
- Test: `src/lib/year-month.test.ts`, `src/lib/iso-date.test.ts`, `src/lib/payday.test.ts`

**Interfaces — Produces:**
- `year-month.ts`: `CYCLE_START_DAY = 28`; `yearMonthOf(d: IsoDate): YearMonth`; `monthRange(ym): { start: IsoDate; end: IsoDate }`; `formatMonthRange(ym): string`. `currentYearMonth` y `startOfMonth` conservan la firma.
- `iso-date.ts`: `startOfDay(d: IsoDate, timeZone = 'Europe/Madrid'): Date`; `formatShortIso(d: IsoDate): string` («5 feb»).

- [x] **Step 0:** En `CLAUDE.md`, pon esta spec y este plan como «en curso» y sustituye «No empieces un plan 5 ni añadas funciones fuera del plan 4» por «No añadas funciones fuera del plan 5». Commit `docs: plan 5 en curso`.
- [x] **Step 1: Pruebas que fallan**

```ts
// year-month.test.ts
expect(yearMonthOf('2026-12-27')).toBe('2026-12');
expect(yearMonthOf('2026-12-28')).toBe('2027-01');
expect(yearMonthOf('2027-02-28')).toBe('2027-03');
expect(currentYearMonth(new Date('2026-12-27T22:59:00Z'))).toBe('2026-12');
expect(currentYearMonth(new Date('2026-12-27T23:00:00Z'))).toBe('2027-01'); // 28/12 00:00 en Madrid
expect(monthRange('2027-01')).toEqual({ start: '2026-12-28', end: '2027-01-27' });
expect(formatMonthRange('2027-01')).toBe('28 dic – 27 ene');
expect(startOfMonth('2027-01').toISOString()).toBe('2026-12-27T23:00:00.000Z');
expect(startOfMonth('2027-04').toISOString()).toBe('2027-03-27T23:00:00.000Z'); // el 28/3 cambia la hora
expect(startOfMonth('2026-07').toISOString()).toBe('2026-06-27T22:00:00.000Z');
// iso-date.test.ts
expect(startOfDay('2027-01-05').toISOString()).toBe('2027-01-04T23:00:00.000Z');
expect(formatShortIso('2027-02-05')).toBe('5 feb');
// payday.test.ts
expect(paydayDate('2027-01', 28)).toBe('2026-12-28');
expect(paydayDate('2026-12', 28)).toBe('2026-11-27'); // el 28/11 es sábado
expect(paydayDate('2027-03', 31)).toBe('2027-02-26'); // 28/2 es domingo
expect(paydayDate('2027-01', 27)).toBe('2027-01-27');
```

- [x] **Step 2:** `pnpm test src/lib` → FAIL (funciones inexistentes y valores antiguos).
- [x] **Step 3: Implementa.** `currentYearMonth` = `yearMonthOf(todayIso(now, tz))`. Mueve `offsetMinutes` a `iso-date.ts`; `startOfMonth(ym)` = `startOfDay(monthRange(ym).start)`. `paydayDate` parte del mes natural anterior si `day >= CYCLE_START_DAY`, y luego limita al último día y aplica la regla de festivos.
- [x] **Step 4:** En `MonthHeader`, bajo el `h1`, muestra `formatMonthRange(ym)` en `text-[13px] text-ink-muted`.
- [x] **Step 5:** `pnpm test`. Actualiza solo las pruebas cuyo valor esperado dependía del mes natural; si falla otra por otro motivo, es un error tuyo. → PASS. `pnpm tsc --noEmit` → sin errores.
- [x] **Step 6:** Commit `feat: el mes va del 28 al 27`.

---

### Task 2: Esquema y relleno de datos

**Files:**
- Modify: `src/db/schema.ts`; Create: `drizzle/0003_*.sql` (con `pnpm db:generate`)
- Test: `src/db/schema.test.ts`

**Interfaces — Produces** (nombres en Drizzle):
- `bankAccounts`: `chargeDay: integer | null`, `paymentAccountId: uuid | null` (FK a sí misma, `set null`).
- `cardPurchases`: `id, userId, accountId, categoryId, name, purchaseDate (date, mode string), installmentsTotal, debtIncluded (boolean, false), cancelledAt (timestamp | null), createdAt`; índice por `userId`.
- `cardInstallments`: `id, purchaseId (cascade), number, chargeOn (date, mode string), amountCents, assumedPaid (boolean, false)`; único `(purchaseId, number)`; índice por `chargeOn`.
- `entries`: `cardInstallmentId: uuid | null` (único, `set null`), `loanId: uuid | null` (FK a `loans`, `set null`), `paysOn: date string | null` (solo suscripciones con tarjeta).
- `userSettings`: `payrollMovedAt: timestamp | null`.

- [x] **Step 1: Prueba que falla:** inserta una compra con dos cuotas; repetir `(purchaseId, number)` rechaza; dos partidas con el mismo `cardInstallmentId` rechaza; borrar la compra borra sus cuotas.
- [x] **Step 2:** `pnpm test src/db` → FAIL.
- [x] **Step 3:** Añade columnas y tablas, y ejecuta `pnpm db:generate`.
- [x] **Step 4:** Añade a mano al final del SQL generado, separado con `--> statement-breakpoint`:
  - `charge_day = 5` en las cuentas `credit_card`;
  - `payment_account_id` = la cuenta `checking` del mismo `user_id` y banco (`lower(trim(bank))`), solo si hay exactamente una;
  - `entries.loan_id` para `loan_out` (mismo mes `lent_month_id`, cuenta, importe y nombre `'Préstamo a ' || person`) y `loan_repayment` (`repaid_month_id`, nombre `person || ' te devuelve'`), solo si la pareja es única en ambos sentidos.
- [x] **Step 5: Prueba del relleno:** aplica las migraciones 0000–0002 en PGlite, inserta una tarjeta BBVA con una corriente BBVA, otra tarjeta con dos corrientes de su banco, un préstamo claro y dos préstamos idénticos; aplica 0003 y comprueba: primera tarjeta enlazada, segunda `null`, préstamo claro enlazado, los idénticos `null`.
- [x] **Step 6:** `pnpm test src/db` → PASS. Commit `feat: esquema de compras con tarjeta`.

---

### Task 3: Mes siguiente preparado cuando la nómina se adelanta

**Files:**
- Modify: `src/features/month/server/lifecycle.ts`, `src/app/api/months/[ym]/route.ts`, `src/features/cron/server/run-daily.ts`, `src/features/notifications/server/notify.ts`, `src/features/month/hooks/use-month.ts`, `src/features/month/components/{month-header,month-screen}.tsx`, `src/features/month/store/month-store.ts`, `src/features/home/domain/todo.ts`, `src/features/home/components/home-screen.tsx`
- Test: los `*.test.ts(x)` de esos módulos; Create: `src/features/month/store/month-store.test.ts`

**Interfaces — Produces:**
- `prepareNextMonth(db, userId, current: YearMonth, today: IsoDate, region: string): Promise<boolean>`: llama a `ensureMonth(next)` si algún ingreso activo con `paydayDay` toca en `next` y su `paydayDate(next, …) <= today`.
- `MonthResponse` añade `nextPrepared: boolean` y `earlyIncomes: PendingPayday[]` (del mes siguiente; vacío si `ym` no es el actual).
- `TodoItem` añade `href?: string`. `todoItems(view, wealth, today, earlyIncomes = [])`.
- `useMonthStore` añade `current: YearMonth` y `syncCurrent(now?: Date): void`.

- [x] **Step 1: Pruebas que fallan**
  - Con nómina de día 28 y regla `before`, para `current = '2027-02'`: `today = '2027-02-25'` → `false` y no existe `2027-03`; `today = '2027-02-26'` → `true`, `2027-03` existe abierto y `2027-02` sigue abierto.
  - Llamarlo dos veces en paralelo (`Promise.all`) deja una sola nómina en `2027-03`.
  - `runDaily` con `now = 2027-02-26T07:00:00Z` prepara marzo y envía un aviso cuyo enlace contiene `/mes/2027-03?confirmar=`.
  - `todoItems` con un ingreso adelantado devuelve título `Nómina pendiente` y `href: '/mes/2027-03?confirmar=<id>'`, por delante de préstamos y saldos.
  - `MonthHeader`: «Mes siguiente» habilitado en el mes actual solo si `nextPrepared`; siempre deshabilitado en el preparado.
  - `syncCurrent`: si `ym === current` y el ciclo ha cambiado, ambos pasan al nuevo; si el usuario miraba otro mes, solo cambia `current`.
- [x] **Step 2:** `pnpm test src/features/{month,home,cron,notifications}` → FAIL.
- [x] **Step 3: Servidor.** La ruta y `runDaily` llaman a `prepareNextMonth` después de `rollMonth`. La ruta sirve `ym > current` solo si `findMonth` lo encuentra; si no, mantiene el 404. `notifyUser` añade a los candidatos los `pendingPaydays` del mes siguiente. Actualiza su comentario: el caso «no cubierto» ya lo está.
- [x] **Step 4: Cliente.** Inicio: si el aviso trae `href`, navega con `router.push`; si no, como ahora. `MonthScreen` y `HomeScreen` llaman a `syncCurrent()` en `visibilitychange` cuando la página vuelve a ser visible, y Inicio usa `current` del store.
- [x] **Step 5:** `pnpm test` → PASS. Commit `feat: el mes siguiente se prepara al cobrar por adelantado`.

---

### Task 4: Las recurrentes nuevas entran en el mes abierto

**Files:**
- Modify: `src/features/settings/server/templates.ts`, `src/features/month/server/months.ts`, `src/features/settings/components/recurring-section.tsx`, `src/features/settings/hooks/use-settings.ts`
- Test: `src/features/settings/server/templates.test.ts`

**Interfaces — Produces:**
- En `months.ts`: `insertRecurringInOpenMonths(db, userId, itemId, current: YearMonth): Promise<void>`: meses abiertos con `yearMonth >= current` en los que `occursIn` sea cierto; importe por la regla 5.1 (`lastAmounts`); `onConflictDoNothing`.
- `createRecurring(db, userId, input, ym?)` y `setRecurringActive(db, userId, id, active, ym?)`, con `ym = currentYearMonth()`.

- [x] **Step 1: Pruebas que fallan**
  - Con `2027-01` y `2027-02` abiertos, crear «Netflix» mensual de 1299 la añade a ambos.
  - Una anual de marzo no se añade; una con `startMonth: '2027-02'` solo entra en febrero.
  - Un diciembre reabierto no la recibe.
  - Desactivar conserva la partida del mes. Reactivar no la duplica y, si se había eliminado, la vuelve a añadir.
  - `insertRecurringInOpenMonths` dos veces deja una sola partida.
- [x] **Step 2:** `pnpm test src/features/settings/server` → FAIL.
- [x] **Step 3:** Implementa, dentro de la transacción del alta o la reactivación. Las acciones de Ajustes sobre recurrentes invalidan también las consultas `['month']` y `wealthKey`.
- [x] **Step 4:** Texto de la sección: «Las altas y los cambios valen ya para este mes; las bajas, desde el mes que viene.»
- [x] **Step 5:** `pnpm test` → PASS. Commit `fix: una recurrente nueva aparece ya en el mes abierto`.

---

### Task 5: Editar, eliminar y restaurar partidas (servidor)

**Files:**
- Create: `src/features/month/server/edit-entries.ts`, `src/features/month/server/edit-entries.test.ts`
- Modify: `src/features/month/server/{actions,entries,loans}.ts`

**Interfaces — Produces:**
```ts
export interface EntryPatch { name: string; amountCents: number; categoryId: string; accountId: string }
export interface DeletedEntry extends EntryPatch {
  yearMonth: YearMonth; kind: 'income' | 'expense';
  status: 'pending' | 'confirmed' | null; confirmedAt: string | null; createdAt: string;
}
export type DeleteScope = 'month' | 'following';
updateEntry(db, userId, entryId, patch: EntryPatch): Promise<void>
deleteEntry(db, userId, entryId, scope: DeleteScope): Promise<DeletedEntry | null> // null si no es puntual
restoreEntry(db, userId, snapshot: DeletedEntry): Promise<void>
```
Acciones: `updateEntryAction(entryId, patch)`, `deleteEntryAction(entryId, scope): Promise<{ ok: true; deleted: DeletedEntry | null } | { ok: false; error: string }>`, `restoreEntryAction(snapshot)`.

- [x] **Step 1: Pruebas que fallan (editar)**
  - Puntual: cambia los cuatro campos.
  - Recurrente: nombre, categoría y cuenta cambian también en `recurringItems`; su `amountCents` no, y el mes generado después hereda el importe nuevo.
  - Con `2027-01` y `2027-02` abiertos y Gym a 3000 en ambos: ponerlo a 3500 en enero deja febrero en 3500; si febrero ya estaba en 3200, sigue en 3200.
  - Recurrente a cuotas: el importe solo cambia en ese mes.
  - Ingreso pendiente: sigue `pending`.
  - `loan_out` pendiente: cambia también `loans.amountCents`; si cambian nombre, categoría o cuenta → `RangeError`. Cobrado, sin `loanId`, o `loan_repayment` → `RangeError('Este préstamo no se puede editar aquí.')`.
  - Categoría de otro tipo → `RangeError`. Mes cerrado → `ClosedMonthError`. Otro usuario o partida ya borrada → `NotFoundError('Partida no encontrada')`.
  - Partida con `cardInstallmentId`, o gasto puntual hacia una cuenta `credit_card` → `RangeError` (lo resuelve la Task 6).
- [x] **Step 2: Pruebas que fallan (eliminar y restaurar)**
  - Puntual: la borra y devuelve sus datos; `restoreEntry` la recrea con el mismo `createdAt` y `confirmedAt`. Restaurar con una categoría ajena → `NotFoundError`.
  - Recurrente con `month`: la plantilla sigue activa y el mes siguiente la genera.
  - Recurrente con `following` desde un diciembre reabierto: desaparece de diciembre y enero, queda en noviembre y la plantilla está inactiva.
  - `loan_out`: borra el préstamo; si está cobrado → `RangeError('Elimina antes la devolución.')`. `loan_repayment`: `repaidMonthId` vuelve a `null`.
- [x] **Step 3:** `pnpm test edit-entries` → FAIL.
- [x] **Step 4:** Implementa, cada operación en una transacción. `lendMoney` y `markLoanRepaid` guardan `loanId`. `updateEntryAmount` se queda hasta la Task 9.
- [x] **Step 5:** `pnpm test` → PASS. Commit `feat: editar, eliminar y restaurar partidas del mes`.

---

### Task 6: Compras con tarjeta (dominio y servidor)

**Files:**
- Create: `src/features/cards/domain/schedule.ts`, `src/features/cards/server/{purchases,convert,actions}.ts` y sus pruebas
- Modify: `src/features/month/server/{months,entries,edit-entries}.ts`, `src/test/fixtures.ts`

**Interfaces — Produces:**
```ts
// schedule.ts
chargeOnFor(purchaseDate: IsoDate, chargeDay: number): IsoDate
splitInstallments(totalCents: number, count: number): number[]
buildSchedule(p: { purchaseDate: IsoDate; totalCents: number; installments: number; chargeDay: number }): { number: number; chargeOn: IsoDate; amountCents: number }[]
describeCharge(chargeOn: IsoDate): string
subscriptionPaysOn(ym: YearMonth, chargeDay: number, createdOn: IsoDate): IsoDate
// purchases.ts
export interface PurchaseInput { accountId: string; categoryId: string; name: string; purchaseDate: IsoDate; totalCents: number; installments: number }
createPurchase(db, userId, input: PurchaseInput, now?: Date): Promise<string>
updatePurchase(db, userId, purchaseId, input: PurchaseInput, now?: Date): Promise<void>
updateInstallmentAmount(db, userId, installmentId, amountCents, scope: 'one' | 'following'): Promise<void>
deletePurchase(db, userId, purchaseId): Promise<{ keptPaid: boolean }>
materializeInstallments(db, userId, ym: YearMonth, monthId: string): Promise<void>
// convert.ts
convertEntryToPurchase(db, userId, entryId, input: PurchaseInput, now?): Promise<string>
convertPurchaseToEntry(db, userId, purchaseId, patch: EntryPatch, now?): Promise<void>
```
`actions.ts` expone una acción por función (sufijo `Action`), salvo `materializeInstallments`. El fixture añade `accounts.tarjeta` («Tarjeta BBVA», `chargeDay: 5`, pagada por `principal`); corrige las pruebas que cuenten cuentas.

- [x] **Step 1: Pruebas de dominio que fallan**
```ts
expect(chargeOnFor('2026-12-28', 5)).toBe('2027-01-05');
expect(chargeOnFor('2027-01-04', 5)).toBe('2027-01-05');
expect(chargeOnFor('2027-01-05', 5)).toBe('2027-02-05');
expect(chargeOnFor('2027-01-10', 5)).toBe('2027-02-05');
expect(splitInstallments(6000, 3)).toEqual([2000, 2000, 2000]);
expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
expect(() => splitInstallments(2, 3)).toThrow(RangeError);
expect(describeCharge('2027-02-05')).toBe('Se cobra el 5 feb · cuenta en Febrero');
expect(subscriptionPaysOn('2027-01', 5, '2026-12-28')).toBe('2027-01-05');
expect(subscriptionPaysOn('2027-01', 5, '2027-01-10')).toBe('2027-02-05');
```
- [x] **Step 2: Pruebas de servidor que fallan** (`now = 2027-01-10T12:00:00Z`, enero abierto)
  - Zapatillas de 6000 en 3 cuotas el 10/01: enero sin partida; al generar febrero, marzo y abril aparece la cuota 1, 2 y 3 de 2000, y en mayo ninguna.
  - Cena de 5000 el 30/12 en 1 cuota: partida en enero.
  - Pago completo del 02/12 con diciembre cerrado → `ClosedMonthError('Diciembre 2026 está cerrado. Cambia la fecha o reabre el mes.')`. La misma en 3 cuotas: la 1 queda `assumedPaid` y la 2 está en enero.
  - Fecha `2027-01-11` → `RangeError('La fecha no puede ser futura.')`. Total de 2 céntimos en 3 cuotas → `RangeError('El importe es demasiado pequeño para esas cuotas.')`. Cuenta que no es tarjeta → `RangeError`. Cuenta o categoría ajena → `NotFoundError`.
  - `ensureMonth` en paralelo no duplica cuotas.
  - `updatePurchase`: antes del primer cobro pasa de 1 a 3 cuotas y rehace las partidas. Con un cobro pasado, cambiar fecha, total, cuotas o tarjeta → `RangeError('Ya se ha cobrado una parte: solo puedes cambiar el nombre, la categoría y el importe de las cuotas.')`; nombre y categoría sí cambian, menos en meses cerrados.
  - `updateInstallmentAmount`: `one` cambia una cuota y su partida; `following`, esa y las posteriores.
  - `deletePurchase`: sin cuotas en meses cerrados borra todo (`keptPaid: false`); con ellas las conserva, borra las demás y pone `cancelledAt` (`keptPaid: true`).
  - Conversiones: puntual → compra borra la partida original; compra → puntual solo si es pago completo sin cobrar, y crea la partida en el mes actual; si no, `RangeError`.
  - Suscripción mensual con tarjeta: su partida lleva `paysOn`; al cambiar la cuenta se recalcula o queda `null`.
- [x] **Step 3:** `pnpm test src/features/cards` → FAIL.
- [x] **Step 4: Implementa.**
  - Mes de una cuota = `chargeOn.slice(0, 7)`. Partida: `kind: 'expense'`, nombre y categoría de la compra, `installmentNumber`, `cardInstallmentId`.
  - Al crear: si el mes de la cuota está cerrado, o no existe y es anterior al actual → `assumedPaid`; si está abierto → partida; si es futuro → nada, y `ensureMonth` llama a `materializeInstallments` dentro de su transacción.
  - `ensureMonth` e `insertRecurringInOpenMonths` rellenan `paysOn` si la cuenta es tarjeta.
  - `addOneOffEntry` rechaza cuentas `credit_card` con `RangeError`: esos gastos entran por `createPurchase`.
- [x] **Step 5:** `pnpm test` → PASS. Commit `feat: compras con tarjeta y sus cuotas`.

---

### Task 7: La tarjeta en la vista del mes y en Inicio

**Files:**
- Modify: `src/features/month/domain/month-view.ts`, `src/features/month/server/{months,upcoming}.ts`, `src/features/month/components/category-list.tsx`
- Test: `month-view.test.ts`, `months.test.ts`, `upcoming.test.ts`; Create: `category-list.test.tsx`

**Interfaces — Produces:**
```ts
// EntryView añade:
categoryId: string; categoryName: string; accountId: string;
origin: 'one_off' | 'recurring' | 'plan' | 'purchase' | 'loan'; // plan = recurrente a cuotas
recurringItemId: string | null; purchaseId: string | null; installmentId: string | null;
locked: boolean; // préstamo no editable
export interface CardGroup { accountId: string; name: string; chargeOn: IsoDate; totalCents: number; entries: EntryView[] }
export interface NextStatement { accountId: string; name: string; chargeOn: IsoDate; totalCents: number; entries: EntryView[] }
// MonthViewBase añade: cards: CardGroup[]; nextStatements: NextStatement[]
mapEntries(view: MonthView, fn: (e: EntryView) => EntryView | null): MonthView // null la quita; recalcula totales
```
`getMonthView(db, userId, ym, current = currentYearMonth())`.

- [x] **Step 1: Pruebas que fallan**
  - Enero con móvil (cuota 2 de 3, 8966) y cena (5000): `cards[0].totalCents === -13966`, `chargeOn === '2027-01-05'`, y ninguna de las dos en `categories`.
  - Spotify pagado con tarjeta sale solo en `cards`; el disponible lo resta una vez.
  - Próximo recibo de enero con móvil 3 de 3 (8966) y zapatillas 1 de 3 (2000): total 10966, y el disponible no cambia. Vacío si `ym !== current`.
  - Notas: `Cuota 2 de 3 · Otros`; `Pago completo · 30 dic`; suscripción: `Mensual · Suscripciones`.
  - `isMonthEmpty` es falso si solo hay tarjeta. `mapEntries` recalcula el total de categoría, tarjeta y disponible.
  - `getUpcoming` añade una línea por tarjeta: nombre `Tarjeta BBVA`, nota `recibo del 5 feb`, `signedCents: -10966`.
  - `CategoryList`: la cabecera de la tarjeta dice «Se cobra el 5 ene»; la del próximo recibo, «5 feb · no resta aún», con el importe sin signo.
- [x] **Step 2:** `pnpm test src/features/month` → FAIL.
- [x] **Step 3:** Implementa. Grupo de tarjeta = gastos cuya cuenta es `credit_card`, colocado tras las categorías; el próximo recibo va justo debajo. `withEntryAmount` y `withIncomeConfirmed` pasan a usar `mapEntries`.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: recibo de la tarjeta desglosado en el mes`.

---

### Task 8: La tarjeta y el mes preparado en Patrimonio

**Files:**
- Modify: `src/features/wealth/domain/estimate.ts`, `src/features/wealth/server/wealth.ts`
- Test: `estimate.test.ts`, `wealth.test.ts`

**Interfaces — Produces:**
```ts
flowsOfEntry(e): Flow[] // sustituye a flowOfEntry; e añade yearMonth, cardInstallmentId, paysOn, payerAccountId
flowsOfPurchase(p: { accountId: string; payerAccountId: string | null; purchaseDate: IsoDate; createdAt: Date; debtIncluded: boolean;
  installments: { chargeOn: IsoDate; amountCents: number; assumedPaid: boolean }[] }): Flow[]
```

- [x] **Step 1: Pruebas que fallan**
  - Compra de 6000 el 10/01 en 3 cuotas, con saldos del 09/01: el 11/01 la tarjeta baja 6000 y principal no cambia; el 05/02 principal baja 2000 y la tarjeta sube 2000, con el mismo total que el 04/02.
  - Compra fechada antes del último saldo de la tarjeta: no suma deuda; su cobro posterior sí mueve ambas cuentas.
  - Compra registrada el mismo día, después de guardar saldo: sí cuenta.
  - `debtIncluded`: sin flujo de deuda, con flujos de cobro. `assumedPaid`: ni deuda ni cobro. Sin cuenta pagadora: solo se mueve la tarjeta.
  - Suscripción con `paysOn`: deuda al crearla y pago ese día. Partida de tarjeta antigua (`paysOn` y `cardInstallmentId` nulos): mismo resultado que hoy.
  - Marzo preparado el 26/02: su alquiler no cuenta hasta el 28/02; su nómina, desde que se confirma.
- [x] **Step 2:** `pnpm test src/features/wealth` → FAIL.
- [x] **Step 3:** Implementa.
  - Gasto y préstamo: `at = max(createdAt, startOfMonth(yearMonth))`. Partidas con `cardInstallmentId`: sin flujos, salen de la compra.
  - Deuda de la compra: `at = createdAt` si `todayIso(createdAt) === purchaseDate`; si no, `startOfDay(purchaseDate)`. Cobros: `startOfDay(chargeOn)`.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: Patrimonio cuenta la deuda y el recibo de la tarjeta`.

---

### Task 9: Deslizar y editar en Mes

**Files:**
- Create: `src/shared/components/swipe-row.tsx`, `src/features/month/components/edit-entry-sheet.tsx`, `src/features/month/components/delete-entry-dialog.tsx`, y sus pruebas
- Modify: `src/features/month/components/{category-list,month-screen}.tsx`, `src/features/month/hooks/use-month.ts`
- Delete: `amount-editor.tsx` y su prueba; `updateEntryAmount`, su acción y `useUpdateAmount`

**Interfaces — Produces:**
```tsx
<SwipeGroup>{children}</SwipeGroup> // solo una fila abierta a la vez
<SwipeRow id={string} label={string} onPress={() => void} disabled={boolean}
  actions={{ label: string; tone: 'neutral' | 'danger'; onSelect: () => void }[]}>{children}</SwipeRow>
useUpdateEntry(ym); useDeleteEntry(ym); useRestoreEntry(ym) // sobre useMonthMutation
```

- [x] **Step 1: Pruebas que fallan**
  - `SwipeRow`: el contenido es un botón con nombre `label`; Intro llama a `onPress`. Las acciones ocultas no reciben tabulación ni las lee el lector (`tabIndex -1`, `aria-hidden`). Con `disabled` no hay botón ni acciones.
  - Abrir una segunda fila cierra la primera.
  - `EditEntrySheet`: precarga los cuatro campos y guarda el `EntryPatch`; en un préstamo solo se edita el importe; con `locked`, muestra «Este préstamo no se puede editar aquí.» sin Guardar ni Eliminar. «Eliminar» está al final.
  - Eliminar un puntual: la fila desaparece y el toast «Gym eliminada.» ofrece «Deshacer», que llama a `restoreEntryAction` con lo devuelto.
  - Eliminar una recurrente abre el diálogo «¿Eliminar Spotify?» con «Solo este mes», «También los siguientes» y «Cancelar».
  - Si el servidor responde «Partida no encontrada», se muestra ese texto y se invalida el mes.
  - Mes cerrado o sin conexión: filas sin interacción.
- [x] **Step 2:** `pnpm test src/features/month src/shared` → FAIL.
- [x] **Step 3: Implementa `SwipeRow`** con desplazamiento nativo: contenedor `overflow-x-auto snap-x snap-mandatory overscroll-x-contain` sin barra visible; contenido `w-full shrink-0 snap-start`; acciones detrás con `snap-end`, cada una ≥ 72 px de ancho. Abierta = `scrollLeft > 0`; cerrar = `scrollTo({ left: 0 })`, sin animación con `prefers-reduced-motion`. Tocar una fila abierta la cierra en lugar de editar.
- [x] **Step 4:** Monta la hoja (abajo en móvil, derecha en escritorio, como `AddEntrySheet`) y conecta `CategoryList`. Las filas con `purchaseId` llaman a `onPurchase(entry)`; hasta la Task 10 no hacen nada. Una mutación que afecte a recurrentes invalida todas las consultas `['month']`.
- [x] **Step 5:** `pnpm test`, luego `pnpm tsc --noEmit` → PASS. Commit `feat: deslizar para editar o eliminar en Mes`.

---

### Task 10: Apuntar y editar compras

**Files:**
- Create: `src/features/cards/components/{purchase-fields,purchase-sheet}.tsx`, `src/features/cards/hooks/use-purchases.ts`, y pruebas
- Modify: `src/features/month/components/{entry-form,edit-entry-sheet,month-screen}.tsx`, `src/features/catalog/server/catalog.ts`

**Interfaces — Produces:** `Catalog.accounts[]` añade `chargeDay: number | null`. `PurchaseFields` (fecha, forma de pago, cuotas) y `PurchaseSheet({ entry, catalog, ym, onDone })`.

- [x] **Step 1: Pruebas que fallan** (reloj en 10/01/2027)
  - En «Gasto», elegir Tarjeta BBVA muestra la fecha con `2027-01-10`, «Pago completo» / «Fraccionar» y «Se cobra el 5 feb · cuenta en Febrero». Con otra cuenta, no se ven.
  - «Fraccionar» con 3 cuotas y 60,00 € añade «3 cuotas de 20,00 €»; con 100,00 €, «La primera de 33,34 €; las demás, de 33,33 €».
  - Guardar llama a `createPurchaseAction` con `totalCents: 6000, installments: 3`; el botón queda desactivado mientras guarda, así que un doble toque crea una sola compra.
  - En «Ingreso» no se ofrecen tarjetas.
  - `PurchaseSheet` sin cobros: edita todo. Con cobros: solo nombre, categoría e importe de la cuota; al cambiar el importe pregunta «Solo esta» o «Esta y las siguientes».
  - Eliminar pide confirmación: «Se quitará la compra entera.»; con cuotas en meses cerrados: «Se conservan las cuotas de meses cerrados y se quitan las demás.»
  - Pasar un puntual a la tarjeta en `EditEntrySheet` muestra `PurchaseFields`, avisa «Pasará a Febrero» si cambia de mes, y usa `convertEntryToPurchaseAction`. En un pago completo sin cobrar, elegir otra cuenta usa `convertPurchaseToEntryAction`.
- [x] **Step 2:** `pnpm test src/features/cards src/features/month` → FAIL.
- [x] **Step 3:** Implementa. Tras guardar, invalida `['month']`, `wealthKey` y `settingsKey`.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: apuntar compras con tarjeta, completas o a cuotas`.

---

### Task 11: Desglosar una recurrente a cuotas

**Files:**
- Modify: `src/features/cards/server/{convert,actions}.ts`, `src/features/month/components/edit-entry-sheet.tsx`
- Create: `src/features/cards/components/split-plan-dialog.tsx` y su prueba; amplía `convert.test.ts`

**Interfaces — Produces:** `splitPlanIntoPurchases(db, userId, recurringItemId, input: { accountId: string; parts: { name: string; categoryId: string; amountCents: number }[] }, current?: YearMonth): Promise<void>` y su acción.

- [x] **Step 1: Pruebas que fallan** (plan «Tarjeta» de 8966 × 3, empieza en `2026-12`, actual `2027-01`)
  - Partes Móvil 5000 y Silla 2000 → tres compras: las dos y «Sin desglosar» de 1966 con la categoría del plan. Enero suma 8966 con «Cuota 2 de 3»; al generar febrero, «Cuota 3 de 3».
  - Diciembre conserva su partida original; la recurrente queda inactiva; las cuotas 1 son `assumedPaid`; todas llevan `debtIncluded: true`.
  - Partes que suman más de 8966 → `RangeError('Las compras suman más que la cuota.')`. Sin partes, o recurrente que no es a cuotas → `RangeError`. Plan ajeno → `NotFoundError`.
  - El diálogo muestra «Sin desglosar: 19,66 €» y se actualiza al escribir. El botón «Desglosar en compras» solo aparece con `origin === 'plan'`.
- [x] **Step 2:** `pnpm test src/features/cards` → FAIL.
- [x] **Step 3:** Implementa en una transacción. La cuota `n` se cobra en `addMonths(startMonth, n - 1)` el `chargeDay` de la tarjeta; `purchaseDate` = día de cobro del mes anterior al primer cobro (con la del primer cobro, `chargeOnFor` daría el mes siguiente).
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: desglosar un pago a plazos en compras`.

---

### Task 12: Ajustes: filtro, tarjeta y gestos

**Files:**
- Modify: `src/features/settings/domain/{types,recurring-view}.ts`, `src/features/settings/server/{settings,general,general-actions}.ts`, `src/features/settings/components/{recurring-section,accounts-section,categories-section,pockets-funds-section}.tsx`
- Test: los de esos módulos

**Interfaces — Produces:**
- `SettingsAccount` añade `chargeDay: number | null; paymentAccountId: string | null`; `createAccount` y `updateAccount` los aceptan.
- `SettingsView` añade `purchases: SettingsPurchase[]` con `{ id, name, categoryLabel, accountName, amountCents, installmentsTotal, currentInstallment, remainingInstallments }`: solo compras de más de una cuota y sin `cancelledAt`.
- `installmentRows(view: SettingsView): InstallmentRow[]`: compras y recurrentes a plazos, por nombre, con las terminadas al final.

- [x] **Step 1: Pruebas que fallan**
  - «Recurrentes» no muestra planes ni compras; «Cuotas» muestra ambos, con «Cuota 2 de 3 · quedan 1». La cena en un pago no sale en ninguno. El buscador filtra dentro de la pestaña activa.
  - Cuenta de tipo tarjeta: campos «Día de cobro» (5) y «Se paga desde»; otros tipos no los muestran. Día 28 → «Elige un día entre 1 y 27.» Cuenta pagadora ajena, o que es una tarjeta → error. Al cambiar el tipo, ambos quedan `null`.
  - Tarjeta sin cuenta pagadora: aviso «Elige desde qué cuenta se paga».
  - En móvil, las listas de Ajustes usan `SwipeRow`: tocar abre la edición. En Recurrentes, «Eliminar» desactiva y muestra «Spotify desactivada desde el mes que viene.». En escritorio la tabla conserva «Editar».
- [x] **Step 2:** `pnpm test src/features/settings` → FAIL.
- [x] **Step 3:** Implementa. Filtro con `ToggleGroup`, igual que el de tema. Tocar una compra en «Cuotas» va a `/mes`.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: Ajustes separa recurrentes y cuotas`.

---

### Task 13: Cuentas agrupadas por banco

**Files:**
- Create: `src/features/wealth/domain/banks.ts` y `banks.test.ts`
- Modify: `src/features/wealth/domain/{types,estimate}.ts`, `src/features/wealth/server/wealth.ts`, `src/features/wealth/components/account-list.tsx`, `src/features/settings/components/accounts-section.tsx`

**Interfaces — Produces:** `AccountBalance` añade `bank: string`. `groupByBank<T extends { bank: string; name: string }>(accounts: T[]): { bank: string; accounts: T[]; grouped: boolean }[]`.

- [x] **Step 1: Pruebas que fallan**
  - `'BBVA'`, `' bbva '` y `'Bbva'` forman un grupo titulado con el primer nombre, sin espacios; un banco con una sola cuenta → `grouped: false`; con banco vacío nunca se agrupan. Orden alfabético por banco (o por cuenta si no está agrupada) y, dentro, por nombre.
  - Patrimonio: cabecera «BBVA · 3 cuentas» con la suma de estimados (la deuda resta). Si a una le falta saldo: «Falta el saldo de BBVA ahorro».
  - Ajustes: misma cabecera, sin importe.
- [x] **Step 2:** `pnpm test src/features/wealth src/features/settings` → FAIL.
- [x] **Step 3:** Implementa; los grupos se muestran siempre desplegados, con la cabecera como `h3`.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: cuentas agrupadas por banco`.

---

### Task 14: Teclado numérico

**Files:**
- Modify: `src/features/wealth/components/update-balance-sheet.tsx`, `src/features/month/components/form-fields.tsx`, y los demás campos de importe que salgan de `grep -rn 'inputMode="decimal"' src`
- Test: `update-balance-sheet.test.tsx`, `offline-forms.test.tsx`

- [x] **Step 1: Pruebas que fallan**
  - «Saldo de hoy (€)» tiene `inputMode="decimal"`; con saldo 0, al enfocar queda seleccionado `0,00`, y escribir `1250` guarda 125000.
  - El interruptor «En descubierto» guarda −5000 con `50,00`; se abre activado si el estimado es negativo. No aparece en tarjetas. Pegar `−50,00` sigue guardando −5000.
  - `TextField` con `inputMode="decimal"` selecciona su contenido al enfocar.
- [x] **Step 2:** `pnpm test src/features/wealth src/features/month` → FAIL.
- [x] **Step 3:** Implementa y quita el texto «Si estás en descubierto, empieza con −.»
- [x] **Step 4:** `pnpm test` → PASS. Commit `fix: el saldo abre el teclado numérico`.

---

### Task 15: Script para mover las nóminas guardadas

**Files:**
- Create: `scripts/move-payroll-core.ts`, `scripts/move-payroll-core.test.ts`, `scripts/move-payroll.ts`
- Modify: `package.json` (`"move-payroll": "tsx --env-file=.env.local scripts/move-payroll.ts"`)

**Interfaces — Produces:** `movePayroll(db: Db, userId: string, opts: { apply: boolean; current: YearMonth }): Promise<{ item: string; moves: { from: YearMonth; to: YearMonth; amountCents: number }[]; problem: string | null }[]>`

- [x] **Step 1: Pruebas que fallan** (nómina de día 28 en `2026-11` y `2026-12`, ambas confirmadas; `current = '2027-01'`)
  - `apply: false` devuelve 12→01 y 11→12 y no cambia nada.
  - `apply: true`: la de diciembre queda en enero, `confirmed` y con su `confirmedAt`; la de noviembre, en diciembre; noviembre queda sin nómina. Funciona aunque diciembre esté cerrado y tanto si enero no existe como si ya tiene la nómina pendiente (la sustituye).
  - Enero ya confirmada → `problem: 'Enero 2027 ya tiene esta nómina confirmada.'` y nada cambia.
  - Falta un mes intermedio → `problem` y nada cambia.
  - Segunda ejecución con `apply` → `[]` (usa `userSettings.payrollMovedAt`). Es todo o nada por usuario: con algún `problem` no se mueve ni se marca nada.
  - Ingreso anual de día 28 con `anchorMonth: 12` → `1`; bimestral con `startMonth: '2026-12'` → `'2027-01'`. Mensuales y días ≤ 27: plantilla sin cambios.
- [x] **Step 2:** `pnpm test scripts` → FAIL.
- [x] **Step 3:** Implementa en una transacción por usuario, del mes más reciente al más antiguo. El CLI recorre los usuarios, solo muestra los cambios por defecto y aplica con `--apply`; imprime meses e importes, nunca emails.
- [x] **Step 4:** `pnpm test` → PASS. Commit `feat: script para pasar las nóminas al mes que abren`.

---

### Task 16: E2E, documentación y puesta en producción

**Files:**
- Create: `e2e/card.spec.ts`
- Modify: `e2e/{month,recurring}.spec.ts`, `e2e/global-setup.ts`, `CLAUDE.md`, `docs/superpowers/backlog/plan-5.md`, `docs/superpowers/specs/2026-10-30-finanzas-personales-design.md`

- [ ] **Step 1:** Adapta `month.spec.ts` a la hoja: tocar Alquiler, poner `850,00`, guardar, y sigue al recargar. En `global-setup.ts`, añade «Tarjeta BBVA» (día 5, pagada por principal) y una partida «Gym».
- [ ] **Step 2: E2E nuevas, a 390 px**
  - Deslizar Gym → «Eliminar» → «Solo este mes» → desaparece y sigue sin estar al recargar.
  - Crear un gasto puntual, eliminarlo y pulsar «Deshacer» → vuelve.
  - Comprar «Zapatillas» de 60,00 € en 3 cuotas con fecha de hoy. Según el texto de cobro que muestre el formulario, sale en «Tarjeta BBVA» o en «Próximo recibo», con «Cuota 1 de 3» y 20,00 €. Así la prueba vale cualquier día del mes.
  - En Ajustes, «Cuotas» muestra Zapatillas y «Recurrentes» no.
  - A 1280 px: tocar la fila abre la hoja y «Eliminar» se alcanza con el teclado.
- [ ] **Step 3:** De uno en uno: `pnpm tsc --noEmit`, `pnpm tsc -p src/sw/tsconfig.json --noEmit`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm e2e:db`, `pnpm e2e:build`, `pnpm e2e` → todo en verde.
- [ ] **Step 4:** `CLAUDE.md`: añade «El mes va del 28 al 27» y `pnpm move-payroll`. Backlog: anota los bloques siguientes (nómina y patrimonio, monedas, login, asistente). Spec original: enlaza a la nueva en 5.1, 5.3, 5.6 y 7.
- [ ] **Step 5:** Commit `test: E2E de gestos y tarjeta; docs al día`.
- [ ] **Step 6: Pasos que hace Jose** (pídeselos y espera; no fusiones sin su visto bueno):
  1. Crear en Neon una rama de copia de la base de producción.
  2. Dar el visto bueno para fusionar a `main`: el push aplica la migración a producción (`.github/workflows/migrate.yml`) y Vercel despliega. No hace falta `pnpm db:migrate` a mano.
  3. Nada más desplegar, `pnpm move-payroll`, revisar la lista y después `pnpm move-payroll --apply`. Solo vale hasta el 27/01/2027 y antes de confirmar la nómina de enero.
  4. En el móvil: enero abierto con la nómina correcta, deslizar una fila, apuntar una compra y ver el teclado numérico en el saldo.
