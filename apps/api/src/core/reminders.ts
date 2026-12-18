import { and, eq, lte, sql } from 'drizzle-orm';
import type { Db } from './db/client.js';
import { notifications, reminders, users } from './db/schema.js';
import type { EventBus } from './events.js';
import type { NotifierRegistry } from './notifiers.js';
import { nextOccurrence, validateRule } from './recurrence.js';

export type Reminder = typeof reminders.$inferSelect;

export interface NewReminder {
  ownerUserId: number;
  title: string;
  notes?: string | null;
  dueAt: Date;
  rrule?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  channels?: string[];
}

/** Service API for modules: create a reminder (e.g. "warranty expires" -> reminder 30 days before). */
export async function createReminder(db: Db, r: NewReminder): Promise<Reminder> {
  if (r.rrule) validateRule(r.rrule, r.dueAt);
  const [row] = await db.insert(reminders).values({
    ownerUserId: r.ownerUserId, title: r.title, notes: r.notes ?? null, startAt: r.dueAt, dueAt: r.dueAt,
    rrule: r.rrule ?? null, entityType: r.entityType ?? null, entityId: r.entityId ?? null, channels: r.channels ?? ['in_app'],
  }).returning();
  return row!;
}

/** Done: one-time -> done. Recurring -> advance to the next occurrence (done only when the series ends). */
export async function markDone(db: Db, r: Reminder, now = new Date()): Promise<Reminder> {
  const next = r.rrule ? nextOccurrence(r.rrule, r.startAt, maxDate(now, r.dueAt)) : null;
  const patch = next
    ? { dueAt: next, snoozedUntil: null, status: 'pending' as const }
    : { status: 'done' as const, doneAt: now, snoozedUntil: null };
  const [row] = await db.update(reminders).set(patch).where(eq(reminders.id, r.id)).returning();
  return row!;
}

export async function snooze(db: Db, r: Reminder, until: Date): Promise<Reminder> {
  const [row] = await db.update(reminders).set({ snoozedUntil: until, status: 'pending' }).where(eq(reminders.id, r.id)).returning();
  return row!;
}

const maxDate = (a: Date, b: Date) => (a > b ? a : b);

export interface FireDeps { db: Db; bus: EventBus; notifiers: NotifierRegistry; now?: Date }

/** Fire every pending reminder that is due. Called every minute by the scheduler; safe to call manually. */
export async function fireDueReminders({ db, bus, notifiers, now = new Date() }: FireDeps): Promise<number> {
  const due = await db.select().from(reminders)
    .where(and(eq(reminders.status, 'pending'), lte(sql`coalesce(${reminders.snoozedUntil}, ${reminders.dueAt})`, now)))
    .limit(200);
  let fired = 0;
  for (const r of due) {
    const [user] = await db.select().from(users).where(eq(users.id, r.ownerUserId));
    const channels = r.channels.filter((c) => c !== 'in_app');
    const delivery = user && channels.length
      ? await notifiers.dispatch(
          { userId: user.id, email: user.notificationPrefs.email ?? user.email, ntfyTopic: user.notificationPrefs.ntfyTopic },
          { title: r.title, body: r.notes ?? undefined, priority: 'high' }, channels)
      : {};
    await db.insert(notifications).values({
      userId: r.ownerUserId, kind: 'reminder', title: r.title, body: r.notes, entityType: r.entityType, entityId: r.entityId, delivery,
    });
    // Recurring: jump to the next occurrence after now (no flood after downtime). One-time: stay "fired" until done/snoozed.
    const next = r.rrule ? nextOccurrence(r.rrule, r.startAt, maxDate(now, r.dueAt)) : null;
    await db.update(reminders).set({
      lastFiredAt: now, fireCount: r.fireCount + 1, snoozedUntil: null,
      ...(next ? { dueAt: next, status: 'pending' as const } : { status: 'fired' as const }),
    }).where(eq(reminders.id, r.id));
    bus.publish('reminder.due', { reminderId: r.id, ownerUserId: r.ownerUserId, title: r.title, entityType: r.entityType, entityId: r.entityId });
    fired++;
  }
  return fired;
}
