import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reminders } from '../src/core/db/schema.js';
import { fireDueReminders } from '../src/core/reminders.js';
import { nextOccurrence } from '../src/core/recurrence.js';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let headers: Record<string, string>;
beforeAll(async () => { t = await makeApp(); await t.addUser('r@home.test'); headers = (await t.login('r@home.test')).headers; });
afterAll(() => t.close());
const fire = (now: Date) => fireDueReminders({ db: t.db, bus: t.app.bus, notifiers: t.notifiers, now });
const create = (payload: object) => t.app.inject({ method: 'POST', url: '/api/v1/reminders', headers, payload });

describe('reminders', () => {
  it('one-time: not fired early, fires once, notifies in-app + ntfy, emits event', async () => {
    const due = new Date(Date.now() + 3600_000);
    const events: unknown[] = []; t.app.bus.on('reminder.due', (p) => { events.push(p); });
    const r = (await create({ title: 'Pay electricity', dueAt: due.toISOString(), channels: ['in_app', 'ntfy'] })).json();
    expect(await fire(new Date())).toBe(0);
    expect(await fire(new Date(due.getTime() + 1000))).toBe(1);
    expect(await fire(new Date(due.getTime() + 2000))).toBe(0);   // fired reminders are not re-fired
    expect(events).toHaveLength(1);
    expect(t.notifier.sent.at(-1)?.msg.title).toBe('Pay electricity');
    const inbox = (await t.app.inject({ url: '/api/v1/notifications?unread=true', headers })).json();
    expect(inbox.find((n: { title: string }) => n.title === 'Pay electricity').delivery.ntfy).toBe('ok');
    expect((await t.app.inject({ url: '/api/v1/notifications/unread-count', headers })).json().count).toBeGreaterThan(0);
    const done = await t.app.inject({ method: 'POST', url: `/api/v1/reminders/${r.id}/done`, headers });
    expect(done.json().status).toBe('done');
  });
  it('snooze defers firing, then fires again', async () => {
    const due = new Date(Date.now() + 60_000);
    const r = (await create({ title: 'Snooze me', dueAt: due.toISOString() })).json();
    await fire(new Date(due.getTime() + 1));
    const sn = await t.app.inject({ method: 'POST', url: `/api/v1/reminders/${r.id}/snooze`, headers, payload: { minutes: 10 } });
    expect(sn.json().status).toBe('pending');
    const until = new Date(sn.json().snoozedUntil);
    expect(await fire(new Date(until.getTime() - 1000))).toBe(0);
    expect(await fire(new Date(until.getTime() + 1000))).toBe(1);
  });
  it('recurring monthly: advances to next occurrence, skips missed ones, done advances too', async () => {
    const start = new Date('2030-01-05T04:30:00Z');
    const r = (await create({ title: 'Society dues', dueAt: start.toISOString(), rrule: 'FREQ=MONTHLY;BYMONTHDAY=5' })).json();
    // server "was down" for 3 months: only one firing, next is in the future
    expect(await fire(new Date('2030-04-10T00:00:00Z'))).toBe(1);
    const cur = (await t.app.inject({ url: `/api/v1/reminders/${r.id}`, headers })).json();
    expect(cur.status).toBe('pending');
    expect(cur.dueAt).toBe('2030-05-05T04:30:00.000Z');
    expect(cur.fireCount).toBe(1);
    const done = await t.app.inject({ method: 'POST', url: `/api/v1/reminders/${r.id}/done`, headers });
    expect(done.json().dueAt).toBe('2030-06-05T04:30:00.000Z');
    expect(done.json().status).toBe('pending');
  });
  it('rrule validation', async () => {
    expect((await create({ title: 'bad', dueAt: new Date().toISOString(), rrule: 'FREQ=SECONDLY' })).statusCode).toBe(400);
    expect(nextOccurrence('FREQ=DAILY;COUNT=1', new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z'))).toBeNull();
  });
  it('reminders are private to their owner and registered job exists', async () => {
    await t.addUser('other@home.test');
    const other = (await t.login('other@home.test')).headers;
    const r = (await create({ title: 'mine', dueAt: new Date(Date.now() + 1e6).toISOString() })).json();
    expect((await t.app.inject({ url: `/api/v1/reminders/${r.id}`, headers: other })).statusCode).toBe(404);
    expect(t.jobs.schedules.get('core.reminders.fire')?.cron).toBe('* * * * *');
    expect((await t.db.select().from(reminders)).length).toBeGreaterThan(3);
  });
});
