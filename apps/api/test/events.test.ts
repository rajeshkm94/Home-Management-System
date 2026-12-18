import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { people, reminders, users } from '../src/core/db/schema.js';
import { addDays, buildIcs, expand, inYear } from '../src/modules/events/dates.js';
import { fireDueReminders } from '../src/core/reminders.js';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let h: Record<string, string>;
let h2: Record<string, string>;
beforeAll(async () => {
  t = await makeApp();
  const a = await t.addUser('a@home.test'); await t.addUser('b@home.test');
  const [p] = await t.db.insert(people).values({ fullName: 'Asha Rao' }).returning();
  await t.db.update(users).set({ personId: p!.id }).where(eq(users.id, a.id));
  h = (await t.login('a@home.test')).headers; h2 = (await t.login('b@home.test')).headers;
});
afterAll(() => t.close());
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) =>
  t.app.inject({ method, url: `/api/v1/events${url}`, headers, payload });
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => addDays(today(), n);

describe('events date helpers', () => {
  it('expands yearly items with a years count and handles Feb 29', () => {
    const o = expand({ id: 1, personId: null, kind: 'anniversary', title: 'A', date: '2010-06-15', endDate: null, startTime: null, location: null, yearly: true, source: 'manual' }, '2025-01-01', '2026-12-31');
    expect(o.map((x) => [x.date, x.years])).toEqual([['2025-06-15', 15], ['2026-06-15', 16]]);
    expect(inYear('2000-02-29', 2025)).toBe('2025-02-28');
    expect(inYear('2000-02-29', 2028)).toBe('2028-02-29');
  });
  it('does not expand before the origin year; one-off events overlap ranges', () => {
    const y = expand({ id: 1, personId: null, kind: 'other', title: 'Y', date: '2030-01-05', endDate: null, startTime: null, location: null, yearly: true, source: 'manual' }, '2026-01-01', '2027-01-01');
    expect(y).toHaveLength(0);
    const m = expand({ id: 2, personId: null, kind: 'other', title: 'Trip', date: '2026-05-01', endDate: '2026-05-05', startTime: null, location: null, yearly: false, source: 'manual' }, '2026-05-04', '2026-05-30');
    expect(m).toHaveLength(1);
  });
  it('builds a valid-looking ICS with escaping and yearly rule', () => {
    const ics = buildIcs([{ uid: 'e1', summary: 'Dr, Rao; visit', date: '2026-05-01', endDate: null, startTime: '10:30', yearly: false, location: null, notes: null, remindDaysBefore: 1 },
      { uid: 'b1', summary: 'Birthday', date: '2000-02-29', endDate: null, startTime: null, yearly: true, location: null, notes: null, remindDaysBefore: 0 }]);
    expect(ics).toContain('SUMMARY:Dr\\, Rao\\; visit');
    expect(ics).toContain('DTSTART;TZID=Asia/Kolkata:20260501T103000');
    expect(ics).toContain('RRULE:FREQ=YEARLY');
    expect(ics).toContain('DTEND;VALUE=DATE:20000301');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

describe('events API', () => {
  it('seeds India festivals idempotently on startup', async () => {
    const r = await call('GET', '/items?kind=holiday', h);
    expect(r.json().some((e: { title: string }) => e.title === 'Republic Day')).toBe(true);
    expect((await call('POST', '/seed-festivals', h)).json().added).toBe(0);
  });

  it('creates an appointment with a reminder, emits event.created, and event.due when the reminder fires', async () => {
    const created: unknown[] = []; t.app.bus.on('event.created', (p) => { created.push(p); });
    const due: { title: string }[] = []; t.app.bus.on('event.due', (p) => { due.push(p); });
    const r = await call('POST', '/items', h, { title: 'Dentist', kind: 'appointment', date: inDays(3), startTime: '16:00', remindDaysBefore: 1 });
    expect(r.statusCode).toBe(201);
    const e = r.json();
    expect(e.reminderId).toBeTruthy(); expect(created).toHaveLength(1);
    const rem = await t.db.select().from(reminders).where(eq(reminders.id, e.reminderId));
    expect(rem[0]!.entityType).toBe('event');
    await fireDueReminders({ db: t.db, bus: t.app.bus, notifiers: t.notifiers, now: new Date(Date.now() + 3 * 86_400_000) });
    await new Promise((x) => setTimeout(x, 50));
    expect(due.some((d) => d.title === 'Dentist')).toBe(true);
  });

  it('yearly anniversary shows the years count and a yearly reminder', async () => {
    const yr = Number(today().slice(0, 4)) - 10;
    const e = (await call('POST', '/items', h, { title: 'Wedding anniversary', kind: 'anniversary', date: `${yr}-${inDays(5).slice(5)}`, yearly: true, remindDaysBefore: 2 })).json();
    const rem = await t.db.select().from(reminders).where(eq(reminders.id, e.reminderId));
    expect(rem[0]!.rrule).toBe('FREQ=YEARLY');
    const occ = (await call('GET', `/occurrences?from=${today()}&to=${inDays(10)}`, h)).json();
    const o = occ.find((x: { eventId: number }) => x.eventId === e.id);
    expect(o.years).toBe(10);
  });

  it('birthdays come from core people with age, and a profile save creates yearly reminders', async () => {
    const md = inDays(4).slice(5);
    const year = Number(today().slice(0, 4)) - 30;
    const [p] = await t.db.insert(people).values({ fullName: 'Ravi Kumar', birthday: `${year}-${md}` }).returning();
    t.app.bus.publish('people.profile_saved', { personId: p!.id });
    await new Promise((x) => setTimeout(x, 150));
    const occ = (await call('GET', `/occurrences?from=${today()}&to=${inDays(10)}`, h)).json();
    const b = occ.find((x: { personId: number; kind: string }) => x.personId === p!.id && x.kind === 'birthday');
    expect(b.years).toBe(30); expect(b.source).toBe('person');
    const rems = await t.db.select().from(reminders).where(eq(reminders.entityId, String(p!.id)));
    expect(rems.filter((r) => r.entityType === 'event_birthday')).toHaveLength(2);   // both active users
    // clearing the birthday removes them
    await t.db.update(people).set({ birthday: null }).where(eq(people.id, p!.id));
    t.app.bus.publish('people.profile_saved', { personId: p!.id });
    await new Promise((x) => setTimeout(x, 150));
    expect((await t.db.select().from(reminders).where(eq(reminders.entityId, String(p!.id)))).filter((r) => r.entityType === 'event_birthday')).toHaveLength(0);
  });

  it('private events are hidden from other users; patch re-syncs the reminder; delete removes it', async () => {
    const e = (await call('POST', '/items', h, { title: 'Surprise', date: inDays(9), isPrivate: true, remindDaysBefore: 0 })).json();
    expect((await call('GET', `/items/${e.id}`, h2)).statusCode).toBe(404);
    expect((await call('GET', '/items', h2)).json().some((x: { id: number }) => x.id === e.id)).toBe(false);
    expect((await call('GET', `/items/${e.id}`, h)).statusCode).toBe(200);
    const p = (await call('PATCH', `/items/${e.id}`, h, { remindDaysBefore: null })).json();
    expect(p.reminderId).toBeNull();
    expect(await t.db.select().from(reminders).where(eq(reminders.id, e.reminderId))).toHaveLength(0);
    expect((await call('DELETE', `/items/${e.id}`, h)).statusCode).toBe(200);
  });

  it('exports ICS and a dashboard summary', async () => {
    const r = await call('GET', '/export.ics', h);
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['content-type'])).toContain('text/calendar');
    expect(r.body).toContain('BEGIN:VEVENT');
    const s = (await call('GET', '/summary', h)).json();
    expect(s.module).toBe('events');
    expect(s.widgets.map((w: { key: string }) => w.key)).toEqual(['upcoming-events', 'upcoming-birthdays', 'events-this-week']);
    expect(s.widgets[0].items.length).toBeGreaterThan(0);
  });

  it('requires login', async () => {
    expect((await t.app.inject({ url: '/api/v1/events/occurrences' })).statusCode).toBe(401);
  });
});
