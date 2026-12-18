import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachments, reminders } from '../src/core/db/schema.js';
import { ocr } from '../src/modules/bills/index.js';
import { StaticOcrProvider } from '../src/modules/bills/ocr.js';
import { findAmountPaise, findDate, normalizeProvider, parseBillText, providerCode } from '../src/modules/bills/parse.js';
import { makeApp } from './helpers.js';

const TPCODL = `TP CENTRAL ODISHA DISTRIBUTION LIMITED (TPCODL)
Consumer No: 2105012345  Bill Date: 05/03/2026
Billing Period : 01-02-2026 to 28-02-2026
Meter Reading   Units Consumed : 1,245.50 kWh
Current Bill Amount 8,400.00
Total Amount Payable Rs. 9,876.50
Due Date: 20-Mar-2026`;

describe('bill text parser', () => {
  it('reads an Indian electricity bill (TPCODL style)', () => {
    const p = parseBillText(TPCODL);
    expect(p).toMatchObject({ provider: 'TPCODL', billType: 'electricity', consumerNo: '2105012345', units: 1245.5, amountPaise: 987650, dueDate: '2026-03-20', billDate: '2026-03-05', periodStart: '2026-02-01', periodEnd: '2026-02-28' });
  });
  it('reads Tata Power / OESCOM style labels and lakh grouping', () => {
    const p = parseBillText('Tata Power Mumbai\nCA No. 150012345678\nUnits Consumed 310\nNet Amount Payable ₹ 1,23,456.00\nLast Date of Payment 7 April 2026');
    expect(p).toMatchObject({ provider: 'Tata Power', units: 310, amountPaise: 12345600, dueDate: '2026-04-07', consumerNo: '150012345678' });
    expect(parseBillText('OESCOM bill\nTotal Amount Payable 540\nDue date 15.01.26').dueDate).toBe('2026-01-15');
  });
  it('maps provider names to short codes', () => {
    const cases: [string, string][] = [
      ['TP Central Odisha Distribution Ltd', 'TPCODL'], ['TPCODL', 'TPCODL'], ['Tata Power Central Odisha Distribution Limited', 'TPCODL'], ['CESU', 'TPCODL'],
      ['TP Western Odisha Distribution Limited', 'TPWODL'], ['tpwodl', 'TPWODL'], ['WESCO Utility', 'TPWODL'],
      ['TP Northern Odisha Distribution Ltd', 'TPNODL'], ['TPNODL', 'TPNODL'],
      ['TP Southern Odisha Distribution Ltd', 'TPSODL'], ['TPSODL', 'TPSODL'],
      ['Tata Power-DDL', 'TPDDL'], ['Tata Power Company Ltd, Mumbai', 'Tata Power'], ['tata  power', 'Tata Power'],
      ['BESCOM', 'BESCOM'], ['Bangalore Electricity Supply Company', 'BESCOM'],
      ['MSEDCL', 'MSEDCL'], ['Mahavitaran', 'MSEDCL'], ['BSES Rajdhani Power Ltd', 'BRPL'], ['BSES Yamuna', 'BYPL'],
      ['Adani Electricity Mumbai Ltd', 'AEML'], ['TANGEDCO', 'TNPDCL'], ['KSEB', 'KSEB'], ['TSSPDCL', 'TGSPDCL'], ['CESC Limited', 'CESC'],
      ['Indraprastha Gas Limited', 'IGL'], ['Mahanagar Gas', 'MGL'], ['Reliance Jio Infocomm', 'Jio'], ['Airtel Xstream Fiber', 'Airtel'],
    ];
    for (const [input, code] of cases) expect([input, normalizeProvider(input)]).toEqual([input, code]);
    expect(providerCode('TP Western Odisha Distribution Ltd')).toEqual({ name: 'TPWODL', type: 'electricity' });
    // unknown names pass through trimmed; words that merely contain a code do not match
    expect(normalizeProvider('  Society  Water Board ')).toBe('Society Water Board');
    expect(providerCode('Bestway Traders')).toBeNull();
    expect(providerCode('output central odisha')).toBeNull();
  });
  it('parses regional Odisha discom bills without mixing them up', () => {
    expect(parseBillText('TP WESTERN ODISHA DISTRIBUTION LIMITED\nConsumer No: 31012345678\nTotal Amount Payable 1,200.00').provider).toBe('TPWODL');
    expect(parseBillText('TP Southern Odisha Distribution Ltd\nAmount Payable 640').provider).toBe('TPSODL');
    expect(parseBillText('TATA POWER NORTHERN ODISHA\nNet Payable 410').provider).toBe('TPNODL');
  });
  it('returns nulls for junk and never throws', () => {
    expect(parseBillText('hello world')).toMatchObject({ amountPaise: null, dueDate: null, units: null, provider: null });
    expect(findDate('31/02/2026')).toBeNull();
    expect(findAmountPaise('Rs. 12,34,567.5')).toBe(123456750);
  });
});

let t: Awaited<ReturnType<typeof makeApp>>;
let headers: Record<string, string>;
beforeAll(async () => { t = await makeApp(); await t.addUser('b@home.test'); headers = (await t.login('b@home.test')).headers; });
afterAll(() => t.close());
const api = (method: string, url: string, payload?: object, h = headers) => t.app.inject({ method: method as 'GET', url: `/api/v1/bills${url}`, headers: h, payload });
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

function multipart(fields: Record<string, string>, data: Buffer) {
  const b = '----bills';
  const parts: Buffer[] = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="bill.png"\r\nContent-Type: image/png\r\n\r\n`), data, Buffer.from(`\r\n--${b}--\r\n`));
  return { payload: Buffer.concat(parts), 'content-type': `multipart/form-data; boundary=${b}` };
}
const upload = (scanId: number, h = headers) => {
  const m = multipart({ entityType: 'bill_scan', entityId: String(scanId) }, Buffer.from('fake-png'));
  return t.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { ...h, 'content-type': m['content-type'] }, payload: m.payload });
};
const settle = () => new Promise((r) => setTimeout(r, 150));   // bus handlers are fire-and-forget

describe('bills: scan -> OCR -> confirm', () => {
  it('uploads, runs OCR via the queue, pre-fills, saves on confirm and links the file', async () => {
    ocr.provider = new StaticOcrProvider(TPCODL);
    const events: string[] = []; t.app.bus.on('bill.*', (_p, e) => { events.push(e); });
    const scan = (await api('POST', '/scans')).json();
    expect(scan.status).toBe('awaiting_upload');
    expect((await upload(scan.id)).statusCode).toBe(201);
    await settle();
    expect(t.jobs.sent.some((j) => j.queue === 'bills.ocr')).toBe(true);
    expect((await api('GET', `/scans/${scan.id}`)).json().status).toBe('queued');
    await t.jobs.run('bills.ocr', { scanId: scan.id });
    const done = (await api('GET', `/scans/${scan.id}`)).json();
    expect(done.status).toBe('done');
    expect(done.parsed.amountPaise).toBe(987650);

    const p = done.parsed;
    const create = await api('POST', '/items', { scanId: scan.id, billType: p.billType, provider: p.provider, consumerNo: p.consumerNo, units: p.units, amountPaise: p.amountPaise, dueDate: future(10), billDate: p.billDate, periodEnd: p.periodEnd });
    expect(create.statusCode).toBe(201);
    const bill = create.json();
    expect(bill.reminderId).toBeGreaterThan(0);
    const [att] = await t.db.select().from(attachments);
    expect(att).toMatchObject({ entityType: 'bill', entityId: String(bill.id) });
    expect(events).toContain('bill.uploaded');
    expect(await t.db.select().from(reminders)).toHaveLength(1);
  });

  it('degrades gracefully when tesseract is missing', async () => {
    ocr.provider = new StaticOcrProvider(null);
    expect((await api('GET', '/ocr/status')).json().available).toBe(false);
    const scan = (await api('POST', '/scans')).json();
    await upload(scan.id); await settle();
    await t.jobs.run('bills.ocr', { scanId: scan.id });
    const s = (await api('GET', `/scans/${scan.id}`)).json();
    expect(s.status).toBe('unavailable');
    expect(s.error).toMatch(/manually/);
    // manual entry still works
    expect((await api('POST', '/items', { provider: 'Manual Co', amountPaise: 50000, dueDate: future(5) })).statusCode).toBe(201);
  });

  it('marks a scan failed when OCR throws, and scans are private to their creator', async () => {
    ocr.provider = { name: 'boom', available: async () => true, recognize: async () => { throw new Error('bad image'); } };
    const scan = (await api('POST', '/scans')).json();
    await upload(scan.id); await settle();
    await t.jobs.run('bills.ocr', { scanId: scan.id });
    expect((await api('GET', `/scans/${scan.id}`)).json()).toMatchObject({ status: 'failed' });
    await t.addUser('o@home.test', 'adult');
    const other = (await t.login('o@home.test')).headers;
    expect((await api('GET', `/scans/${scan.id}`, undefined, other)).statusCode).toBe(404);
  });
});

describe('bills: lifecycle, FY, stats, summary', () => {
  it('pay / unpay drives reminder and events; edit due date re-syncs reminder', async () => {
    const paid: unknown[] = []; t.app.bus.on('bill.paid', (p) => { paid.push(p); });
    const b = (await api('POST', '/items', { provider: 'Airtel', billType: 'internet', amountPaise: 99900, dueDate: future(20) })).json();
    expect(b.fy).toMatch(/^\d{4}-\d{2}$/); expect(b.overdue).toBe(false);
    const moved = (await api('PATCH', `/items/${b.id}`, { dueDate: future(30) })).json();
    expect(moved.reminderId).not.toBe(b.reminderId);
    const p = (await api('POST', `/items/${b.id}/pay`, { paymentMethod: 'UPI' })).json();
    expect(p).toMatchObject({ status: 'paid', paidAmountPaise: 99900, reminderId: null });
    await settle(); expect(paid).toHaveLength(1);
    const un = (await api('POST', `/items/${b.id}/unpay`)).json();
    expect(un.status).toBe('unpaid'); expect(un.reminderId).toBeGreaterThan(0);
  });

  it('keeps hand-typed provider names exactly as entered (only OCR results are mapped to short codes)', async () => {
    const b = (await api('POST', '/items', { provider: 'Airtel Xstream Fiber', billType: 'internet', amountPaise: 99900, dueDate: future(10) })).json();
    expect(b.provider).toBe('Airtel Xstream Fiber');
  });

  it('relays reminder.due for a bill as bill.due', async () => {
    const b = (await api('POST', '/items', { provider: 'Jio', billType: 'mobile', amountPaise: 29900, dueDate: future(3) })).json();
    const due: unknown[] = []; t.app.bus.on('bill.due', (p) => { due.push(p); });
    t.app.bus.publish('reminder.due', { reminderId: b.reminderId, ownerUserId: 1, title: 'x', entityType: 'bill', entityId: String(b.id) });
    await settle();
    expect(due).toEqual([{ billId: b.id, provider: 'Jio', dueDate: future(3), amountPaise: 29900 }]);
  });

  it('filters by FY (Apr-Mar) and builds monthly trend series', async () => {
    const mk = (billDate: string, units: number, amountPaise: number) => api('POST', '/items', { provider: 'TPCODL', billType: 'electricity', billDate, dueDate: billDate, units, amountPaise });
    await mk('2024-03-31', 100, 50000); await mk('2024-04-01', 200, 100000); await mk('2024-04-20', 50, 20000); await mk('2025-03-31', 300, 150000);
    const fy = (await api('GET', '/items?fy=2024-25&type=electricity&q=tpc')).json();
    expect(fy.map((b: { billDate: string }) => b.billDate).sort()).toEqual(['2024-04-01', '2024-04-20', '2025-03-31']);
    const st = (await api('GET', '/stats?fy=2024-25&type=electricity')).json();
    expect(st.series).toHaveLength(12);
    expect(st.series[0]).toMatchObject({ month: '2024-04', units: 250, amountPaise: 120000, count: 2 });
    expect(st.series[11]).toMatchObject({ month: '2025-03', units: 300 });
    expect(st.totals).toMatchObject({ count: 3, units: 550, amountPaise: 270000, avgPerUnitPaise: Math.round(270000 / 550) });
    expect(st.providers).toContain('TPCODL');
  });

  it('private bills are visible only to their creator; summary has the contract shape', async () => {
    const mine = (await api('POST', '/items', { provider: 'Secret Co', amountPaise: 1234500, dueDate: future(2), isPrivate: true })).json();
    await t.addUser('p@home.test', 'adult').catch(() => {});
    const other = (await t.login('p@home.test')).headers;
    expect((await api('GET', `/items/${mine.id}`, undefined, other)).statusCode).toBe(404);
    expect((await api('GET', '/items', undefined, other)).json().some((b: { id: number }) => b.id === mine.id)).toBe(false);
    const s = (await api('GET', '/summary')).json();
    expect(s.module).toBe('bills');
    expect(s.widgets.map((w: { key: string }) => w.key)).toEqual(['bills-unpaid-total', 'bills-unpaid-count', 'bills-due']);
    expect(s.widgets[0].value).toMatch(/^₹/);
    expect(s.widgets[2].items.length).toBeGreaterThan(0);
    const os = (await api('GET', '/summary', undefined, other)).json();
    expect(os.widgets[2].items.some((i: { label: string }) => i.label.includes('Secret'))).toBe(false);
  });

  it('validates input and deletes bill + reminder + file', async () => {
    expect((await api('POST', '/items', { provider: '', amountPaise: 1, dueDate: future(1) })).statusCode).toBe(400);
    expect((await api('POST', '/items', { provider: 'X', amountPaise: 1, dueDate: '31/12/2026' })).statusCode).toBe(400);
    const b = (await api('POST', '/items', { provider: 'Del', amountPaise: 100, dueDate: future(9) })).json();
    expect((await api('DELETE', `/items/${b.id}`)).statusCode).toBe(200);
    expect((await api('GET', `/items/${b.id}`)).statusCode).toBe(404);
    expect((await t.db.select().from(reminders)).some((r) => r.id === b.reminderId)).toBe(false);
  });
});
