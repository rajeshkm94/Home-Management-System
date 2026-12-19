import { and, desc, eq, gte, ilike, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { categories, people } from '../../core/db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { validateRule } from '../../core/recurrence.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { formatInr, fromPaise, todayIso } from '../../core/fy.js';
import { DATE_FORMATS, csvCell, detectDelimiter, importHash, parseAmountPaise, parseCsv, parseDate, suggestMapping } from './csv.js';
import { firstOccurrence, generateDue } from './recurring.js';
import { expensesBudgets, expensesExpenses as E, expensesRecurring as R } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap {
    'expense.created': { expenseId: number; amountPaise: number; categoryId: number | null; payerId: number | null; spentOn: string; source: 'manual' | 'import' | 'recurring' };
  }
}

export const METHODS = ['cash', 'upi', 'card', 'credit_card', 'netbanking', 'cheque', 'other'] as const;
const DEFAULT_CATEGORIES = ['Groceries', 'Food & Dining', 'Rent', 'Utilities', 'Transport', 'Fuel', 'Health', 'Education', 'Shopping', 'Entertainment', 'Travel', 'Household', 'Insurance', 'EMI / Loans', 'Subscriptions', 'Other'];

const date = z.iso.date();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const paise = z.number().int().positive().max(2_000_000_000);

const expenseOut = z.object({
  id: z.number(), amountPaise: z.number(), spentOn: z.string(), description: z.string(), categoryId: z.number().nullable(),
  payerId: z.number().nullable(), paymentMethod: z.string(), merchant: z.string().nullable(), notes: z.string().nullable(),
  isPrivate: z.boolean(), recurringId: z.number().nullable(), createdBy: z.number().nullable(), createdAt: z.string(),
});
const expenseBody = z.object({
  amountPaise: paise,
  spentOn: date,
  description: z.string().trim().min(1).max(300),
  categoryId: z.number().int().nullish(),
  payerId: z.number().int().nullish(),
  paymentMethod: z.enum(METHODS).default('upi'),
  merchant: z.string().trim().max(160).nullish(),
  notes: z.string().max(2000).nullish(),
  isPrivate: z.boolean().default(false),
});
const recurringBody = z.object({
  description: z.string().trim().min(1).max(300),
  amountPaise: paise,
  categoryId: z.number().int().nullish(),
  payerId: z.number().int().nullish(),
  paymentMethod: z.enum(METHODS).default('upi'),
  merchant: z.string().trim().max(160).nullish(),
  isPrivate: z.boolean().default(false),
  rrule: z.string().min(5).max(255),
  startDate: date,
  endDate: date.nullish(),
  active: z.boolean().default(true),
});
const recurringOut = z.object({
  id: z.number(), description: z.string(), amountPaise: z.number(), categoryId: z.number().nullable(), payerId: z.number().nullable(),
  paymentMethod: z.string(), merchant: z.string().nullable(), isPrivate: z.boolean(), rrule: z.string(), startDate: z.string(),
  endDate: z.string().nullable(), nextDate: z.string().nullable(), active: z.boolean(), createdBy: z.number().nullable(), createdAt: z.string(),
});
const mappingCol = z.number().int().min(0).nullish();
const importBody = z.object({
  csv: z.string().min(1).max(5_000_000),
  mapping: z.object({ date: z.number().int().min(0), description: z.number().int().min(0), debit: mappingCol, credit: mappingCol, amount: mappingCol }),
  dateFormat: z.enum(DATE_FORMATS).default('DD/MM/YYYY'),
  hasHeader: z.boolean().default(true),
  /** With a single signed "amount" column: treat negatives as spend (default) or positives as spend. */
  spendIsNegative: z.boolean().default(true),
  categoryId: z.number().int().nullish(),
  payerId: z.number().int().nullish(),
  paymentMethod: z.enum(METHODS).default('netbanking'),
  isPrivate: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  return { start: `${m}-01`, end: `${next}-01` };
};
const thisMonth = () => todayIso().slice(0, 7);

export async function register({ app, bus, db, boss, storage, guardAttachments }: ModuleContext) {
  // Receipts follow their expense: a private expense's files are only for its creator (whatever the file's own flag says).
  guardAttachments('expense', async (entityId, user) => {
    const id = Number(entityId);
    if (!Number.isInteger(id)) return false;
    const [e] = await db.select({ isPrivate: E.isPrivate, createdBy: E.createdBy }).from(E).where(eq(E.id, id));
    return !!e && (!e.isPrivate || e.createdBy === user.id);
  });
  /** Private expenses are visible only to the user who created them. */
  const visible = (userId: number) => or(eq(E.isPrivate, false), eq(E.createdBy, userId))!;

  // Default categories (core `categories`, kind "expense"); idempotent, never overwrites edits.
  await db.insert(categories).values(DEFAULT_CATEGORIES.map((name, i) => ({ kind: 'expense', name, sortOrder: i }))).onConflictDoNothing();

  async function checkRefs(categoryId?: number | null, payerId?: number | null) {
    if (categoryId != null) {
      const [c] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, categoryId), eq(categories.kind, 'expense')));
      if (!c) throw new HttpError(400, 'Unknown expense category');
    }
    if (payerId != null) {
      const [p] = await db.select({ id: people.id }).from(people).where(eq(people.id, payerId));
      if (!p) throw new HttpError(400, 'Unknown payer');
    }
  }
  async function load(id: number, userId: number) {
    const [e] = await db.select().from(E).where(and(eq(E.id, id), visible(userId)));
    if (!e) throw notFound('Expense not found');
    return e;
  }
  const catNames = async () => new Map((await db.select().from(categories).where(eq(categories.kind, 'expense'))).map((c) => [c.id, c.name]));

  // ---------------- expenses CRUD ----------------
  const listQuery = z.object({
    from: date.optional(), to: date.optional(), categoryId: z.coerce.number().int().optional(), payerId: z.coerce.number().int().optional(),
    method: z.enum(METHODS).optional(), q: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0),
  });
  const filters = (q: z.infer<typeof listQuery>, userId: number): SQL[] => {
    const w: SQL[] = [visible(userId)];
    if (q.from) w.push(gte(E.spentOn, q.from));
    if (q.to) w.push(lte(E.spentOn, q.to));
    if (q.categoryId) w.push(eq(E.categoryId, q.categoryId));
    if (q.payerId) w.push(eq(E.payerId, q.payerId));
    if (q.method) w.push(eq(E.paymentMethod, q.method));
    if (q.q) { const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`; w.push(or(ilike(E.description, like), ilike(E.merchant, like))!); }
    return w;
  };

  app.get('/', { schema: { tags: ['expenses'], summary: 'List expenses', querystring: listQuery, response: { 200: z.object({ total: z.number(), totalPaise: z.number(), items: z.array(expenseOut) }) } } }, async (req) => {
    const where = and(...filters(req.query, req.auth.user.id));
    const [agg] = await db.select({ n: sql<number>`count(*)::int`, s: sql<number>`coalesce(sum(${E.amountPaise}),0)::bigint::float8` }).from(E).where(where);
    const items = await db.select().from(E).where(where).orderBy(desc(E.spentOn), desc(E.id)).limit(req.query.limit).offset(req.query.offset);
    return { total: agg!.n, totalPaise: Number(agg!.s), items: items.map(jsonify) };
  });

  app.post('/', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], body: expenseBody, response: { 201: expenseOut, 400: errorSchema } } }, async (req, reply) => {
    await checkRefs(req.body.categoryId, req.body.payerId);
    const [e] = await db.insert(E).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    await audit(db, { userId: req.auth.user.id, action: 'expenses.created', entityType: 'expense', entityId: e!.id, ip: req.ip });
    bus.publish('expense.created', { expenseId: e!.id, amountPaise: e!.amountPaise, categoryId: e!.categoryId, payerId: e!.payerId, spentOn: e!.spentOn, source: 'manual' });
    reply.code(201);
    return jsonify(e!);
  });

  app.get('/:id', { schema: { tags: ['expenses'], params: idParam, response: { 200: expenseOut, 404: errorSchema } } }, async (req) => jsonify(await load(req.params.id, req.auth.user.id)));

  app.patch('/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], params: idParam, body: expenseBody.partial(), response: { 200: expenseOut, 400: errorSchema, 404: errorSchema } } }, async (req) => {
    const cur = await load(req.params.id, req.auth.user.id);
    if (cur.isPrivate && cur.createdBy !== req.auth.user.id) throw notFound('Expense not found');
    await checkRefs(req.body.categoryId, req.body.payerId);
    if (!Object.keys(req.body).length) return jsonify(cur);
    const [e] = await db.update(E).set(req.body).where(eq(E.id, cur.id)).returning();
    return jsonify(e!);
  });

  app.delete('/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], params: idParam, response: { 200: z.object({ ok: z.literal(true) }), 404: errorSchema } } }, async (req) => {
    const cur = await load(req.params.id, req.auth.user.id);
    await db.delete(E).where(eq(E.id, cur.id));
    await deleteAttachmentsFor(db, storage, 'expense', String(cur.id));
    await audit(db, { userId: req.auth.user.id, action: 'expenses.deleted', entityType: 'expense', entityId: cur.id, ip: req.ip });
    return { ok: true as const };
  });

  // ---------------- budgets ----------------
  const budgetOut = z.object({ categoryId: z.number(), amountPaise: z.number() });
  app.get('/budgets', { schema: { tags: ['expenses'], summary: 'Monthly budget per category', response: { 200: z.array(budgetOut) } } }, async () =>
    db.select({ categoryId: expensesBudgets.categoryId, amountPaise: expensesBudgets.amountPaise }).from(expensesBudgets));
  app.put('/budgets/:categoryId', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['expenses'], params: z.object({ categoryId: z.coerce.number().int() }), body: z.object({ amountPaise: z.number().int().min(0).max(2_000_000_000) }), response: { 200: budgetOut, 400: errorSchema } },
  }, async (req) => {
    await checkRefs(req.params.categoryId);
    const [b] = await db.insert(expensesBudgets).values({ categoryId: req.params.categoryId, amountPaise: req.body.amountPaise })
      .onConflictDoUpdate({ target: expensesBudgets.categoryId, set: { amountPaise: req.body.amountPaise, updatedAt: new Date() } }).returning();
    return { categoryId: b!.categoryId, amountPaise: b!.amountPaise };
  });
  app.delete('/budgets/:categoryId', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], params: z.object({ categoryId: z.coerce.number().int() }), response: { 200: z.object({ ok: z.literal(true) }) } } }, async (req) => {
    await db.delete(expensesBudgets).where(eq(expensesBudgets.categoryId, req.params.categoryId));
    return { ok: true as const };
  });

  // ---------------- reports ----------------
  async function monthReport(m: string, userId: number) {
    const { start, end } = monthRange(m);
    const rows = await db.select({ categoryId: E.categoryId, spent: sql<number>`sum(${E.amountPaise})::float8`, n: sql<number>`count(*)::int` })
      .from(E).where(and(gte(E.spentOn, start), lt(E.spentOn, end), visible(userId))).groupBy(E.categoryId);
    const budgets = await db.select().from(expensesBudgets);
    const names = await catNames();
    const ids = new Set<number | null>([...rows.map((r) => r.categoryId), ...budgets.map((b) => b.categoryId)]);
    const lines = [...ids].map((categoryId) => {
      const spent = Number(rows.find((r) => r.categoryId === categoryId)?.spent ?? 0);
      const budget = budgets.find((b) => b.categoryId === categoryId)?.amountPaise ?? null;
      return {
        categoryId, category: categoryId == null ? 'Uncategorised' : (names.get(categoryId) ?? 'Unknown'), spentPaise: spent,
        count: rows.find((r) => r.categoryId === categoryId)?.n ?? 0, budgetPaise: budget,
        usedPercent: budget ? Math.round((spent / budget) * 100) : null,
      };
    }).sort((a, b) => b.spentPaise - a.spentPaise);
    const totalSpent = lines.reduce((s, l) => s + l.spentPaise, 0);
    const totalBudget = budgets.reduce((s, b) => s + b.amountPaise, 0);
    const budgetedSpent = lines.filter((l) => l.budgetPaise != null).reduce((s, l) => s + l.spentPaise, 0);
    return { month: m, totalSpentPaise: totalSpent, totalBudgetPaise: totalBudget, budgetUsedPercent: totalBudget ? Math.round((budgetedSpent / totalBudget) * 100) : null, categories: lines };
  }
  const lineOut = z.object({ categoryId: z.number().nullable(), category: z.string(), spentPaise: z.number(), count: z.number(), budgetPaise: z.number().nullable(), usedPercent: z.number().nullable() });
  app.get('/report/month', {
    schema: { tags: ['expenses'], summary: 'Budget vs actual per category for a month', querystring: z.object({ month: month.optional() }),
      response: { 200: z.object({ month: z.string(), totalSpentPaise: z.number(), totalBudgetPaise: z.number(), budgetUsedPercent: z.number().nullable(), categories: z.array(lineOut) }) } },
  }, async (req) => monthReport(req.query.month ?? thisMonth(), req.auth.user.id));

  app.get('/report/trend', {
    schema: { tags: ['expenses'], summary: 'Spend per month for the last N months', querystring: z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }),
      response: { 200: z.array(z.object({ month: z.string(), spentPaise: z.number() })) } },
  }, async (req) => {
    const cur = thisMonth();
    const [cy, cm] = cur.split('-').map(Number) as [number, number];
    const labels: string[] = [];
    for (let i = req.query.months - 1; i >= 0; i--) { const t = cy * 12 + (cm - 1) - i; labels.push(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`); }
    const rows = await db.select({ m: sql<string>`to_char(${E.spentOn}, 'YYYY-MM')`, s: sql<number>`sum(${E.amountPaise})::float8` }).from(E)
      .where(and(gte(E.spentOn, `${labels[0]}-01`), lt(E.spentOn, monthRange(cur).end), visible(req.auth.user.id))).groupBy(sql`to_char(${E.spentOn}, 'YYYY-MM')`);
    return labels.map((m) => ({ month: m, spentPaise: Number(rows.find((r) => r.m === m)?.s ?? 0) }));
  });

  app.get('/report/payers', {
    schema: { tags: ['expenses'], summary: 'Spend per payer for a month', querystring: z.object({ month: month.optional() }), response: { 200: z.array(z.object({ payerId: z.number().nullable(), payer: z.string(), spentPaise: z.number() })) } },
  }, async (req) => {
    const { start, end } = monthRange(req.query.month ?? thisMonth());
    const rows = await db.select({ payerId: E.payerId, name: people.fullName, s: sql<number>`sum(${E.amountPaise})::float8` }).from(E)
      .leftJoin(people, eq(people.id, E.payerId)).where(and(gte(E.spentOn, start), lt(E.spentOn, end), visible(req.auth.user.id))).groupBy(E.payerId, people.fullName);
    return rows.map((r) => ({ payerId: r.payerId, payer: r.name ?? 'Unassigned', spentPaise: Number(r.s) })).sort((a, b) => b.spentPaise - a.spentPaise);
  });

  // ---------------- recurring ----------------
  app.get('/recurring', { schema: { tags: ['expenses'], response: { 200: z.array(recurringOut) } } }, async (req) => {
    const rows = await db.select().from(R).where(or(eq(R.isPrivate, false), eq(R.createdBy, req.auth.user.id))).orderBy(R.id);
    return rows.map(jsonify);
  });
  function validateRec(b: { rrule: string; startDate: string }) {
    try { validateRule(b.rrule, new Date(`${b.startDate}T00:00:00Z`)); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  app.post('/recurring', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], body: recurringBody, response: { 201: recurringOut, 400: errorSchema } } }, async (req, reply) => {
    validateRec(req.body);
    await checkRefs(req.body.categoryId, req.body.payerId);
    const [r] = await db.insert(R).values({ ...req.body, nextDate: firstOccurrence(req.body.rrule, req.body.startDate, req.body.endDate ?? null), createdBy: req.auth.user.id }).returning();
    await generateDue(db, bus, todayIso());   // back-dated start dates produce their past occurrences right away
    reply.code(201);
    const [fresh] = await db.select().from(R).where(eq(R.id, r!.id));
    return jsonify(fresh!);
  });
  app.patch('/recurring/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], params: idParam, body: recurringBody.partial(), response: { 200: recurringOut, 400: errorSchema, 404: errorSchema } } }, async (req) => {
    const [cur] = await db.select().from(R).where(and(eq(R.id, req.params.id), or(eq(R.isPrivate, false), eq(R.createdBy, req.auth.user.id))));
    if (!cur) throw notFound('Recurring expense not found');
    const merged = { ...cur, ...req.body };
    validateRec(merged);
    await checkRefs(req.body.categoryId, req.body.payerId);
    const reschedule = req.body.rrule !== undefined || req.body.startDate !== undefined || req.body.endDate !== undefined;
    // Rescheduling restarts from today so already-generated history is not duplicated.
    const nextDate = reschedule ? firstOccurrence(merged.rrule, merged.startDate > todayIso() ? merged.startDate : todayIso(), merged.endDate) : cur.nextDate;
    const [r] = await db.update(R).set({ ...req.body, nextDate }).where(eq(R.id, cur.id)).returning();
    return jsonify(r!);
  });
  app.delete('/recurring/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], params: idParam, response: { 200: z.object({ ok: z.literal(true) }) } } }, async (req) => {
    await db.delete(R).where(and(eq(R.id, req.params.id), or(eq(R.isPrivate, false), eq(R.createdBy, req.auth.user.id))));
    return { ok: true as const };
  });
  app.post('/recurring/run', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['expenses'], summary: 'Generate due recurring expenses now', response: { 200: z.object({ created: z.number() }) } } }, async () => ({ created: await generateDue(db, bus, todayIso()) }));

  await boss.work('expenses.generate-recurring', async () => { await generateDue(db, bus, todayIso()); });
  await boss.schedule('expenses.generate-recurring', '10 0 * * *', {}, 'Asia/Kolkata');

  // ---------------- CSV import ----------------
  app.post('/import/preview', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['expenses'], summary: 'Parse a bank-statement CSV and suggest a column mapping', body: z.object({ csv: z.string().min(1).max(5_000_000) }),
      response: { 200: z.object({ delimiter: z.string(), headers: z.array(z.string()), rows: z.array(z.array(z.string())), totalRows: z.number(), suggestedMapping: z.object({ date: z.number().nullable(), description: z.number().nullable(), debit: z.number().nullable(), credit: z.number().nullable(), amount: z.number().nullable() }) }) } },
  }, async (req) => {
    const delimiter = detectDelimiter(req.body.csv);
    const rows = parseCsv(req.body.csv, delimiter);
    if (rows.length < 2) throw new HttpError(400, 'CSV needs a header row and at least one data row');
    return { delimiter, headers: rows[0]!.map((h) => h.trim()), rows: rows.slice(1, 6), totalRows: rows.length - 1, suggestedMapping: suggestMapping(rows[0]!) };
  });

  app.post('/import/commit', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['expenses'], summary: 'Import mapped rows as expenses (debits only). Duplicates (same date, amount, description) are skipped. dryRun=true only reports.', body: importBody,
      response: { 200: z.object({ dryRun: z.boolean(), imported: z.number(), duplicates: z.number(), skipped: z.number(), errors: z.array(z.object({ row: z.number(), reason: z.string() })), sample: z.array(z.object({ spentOn: z.string(), description: z.string(), amountPaise: z.number(), duplicate: z.boolean() })) }), 400: errorSchema } },
  }, async (req) => {
    const b = req.body;
    await checkRefs(b.categoryId, b.payerId);
    if (b.mapping.amount == null && b.mapping.debit == null) throw new HttpError(400, 'Map a debit column or a signed amount column');
    const all = parseCsv(b.csv, detectDelimiter(b.csv));
    const data = b.hasHeader ? all.slice(1) : all;
    const errors: { row: number; reason: string }[] = [];
    const parsed: { spentOn: string; description: string; amountPaise: number; hash: string; duplicate: boolean }[] = [];
    let skipped = 0;
    data.forEach((cells, i) => {
      const rowNo = i + (b.hasHeader ? 2 : 1);
      const spentOn = parseDate(cells[b.mapping.date] ?? '', b.dateFormat);
      if (!spentOn) { errors.push({ row: rowNo, reason: 'Unrecognised date' }); return; }
      let amt: number | null;
      if (b.mapping.debit != null) {
        amt = parseAmountPaise(cells[b.mapping.debit]);
        if (amt === null) { errors.push({ row: rowNo, reason: 'Unreadable debit amount' }); return; }
      } else {
        const raw = (cells[b.mapping.amount!] ?? '').trim();
        const neg = /^-|^\(|\bdr\b/i.test(raw);
        const v = parseAmountPaise(raw);
        if (v === null) { errors.push({ row: rowNo, reason: 'Unreadable amount' }); return; }
        amt = (b.spendIsNegative ? neg : !neg) ? v : 0;
      }
      if (!amt) { skipped++; return; }          // credits / zero rows are not expenses
      const description = (cells[b.mapping.description] ?? '').trim().slice(0, 300) || 'Bank transaction';
      parsed.push({ spentOn, description, amountPaise: amt, hash: importHash(spentOn, amt, description), duplicate: false });
    });
    // Duplicate detection: the n-th identical row in the file is a duplicate only if the DB already holds >= n copies.
    const hashes = [...new Set(parsed.map((p) => p.hash))];
    const existing = hashes.length ? await db.select({ h: E.importHash, n: sql<number>`count(*)::int` }).from(E).where(inArray(E.importHash, hashes)).groupBy(E.importHash) : [];
    const have = new Map(existing.map((x) => [x.h, x.n]));
    const seen = new Map<string, number>();
    for (const p of parsed) {
      const k = (seen.get(p.hash) ?? 0) + 1;
      seen.set(p.hash, k);
      p.duplicate = k <= (have.get(p.hash) ?? 0);
    }
    const fresh = parsed.filter((p) => !p.duplicate);
    if (!b.dryRun && fresh.length) {
      const inserted = await db.insert(E).values(fresh.map((p) => ({
        amountPaise: p.amountPaise, spentOn: p.spentOn, description: p.description, categoryId: b.categoryId ?? null, payerId: b.payerId ?? null,
        paymentMethod: b.paymentMethod, isPrivate: b.isPrivate, importHash: p.hash, createdBy: req.auth.user.id,
      }))).returning();
      for (const e of inserted) bus.publish('expense.created', { expenseId: e.id, amountPaise: e.amountPaise, categoryId: e.categoryId, payerId: e.payerId, spentOn: e.spentOn, source: 'import' });
      await audit(db, { userId: req.auth.user.id, action: 'expenses.imported', entityType: 'expense', detail: { imported: inserted.length, duplicates: parsed.length - fresh.length }, ip: req.ip });
    }
    return {
      dryRun: b.dryRun, imported: b.dryRun ? 0 : fresh.length, duplicates: parsed.length - fresh.length, skipped, errors: errors.slice(0, 50),
      sample: parsed.slice(0, 20).map((p) => ({ spentOn: p.spentOn, description: p.description, amountPaise: p.amountPaise, duplicate: p.duplicate })),
    };
  });

  // ---------------- export ----------------
  app.get('/export', {
    schema: { tags: ['expenses'], summary: 'Export expenses as CSV or JSON', querystring: z.object({ format: z.enum(['csv', 'json']).default('csv'), from: date.optional(), to: date.optional() }) },
  }, async (req, reply) => {
    const w: SQL[] = [visible(req.auth.user.id)];
    if (req.query.from) w.push(gte(E.spentOn, req.query.from));
    if (req.query.to) w.push(lte(E.spentOn, req.query.to));
    const rows = await db.select().from(E).where(and(...w)).orderBy(E.spentOn, E.id);
    const names = await catNames();
    const payers = new Map((await db.select({ id: people.id, n: people.fullName }).from(people)).map((p) => [p.id, p.n]));
    const flat = rows.map((e) => ({
      id: e.id, date: e.spentOn, amount: fromPaise(e.amountPaise), description: e.description, category: e.categoryId ? (names.get(e.categoryId) ?? '') : '',
      payer: e.payerId ? (payers.get(e.payerId) ?? '') : '', paymentMethod: e.paymentMethod, merchant: e.merchant ?? '', notes: e.notes ?? '', private: e.isPrivate,
    }));
    reply.header('Content-Disposition', `attachment; filename="expenses.${req.query.format}"`);
    if (req.query.format === 'json') return reply.type('application/json').send(JSON.stringify(flat, null, 2));
    const head = ['id', 'date', 'amount', 'description', 'category', 'payer', 'paymentMethod', 'merchant', 'notes', 'private'] as const;
    const csv = [head.join(','), ...flat.map((r) => head.map((h) => csvCell(r[h] as string | number)).join(','))].join('\r\n');
    return reply.type('text/csv; charset=utf-8').send(csv + '\r\n');
  });

  // ---------------- dashboard summary ----------------
  app.get('/summary', {
    schema: { tags: ['expenses'], response: { 200: z.object({ module: z.literal('expenses'), widgets: z.array(z.object({
      key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
      items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
    })) }) } },
  }, async (req) => {
    const rep = await monthReport(thisMonth(), req.auth.user.id);
    const recent = await db.select().from(E).where(visible(req.auth.user.id)).orderBy(desc(E.spentOn), desc(E.id)).limit(5);
    return {
      module: 'expenses' as const,
      widgets: [
        { key: 'month-spend', title: 'Spent this month', kind: 'number' as const, value: formatInr(fromPaise(rep.totalSpentPaise)) },
        { key: 'budget-used', title: 'Budget used', kind: 'number' as const, value: rep.budgetUsedPercent == null ? 'No budget set' : `${rep.budgetUsedPercent}%` },
        { key: 'recent', title: 'Recent expenses', kind: 'list' as const, items: recent.map((e) => ({ label: e.description, sub: formatInr(fromPaise(e.amountPaise)), date: e.spentOn, href: '/expenses' })) },
      ],
    };
  });
}
