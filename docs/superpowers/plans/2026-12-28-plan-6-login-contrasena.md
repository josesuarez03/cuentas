# Plan 6 — Entrar con email y contraseña

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crear cuenta y entrar en Kuadrix con email y contraseña sin salir de la app, con la misma cuenta que Google y una sesión que se renueva con el uso.

**Architecture:** Los códigos, los límites y los dispositivos conocidos son código propio en `src/features/auth/server/`, con tres tablas nuevas. Better Auth guarda la contraseña y crea la sesión, pero sus rutas HTTP de contraseña quedan cerradas: solo se llega a ellas por nuestras acciones de servidor.

**Tech Stack:** Next.js 15 (Server Actions), Better Auth 1.7.14, Drizzle + Neon (PGlite en pruebas), Resend, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-login-contrasena-design.md` (léela entera antes de empezar)

## Global Constraints

- Solo entran los emails de `ALLOWED_EMAILS` (`isAllowedEmail`); el email se normaliza con `trim().toLowerCase()`.
- Nada se crea ni cambia hasta que el código es correcto.
- Código: 6 cifras, 10 minutos, un uso, 3 intentos, ligado al dispositivo. Contraseña: de 10 a 128 caracteres.
- Envíos: reenvío a los 60 s; 5 por hora y dispositivo; 10 por hora e IP; 10 al día por email entre dispositivos no conocidos. Fallos: 5 en 15 min bloquean 15 min.
- Sesión: 60 días sin uso, renovada como mucho una vez al día. Sin tope fijo.
- Códigos, contraseñas, IP y email completo nunca aparecen en los registros del servidor. Códigos, IP e identificador de dispositivo se guardan solo como HMAC-SHA256 con `BETTER_AUTH_SECRET`.
- Textos exactos de la sección 4.4 de la spec. UI en español, 390 px, objetivos ≥ 44 px, foco visible, contraste ≥ 4.5:1, colores solo de `src/app/globals.css`.
- Sin dependencias nuevas.
- Rama `login-contrasena`, en su propio worktree. No fusiones en `main` ni publiques sin el visto bueno de Jose.
- El plan 5 se ejecuta a la vez: `e2e` y `build` se hacen por turnos (comparten el puerto 3100 y la base de pruebas). Nunca ejecutes `db:migrate` ni `seed`: `.env.local` puede ser producción.

## Review Focus

1. **Doble toque en «Confirmar»** o dos pestañas: el código se usa una sola vez y no se crean dos cuentas ni dos contraseñas (Task 2).
2. **Email escrito con mayúsculas o espacios** (`" Ana@… "`): es la misma cuenta en todos los pasos (Tasks 1 y 2).
3. **Código pegado con espacios** (`481 902`): se acepta (Task 4).
4. **Email retirado de la lista entre pedir el código y confirmarlo:** no entra ni cambia nada (Task 2).
5. **Alguien llama directamente a las rutas de contraseña de Better Auth:** responden 404 y no esquivan los límites (Task 2).

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `src/db/schema.ts`, `drizzle/0003_*.sql` | `authCodes`, `authFailures`, `authDevices` |
| `src/features/auth/domain/{code-rules,credentials}.ts` | Límites y validación (puro) |
| `src/features/auth/server/{hash,codes,failures,devices}.ts` | Códigos, fallos y dispositivos |
| `src/features/auth/server/password.ts` | Entrar y completar con código |
| `src/features/auth/server/actions.ts` | Acciones de servidor |
| `src/features/auth/components/*` | Pantallas de entrada |
| `src/features/auth/components/session-refresher.tsx` | Renovar la sesión |
| `src/features/settings/components/access-section.tsx` | Ajustes › Acceso |

---

### Task 1: Códigos, límites y dispositivos

**Files:**
- Modify: `src/db/schema.ts`, `CLAUDE.md`, `src/features/cron/server/run-daily.ts`; Create: `drizzle/0003_*.sql` (con `pnpm db:generate`)
- Create: `src/features/auth/domain/code-rules.ts`, `src/features/auth/server/{hash,codes,failures,devices}.ts` y sus pruebas

**Interfaces — Produces:**
```ts
// tablas
authCodes: id, email, deviceHash, ipHash, knownDevice (boolean), codeHash, attempts (0), expiresAt, usedAt | null, createdAt
authFailures: id, email, deviceHash, knownDevice, createdAt
authDevices: userId (FK cascade), deviceHash, createdAt; único (userId, deviceHash)
// domain/code-rules.ts
export interface CodeCounts { lastSentAt: Date | null; deviceLastHour: number; ipLastHour: number; unknownLastDay: number }
canSendCode(c: CodeCounts, knownDevice: boolean, now: Date): { ok: true } | { ok: false; retryAt: Date }
normalizeEmail(email: string): string
// server
export interface Client { deviceId: string; ip: string }
keyed(kind: 'device' | 'ip' | 'code', value: string): string
isKnownDevice(db, email, deviceId): Promise<boolean>; rememberDevice(db, userId, deviceId): Promise<void>
issueCode(db, email, client: Client, now?): Promise<{ ok: true; code: string; codeId: string } | { ok: false; retryAt: Date }>
discardCode(db, codeId): Promise<void> // si el correo falla: no gasta cupo
checkCode(db, email, code, deviceId, now?): Promise<{ status: 'ok' } | { status: 'wrong'; left: number } | { status: 'dead' }>
isLocked(db, email, client, now?): Promise<boolean>; recordFailure(db, email, client, now?); clearFailures(db, email, deviceId)
pruneAuthRows(db, now): Promise<void> // borra códigos y fallos de más de 2 días
```
`checkCode` con `ok` marca `usedAt`.

- [ ] **Step 0:** En `CLAUDE.md` añade esta spec y este plan como en curso y sustituye «No empieces un plan 5…» por «No añadas funciones fuera de los planes en curso». Commit `docs: plan 6 en curso`.
- [ ] **Step 1: Pruebas que fallan (códigos)**
  - `issueCode` devuelve 6 cifras (`/^\d{6}$/`, con ceros a la izquierda) y la fila no contiene ni el código, ni la IP, ni el dispositivo en claro.
  - `checkCode`: correcto → `ok`; otra vez → `dead`. Dos llamadas correctas en paralelo → una `ok` y una `dead`.
  - Incorrecto → `wrong` con `left: 2`, luego `1`; el tercero → `dead`, y después el correcto también → `dead`.
  - A los 10 min y 1 s → `dead`. Un código nuevo del mismo dispositivo anula el anterior.
  - Desde el dispositivo B: pedir otro código o fallar 3 veces no afecta al código de A; el código de A no vale en B.
  - `' Ana@E2E.test '` y `'ana@e2e.test'` son el mismo email.
- [ ] **Step 2: Pruebas que fallan (límites)**
  - Segundo envío a los 59 s → `retryAt` a los 60 s; a los 60 s → permitido. Sexto en una hora desde un dispositivo → no. Undécimo en una hora desde una IP → no.
  - Undécimo del día por email desde dispositivos no conocidos → no; un dispositivo conocido sí puede.
  - 5 fallos en 15 min desde dispositivos no conocidos → `isLocked` en ellos y no en el conocido; a los 15 min del quinto → desbloqueado. El conocido se bloquea con 5 fallos suyos.
  - `discardCode` libera el cupo. `pruneAuthRows` borra lo de hace más de 2 días y conserva lo demás; `runDaily` lo llama una vez.
- [ ] **Step 3:** `pnpm vitest run src/features/auth src/features/cron` → FAIL.
- [ ] **Step 4:** Implementa. Código con `crypto.randomInt`; comparación con `timingSafeEqual`. Intentos y uso se reclaman con `UPDATE … WHERE … RETURNING`, no leyendo y escribiendo después.
- [ ] **Step 5:** `pnpm test` → PASS. Commit `feat: códigos de acceso con límites por dispositivo`.

---

### Task 2: Entrar y completar con código (servidor)

**Files:**
- Create: `src/features/auth/domain/credentials.ts`, `src/features/auth/server/{password,actions,client-context}.ts`, `src/features/auth/domain/code-email.ts`, y pruebas
- Modify: `src/features/auth/auth.ts`

**Interfaces — Produces:**
```ts
export type AuthFailure = { ok: false; error: string; retryAt?: string; reason?: 'no_account' };
requestCodeAction(input: { mode: 'signup' | 'reset'; email: string }): Promise<{ ok: true; expiresAt: string } | AuthFailure>
completeCodeAction(input: { mode: 'signup' | 'reset'; email: string; name?: string; code: string; password: string }): Promise<{ ok: true } | AuthFailure>
loginAction(input: { email: string; password: string }): Promise<{ ok: true } | AuthFailure>
codeEmail(code: string): EmailMessage
setPasswordFor(db, input: { email: string; name?: string; password: string }): Promise<{ userId: string }>
```
`client-context.ts`: `getClient(): Promise<Client>`; lee la IP de la cabecera de Vercel y la cookie `kuadrix_device` (32 bytes aleatorios, `httpOnly`, `sameSite: 'lax'`, `secure` en producción, 400 días), y la crea si falta.

- [ ] **Step 1: Pruebas que fallan** (PGlite, envío de correo simulado)
  - Registro nuevo: antes del código no hay usuario; después, uno con `name: 'Ana Pérez'`, `emailVerified: true` y una fila `account` con `providerId: 'credential'` cuya contraseña no está en claro.
  - Email con cuenta de Google: mismo `userId`, sus cuentas bancarias siguen ahí, dos filas `account` y el nombre actualizado. En `reset` el nombre no cambia.
  - Contraseña ya existente: se sustituye, no se duplica, y las sesiones anteriores se borran.
  - Dos `completeCodeAction` iguales en paralelo: un usuario y una credencial.
  - Email fuera de la lista: «Este email no tiene acceso.» en las tres acciones, sin correo ni filas. Retirado de la lista entre pedir y confirmar: igual, sin cambios.
  - `reset` sin cuenta → `reason: 'no_account'` y «Todavía no hay ninguna cuenta con este email.», sin correo.
  - Correo que falla → «No hemos podido enviar el código. Inténtalo de nuevo.» y no gasta cupo.
  - `loginAction`: contraseña mala, email sin cuenta y cuenta solo de Google dan el mismo «El email o la contraseña no son correctos.»; tras 5 fallos, «Demasiados intentos. Prueba en 15 minutos o cambia la contraseña.» incluso con la contraseña correcta. Un acierto recuerda el dispositivo y borra sus fallos.
  - Contraseña de 9 o de 129 caracteres → «La contraseña debe tener entre 10 y 128 caracteres.», sin gastar intentos del código.
  - `codeEmail('481902')`: asunto `Tu código de Kuadrix: 481902`; el texto incluye el código, «10 minutos» y «Si no lo has pedido, ignora este correo.».
  - `POST` a `/api/auth/sign-in/email`, `/sign-up/email`, `/request-password-reset`, `/reset-password`, `/change-password` y `/verify-password` → 404.
- [ ] **Step 2:** `pnpm vitest run src/features/auth` → FAIL.
- [ ] **Step 3: Implementa.**
  - `auth.ts`: `emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10, maxPasswordLength: 128 }` y `disabledPaths` con esas rutas (solo cierran el acceso HTTP; `auth.api` sigue disponible).
  - `setPasswordFor` usa `(await auth.$context).password.hash` y escribe con Drizzle en una transacción: usuario nuevo o existente, credencial y borrado de sesiones.
  - La sesión y su cookie las crea `auth.api.signInEmail` con las cabeceras de la petición. Los errores inesperados se registran sin datos personales.
- [ ] **Step 4:** `pnpm test` y `pnpm tsc --noEmit` → PASS. Commit `feat: crear contraseña con código y entrar con ella`.

---

### Task 3: Sesión de 2 meses que se renueva

**Files:**
- Modify: `src/features/auth/{auth,session}.ts`, `src/features/auth/server/actions.ts`, `src/app/(app)/layout.tsx`
- Create: `src/features/auth/components/session-refresher.tsx` y su prueba; amplía las pruebas de sesión

**Interfaces — Produces:** `refreshSessionAction(): Promise<void>`; `<SessionRefresher />`, que no pinta nada.

- [ ] **Step 1: Pruebas que fallan**
  - Una sesión con menos de un día desde su última renovación no cambia; con más, `expiresAt` pasa a dentro de 60 días y la respuesta trae la cookie con `Max-Age=5184000`.
  - Leer la sesión desde una pantalla (`getSessionState`) no modifica la fila.
  - Una sesión creada con 7 días pasa a 60 al renovarse.
  - `SessionRefresher` llama a la acción al montar y al volver a ser visible, como mucho una vez cada 12 h (guardado en `localStorage`), nunca sin conexión, y un fallo no muestra nada.
- [ ] **Step 2:** `pnpm vitest run src/features/auth` → FAIL.
- [ ] **Step 3:** Implementa: `session: { expiresIn: 60 * 86400, updateAge: 86400 }`. `getSessionState` pide la sesión con `query: { disableRefresh: true }`, porque una pantalla renovaría la fila sin poder escribir la cookie. `refreshSessionAction` la pide sin ese parámetro y, si hay sesión, llama a `rememberDevice` (así también es conocido un dispositivo que entró con Google).
- [ ] **Step 4:** `pnpm test` → PASS. Commit `feat: la sesión dura dos meses y se renueva al usar la app`.

---

### Task 4: Pantallas de entrada

**Files:**
- Create: `src/features/auth/components/{auth-screen,login-form,email-step,code-step,password-field}.tsx`, `src/features/auth/client/{pending-code,platform}.ts`, y pruebas
- Modify: `src/app/login/page.tsx`, `src/features/auth/components/login-button.tsx`, `src/features/notifications/client/install-hint.ts`

**Interfaces — Produces:**
```ts
type PendingCode = { mode: 'signup' | 'reset'; email: string; name?: string; expiresAt: string };
savePendingCode(p); readPendingCode(now?): PendingCode | null; clearPendingCode() // localStorage «kuadrix.codigo»
isInstalledIos(env): boolean // comparte la detección de iOS con pushHint
<CodeStep pending={PendingCode} onDone={() => void} onChangeEmail={() => void} />
maskEmail(email): string // 'jose@gmail.com' → 'jo…@gmail.com'
```

- [ ] **Step 1: Pruebas que fallan**
  - Primera pantalla: email, contraseña, «Entrar», «He olvidado mi contraseña», «Entrar con Google», «Crear cuenta». En iPhone o iPad con la app instalada no está el botón de Google ni el separador; en Safari de iPhone sí.
  - Al entrar navega a `next` (validado con `safeNext`). El error se anuncia (`role="alert"`) y conserva el email.
  - Crear cuenta: exige nombre, apellido y email; envía `name: 'Ana Pérez'` y pasa a «Revisa tu correo» con el email enmascarado.
  - Paso del código: `481 902` pegado se envía como `481902`; el campo tiene `inputMode="numeric"` y `autoComplete="one-time-code"`; la contraseña, `new-password`, y en Entrar, `current-password` con el email como `username`. «Ver» muestra la contraseña y cambia a «Ocultar».
  - Volver a montar la pantalla con un código pendiente abre ese paso con el email y el nombre; caducado, abre Entrar. Lo guardado nunca contiene la contraseña ni el código.
  - «Reenviar código» queda desactivado con la cuenta atrás de 60 s. «Cambiar email» vuelve atrás y borra lo pendiente.
  - `no_account` muestra el mensaje y «Crear cuenta» con el email puesto.
  - Doble toque en «Confirmar» envía una vez. Sin conexión, botones desactivados y aviso «Sin conexión».
- [ ] **Step 2:** `pnpm vitest run src/features/auth` → FAIL.
- [ ] **Step 3:** Implementa con los componentes existentes (`Button`, `Input`, `Label`) y conserva la cabecera de la página. Cada cambio de paso lleva el foco a su título. El error de Google de `?error=acceso` se sigue mostrando.
- [ ] **Step 4:** `pnpm test` → PASS. Commit `feat: pantallas para crear cuenta y entrar con contraseña`.

---

### Task 5: Ajustes › Acceso

**Files:**
- Create: `src/features/settings/components/access-section.tsx` y su prueba
- Modify: `src/features/settings/{domain/types,server/settings,components/settings-screen}.ts(x)`, `src/app/api/settings/route.ts`

**Interfaces — Produces:** `SettingsView` añade `access: { email: string; hasPassword: boolean; hasGoogle: boolean }`.

- [ ] **Step 1: Pruebas que fallan**
  - Muestra el email y «Contraseña: puesta» / «sin poner» y «Google: conectado» / «sin conectar».
  - Sin contraseña, el botón dice «Poner contraseña»; con ella, «Cambiar contraseña». Al pulsarlo pide el código en modo `reset` para el email de la sesión y abre `CodeStep` en un diálogo, sin «Cambiar email».
  - Al terminar: aviso «Contraseña guardada. Se han cerrado tus otras sesiones.», la sesión actual sigue abierta y los datos se refrescan.
  - `getSettings` calcula `access` solo con las filas del usuario.
- [ ] **Step 2:** `pnpm vitest run src/features/settings` → FAIL.
- [ ] **Step 3:** Implementa; la sección va justo antes de «Sesión».
- [ ] **Step 4:** `pnpm test` → PASS. Commit `feat: poner o cambiar la contraseña desde Ajustes`.

---

### Task 6: E2E, documentación y publicación

**Files:**
- Create: `e2e/password.spec.ts`, `e2e/support/mailbox.ts`
- Modify: `e2e/{auth.spec,global-setup}.ts`, `e2e/e2e.env`, `playwright.config.ts`, `docs/superpowers/specs/2026-10-30-finanzas-personales-design.md`

- [ ] **Step 1:** Buzón de pruebas: servidor HTTP local en el puerto 3101 que imita `POST /emails` de Resend y guarda lo recibido. `e2e.env` apunta a él con `RESEND_BASE_URL`, que el SDK ya admite, y lleva una clave y un `EMAIL_FROM` ficticios. El código de la app no cambia para las pruebas. Añade a `ALLOWED_EMAILS` `bea@e2e.kuadrix.test`.
- [ ] **Step 2: E2E a 390 px**
  - Bea crea cuenta con código, llega a la app, cierra sesión y entra con contraseña desde `/login?next=%2Fajustes` → `/ajustes`.
  - En el paso del código, recargar la página conserva el paso y se puede terminar.
  - Bea olvida la contraseña, pone otra y entra; la vieja ya no vale.
  - Ana, con sesión y sin contraseña, la pone desde Ajustes y sus partidas siguen ahí.
- [ ] **Step 3:** De uno en uno: `pnpm tsc --noEmit`, `pnpm tsc -p src/sw/tsconfig.json --noEmit`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm e2e:db`, `pnpm e2e:build`, `pnpm e2e` → todo en verde.
- [ ] **Step 4:** La spec original enlaza a la nueva en su sección 2. Commit `test: E2E del login con contraseña; docs al día`.
- [ ] **Step 5: Pasos que hace Jose** (pídeselos y espera; no fusiones sin su visto bueno):
  1. Comprobar en Resend que el dominio de `EMAIL_FROM` está verificado; si no, el correo solo llega al dueño de la cuenta.
  2. Copia de la base en Neon, migración en producción (`pnpm db:migrate`) y fusión a `main`.
  3. En Ajustes › Acceso, poner su contraseña. Después, en el iPhone con la app instalada: cerrar sesión, entrar con ella, cerrar la app, abrirla y seguir dentro.
  4. Su pareja repite el paso 3, o crea su cuenta si aún no la tiene.
