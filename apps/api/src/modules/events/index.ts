import { and, asc, eq, ilike, isNotNull, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS, type User } from '../../core/auth.js';
import type { Db } from '../../core/db/client.js';
import { people, reminders, users } from '../../core/db/schema.js';
import { errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { createReminder } from '../../core/reminders.js';
import { addDays, buildIcs, expand, inYear, reminderTime, sortOccurrences, today, type Occurrence, type Source } from './dates.js';
import { FESTIVALS } from './festivals.js';
import { eventsBirthdayReminders, eventsItems, type EventKind } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap {
    'event.created': { eventId: number; title: string; kind: string; date: string };
    'event.due': { eventId: number | null; personId: number | null; title: string; kind: string; date: string };
  }
}

const KINDS = ['birthday', 'anniversary', 'appointment', 'festival', 'holiday', 'other'] as const;
const dateStr = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

const itemBody = z.object({
  title: z.string().min(1).max(160),
  kind: z.enum(KINDS).default('other'),
  date: dateStr,
  endDate: dateStr.nullish(),
  startTime: time.nullish(),
  location: z.string().max(200).nullish(),
  notes: z.string().max(5000).nullish(),
  yearly: z.boolean().default(false),
  personId: z.number().int().nullish(),
  remindDaysBefore: z.number().int().min(0).max(365).nullish(),
  isPrivate: z.boolean().default(false),
});
const itemOut = itemBody.extend({
  id: z.number(), reminderId: z.number().nullable(), source: z.string(), sourceKey: z.string().nullable(),
  createdBy: z.number().nullable(), createdAt: z.string(), updatedAt: z.string(),
});
const occurrenceOut = z.object({
  key: z.string(), eventId: z.number().nullable(), personId: z.number().nullable(), kind: z.enum(KINDS), title: z.string(),
  date: z.string(), endDate: z.string().nullable(), startTime: z.string().nullable(), allDay: z.boolean(), yearly: z.boolean(),
  years: z.number().nullable(), location: z.string().nullable(), source: z.enum(['manual', 'seed', 'person']),
});
const widgetOut = z.object({
  key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
  items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
});

type Item = typeof eventsItems.$inferSelect;
type Person = typeof people.$inferSelect;

const visibleItem = (u: User) => or(
  eq(eventsItems.isPrivate, false), eq(eventsItems.createdBy, u.id),
  u.personId != null ? eq(eventsItems.personId, u.personId) : undefined,
) as SQL;
const canSeeItem = (a: Item, u: User) => !a.isPrivate || a.createdBy === u.id || (u.personId != null && a.personId === u.personId);
const canSeePerson = (p: Person, u: User) => !p.isPrivate || u.role === 'admin' || p.id === u.personId;

const itemSource = (a: Item): Source => ({
  id: a.id, personId: a.personId, kind: a.kind, title: a.title, date: a.date, endDate: a.endDate, startTime: a.startTime,
  location: a.location, yearly: a.yearly, source: a.source === 'seed' ? 'seed' : 'manual',
});
const birthdaySource = (p: Person): Source => ({
  id: null, personId: p.id, kind: 'birthday', title: `${p.nickname ?? p.fullName}'s birthday`, date: p.birthday!, endDate: null,
  startTime: null, location: null, yearly: true, source: 'person',
});

/** Next date >= `from` on which a yearly month/day falls. */
function nextYearly(date: string, from: string): string {
  const y = Number(from.slice(0, 4));
  const d = inYear(date, y);
  return d >= from ? d : inYear(date, y + 1);
}

/** Replace the reminder of one item (or drop it). Returns the new reminder id. */
async function syncItemReminder(db: Db, a: Item): Promise<number | null> {
  if (a.reminderId) await db.delete(reminders).where(and(eq(reminders.id, a.reminderId), eq(reminders.entityType, 'event')));
  if (a.remindDaysBefore == null || !a.createdBy) return null;
  const occ = a.yearly ? nextYearly(a.date, today()) : a.date;
  if (occ < today()) return null;
  const target = reminderTime(occ, a.remindDaysBefore);
  const dueAt = target.getTime() > Date.now() ? target : new Date(Date.now() + 60_000);
  const r = await createReminder(db, {
    ownerUserId: a.createdBy, dueAt, rrule: a.yearly ? 'FREQ=YEARLY' : null, entityType: 'event', entityId: String(a.id),
    channels: ['in_app', 'ntfy', 'email'],
    title: a.remindDaysBefore === 0 ? `Today: ${a.title}` : `${a.title} on ${occ}`,
  });
  return r.id;
}

/** Give every active user (who may see the person) one yearly birthday reminder; remove them when the birthday is cleared. */
async function syncBirthdayReminders(db: Db, personId: number) {
  const [p] = await db.select().from(people).where(eq(people.id, personId));
  const existing = await db.select().from(eventsBirthdayReminders).where(eq(eventsBirthdayReminders.personId, personId));
  const drop = async (rows: typeof existing) => {
    for (const r of rows) {
      await db.delete(reminders).where(and(eq(reminders.id, r.reminderId), eq(reminders.entityType, 'event_birthday')));
      await db.delete(eventsBirthdayReminders).where(eq(eventsBirthdayReminders.id, r.id));
    }
  };
  if (!p?.birthday) { await drop(existing); return; }
  const active = await db.select().from(users).where(eq(users.isActive, true));
  const wanted = active.filter((u) => canSeePerson(p, u as User));
  // drop reminders for users who no longer qualify or whose stored birthday is stale
  await drop(existing.filter((r) => r.birthday !== p.birthday || !wanted.some((u) => u.id === r.userId)));
  const keep = new Set(existing.filter((r) => r.birthday === p.birthday).map((r) => r.userId));
  for (const u of wanted) {
    if (keep.has(u.id)) continue;
    const occ = nextYearly(p.birthday, today());
    const target = reminderTime(occ, 0);
    const dueAt = target.getTime() > Date.now() ? target : new Date(Date.now() + 60_000);
    const r = await createReminder(db, {
      ownerUserId: u.id, dueAt, rrule: 'FREQ=YEARLY', entityType: 'event_birthday', entityId: String(p.id),
      channels: ['in_app', 'ntfy', 'email'], title: `Birthday today: ${p.fullName}`,
    });
    await db.insert(eventsBirthdayReminders).values({ personId: p.id, userId: u.id, reminderId: r.id, birthday: p.birthday });
  }
}

async function seedFestivals(db: Db): Promise<number> {
  const rows = await db.insert(eventsItems)
    .values(FESTIVALS.map((f) => ({ title: f.title, kind: f.kind as EventKind, date: f.date, yearly: f.yearly, source: 'seed', sourceKey: f.key })))
    .onConflictDoNothing().returning({ id: eventsItems.id });
  return rows.length;
}

export async function register({ app, db, bus, boss }: ModuleContext) {
  const getItem = async (id: number, user: User) => {
    const [a] = await db.select().from(eventsItems).where(eq(eventsItems.id, id));
    if (!a || !canSeeItem(a, user)) throw notFound('Event not found');
    return a;
  };

  /** Occurrences (items + birthdays from core people) visible to the user within [from, to]. */
  async function occurrences(user: User, from: string, to: string): Promise<Occurrence[]> {
    const items = await db.select().from(eventsItems).where(visibleItem(user));
    const folks = await db.select().from(people).where(isNotNull(people.birthday));
    return [
      ...items.flatMap((a) => expand(itemSource(a), from, to)),
      ...folks.filter((p) => canSeePerson(p, user)).flatMap((p) => expand(birthdaySource(p), from, to)),
    ].sort(sortOccurrences);
  }

  const range = z.object({ from: dateStr.optional(), to: dateStr.optional() });

  app.get('/occurrences', {
    schema: { tags: ['events'], summary: 'Calendar occurrences (events + birthdays) in a date range', querystring: range, response: { 200: z.array(occurrenceOut) } },
  }, async (req) => {
    const from = req.query.from ?? today();
    const to = req.query.to ?? addDays(from, 60);
    if (to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 800) return [];
    return occurrences(req.auth.user, from, to);
  });

  app.get('/items', {
    schema: { tags: ['events'], querystring: z.object({ kind: z.enum(KINDS).optional(), q: z.string().optional() }), response: { 200: z.array(itemOut) } },
  }, async (req) => {
    const rows = await db.select().from(eventsItems)
      .where(and(visibleItem(req.auth.user), req.query.kind ? eq(eventsItems.kind, req.query.kind) : undefined,
        req.query.q ? ilike(eventsItems.title, `%${req.query.q}%`) : undefined))
      .orderBy(asc(eventsItems.date)).limit(1000);
    return rows.map(jsonify);
  });

  app.get('/items/:id', { schema: { tags: ['events'], params: idParam, response: { 200: itemOut, 404: errorSchema } } },
    async (req) => jsonify(await getItem(req.params.id, req.auth.user)));

  app.post('/items', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['events'], body: itemBody, response: { 201: itemOut } },
  }, async (req, reply) => {
    const [row] = await db.insert(eventsItems).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    const reminderId = await syncItemReminder(db, row!);
    const [a] = reminderId ? await db.update(eventsItems).set({ reminderId }).where(eq(eventsItems.id, row!.id)).returning() : [row!];
    await audit(db, { userId: req.auth.user.id, action: 'events.created', entityType: 'event', entityId: a!.id });
    bus.publish('event.created', { eventId: a!.id, title: a!.title, kind: a!.kind, date: a!.date });
    reply.code(201);
    return jsonify(a!);
  });

  app.patch('/items/:id', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['events'], params: idParam, body: itemBody.partial(), response: { 200: itemOut, 404: errorSchema } },
  }, async (req) => {
    const cur = await getItem(req.params.id, req.auth.user);
    const [row] = await db.update(eventsItems).set({ ...req.body, updatedAt: new Date() }).where(eq(eventsItems.id, cur.id)).returning();
    const reminderId = await syncItemReminder(db, row!);
    const [a] = await db.update(eventsItems).set({ reminderId }).where(eq(eventsItems.id, cur.id)).returning();
    return jsonify(a!);
  });

  app.delete('/items/:id', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['events'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } },
  }, async (req) => {
    const a = await getItem(req.params.id, req.auth.user);
    if (a.reminderId) await db.delete(reminders).where(and(eq(reminders.id, a.reminderId), eq(reminders.entityType, 'event')));
    await db.delete(eventsItems).where(eq(eventsItems.id, a.id));
    await audit(db, { userId: req.auth.user.id, action: 'events.deleted', entityType: 'event', entityId: a.id });
    return { ok: true };
  });

  app.post('/seed-festivals', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['events'], summary: 'Add the India festivals/holidays seed list (idempotent)', response: { 200: z.object({ added: z.number() }) } },
  }, async () => ({ added: await seedFestivals(db) }));

  app.get('/export.ics', {
    schema: { tags: ['events'], summary: 'ICS calendar of every visible event and birthday', response: { 200: z.string() } },
  }, async (req, reply) => {
    const items = await db.select().from(eventsItems).where(visibleItem(req.auth.user));
    const folks = (await db.select().from(people).where(isNotNull(people.birthday))).filter((p) => canSeePerson(p, req.auth.user));
    const ics = buildIcs([
      ...items.map((a) => ({ uid: `event-${a.id}`, summary: a.title, date: a.date, endDate: a.endDate, startTime: a.startTime, yearly: a.yearly, location: a.location, notes: a.notes, remindDaysBefore: a.remindDaysBefore })),
      ...folks.map((p) => ({ uid: `birthday-${p.id}`, summary: `${p.nickname ?? p.fullName}'s birthday`, date: p.birthday!, endDate: null, startTime: null, yearly: true, location: null, notes: null, remindDaysBefore: 0 })),
    ]);
    reply.header('content-disposition', 'attachment; filename="homehub.ics"');
    return reply.type('text/calendar; charset=utf-8').send(ics);
  });

  app.get('/summary', {
    schema: { tags: ['events'], response: { 200: z.object({ module: z.literal('events'), widgets: z.array(widgetOut) }) } },
  }, async (req) => {
    const from = today();
    const upcoming = await occurrences(req.auth.user, from, addDays(from, 30));
    const label = (o: Occurrence) => (o.kind === 'birthday' && o.years !== null && o.years > 0 ? `${o.title} (turns ${o.years})` : o.years && o.years > 0 && o.kind === 'anniversary' ? `${o.title} (${o.years} yrs)` : o.title);
    const week = upcoming.filter((o) => o.date <= addDays(from, 7));
    return {
      module: 'events' as const,
      widgets: [
        { key: 'upcoming-events', title: 'Upcoming events & birthdays', kind: 'list' as const,
          items: upcoming.slice(0, 8).map((o) => ({ label: label(o), sub: o.kind, date: o.date, href: '/events' })) },
        { key: 'upcoming-birthdays', title: 'Upcoming birthdays', kind: 'list' as const,
          items: upcoming.filter((o) => o.kind === 'birthday').slice(0, 5).map((o) => ({ label: label(o), date: o.date, href: '/events' })) },
        { key: 'events-this-week', title: 'Events in the next 7 days', kind: 'number' as const, value: week.length },
      ],
    };
  });

  // --- reminders -> event.due ---
  bus.on('reminder.due', async (p) => {
    if (p.entityType === 'event' && p.entityId) {
      const [a] = await db.select().from(eventsItems).where(eq(eventsItems.id, Number(p.entityId)));
      if (a) bus.publish('event.due', { eventId: a.id, personId: a.personId, title: a.title, kind: a.kind, date: a.yearly ? nextYearly(a.date, today()) : a.date });
    } else if (p.entityType === 'event_birthday' && p.entityId) {
      const [pr] = await db.select().from(people).where(eq(people.id, Number(p.entityId)));
      if (pr) bus.publish('event.due', { eventId: null, personId: pr.id, title: `${pr.fullName}'s birthday`, kind: 'birthday', date: today() });
    }
  });

  // --- birthdays follow the people module through the bus (no import) ---
  bus.on('people.profile_saved', async (p) => {
    const id = (p as { personId?: number }).personId;
    if (typeof id === 'number') await syncBirthdayReminders(db, id).catch((e) => app.log.warn({ err: e }, 'events: birthday sync failed'));
  });
  const syncAll = async () => {
    for (const p of await db.select({ id: people.id }).from(people)) await syncBirthdayReminders(db, p.id);
  };
  bus.on('user.created', async () => { await syncAll().catch((e) => app.log.warn({ err: e }, 'events: birthday sync failed')); });
  await boss.work('events.sync', async () => { await syncAll(); await seedFestivals(db); });
  await boss.schedule('events.sync', '30 2 * * *');

  await seedFestivals(db);
}
