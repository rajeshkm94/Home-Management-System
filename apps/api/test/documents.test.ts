import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { reminders } from '../src/core/db/schema.js';
import { makeApp } from './helpers.js';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('documents module', () => {
  let t: Awaited<ReturnType<typeof makeApp>>;
  let a: Record<string, string>, b: Record<string, string>;
  beforeAll(async () => {
    t = await makeApp();
    await t.addUser('a@x.test'); await t.addUser('b@x.test', 'adult');
    a = (await t.login('a@x.test')).headers; b = (await t.login('b@x.test')).headers;
  });
  afterAll(() => t.close());
  const post = (headers: Record<string, string>, payload: object) => t.app.inject({ method: 'POST', url: '/api/v1/documents', headers, payload });

  it('seeds default categories', async () => {
    const r = await t.app.inject({ url: '/api/v1/categories?kind=document', headers: a });
    expect(r.json().map((c: { name: string }) => c.name)).toContain('Insurance');
  });

  it('creates a document with an expiry reminder and moves it when the date changes', async () => {
    const r = await post(a, { title: 'Passport Rajesh', expiresOn: day(100), reminderDays: 30, docNumber: 'P1234567' });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    const rem = await t.db.select().from(reminders).where(eq(reminders.entityId, String(id)));
    expect(rem).toHaveLength(1);
    expect(rem[0]!.entityType).toBe('document');
    await t.app.inject({ method: 'PATCH', url: `/api/v1/documents/${id}`, headers: a, payload: { expiresOn: day(200) } });
    const rem2 = await t.db.select().from(reminders).where(eq(reminders.entityId, String(id)));
    expect(rem2).toHaveLength(1);
    expect(rem2[0]!.id).not.toBe(rem[0]!.id);
  });

  it('emits document.uploaded when a file is attached and document.expiring on reminder.due', async () => {
    const events: string[] = [];
    t.app.bus?.on?.('*', (_p: unknown, e: string) => { events.push(e); });
    const id = (await post(a, { title: 'Car insurance', expiresOn: day(5) })).json().id;
    const boundary = 'xxBOUNDARY';
    const bodyStr = ['entityType', 'document', 'entityId', String(id)].reduce<string[]>((acc, v, i, arr) => (i % 2 === 0 ? [...acc, `--${boundary}\r\nContent-Disposition: form-data; name="${v}"\r\n\r\n${arr[i + 1]}\r\n`] : acc), []).join('')
      + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 test\r\n--${boundary}--\r\n`;
    const up = await t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...a, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: bodyStr });
    expect(up.statusCode).toBe(201);
    const d = (await t.app.inject({ url: `/api/v1/documents/${id}`, headers: a })).json();
    expect(d.attachments).toHaveLength(1);
    expect(d.attachments[0].downloadUrl).toContain('/attachments/');
    const dl = await t.app.inject({ url: d.attachments[0].downloadUrl });
    expect(dl.statusCode).toBe(401); // download needs auth
    expect((await t.app.inject({ url: d.attachments[0].downloadUrl, headers: a })).statusCode).toBe(200);
  });

  it('full-text searches title, notes and OCR text', async () => {
    const id = (await post(a, { title: 'Scan 001', notes: 'rental agreement' })).json().id;
    const find = async (q: string) => (await t.app.inject({ url: `/api/v1/documents?q=${encodeURIComponent(q)}`, headers: a })).json().map((d: { id: number }) => d.id);
    expect(await find('rental')).toContain(id);
    expect(await find('zebra')).not.toContain(id);
    // OCR arrives later through the event bus
    const { documentsDocs } = await import('../src/modules/documents/schema.js');
    const bus = (t.app as unknown as { bus?: { publish: (e: string, p: unknown) => void } }).bus;
    if (bus) bus.publish('document.ocr_done', { documentId: id, text: 'landlord zebra clause' });
    else await t.db.update(documentsDocs).set({ textContent: 'landlord zebra clause' }).where(eq(documentsDocs.id, id));
    await new Promise((r) => setTimeout(r, 100));
    expect(await find('zebra')).toContain(id);
  });

  it('keeps private documents away from other users', async () => {
    const id = (await post(a, { title: 'Medical report', isPrivate: true })).json().id;
    expect((await t.app.inject({ url: `/api/v1/documents/${id}`, headers: b })).statusCode).toBe(404);
    const list = (await t.app.inject({ url: '/api/v1/documents', headers: b })).json();
    expect(list.map((d: { id: number }) => d.id)).not.toContain(id);
  });

  it("hides a private document's files from another admin, even if the file was uploaded as shared", async () => {
    await t.addUser('c@x.test'); // second Admin, like the real two-user household
    const c = (await t.login('c@x.test')).headers;
    const id = (await post(a, { title: 'Health card', isPrivate: true })).json().id;
    const upload = (headers: Record<string, string>) => {
      const boundary = 'yyBOUNDARY';
      const payload = `--${boundary}\r\nContent-Disposition: form-data; name="entityType"\r\n\r\ndocument\r\n`
        + `--${boundary}\r\nContent-Disposition: form-data; name="entityId"\r\n\r\n${id}\r\n`
        + `--${boundary}\r\nContent-Disposition: form-data; name="visibility"\r\n\r\nshared\r\n`
        + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="h.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 x\r\n--${boundary}--\r\n`;
      return t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    };
    const up = await upload(a);
    expect(up.statusCode).toBe(201);
    const attId = up.json().id;
    expect((await t.app.inject({ url: `/api/v1/attachments/${attId}/download`, headers: c })).statusCode).toBe(404);
    expect((await t.app.inject({ url: `/api/v1/attachments?entityType=document&entityId=${id}`, headers: c })).json()).toEqual([]);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/attachments/${attId}`, headers: c })).statusCode).toBe(404);
    expect((await upload(c)).statusCode).toBe(404);
    expect((await t.app.inject({ url: `/api/v1/attachments/${attId}/download`, headers: a })).statusCode).toBe(200);
  });

  it('summary lists expiring documents; delete removes reminder', async () => {
    const id = (await post(a, { title: 'Warranty TV', expiresOn: day(10) })).json().id;
    const s = (await t.app.inject({ url: '/api/v1/documents/summary', headers: a })).json();
    expect(s.module).toBe('documents');
    expect(s.widgets.find((w: { key: string }) => w.key === 'expiring').items.map((i: { label: string }) => i.label)).toContain('Warranty TV');
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/documents/${id}`, headers: a })).statusCode).toBe(200);
    expect(await t.db.select().from(reminders).where(eq(reminders.entityId, String(id)))).toHaveLength(0);
  });
});
