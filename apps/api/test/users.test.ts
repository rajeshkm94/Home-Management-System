import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../src/core/db/schema.js';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let admin: { headers: Record<string, string> };
beforeAll(async () => {
  t = await makeApp();
  await t.addUser('admin@home.test', 'admin');
  await t.addUser('adult@home.test', 'adult');
  admin = await t.login('admin@home.test');
});
afterAll(() => t.close());

const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });

async function auditActions() {
  return (await t.db.select().from(auditLog)).map((a) => a.action);
}

describe('user admin', () => {
  it('only admins can list accounts or manage users', async () => {
    const adult = await t.login('adult@home.test');
    expect((await req('GET', '/api/v1/users/accounts', adult.headers)).statusCode).toBe(403);
    expect((await req('POST', '/api/v1/users', adult.headers, { email: 'x@home.test', name: 'X', password: 'long-enough-pass' })).statusCode).toBe(403);
    expect((await req('PATCH', '/api/v1/users/1', adult.headers, { name: 'Hacked' })).statusCode).toBe(403);
    expect((await req('POST', '/api/v1/users/1/reset-password', adult.headers, { newPassword: 'long-enough-pass' })).statusCode).toBe(403);
    expect((await req('GET', '/api/v1/users/1/devices', adult.headers)).statusCode).toBe(403);
    // the picker list stays open to every signed-in user and does not leak emails
    const pick = await req('GET', '/api/v1/users', adult.headers);
    expect(pick.statusCode).toBe(200);
    expect(JSON.stringify(pick.json())).not.toContain('@home.test');
  });

  it('creates a user linked to a person profile, lists accounts, rejects duplicates', async () => {
    const person = (await req('POST', '/api/v1/people', admin.headers, { fullName: 'Spouse Person' })).json();
    const c = await req('POST', '/api/v1/users', admin.headers, { email: 'Spouse@Home.test', name: 'Spouse', password: 'spouse-pass-123', role: 'admin', personId: person.id });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ email: 'spouse@home.test', role: 'admin', personId: person.id });
    expect((await req('POST', '/api/v1/users', admin.headers, { email: 'spouse@home.test', name: 'Dup', password: 'spouse-pass-123' })).statusCode).toBe(409);
    expect((await req('POST', '/api/v1/users', admin.headers, { email: 'other@home.test', name: 'Other', password: 'other-pass-123', personId: person.id })).statusCode).toBe(409);
    expect((await req('POST', '/api/v1/users', admin.headers, { email: 'other@home.test', name: 'Other', password: 'other-pass-123', personId: 999999 })).statusCode).toBe(400);
    expect((await req('POST', '/api/v1/users', admin.headers, { email: 'short@home.test', name: 'Short', password: 'short' })).statusCode).toBe(400);
    const list = (await req('GET', '/api/v1/users/accounts', admin.headers)).json() as { email: string; personName: string | null; isActive: boolean; activeDevices: number }[];
    expect(list.find((u) => u.email === 'spouse@home.test')).toMatchObject({ personName: 'Spouse Person', isActive: true });
    expect(list.find((u) => u.email === 'admin@home.test')!.activeDevices).toBeGreaterThan(0);
    expect(await auditActions()).toContain('user.created');
    expect((await t.login('spouse@home.test', 'spouse-pass-123')).res.statusCode).toBe(200);
  });

  it('reset password signs the user out everywhere and revokes API tokens', async () => {
    const before = await t.login('adult@home.test');
    const phone = await t.bearer('adult@home.test', undefined, 'Phone');
    const tok = (await req('POST', '/api/v1/auth/tokens', before.headers, { name: 'script' })).json();
    const id = phone.body.user.id as number;
    const r = await req('POST', `/api/v1/users/${id}/reset-password`, admin.headers, { newPassword: 'brand-new-pass-1' });
    expect(r.statusCode).toBe(200);
    expect((await req('GET', '/api/v1/auth/me', before.headers)).statusCode).toBe(401);
    expect((await req('GET', '/api/v1/auth/me', phone.headers)).statusCode).toBe(401);
    expect((await req('GET', '/api/v1/auth/me', { authorization: `Bearer ${tok.token}` })).statusCode).toBe(401);
    expect((await t.login('adult@home.test')).res.statusCode).toBe(401);
    expect((await t.login('adult@home.test', 'brand-new-pass-1')).res.statusCode).toBe(200);
    expect(await auditActions()).toContain('user.password_reset');
  });

  it("lists and revokes another user's devices and API tokens", async () => {
    const s = await t.login('adult@home.test', 'brand-new-pass-1');
    const phone = await t.bearer('adult@home.test', 'brand-new-pass-1', 'Tablet');
    const tok = (await req('POST', '/api/v1/auth/tokens', s.headers, { name: 'ha-sync' })).json();
    const id = phone.body.user.id as number;
    const devs = (await req('GET', `/api/v1/users/${id}/devices`, admin.headers)).json() as { id: string; name: string }[];
    expect(devs.map((d) => d.name)).toContain('Tablet');
    expect((await req('DELETE', `/api/v1/users/${id}/devices/${phone.body.deviceId}`, admin.headers)).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/auth/me', phone.headers)).statusCode).toBe(401);
    expect((await req('GET', '/api/v1/auth/me', s.headers)).statusCode).toBe(200);
    // a device id belonging to someone else is a 404 under this user
    expect((await req('DELETE', `/api/v1/users/${id + 1000}/devices/${phone.body.deviceId}`, admin.headers)).statusCode).toBe(404);
    const toks = (await req('GET', `/api/v1/users/${id}/tokens`, admin.headers)).json() as { id: number; name: string }[];
    expect(toks.map((x) => x.name)).toContain('ha-sync');
    expect(JSON.stringify(toks)).not.toContain(tok.token);
    expect((await req('DELETE', `/api/v1/users/${id}/tokens/${tok.id}`, admin.headers)).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/auth/me', { authorization: `Bearer ${tok.token}` })).statusCode).toBe(401);
    const acts = await auditActions();
    expect(acts).toContain('user.device_revoked');
    expect(acts).toContain('user.api_token_revoked');
  });

  it('disable blocks login and kills sessions; enable restores login', async () => {
    const s = await t.login('adult@home.test', 'brand-new-pass-1');
    const me = (await req('GET', '/api/v1/auth/me', s.headers)).json();
    const d = await req('PATCH', `/api/v1/users/${me.id}`, admin.headers, { isActive: false });
    expect(d.statusCode).toBe(200);
    expect(d.json().isActive).toBe(false);
    expect((await req('GET', '/api/v1/auth/me', s.headers)).statusCode).toBe(401);
    expect((await t.login('adult@home.test', 'brand-new-pass-1')).res.statusCode).toBe(401);
    expect((await req('PATCH', `/api/v1/users/${me.id}`, admin.headers, { isActive: true })).statusCode).toBe(200);
    expect((await t.login('adult@home.test', 'brand-new-pass-1')).res.statusCode).toBe(200);
    const acts = await auditActions();
    expect(acts).toContain('user.disabled');
    expect(acts).toContain('user.enabled');
  });

  it('protects against locking out the household: no self-disable, no self-demote, last admin stays', async () => {
    const me = (await req('GET', '/api/v1/auth/me', admin.headers)).json();
    expect((await req('PATCH', `/api/v1/users/${me.id}`, admin.headers, { isActive: false })).statusCode).toBe(400);
    expect((await req('PATCH', `/api/v1/users/${me.id}`, admin.headers, { role: 'adult' })).statusCode).toBe(400);
    // demote the other admin (spouse) is fine while I remain admin
    const list = (await req('GET', '/api/v1/users/accounts', admin.headers)).json() as { id: number; email: string }[];
    const spouse = list.find((u) => u.email === 'spouse@home.test')!;
    expect((await req('PATCH', `/api/v1/users/${spouse.id}`, admin.headers, { role: 'adult', name: 'Spouse R' })).json()).toMatchObject({ role: 'adult', name: 'Spouse R' });
    expect((await req('PATCH', '/api/v1/users/999999', admin.headers, { name: 'Nobody' })).statusCode).toBe(404);
  });
});

describe('my account', () => {
  it('updates my name and notification prefs; empty string clears a pref', async () => {
    const s = await t.bearer('adult@home.test', 'brand-new-pass-1', 'Laptop');   // bearer: the cookie login route is rate-limited to 10/min
    const r = await req('PATCH', '/api/v1/auth/me', s.headers, { name: 'Grown Up', notificationPrefs: { email: 'me@example.test', ntfyTopic: 'homehub-me_1' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: 'Grown Up', notificationPrefs: { email: 'me@example.test', ntfyTopic: 'homehub-me_1' } });
    const cleared = await req('PATCH', '/api/v1/auth/me', s.headers, { notificationPrefs: { email: '' } });
    expect(cleared.json().notificationPrefs).toEqual({ ntfyTopic: 'homehub-me_1' });
    expect((await req('PATCH', '/api/v1/auth/me', s.headers, { notificationPrefs: { ntfyTopic: 'bad topic/../x' } })).statusCode).toBe(400);
    expect((await req('PATCH', '/api/v1/auth/me', s.headers, { notificationPrefs: { email: 'not-an-email' } })).statusCode).toBe(400);
    expect(await auditActions()).toContain('auth.profile_updated');
  });
});
