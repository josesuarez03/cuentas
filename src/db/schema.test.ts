import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { createFixture } from '@/test/fixtures';
import * as s from './schema';

it('aplica la migración y guarda los datos base', async () => {
  const db = await createTestDb();
  const f = await createFixture(db);
  const items = await db.select().from(s.recurringItems).where(eq(s.recurringItems.userId, f.userId));
  expect(items).toHaveLength(4);
});

it('impide dos meses iguales para el mismo usuario', async () => {
  const db = await createTestDb();
  await createFixture(db);
  await db.insert(s.months).values({ userId: 'u1', yearMonth: '2026-10' });
  await expect(db.insert(s.months).values({ userId: 'u1', yearMonth: '2026-10' })).rejects.toThrow();
});

it('crea saldos, préstamos y preferencias y borra en cascada los saldos de una cuenta', async () => {
  const db = await createTestDb();
  const f = await createFixture(db);
  await db.insert(s.balanceSnapshots).values({ accountId: f.accounts.principal, balanceCents: 230000 });
  const [m] = await db.insert(s.months).values({ userId: f.userId, yearMonth: '2026-10' }).returning();
  await db.insert(s.loans).values({ userId: f.userId, person: 'Juan', amountCents: 20000, accountId: f.accounts.principal, lentMonthId: m.id });
  await db.insert(s.userSettings).values({ userId: f.userId });

  const [prefs] = await db.select().from(s.userSettings).where(eq(s.userSettings.userId, f.userId));
  expect(prefs).toMatchObject({ timezone: 'Europe/Madrid', holidayRegion: 'ES-MD', emailNotifications: true, pushNotifications: false });
  const [loan] = await db.select().from(s.loans);
  expect(loan.repaidMonthId).toBeNull();

  const [extra] = await db.insert(s.bankAccounts).values({ userId: f.userId, name: 'Vieja', bank: 'X', type: 'savings' }).returning();
  await db.insert(s.balanceSnapshots).values({ accountId: extra.id, balanceCents: 1 });
  await db.delete(s.bankAccounts).where(eq(s.bankAccounts.id, extra.id));
  expect((await db.select().from(s.balanceSnapshots)).map((x) => x.accountId)).toEqual([f.accounts.principal]);
});

it('suscripciones push, registro de avisos con ref_key único y meses reabiertos', async () => {
  const db = await createTestDb();
  const f = await createFixture(db);
  await db.insert(s.pushSubscriptions).values({ userId: f.userId, endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' });
  await expect(
    db.insert(s.pushSubscriptions).values({ userId: f.userId, endpoint: 'https://push.example/1', p256dh: 'p2', auth: 'a2' }),
  ).rejects.toThrow();

  await db.insert(s.notificationsLog).values({ userId: f.userId, kind: 'payday', refKey: 'payday:x:2026-12:1' });
  const dup = await db.insert(s.notificationsLog).values({ userId: f.userId, kind: 'payday', refKey: 'payday:x:2026-12:1' })
    .onConflictDoNothing().returning();
  expect(dup).toEqual([]);

  const [m] = await db.insert(s.months).values({ userId: f.userId, yearMonth: '2026-10' }).returning();
  expect(m.reopenedAt).toBeNull();

  await db.delete(s.user).where(eq(s.user.id, f.userId));
  expect(await db.select().from(s.pushSubscriptions)).toEqual([]);
  expect(await db.select().from(s.notificationsLog)).toEqual([]);
});

it('compras con tarjeta: cuotas únicas, una partida por cuota y borrado en cascada', async () => {
  const db = await createTestDb();
  const f = await createFixture(db);
  const [purchase] = await db.insert(s.cardPurchases).values({
    userId: f.userId, accountId: f.accounts.principal, categoryId: f.categories.tarjeta,
    name: 'Sofá', purchaseDate: '2026-12-20', installmentsTotal: 2,
  }).returning();
  expect(purchase).toMatchObject({ purchaseDate: '2026-12-20', debtIncluded: false, cancelledAt: null });

  const [first] = await db.insert(s.cardInstallments).values([
    { purchaseId: purchase.id, number: 1, chargeOn: '2027-01-05', amountCents: 5000 },
    { purchaseId: purchase.id, number: 2, chargeOn: '2027-02-05', amountCents: 5000 },
  ]).returning();
  expect(first).toMatchObject({ chargeOn: '2027-01-05', assumedPaid: false });
  await expect(
    db.insert(s.cardInstallments).values({ purchaseId: purchase.id, number: 2, chargeOn: '2027-03-05', amountCents: 1 }),
  ).rejects.toThrow();

  const [month] = await db.insert(s.months).values({ userId: f.userId, yearMonth: '2027-01' }).returning();
  const entry = {
    monthId: month.id, kind: 'expense' as const, name: 'Sofá', categoryId: f.categories.tarjeta,
    accountId: f.accounts.principal, amountCents: 5000, cardInstallmentId: first.id,
  };
  await db.insert(s.entries).values(entry);
  await expect(db.insert(s.entries).values(entry)).rejects.toThrow();

  await db.delete(s.cardPurchases).where(eq(s.cardPurchases.id, purchase.id));
  expect(await db.select().from(s.cardInstallments)).toEqual([]);
  const [kept] = await db.select().from(s.entries);
  expect(kept.cardInstallmentId).toBeNull();
});

/** Copia de ./drizzle con las migraciones anteriores a la 0004 (las que ya tiene producción), para sembrar datos «de antes». */
function migrationsBefore0004(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kuadrix-mig-'));
  cpSync('./drizzle', dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  writeFileSync(path, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 4) }));
  return dir;
}

it('la migración 0004 rellena tarjetas y préstamos solo cuando la pareja es inequívoca, y no toca el login', async () => {
  const db = drizzle(new PGlite(), { schema: s });
  const before = migrationsBefore0004();
  await migrate(db, { migrationsFolder: before });
  rmSync(before, { recursive: true });
  // Drizzle solo mira la fecha de la última aplicada: una 0004 con fecha anterior se saltaría sin avisar.
  const applied = async () => (await db.execute<{ created_at: string }>(
    sql`select created_at from drizzle.__drizzle_migrations order by id`,
  )).rows.map((r) => Number(r.created_at));
  const journal = JSON.parse(readFileSync('./drizzle/meta/_journal.json', 'utf8')) as { entries: { when: number }[] };
  const dates = journal.entries.map((e) => e.when);
  expect(await applied()).toEqual(dates.slice(0, 4));

  // SQL a mano: el esquema de Drizzle ya tiene columnas que aquí aún no existen.
  const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const [checkingBbva, cardBbva, cardIng, ing1, ing2, savingsN26, cardN26, category, lentMonth, repaidMonth] =
    Array.from({ length: 10 }, (_, i) => id(i + 1));
  await db.execute(sql`insert into "user" (id, name, email) values ('u1', 'Jose', 'u1@example.com'), ('u2', 'Ana', 'u2@example.com')`);
  await db.execute(sql`insert into bank_accounts (id, user_id, name, bank, type) values
    (${checkingBbva}, 'u1', 'Nómina', ' bbva ', 'checking'),
    (${cardBbva}, 'u1', 'Visa', 'BBVA', 'credit_card'),
    (${cardIng}, 'u1', 'Visa ING', 'ING', 'credit_card'),
    (${ing1}, 'u1', 'ING 1', 'ING', 'checking'),
    (${ing2}, 'u1', 'ING 2', 'ING', 'checking'),
    (${savingsN26}, 'u1', 'N26 ahorro', 'N26', 'savings'),
    (${cardN26}, 'u1', 'N26 tarjeta', 'N26', 'credit_card'),
    (${id(20)}, 'u2', 'N26 de Ana', 'N26', 'checking'),
    (${id(21)}, 'u1', 'Sin banco', '', 'checking'),
    (${id(22)}, 'u1', 'Tarjeta sin banco', ' ', 'credit_card')`);
  await db.execute(sql`insert into categories (id, user_id, name, kind) values (${category}, 'u1', 'Préstamos', 'expense')`);
  await db.execute(sql`insert into months (id, user_id, year_month) values
    (${lentMonth}, 'u1', '2026-10'), (${repaidMonth}, 'u1', '2026-11')`);

  const loan = async (n: number, person: string, repaid: string | null = null) => {
    await db.execute(sql`insert into loans (id, user_id, person, amount_cents, account_id, lent_month_id, repaid_month_id)
      values (${id(n)}, 'u1', ${person}, 20000, ${checkingBbva}, ${lentMonth}, ${repaid})`);
  };
  await loan(101, 'Juan', repaidMonth);
  await loan(102, 'Eva', repaidMonth);
  await loan(103, 'Eva', repaidMonth);
  await loan(104, 'Luis');

  const entry = async (n: number, month: string, kind: string, name: string) => {
    await db.execute(sql`insert into entries (id, month_id, kind, name, category_id, account_id, amount_cents)
      values (${id(n)}, ${month}, ${kind}, ${name}, ${category}, ${checkingBbva}, 20000)`);
  };
  await entry(201, lentMonth, 'loan_out', 'Préstamo a Juan');
  await entry(202, repaidMonth, 'loan_repayment', 'Juan te devuelve');
  await entry(203, lentMonth, 'loan_out', 'Préstamo a Eva');
  await entry(204, lentMonth, 'loan_out', 'Préstamo a Eva');
  await entry(205, repaidMonth, 'loan_repayment', 'Eva te devuelve');
  await entry(206, repaidMonth, 'loan_repayment', 'Eva te devuelve');
  // Un solo préstamo con dos partidas iguales: tampoco se sabe cuál es la suya.
  await entry(207, lentMonth, 'loan_out', 'Préstamo a Luis');
  await entry(208, lentMonth, 'loan_out', 'Préstamo a Luis');

  // Login con contraseña: ya en uso cuando llega la 0004.
  await db.execute(sql`insert into account (id, account_id, provider_id, user_id, password) values ('c1', 'u1', 'credential', 'u1', 'hash')`);
  await db.execute(sql`insert into session (id, expires_at, token, user_id) values ('s1', '2027-02-01', 'token', 'u1')`);
  await db.execute(sql`insert into auth_devices (user_id, device_hash) values ('u1', 'd1'), ('u2', 'd2')`);
  await db.execute(sql`insert into auth_codes (email, device_hash, ip_hash, known_device, code_hash, expires_at)
    values ('u1@example.com', 'd1', 'ip', true, 'codigo', '2027-01-01')`);
  await db.execute(sql`insert into auth_failures (email, device_hash, known_device) values ('u1@example.com', 'd1', true)`);
  const login = async () => ({
    users: await db.select().from(s.user).orderBy(s.user.id),
    accounts: await db.select().from(s.account),
    sessions: await db.select().from(s.session),
    devices: await db.select().from(s.authDevices).orderBy(s.authDevices.userId),
    codes: await db.select().from(s.authCodes),
    failures: await db.select().from(s.authFailures),
  });
  const loginBefore = await login();
  expect(Object.values(loginBefore).map((r) => r.length)).toEqual([2, 1, 1, 2, 1, 1]);

  await migrate(db, { migrationsFolder: './drizzle' });
  expect(await applied()).toEqual(dates);
  expect(await login()).toEqual(loginBefore);

  const accounts = await db.select().from(s.bankAccounts);
  const account = (accountId: string) => accounts.find((a) => a.id === accountId)!;
  expect(account(cardBbva)).toMatchObject({ chargeDay: 5, paymentAccountId: checkingBbva });
  expect(account(cardIng)).toMatchObject({ chargeDay: 5, paymentAccountId: null });
  expect(account(cardN26)).toMatchObject({ chargeDay: 5, paymentAccountId: null });
  // Banco en blanco es banco desconocido: no casa con otro en blanco.
  expect(account(id(22))).toMatchObject({ chargeDay: 5, paymentAccountId: null });
  expect(account(checkingBbva)).toMatchObject({ chargeDay: null, paymentAccountId: null });

  const rows = await db.select().from(s.entries).orderBy(s.entries.id);
  expect(rows.map((r) => r.loanId)).toEqual([id(101), id(101), null, null, null, null, null, null]);

  // Otra pasada no aplica nada ni repite el relleno.
  await db.update(s.bankAccounts).set({ chargeDay: 12 }).where(eq(s.bankAccounts.id, cardBbva));
  await migrate(db, { migrationsFolder: './drizzle' });
  expect(await applied()).toEqual(dates);
  const [card] = await db.select().from(s.bankAccounts).where(eq(s.bankAccounts.id, cardBbva));
  expect(card.chargeDay).toBe(12);
});
