import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
