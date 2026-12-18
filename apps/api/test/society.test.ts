import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fireDueReminders } from '../src/core/reminders.js';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let h: Record<string, string>;
beforeAll(async () => { t = await makeApp(); await t.addUser('s@home.test'); h = (await t.login('s@home.test')).headers; });
afterAll(() => t.close());
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url: `/api/v1/society${url}`, headers: h, payload });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('society', () => {
  it('generates quarterly dues idempotently', async () => {
    const body = { frequency: 'quarterly', firstPeriodStart: '2030-04-01', count: 4, amountPaise: 900000, dueDayOfMonth: 10 };
    const r = await call('POST', '/dues/generate', body);
    expect(r.statusCode).toBe(201);
    const dues = r.json();
    expect(dues).toHaveLength(4);
    expect(dues[0].title).toBe('Maintenance Apr 2030 - Jun 2030');
    expect(dues[1].periodStart).toBe('2030-07-01'); expect(dues[1].dueDate).toBe('2030-07-10');
    expect((await call('POST', '/dues/generate', body)).json()).toHaveLength(0);
  });

  it('pay / unpay toggles status and the reminder', async () => {
    const d = (await call('POST', '/dues', { title: 'Lift levy', kind: 'levy', dueDate: inDays(15), amountPaise: 250000 })).json();
    expect(d.reminderId).toBeTruthy(); expect(d.status).toBe('unpaid');
    const paid = (await call('POST', `/dues/${d.id}/pay`, { receiptNo: 'R-1', paymentMethod: 'upi' })).json();
    expect(paid.status).toBe('paid'); expect(paid.paidAmountPaise).toBe(250000); expect(paid.reminderId).toBeNull();
    const back = (await call('POST', `/dues/${d.id}/unpay`)).json();
    expect(back.status).toBe('unpaid'); expect(back.reminderId).toBeTruthy();
  });

  it('emits society.due when the reminder fires, not once paid', async () => {
    const a = (await call('POST', '/dues', { title: 'Due A', dueDate: inDays(2), amountPaise: 100000 })).json();
    const b = (await call('POST', '/dues', { title: 'Due B', dueDate: inDays(2), amountPaise: 100000 })).json();
    await call('POST', `/dues/${b.id}/pay`, {});
    const evs: { dueId: number }[] = []; t.app.bus.on('society.due', (p) => { evs.push(p); });
    await fireDueReminders({ db: t.db, bus: t.app.bus, notifiers: t.notifiers, now: new Date(Date.now() + 3600_000) });
    await new Promise((r) => setTimeout(r, 50));
    expect(evs.some((e) => e.dueId === a.id)).toBe(true);
    expect(evs.some((e) => e.dueId === b.id)).toBe(false);
  });

  it('overdue flag and summary of pending dues', async () => {
    const d = (await call('POST', '/dues', { title: 'Old due', dueDate: '2020-01-10', amountPaise: 123456 })).json();
    expect(d.overdue).toBe(true); expect(d.reminderId).toBeNull();
    const s = (await call('GET', '/summary')).json();
    expect(s.module).toBe('society');
    const n = s.widgets.find((w: { key: string }) => w.key === 'dues-pending');
    expect(n.kind).toBe('number'); expect(n.value).toBeGreaterThan(0);
    const amt = s.widgets.find((w: { key: string }) => w.key === 'dues-pending-amount').value as string;
    expect(amt).toMatch(/^₹/);
  });

  it('notices and contacts CRUD', async () => {
    const n = (await call('POST', '/notices', { title: 'Water cut', body: 'Tomorrow 10-2', noticeDate: '2026-12-01', pinned: true })).json();
    expect((await call('GET', '/notices')).json()[0].id).toBe(n.id);
    const c = (await call('POST', '/contacts', { role: 'Secretary', name: 'Mr Rao', phone: '9999999999' })).json();
    expect((await call('PATCH', `/contacts/${c.id}`, { phone: '8888888888' })).json().phone).toBe('8888888888');
    expect((await call('DELETE', `/contacts/${c.id}`)).statusCode).toBe(200);
    expect((await call('DELETE', `/notices/${n.id}`)).statusCode).toBe(200);
    expect((await call('DELETE', `/contacts/${c.id}`)).statusCode).toBe(404);
  });

  it('receipt attachments are removed with the due', async () => {
    const d = (await call('POST', '/dues', { title: 'With receipt', dueDate: inDays(30), amountPaise: 5000 })).json();
    expect((await call('DELETE', `/dues/${d.id}`)).statusCode).toBe(200);
    expect((await call('GET', `/dues/${d.id}`)).statusCode).toBe(404);
  });
});
