import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditLog, reminders, users } from '../src/core/db/schema.js';
import { makeApp } from './helpers.js';

describe('people module', () => {
  let t: Awaited<ReturnType<typeof makeApp>>;
  let headers: Record<string, string>;
  beforeAll(async () => { t = await makeApp(); await t.addUser('a@x.test'); headers = (await t.login('a@x.test')).headers; });
  afterAll(() => t.close());

  it('creates a kid profile with no login and lists it', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Aarav', role: 'child', isChild: true, birthday: '2018-05-10', bloodGroup: 'O+', school: 'DPS' } });
    expect(r.statusCode).toBe(201);
    const p = r.json();
    expect(p).toMatchObject({ fullName: 'Aarav', role: 'child', isChild: true, hasLogin: false, school: 'DPS' });
    expect(p.age).toBeGreaterThanOrEqual(7);
    const list = await t.app.inject({ url: '/api/v1/people/profiles', headers });
    expect(list.json().map((x: { fullName: string }) => x.fullName)).toContain('Aarav');
  });

  it('patches core + profile fields and exposes the summary', async () => {
    const created = (await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Meera', role: 'parent' } })).json();
    const r = await t.app.inject({ method: 'PATCH', url: `/api/v1/people/profiles/${created.personId}`, headers, payload: { phone: '98765', allergies: 'Peanuts' } });
    expect(r.json()).toMatchObject({ phone: '98765', allergies: 'Peanuts', role: 'parent' });
    const s = (await t.app.inject({ url: '/api/v1/people/summary', headers })).json();
    expect(s.module).toBe('people');
    expect(s.widgets[0].kind).toBe('number');
  });

  it('hides private profiles from other adults but not admin', async () => {
    await t.addUser('b@x.test', 'adult');
    const other = (await t.login('b@x.test')).headers;
    const p = (await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Secret', isPrivate: true } })).json();
    expect((await t.app.inject({ url: `/api/v1/people/profiles/${p.personId}`, headers: other })).statusCode).toBe(404);
    expect((await t.app.inject({ url: `/api/v1/people/profiles/${p.personId}`, headers })).statusCode).toBe(200);
  });
  it('deletes a profile without a login: owner links fall back to household, birthday reminders go, audited', async () => {
    const kid = (await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Temp Kid', role: 'child', isChild: true, birthday: '2019-01-15' } })).json();
    const asset = (await t.app.inject({ method: 'POST', url: '/api/v1/assets/items', headers, payload: { name: 'Kid bicycle', ownerPersonId: kid.personId } })).json();
    await new Promise((r) => setTimeout(r, 50));   // let the events module create the birthday reminder
    const before = await t.db.select().from(reminders).where(and(eq(reminders.entityType, 'event_birthday'), eq(reminders.entityId, String(kid.personId))));
    expect(before.length).toBeGreaterThan(0);
    const del = await t.app.inject({ method: 'DELETE', url: `/api/v1/people/profiles/${kid.personId}`, headers });
    expect(del.statusCode).toBe(200);
    expect((await t.app.inject({ url: `/api/v1/people/profiles/${kid.personId}`, headers })).statusCode).toBe(404);
    expect((await t.app.inject({ url: `/api/v1/assets/items/${asset.id}`, headers })).json().ownerPersonId).toBeNull();
    expect(await t.db.select().from(reminders).where(and(eq(reminders.entityType, 'event_birthday'), eq(reminders.entityId, String(kid.personId))))).toHaveLength(0);
    expect((await t.db.select().from(auditLog).where(eq(auditLog.action, 'people.profile_delete'))).length).toBe(1);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/people/profiles/${kid.personId}`, headers })).statusCode).toBe(404);
  });

  it('refuses to delete a profile linked to a login, and children/guests cannot delete', async () => {
    const me = (await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Has Login', role: 'parent' } })).json();
    const u = await t.addUser('linked@x.test', 'adult');
    await t.db.update(users).set({ personId: me.personId }).where(eq(users.id, u.id));
    const r = await t.app.inject({ method: 'DELETE', url: `/api/v1/people/profiles/${me.personId}`, headers });
    expect(r.statusCode).toBe(409);
    await t.addUser('kid2@x.test', 'child');
    const kid = (await t.login('kid2@x.test')).headers;
    const other = (await t.app.inject({ method: 'POST', url: '/api/v1/people/profiles', headers, payload: { fullName: 'Keep Me' } })).json();
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/people/profiles/${other.personId}`, headers: kid })).statusCode).toBe(403);
  });
});
