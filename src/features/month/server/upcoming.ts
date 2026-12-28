import { and, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Db } from '@/db/types';
import { cardStatements } from '@/features/cards/server/statements';
import { upcomingFor, type Upcoming } from '@/features/month/domain/upcoming';
import { formatShortIso } from '@/lib/iso-date';
import type { YearMonth } from '@/lib/year-month';
import { lastAmounts } from './months';

export async function getUpcoming(db: Db, userId: string, ym: YearMonth): Promise<Upcoming> {
  const items = await db.select().from(s.recurringItems)
    .where(and(eq(s.recurringItems.userId, userId), eq(s.recurringItems.active, true)));
  const upcoming = upcomingFor(items, await lastAmounts(db, userId, ym), ym);
  const cards = (await cardStatements(db, userId, ym)).map((c) => ({
    id: c.accountId, name: c.name, note: `recibo del ${formatShortIso(c.chargeOn)}`, signedCents: -c.totalCents,
  }));
  return {
    ...upcoming,
    items: [...upcoming.items, ...cards],
    totalCents: cards.reduce((acc, c) => acc + c.signedCents, upcoming.totalCents),
  };
}
