import { mkdirSync, writeFileSync } from 'node:fs';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import * as schema from '@/db/schema';
import type { Db } from '@/db/types';
import { completeOnboarding } from '@/features/onboarding/server/onboarding';
import { rollMonth } from '@/features/month/server/lifecycle';
import { currentYearMonth } from '@/lib/year-month';
import { assertLocalE2eDatabase } from './support/local-db';
import { startMailbox } from './support/mailbox';
import { addSession, seedSession, signSessionCookie, storageStateFor } from './support/session';

const BASE_URL = 'http://localhost:3100';

export default async function globalSetup() {
  assertLocalE2eDatabase(process.env.DATABASE_URL);

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: 'drizzle' });
    // Los códigos y los fallos no cuelgan de `user`: si quedan, sus límites cuentan para la siguiente pasada.
    await db.execute(sql`TRUNCATE TABLE "user", "auth_codes", "auth_failures" CASCADE`);

    const ana = await seedSession(db as unknown as Db, { email: 'ana@e2e.kuadrix.test', name: 'Ana' });
    const nuevo = await seedSession(db as unknown as Db, { email: 'nuevo@e2e.kuadrix.test', name: 'Nuevo' });
    const carla = await seedSession(db as unknown as Db, { email: 'carla@e2e.kuadrix.test', name: 'Carla' });

    const anaSalir = await addSession(db as unknown as Db, ana.userId);

    const ym = currentYearMonth();
    for (const { userId, rentCents } of [{ userId: ana.userId, rentCents: 80000 }, { userId: carla.userId, rentCents: 64000 }]) {
      await completeOnboarding(db as unknown as Db, userId, {
        accounts: [
          { name: 'BBVA principal', bank: 'BBVA', type: 'checking', balanceCents: 250000 },
          { name: 'Tarjeta BBVA', bank: 'BBVA', type: 'credit_card', balanceCents: 0 }, // se cobra el 5
        ],
        salary: { amountCents: 187000, accountIndex: 0, paydayDay: 27 },
        items: [
          { name: 'Alquiler', category: 'Piso', amountCents: rentCents, accountIndex: 0 },
          { name: 'Gym', category: 'Suscripciones', amountCents: 3000, accountIndex: 0 },
        ],
      }, ym);
      const accounts = await db.select().from(schema.bankAccounts).where(eq(schema.bankAccounts.userId, userId));
      await db.update(schema.bankAccounts)
        .set({ paymentAccountId: accounts.find((a) => a.type === 'checking')!.id })
        .where(eq(schema.bankAccounts.id, accounts.find((a) => a.type === 'credit_card')!.id));
      await rollMonth(db as unknown as Db, userId, ym);
    }

    const [nomina] = await db
      .select({ id: schema.entries.id })
      .from(schema.entries)
      .innerJoin(schema.months, eq(schema.months.id, schema.entries.monthId))
      .where(and(eq(schema.months.userId, ana.userId), eq(schema.months.yearMonth, ym), eq(schema.entries.name, 'Nómina')));

    mkdirSync('e2e/.auth', { recursive: true });
    const secret = process.env.BETTER_AUTH_SECRET!;
    writeFileSync('e2e/.auth/ana.json', JSON.stringify(storageStateFor(await signSessionCookie(ana.token, secret), BASE_URL)));
    writeFileSync('e2e/.auth/ana-salir.json', JSON.stringify(storageStateFor(await signSessionCookie(anaSalir, secret), BASE_URL)));
    writeFileSync('e2e/.auth/nuevo.json', JSON.stringify(storageStateFor(await signSessionCookie(nuevo.token, secret), BASE_URL)));
    writeFileSync('e2e/.auth/carla.json', JSON.stringify(storageStateFor(await signSessionCookie(carla.token, secret), BASE_URL)));
    writeFileSync('e2e/.auth/data.json', JSON.stringify({ ym, nominaEntryId: nomina.id }));
  } finally {
    await pool.end();
  }
  return startMailbox();
}
