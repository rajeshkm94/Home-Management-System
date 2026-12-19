import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
beforeAll(async () => { t = await makeApp(); await t.addUser('a@home.test', 'admin'); await t.addUser('b@home.test', 'admin'); });
afterAll(() => t.close());

const expense = { amountPaise: 12_300, spentOn: '2026-12-01', description: 'Milk (offline queue)' };

describe('Idempotency-Key', () => {
  it('a retried POST returns the first response and does not save twice', async () => {
    const { headers } = await t.bearer('a@home.test');
    const h = { ...headers, 'idempotency-key': 'k-0001-abcdef' };
    const first = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: h, payload: expense });
    expect(first.statusCode).toBe(201);
    const again = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: h, payload: expense });
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.json().id).toBe(first.json().id);
    const list = await t.app.inject({ url: '/api/v1/expenses/?q=offline%20queue', headers });
    expect(list.json().items).toHaveLength(1);
  });

  it('keys are per user, a key reused on another URL is refused, failures are not stored', async () => {
    const a = await t.bearer('a@home.test');
    const b = await t.bearer('b@home.test');
    const key = 'k-0002-shared';
    const ra = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: { ...a.headers, 'idempotency-key': key }, payload: expense });
    const rb = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: { ...b.headers, 'idempotency-key': key }, payload: expense });
    expect(rb.statusCode).toBe(201);
    expect(rb.json().id).not.toBe(ra.json().id);
    const other = await t.app.inject({ method: 'POST', url: '/api/v1/tags', headers: { ...a.headers, 'idempotency-key': key }, payload: { name: 'x' } });
    expect(other.statusCode).toBe(409);

    const bad = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: { ...a.headers, 'idempotency-key': 'k-0003-invalid' }, payload: { ...expense, amountPaise: -1 } });
    expect(bad.statusCode).toBe(400);
    const fixed = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: { ...a.headers, 'idempotency-key': 'k-0003-invalid' }, payload: expense });
    expect(fixed.statusCode).toBe(201);
    expect(fixed.headers['idempotent-replay']).toBeUndefined();
  });

  it('works for multipart uploads (receipt photo after an expense)', async () => {
    const { headers } = await t.bearer('a@home.test');
    const e = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers, payload: expense });
    const b = 'xBOUNDARYx';
    const body = Buffer.concat([
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="entityType"\r\n\r\nexpense\r\n--${b}\r\nContent-Disposition: form-data; name="entityId"\r\n\r\n${e.json().id}\r\n`),
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="r.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    const send = () => t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...headers, 'idempotency-key': 'k-0005-upload', 'content-type': `multipart/form-data; boundary=${b}` }, payload: body });
    const first = await send();
    expect(first.statusCode).toBe(201);
    const again = await send();
    expect(again.statusCode).toBe(201);
    expect(again.json().id).toBe(first.json().id);
    const list = await t.app.inject({ url: `/api/v1/attachments?entityType=expense&entityId=${e.json().id}`, headers });
    expect(list.json()).toHaveLength(1);
  });

  it('concurrent requests with the same key run the handler once', async () => {
    const { headers } = await t.bearer('a@home.test');
    const h = { ...headers, 'idempotency-key': 'k-0006-concurrent' };
    const body = { ...expense, description: 'Concurrent once' };
    const rs = await Promise.all([1, 2, 3, 4].map(() => t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: h, payload: body })));
    expect(rs.filter((r) => r.statusCode === 201).length).toBeGreaterThanOrEqual(1);
    expect(rs.every((r) => r.statusCode === 201 || r.statusCode === 409)).toBe(true);
    const list = await t.app.inject({ url: '/api/v1/expenses/?q=Concurrent%20once', headers });
    expect(list.json().items).toHaveLength(1);
    const after = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: h, payload: body });
    expect(after.statusCode).toBe(201);
    expect(after.headers['idempotent-replay']).toBe('true');
  });

  it('a request that fails in the handler releases the key', async () => {
    const { headers } = await t.bearer('a@home.test');
    const h = { ...headers, 'idempotency-key': 'k-0007-release' };
    const missing = await t.app.inject({ method: 'POST', url: '/api/v1/reminders/999999/done', headers: h });
    expect(missing.statusCode).toBe(404);
    const again = await t.app.inject({ method: 'POST', url: '/api/v1/reminders/999999/done', headers: h });
    expect(again.statusCode).toBe(404);
    expect(again.headers['idempotent-replay']).toBeUndefined();
  });

  it('rejects a malformed key and ignores the header on anonymous requests', async () => {
    const { headers } = await t.bearer('a@home.test');
    const r = await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: { ...headers, 'idempotency-key': 'bad key!' }, payload: expense });
    expect(r.statusCode).toBe(400);
    const anon = await t.app.inject({ method: 'POST', url: '/api/v1/auth/token', headers: { 'idempotency-key': 'k-0004-anonymous' }, payload: { email: 'a@home.test', password: 'wrong', deviceName: 'x' } });
    expect(anon.statusCode).toBe(401);
  });
});
