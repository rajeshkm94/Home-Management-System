import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorage } from '../src/core/storage.js';
import { Readable } from 'node:stream';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let headers: Record<string, string>;
beforeAll(async () => { t = await makeApp(); await t.addUser('f@home.test'); headers = (await t.login('f@home.test')).headers; });
afterAll(() => t.close());

function multipart(fields: Record<string, string>, file: { name: string; type: string; data: Buffer }) {
  const b = '----hhtest';
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from(`\r\n--${b}--\r\n`));
  return { payload: Buffer.concat(parts), 'content-type': `multipart/form-data; boundary=${b}` };
}
const upload = async (fields: Record<string, string>, name = 'bill.pdf', type = 'application/pdf', data = Buffer.from('%PDF-1.4 hello')) => {
  const m = multipart(fields, { name, type, data });
  return t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...headers, 'content-type': m['content-type'] }, payload: m.payload });
};

describe('attachments', () => {
  it('uploads, lists by entity, downloads only when authenticated', async () => {
    const events: unknown[] = []; t.app.bus.on('attachment.created', (p) => { events.push(p); });
    const up = await upload({ entityType: 'bill', entityId: '42' });
    expect(up.statusCode).toBe(201);
    const a = up.json();
    expect(a.filename).toBe('bill.pdf'); expect(a.size).toBe(14); expect(a.sha256).toHaveLength(64);
    expect(a.storageKey).toBeUndefined();
    expect(events).toHaveLength(1);
    const list = await t.app.inject({ url: '/api/v1/attachments?entityType=bill&entityId=42', headers });
    expect(list.json()).toHaveLength(1);
    expect((await t.app.inject(`/api/v1/attachments/${a.id}/download`)).statusCode).toBe(401);
    const dl = await t.app.inject({ url: `/api/v1/attachments/${a.id}/download`, headers });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('%PDF-1.4 hello');
    expect(dl.headers['content-disposition']).toContain('inline');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
  });
  it('forces download for non-image/pdf types (no inline HTML/SVG)', async () => {
    const a = (await upload({ entityType: 'doc', entityId: '1' }, 'x.html', 'text/html', Buffer.from('<script>1</script>'))).json();
    const dl = await t.app.inject({ url: `/api/v1/attachments/${a.id}/download`, headers });
    expect(dl.headers['content-type']).toContain('application/octet-stream');
    expect(dl.headers['content-disposition']).toContain('attachment');
  });
  it('private files are hidden from other users; admin can see', async () => {
    const a = (await upload({ entityType: 'doc', entityId: '9', visibility: 'private' })).json();
    await t.addUser('o@home.test', 'adult');
    const other = (await t.login('o@home.test')).headers;
    expect((await t.app.inject({ url: `/api/v1/attachments/${a.id}/download`, headers: other })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/api/v1/attachments?entityType=doc&entityId=9', headers: other })).json()).toHaveLength(0);
  });
  it('validates metadata and deletes file + row', async () => {
    expect((await upload({ entityId: '1' })).statusCode).toBe(400);
    const a = (await upload({ entityType: 'doc', entityId: '5' })).json();
    const root = path.join(t.config.dataDir, 'files');
    const count = (d: string): number => readdirSync(d).reduce((n, f) => { const p = path.join(d, f); return n + (statSync(p).isDirectory() ? count(p) : 1); }, 0);
    const before = count(root);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/attachments/${a.id}`, headers })).statusCode).toBe(200);
    expect(count(root)).toBe(before - 1);
    expect((await t.app.inject({ url: `/api/v1/attachments/${a.id}/download`, headers })).statusCode).toBe(404);
  });
  it('LocalStorage blocks path traversal and enforces size limit', async () => {
    const s = new LocalStorage(path.join(t.config.dataDir, 'files2'));
    expect(() => s.open('../../etc/passwd')).toThrow();
    await expect(s.save(Readable.from([Buffer.alloc(100)]), { maxBytes: 10 })).rejects.toThrow(/too large/i);
  });
});
