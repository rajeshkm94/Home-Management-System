import { and, eq, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '../../core/db/client.js';
import type { EventBus } from '../../core/events.js';
import { nextOccurrence, parseRule } from '../../core/recurrence.js';
import { expensesExpenses, expensesRecurring } from './schema.js';

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const day = (d: Date) => d.toISOString().slice(0, 10);

/** First occurrence on/after startDate (null if the rule yields none). Throws on an invalid rule. */
export function firstOccurrence(rrule: string, startDate: string, endDate: string | null): string | null {
  const first = parseRule(rrule, utc(startDate)).after(utc(startDate), true);
  if (!first) return null;
  const d = day(first);
  return endDate && d > endDate ? null : d;
}
function following(rrule: string, startDate: string, after: string, endDate: string | null): string | null {
  const n = nextOccurrence(rrule, utc(startDate), utc(after));
  if (!n) return null;
  const d = day(n);
  return endDate && d > endDate ? null : d;
}

/** Create the expenses for every due occurrence up to `today` (YYYY-MM-DD). Idempotent (unique recurring_id + date). Returns count created. */
export async function generateDue(db: Db, bus: EventBus, today: string): Promise<number> {
  const due = await db.select().from(expensesRecurring)
    .where(and(eq(expensesRecurring.active, true), isNotNull(expensesRecurring.nextDate), lte(expensesRecurring.nextDate, today)));
  let created = 0;
  for (const r of due) {
    let cur = r.nextDate;
    for (let guard = 0; cur && cur <= today && guard < 400; guard++) {
      const [row] = await db.insert(expensesExpenses).values({
        amountPaise: r.amountPaise, spentOn: cur, description: r.description, categoryId: r.categoryId, payerId: r.payerId,
        paymentMethod: r.paymentMethod, merchant: r.merchant, isPrivate: r.isPrivate, recurringId: r.id, createdBy: r.createdBy,
      }).onConflictDoNothing().returning();
      if (row) {
        created++;
        bus.publish('expense.created', { expenseId: row.id, amountPaise: row.amountPaise, categoryId: row.categoryId, payerId: row.payerId, spentOn: row.spentOn, source: 'recurring' });
      }
      cur = following(r.rrule, r.startDate, cur, r.endDate);
    }
    await db.update(expensesRecurring).set({ nextDate: cur }).where(eq(expensesRecurring.id, r.id));
  }
  return created;
}
