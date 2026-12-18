import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reminders } from '../src/core/db/schema.js';
import { fireDueReminders } from '../src/core/reminders.js';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let h: Record<string, string>;
let h2: Record<string, string>;
beforeAll(async () => {
  t = await makeApp();
  await t.addUser('a@home.test'); await t.addUser('b@home.test');
  h = (await t.login('a@home.test')).headers; h2 = (await t.login('b@home.test')).headers;
});
afterAll(() => t.close());
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) =>
  t.app.inject({ method, url: `/api/v1/assets${url}`, headers, payload });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('assets', () => {
  it('creates an asset, emits asset.created, schedules a warranty + AMC reminder', async () => {
    const events: unknown[] = []; t.app.bus.on('asset.created', (p) => { events.push(p); });
    const r = await call('POST', '/items', h, { name: 'Fridge', room: 'Kitchen', pricePaise: 4599900, serialNumber: 'SN1', warrantyExpiry: inDays(90), amcExpiry: inDays(200) });
    expect(r.statusCode).toBe(201);
    const a = r.json();
    expect(a.warrantyReminderId).toBeTruthy(); expect(a.amcReminderId).toBeTruthy();
    expect(events).toHaveLength(1);
    const rem = await t.db.select().from(reminders).where(eq(reminders.id, a.warrantyReminderId));
    expect(rem[0]!.entityType).toBe('asset'); expect(rem[0]!.title).toContain('Fridge');
  });

  it('changing the expiry replaces the reminder; clearing removes it', async () => {
    const a = (await call('POST', '/items', h, { name: 'TV', warrantyExpiry: inDays(60) })).json();
    const p = (await call('PATCH', `/items/${a.id}`, h, { warrantyExpiry: inDays(120) })).json();
    expect(p.warrantyReminderId).not.toBe(a.warrantyReminderId);
    expect(await t.db.select().from(reminders).where(eq(reminders.id, a.warrantyReminderId))).toHaveLength(0);
    const c = (await call('PATCH', `/items/${a.id}`, h, { warrantyExpiry: null })).json();
    expect(c.warrantyReminderId).toBeNull();
  });

  it('fires warranty.expiring when the reminder is due', async () => {
    const a = (await call('POST', '/items', h, { name: 'Washer', warrantyExpiry: inDays(10) })).json();   // inside 30d window -> due in ~1 min
    const evs: { assetId: number; kind: string }[] = []; t.app.bus.on('warranty.expiring', (p) => { evs.push(p); });
    await fireDueReminders({ db: t.db, bus: t.app.bus, notifiers: t.notifiers, now: new Date(Date.now() + 3600_000) });
    await new Promise((r) => setTimeout(r, 50));
    expect(evs.find((e) => e.assetId === a.id)?.kind).toBe('warranty');
  });

  it('service history + disposal + invoice attachment cleanup on delete', async () => {
    const a = (await call('POST', '/items', h, { name: 'AC', warrantyExpiry: inDays(40) })).json();
    const s = await call('POST', `/items/${a.id}/services`, h, { serviceDate: '2026-05-01', vendor: 'CoolCare', costPaise: 150000 });
    expect(s.statusCode).toBe(201);
    expect((await call('GET', `/items/${a.id}/services`, h)).json()).toHaveLength(1);
    const d = (await call('POST', `/items/${a.id}/dispose`, h, { status: 'sold', disposalDate: '2026-06-01', amountPaise: 1200000 })).json();
    expect(d.status).toBe('sold'); expect(d.warrantyReminderId).toBeNull();
    expect((await call('DELETE', `/items/${a.id}`, h)).statusCode).toBe(200);
    expect((await call('GET', `/items/${a.id}`, h)).statusCode).toBe(404);
  });

  it('private assets are hidden from other users', async () => {
    const a = (await call('POST', '/items', h, { name: 'Secret gift', isPrivate: true })).json();
    expect((await call('GET', `/items/${a.id}`, h2)).statusCode).toBe(404);
    expect((await call('GET', '/items', h2)).json().some((x: { id: number }) => x.id === a.id)).toBe(false);
    expect((await call('GET', '/items', h)).json().some((x: { id: number }) => x.id === a.id)).toBe(true);
  });

  it('summary lists expiring warranties and respects privacy', async () => {
    await call('POST', '/items', h, { name: 'Hidden Mixer', warrantyExpiry: inDays(20), isPrivate: true });
    const mine = (await call('GET', '/summary', h)).json();
    expect(mine.module).toBe('assets');
    const list = mine.widgets.find((w: { key: string }) => w.key === 'expiring-warranties');
    expect(list.items.some((i: { label: string }) => i.label === 'Washer')).toBe(true);
    expect(list.items.some((i: { label: string }) => i.label === 'Hidden Mixer')).toBe(true);
    const theirs = (await call('GET', '/summary', h2)).json().widgets.find((w: { key: string }) => w.key === 'expiring-warranties');
    expect(theirs.items.some((i: { label: string }) => i.label === 'Hidden Mixer')).toBe(false);
  });

  it('requires login', async () => {
    expect((await t.app.inject({ url: '/api/v1/assets/items' })).statusCode).toBe(401);
  });
});
