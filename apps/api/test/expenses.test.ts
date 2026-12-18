import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateDue } from '../src/modules/expenses/recurring.js';
import { parseAmountPaise, parseCsv, parseDate } from '../src/modules/expenses/csv.js';
import { makeApp } from './helpers.js';

type T = Awaited<ReturnType<typeof makeApp>>;
let t: T; let a: Record<string, string>; let b: Record<string, string>;
const U = '/api/v1/expenses';
const today = new Date(); const pad = (n: number) => String(n).padStart(2, '0');
const ym = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;

beforeAll(async () => {
  t = await makeApp();
  await t.addUser('a@x.test'); await t.addUser('b@x.test');
  a = (await t.login('a@x.test')).headers; b = (await t.login('b@x.test')).headers;
});
afterAll(async () => { await t.close(); });

const post = (url: string, payload: unknown, headers = a) => t.app.inject({ method: 'POST', url: `${U}${url}`, headers, payload: payload as object });
const get = (url: string, headers = a) => t.app.inject({ url: `${U}${url}`, headers });

describe('csv helpers', () => {
  it('parses quotes and amounts and dates', () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n', ',')).toEqual([['a', 'b'], ['x, y', 'he said "hi"']]);
    expect(parseAmountPaise('₹ 1,234.50')).toBe(123450);
    expect(parseAmountPaise('')).toBe(0);
    expect(parseAmountPaise('abc')).toBeNull();
    expect(parseDate('05/03/2026', 'DD/MM/YYYY')).toBe('2026-03-05');
    expect(parseDate('31/02/2026', 'DD/MM/YYYY')).toBeNull();
    expect(parseDate('05-Mar-2026', 'DD-MMM-YYYY')).toBe('2026-03-05');
  });
});

describe('expenses', () => {
  it('requires login', async () => { expect((await t.app.inject({ url: `${U}/` })).statusCode).toBe(401); });

  it('creates, lists, updates, deletes', async () => {
    const cats = (await t.app.inject({ url: '/api/v1/categories?kind=expense', headers: a })).json() as { id: number; name: string }[];
    expect(cats.length).toBeGreaterThan(5);
    const groceries = cats.find((c) => c.name === 'Groceries')!;
    const r = await post('/', { amountPaise: 123456, spentOn: `${ym}-02`, description: 'Weekly veg', categoryId: groceries.id, paymentMethod: 'upi' });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    const list = (await get(`/?categoryId=${groceries.id}`)).json();
    expect(list.total).toBe(1); expect(list.totalPaise).toBe(123456);
    expect((await t.app.inject({ method: 'PATCH', url: `${U}/${id}`, headers: a, payload: { amountPaise: 5000 } })).json().amountPaise).toBe(5000);
    expect((await post('/', { amountPaise: 100, spentOn: `${ym}-02`, description: 'x', categoryId: 99999 })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'DELETE', url: `${U}/${id}`, headers: a })).statusCode).toBe(200);
    expect((await get(`/${id}`)).statusCode).toBe(404);
  });

  it('keeps private expenses private to their creator', async () => {
    const r = await post('/', { amountPaise: 9900, spentOn: `${ym}-03`, description: 'surprise gift', isPrivate: true });
    const id = r.json().id;
    expect((await get(`/${id}`, b)).statusCode).toBe(404);
    expect((await get('/?q=surprise', b)).json().total).toBe(0);
    expect((await get('/?q=surprise', a)).json().total).toBe(1);
    expect((await get('/export?format=json', b)).body).not.toContain('surprise');
    expect((await get('/summary', b)).body).not.toContain('surprise');
  });

  it('budget vs actual and summary', async () => {
    const cats = (await t.app.inject({ url: '/api/v1/categories?kind=expense', headers: a })).json() as { id: number; name: string }[];
    const fuel = cats.find((c) => c.name === 'Fuel')!;
    await post('/', { amountPaise: 250000, spentOn: `${ym}-04`, description: 'petrol', categoryId: fuel.id });
    expect((await t.app.inject({ method: 'PUT', url: `${U}/budgets/${fuel.id}`, headers: a, payload: { amountPaise: 500000 } })).statusCode).toBe(200);
    const rep = (await get(`/report/month?month=${ym}`)).json();
    const line = rep.categories.find((c: { categoryId: number }) => c.categoryId === fuel.id);
    expect(line).toMatchObject({ spentPaise: 250000, budgetPaise: 500000, usedPercent: 50 });
    expect(rep.budgetUsedPercent).toBe(50);
    const s = (await get('/summary')).json();
    expect(s.module).toBe('expenses');
    expect(s.widgets.map((w: { key: string }) => w.key)).toEqual(['month-spend', 'budget-used', 'recent']);
    expect(s.widgets[1].value).toBe('50%');
    const trend = (await get('/report/trend?months=3')).json();
    expect(trend).toHaveLength(3); expect(trend[2].month).toBe(ym);
  });

  it('recurring expenses generate once per occurrence', async () => {
    const r = await post('/recurring', { description: 'Netflix', amountPaise: 64900, rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: `${today.getFullYear() - 1}-01-01` });
    expect(r.statusCode).toBe(201);
    const first = (await get('/?q=Netflix&limit=500')).json();
    expect(first.total).toBeGreaterThanOrEqual(12);
    const n = first.total;
    expect(await generateDue(t.db, { publish() { /* noop */ } } as never, `${ym}-28`)).toBe(0);   // idempotent
    expect((await get('/?q=Netflix&limit=500')).json().total).toBe(n);
    expect((await post('/recurring', { description: 'bad', amountPaise: 1, rrule: 'FREQ=HOURLY', startDate: `${ym}-01` })).statusCode).toBe(400);
    expect(t.jobs.schedules.has('expenses.generate-recurring')).toBe(true);
  });

  it('imports a bank CSV with column mapping and skips duplicates', async () => {
    const csv = 'Txn Date,Narration,Withdrawal Amt.,Deposit Amt.\n05/01/2025,"UPI-SWIGGY, BLR",450.00,\n06/01/2025,SALARY,,50000\n07/01/2025,ELECTRIC BILL,"1,200.00",\n07/01/2025,bad date row,x,\n';
    const prev = (await post('/import/preview', { csv })).json();
    expect(prev.headers).toHaveLength(4);
    expect(prev.suggestedMapping).toMatchObject({ date: 0, description: 1, debit: 2, credit: 3 });
    const body = { csv, mapping: { date: 0, description: 1, debit: 2, credit: 3 }, dateFormat: 'DD/MM/YYYY' };
    const dry = (await post('/import/commit', { ...body, dryRun: true })).json();
    expect(dry).toMatchObject({ imported: 0, duplicates: 0, skipped: 1 });
    expect(dry.errors).toHaveLength(1);
    const run = (await post('/import/commit', body)).json();
    expect(run).toMatchObject({ imported: 2, duplicates: 0 });
    const again = (await post('/import/commit', body)).json();
    expect(again).toMatchObject({ imported: 0, duplicates: 2 });
    expect((await get('/?from=2025-01-01&to=2025-01-31')).json().totalPaise).toBe(45000 + 120000 + 64900) /* + recurring Netflix on Jan 1 */;
  });

  it('exports CSV (formula-safe) and JSON', async () => {
    await post('/', { amountPaise: 100, spentOn: `${ym}-05`, description: '=HYPERLINK("x")' });
    const csv = await get('/export?format=csv');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')[0]).toBe('id,date,amount,description,category,payer,paymentMethod,merchant,notes,private');
    expect(csv.body).toContain(`'=HYPERLINK`);
    const json = (await get('/export?format=json')).json();
    expect(Array.isArray(json)).toBe(true);
  });
});
