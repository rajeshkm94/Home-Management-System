import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
beforeAll(async () => { t = await makeApp(); await t.addUser('a@home.test', 'admin'); await t.addUser('b@home.test', 'admin'); });
afterAll(() => t.close());

function upload(headers: Record<string, string>, entityType: string, entityId: string | number, visibility = 'shared') {
  const b = 'xGUARDx';
  const payload = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="entityType"\r\n\r\n${entityType}\r\n--${b}\r\nContent-Disposition: form-data; name="entityId"\r\n\r\n${entityId}\r\n`),
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="visibility"\r\n\r\n${visibility}\r\n`),
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="r.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${b}` }, payload });
}

describe('attachment guards for expenses and bills', () => {
  it('a shared receipt on a private expense is hidden from other users', async () => {
    const a = await t.bearer('a@home.test');
    const b = await t.bearer('b@home.test');
    const e = (await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: a.headers, payload: { amountPaise: 500, spentOn: '2026-12-01', description: 'Gift', isPrivate: true } })).json();
    const up = await upload(a.headers, 'expense', e.id, 'shared');
    expect(up.statusCode).toBe(201);
    const att = up.json();
    expect((await t.app.inject({ url: `/api/v1/attachments?entityType=expense&entityId=${e.id}`, headers: b.headers })).json()).toHaveLength(0);
    expect((await t.app.inject({ url: `/api/v1/attachments/${att.id}/download`, headers: b.headers })).statusCode).toBe(404);
    expect((await upload(b.headers, 'expense', e.id)).statusCode).toBe(404);
    expect((await t.app.inject({ url: `/api/v1/attachments/${att.id}/download`, headers: a.headers })).statusCode).toBe(200);
    // a shared expense's receipt stays visible to everyone
    const pub = (await t.app.inject({ method: 'POST', url: '/api/v1/expenses/', headers: a.headers, payload: { amountPaise: 500, spentOn: '2026-12-01', description: 'Milk' } })).json();
    await upload(a.headers, 'expense', pub.id);
    expect((await t.app.inject({ url: `/api/v1/attachments?entityType=expense&entityId=${pub.id}`, headers: b.headers })).json()).toHaveLength(1);
    // uploading to an expense that does not exist is refused
    expect((await upload(a.headers, 'expense', 999999)).statusCode).toBe(404);
  });

  it('a bill scan belongs to whoever started it', async () => {
    const a = await t.bearer('a@home.test');
    const b = await t.bearer('b@home.test');
    const scan = (await t.app.inject({ method: 'POST', url: '/api/v1/bills/scans', headers: a.headers })).json();
    expect((await upload(b.headers, 'bill_scan', scan.id)).statusCode).toBe(404);
    expect((await upload(a.headers, 'bill_scan', scan.id)).statusCode).toBe(201);
    expect((await t.app.inject({ url: `/api/v1/attachments?entityType=bill_scan&entityId=${scan.id}`, headers: b.headers })).json()).toHaveLength(0);
  });

  it('a private bill hides its files from other users', async () => {
    const a = await t.bearer('a@home.test');
    const b = await t.bearer('b@home.test');
    const bill = (await t.app.inject({ method: 'POST', url: '/api/v1/bills/items', headers: a.headers, payload: { provider: 'TPCODL', dueDate: '2026-12-30', amountPaise: 150000, isPrivate: true } })).json();
    expect((await upload(a.headers, 'bill', bill.id)).statusCode).toBe(201);
    expect((await t.app.inject({ url: `/api/v1/attachments?entityType=bill&entityId=${bill.id}`, headers: b.headers })).json()).toHaveLength(0);
  });
});
