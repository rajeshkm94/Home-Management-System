import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
beforeAll(async () => { t = await makeApp(); await t.addUser('a@home.test', 'admin'); await t.addUser('kid@home.test', 'child'); });
afterAll(() => t.close());

describe('auth', () => {
  it('health works without auth', async () => {
    const r = await t.app.inject('/health');
    expect(r.statusCode).toBe(200);
    expect(r.json().db).toBe(true);
  });
  it('rejects anonymous and wrong password', async () => {
    expect((await t.app.inject('/api/v1/auth/me')).statusCode).toBe(401);
    const r = await t.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'a@home.test', password: 'nope' } });
    expect(r.statusCode).toBe(401);
  });
  it('cookie login, me, CSRF header required for writes, logout', async () => {
    const { res, headers } = await t.login('a@home.test');
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/i);
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: { cookie: headers.cookie } })).json().email).toBe('a@home.test');
    const noHeader = await t.app.inject({ method: 'POST', url: '/api/v1/tags', headers: { cookie: headers.cookie }, payload: { name: 'x' } });
    expect(noHeader.statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers })).statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: { cookie: headers.cookie } })).statusCode).toBe(401);
  });
  it('token login, refresh rotation, reuse revokes the device', async () => {
    const { body, headers } = await t.bearer('a@home.test');
    expect(body.accessToken).toBeTruthy();
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers })).statusCode).toBe(200);
    const r1 = await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', payload: { refreshToken: body.refreshToken } });
    expect(r1.statusCode).toBe(200);
    const fresh = r1.json();
    expect(fresh.refreshToken).not.toBe(body.refreshToken);
    // the next token rotates normally; replaying a token two rotations old is theft: device revoked
    const r2 = await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', payload: { refreshToken: fresh.refreshToken } });
    expect(r2.statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', payload: { refreshToken: body.refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', payload: { refreshToken: r2.json().refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: { authorization: `Bearer ${r2.json().accessToken}` } })).statusCode).toBe(401);
  });
  it('refresh retried within the grace window (lost response) succeeds once, and the lost token stops working', async () => {
    const { body } = await t.bearer('a@home.test');
    // own client address: refresh is rate-limited to 10/min per IP across this file
    const refresh = (refreshToken: string) => t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', remoteAddress: '10.9.0.1', payload: { refreshToken } });
    const lost = await refresh(body.refreshToken);              // response never reached the phone
    expect(lost.statusCode).toBe(200);
    const retry = await refresh(body.refreshToken);             // phone retries with the token it still has
    expect(retry.statusCode).toBe(200);
    const next = retry.json();
    expect(next.refreshToken).not.toBe(lost.json().refreshToken);
    expect((await refresh(next.refreshToken)).statusCode).toBe(200);    // chain continues normally
    // the token from the lost response is now a replay: device revoked
    expect((await refresh(lost.json().refreshToken)).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: { authorization: `Bearer ${next.accessToken}` } })).statusCode).toBe(401);
  });
  it('old refresh token after the grace window revokes the device', async () => {
    const { body } = await t.bearer('a@home.test');
    const r1 = await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', remoteAddress: '10.9.0.2', payload: { refreshToken: body.refreshToken } });
    const deviceId = body.deviceId as string;
    await t.db.execute(sql`update devices set rotated_at = now() - interval '2 minutes' where id = ${deviceId}`);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', remoteAddress: '10.9.0.2', payload: { refreshToken: body.refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/token/refresh', remoteAddress: '10.9.0.2', payload: { refreshToken: r1.json().refreshToken } })).statusCode).toBe(401);
  });
  it('client-config tells the app where to subscribe for push', async () => {
    const { headers } = await t.bearer('a@home.test');
    const r = await t.app.inject({ url: '/api/v1/auth/client-config', headers });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ accessTokenMinutes: expect.any(Number), maxUploadBytes: expect.any(Number), ntfy: { enabled: expect.any(Boolean) } });
    expect((await t.app.inject('/api/v1/auth/client-config')).statusCode).toBe(401);
  });
  it('device list and per-device revoke kills the access token', async () => {
    const phone = await t.bearer('a@home.test', undefined, 'Pixel 8');
    const web = await t.login('a@home.test');
    const list = await t.app.inject({ url: '/api/v1/auth/devices', headers: web.headers });
    const devs = list.json() as { id: string; name: string; current: boolean }[];
    expect(devs.find((d) => d.name === 'Pixel 8')).toBeTruthy();
    expect(devs.filter((d) => d.current)).toHaveLength(1);
    const del = await t.app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${phone.body.deviceId}`, headers: web.headers });
    expect(del.statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: phone.headers })).statusCode).toBe(401);
  });
  it('API tokens: create once, use, revoke', async () => {
    const { headers } = await t.login('a@home.test');
    const c = await t.app.inject({ method: 'POST', url: '/api/v1/auth/tokens', headers, payload: { name: 'script' } });
    expect(c.statusCode).toBe(201);
    const { token, id } = c.json();
    expect(token).toMatch(/^hht_/);
    const use = { authorization: `Bearer ${token}` };
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: use })).statusCode).toBe(200);
    expect(JSON.stringify((await t.app.inject({ url: '/api/v1/auth/tokens', headers })).json())).not.toContain(token);
    await t.app.inject({ method: 'DELETE', url: `/api/v1/auth/tokens/${id}`, headers });
    expect((await t.app.inject({ url: '/api/v1/auth/me', headers: use })).statusCode).toBe(401);
  });
  it('roles: child cannot write people or read the audit log', async () => {
    const kid = await t.login('kid@home.test');
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/people', headers: kid.headers, payload: { fullName: 'X' } })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/api/v1/audit', headers: kid.headers })).statusCode).toBe(403);
    const admin = await t.login('a@home.test');
    const audit = await t.app.inject({ url: '/api/v1/audit?action=auth.login', headers: admin.headers });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().length).toBeGreaterThan(0);
  });
  it('template module "hello" is wired: scoped route, auth required, events, migrations', async () => {
    expect((await t.app.inject('/api/v1/hello/notes')).statusCode).toBe(401);
    const { headers } = await t.login('a@home.test');
    let seen = 0; t.app.bus.on('hello.note_created', () => { seen++; });
    const c = await t.app.inject({ method: 'POST', url: '/api/v1/hello/notes', headers, payload: { title: 'hi' } });
    expect(c.statusCode).toBe(201);
    expect((await t.app.inject({ url: '/api/v1/hello/notes', headers })).json()[0].title).toBe('hi');
    expect(seen).toBe(1);
    expect(t.jobs.schedules.has('hello.cleanup')).toBe(true);
  });
});
