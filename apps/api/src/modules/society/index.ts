import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { reminders } from '../../core/db/schema.js';
import type { Db } from '../../core/db/client.js';
import { errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { todayIso } from '../../core/fy.js';
import { createReminder } from '../../core/reminders.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { societyContacts, societyDues, societyNotices } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap { 'society.due': { dueId: number; title: string; dueDate: string; amountPaise: number } }
}

const REMIND_DAYS_BEFORE = 3;
const dateStr = z.iso.date();
const paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ok = z.object({ ok: z.boolean() });

const dueBody = z.object({
  kind: z.enum(['maintenance', 'levy']).default('maintenance'),
  title: z.string().min(1).max(160),
  periodStart: dateStr.nullish(),
  dueDate: dateStr,
  amountPaise: paise,
  notes: z.string().max(5000).nullish(),
});
const dueOut = dueBody.extend({
  id: z.number(), status: z.enum(['unpaid', 'paid']), paidDate: z.string().nullable(), paidAmountPaise: z.number().nullable(),
  paymentMethod: z.string().nullable(), receiptNo: z.string().nullable(), reminderId: z.number().nullable(),
  createdBy: z.number().nullable(), createdAt: z.string(), overdue: z.boolean(),
});
const noticeBody = z.object({ title: z.string().min(1).max(200), body: z.string().max(10000).nullish(), noticeDate: dateStr, pinned: z.boolean().default(false) });
const noticeOut = noticeBody.extend({ id: z.number(), createdBy: z.number().nullable(), createdAt: z.string() });
const contactBody = z.object({
  role: z.string().min(1).max(60), name: z.string().min(1).max(120), phone: z.string().max(40).nullish(),
  email: z.string().max(255).nullish(), notes: z.string().max(2000).nullish(),
});
const contactOut = contactBody.extend({ id: z.number(), createdAt: z.string() });

const today = todayIso;      // India date, not UTC
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const addMonths = (d: string, n: number) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const t = m - 1 + n; const yy = y + Math.floor(t / 12); const mm = ((t % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

type Due = typeof societyDues.$inferSelect;
const out = (d: Due) => jsonify({ ...d, overdue: d.status === 'unpaid' && d.dueDate < today() });

async function syncReminder(db: Db, d: Due, userId: number) {
  if (d.reminderId) await db.delete(reminders).where(and(eq(reminders.id, d.reminderId), eq(reminders.entityType, 'society_due')));
  let rid: number | null = null;
  if (d.status === 'unpaid') {
    const target = new Date(`${addDays(d.dueDate, -REMIND_DAYS_BEFORE)}T09:00:00+05:30`);
    if (d.dueDate >= today()) {
      const r = await createReminder(db, {
        ownerUserId: userId, entityType: 'society_due', entityId: String(d.id), channels: ['in_app', 'ntfy', 'email'],
        dueAt: target.getTime() > Date.now() ? target : new Date(Date.now() + 60_000), title: `Society due ${d.dueDate}: ${d.title}`,
      });
      rid = r.id;
    }
  }
  const [row] = await db.update(societyDues).set({ reminderId: rid }).where(eq(societyDues.id, d.id)).returning();
  return row!;
}

export async function register({ app, db, bus, storage }: ModuleContext) {
  const getDue = async (id: number) => {
    const [d] = await db.select().from(societyDues).where(eq(societyDues.id, id));
    if (!d) throw notFound('Due not found');
    return d;
  };

  // ---- Dues ----
  app.get('/dues', {
    schema: { tags: ['society'], querystring: z.object({ status: z.enum(['unpaid', 'paid']).optional(), kind: z.enum(['maintenance', 'levy']).optional() }), response: { 200: z.array(dueOut) } },
  }, async (req) => {
    const conds = [req.query.status ? eq(societyDues.status, req.query.status) : undefined, req.query.kind ? eq(societyDues.kind, req.query.kind) : undefined];
    return (await db.select().from(societyDues).where(and(...conds)).orderBy(desc(societyDues.dueDate), desc(societyDues.id)).limit(500)).map(out);
  });
  app.get('/dues/:id', { schema: { tags: ['society'], params: idParam, response: { 200: dueOut, 404: errorSchema } } }, async (req) => out(await getDue(req.params.id)));

  app.post('/dues', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], body: dueBody, response: { 201: dueOut } } }, async (req, reply) => {
    const [d] = await db.insert(societyDues).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    const row = await syncReminder(db, d!, req.auth.user.id);
    await audit(db, { userId: req.auth.user.id, action: 'society.due_created', entityType: 'society_due', entityId: row.id });
    reply.code(201);
    return out(row);
  });

  // Bulk-create monthly or quarterly maintenance dues.
  app.post('/dues/generate', {
    onRequest: app.requireRole(...WRITERS),
    schema: {
      tags: ['society'],
      body: z.object({
        frequency: z.enum(['monthly', 'quarterly']), firstPeriodStart: dateStr, count: z.number().int().min(1).max(24),
        amountPaise: paise, dueDayOfMonth: z.number().int().min(1).max(28).default(10),
      }),
      response: { 201: z.array(dueOut) },
    },
  }, async (req, reply) => {
    const b = req.body; const step = b.frequency === 'monthly' ? 1 : 3; const created: Due[] = [];
    for (let i = 0; i < b.count; i++) {
      const start = addMonths(b.firstPeriodStart, i * step);
      const dueDate = `${start.slice(0, 8)}${String(b.dueDayOfMonth).padStart(2, '0')}`;
      const title = b.frequency === 'monthly' ? `Maintenance ${monthLabel(start)}` : `Maintenance ${monthLabel(start)} - ${monthLabel(addMonths(start, 2))}`;
      const [dup] = await db.select({ id: societyDues.id }).from(societyDues).where(and(eq(societyDues.kind, 'maintenance'), eq(societyDues.periodStart, start)));
      if (dup) continue;   // idempotent: skip existing periods
      const [d] = await db.insert(societyDues).values({ kind: 'maintenance', title, periodStart: start, dueDate, amountPaise: b.amountPaise, createdBy: req.auth.user.id }).returning();
      created.push(await syncReminder(db, d!, req.auth.user.id));
    }
    reply.code(201);
    return created.map(out);
  });

  app.patch('/dues/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, body: dueBody.partial(), response: { 200: dueOut, 404: errorSchema } } }, async (req) => {
    const cur = await getDue(req.params.id);
    const [d] = await db.update(societyDues).set(req.body).where(eq(societyDues.id, cur.id)).returning();
    return out('dueDate' in req.body ? await syncReminder(db, d!, req.auth.user.id) : d!);
  });

  app.post('/dues/:id/pay', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['society'], params: idParam, body: z.object({ paidDate: dateStr.optional(), paidAmountPaise: paise.optional(), paymentMethod: z.string().max(40).nullish(), receiptNo: z.string().max(80).nullish() }), response: { 200: dueOut, 404: errorSchema } },
  }, async (req) => {
    const cur = await getDue(req.params.id);
    const b = req.body;
    const [d] = await db.update(societyDues).set({
      status: 'paid', paidDate: b.paidDate ?? today(), paidAmountPaise: b.paidAmountPaise ?? cur.amountPaise,
      paymentMethod: b.paymentMethod ?? null, receiptNo: b.receiptNo ?? null,
    }).where(eq(societyDues.id, cur.id)).returning();
    const row = await syncReminder(db, d!, req.auth.user.id);   // removes the pending reminder
    await audit(db, { userId: req.auth.user.id, action: 'society.due_paid', entityType: 'society_due', entityId: cur.id });
    return out(row);
  });
  app.post('/dues/:id/unpay', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, response: { 200: dueOut, 404: errorSchema } } }, async (req) => {
    const cur = await getDue(req.params.id);
    const [d] = await db.update(societyDues).set({ status: 'unpaid', paidDate: null, paidAmountPaise: null, paymentMethod: null, receiptNo: null }).where(eq(societyDues.id, cur.id)).returning();
    return out(await syncReminder(db, d!, req.auth.user.id));
  });
  app.delete('/dues/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, response: { 200: ok, 404: errorSchema } } }, async (req) => {
    const d = await getDue(req.params.id);
    if (d.reminderId) await db.delete(reminders).where(and(eq(reminders.id, d.reminderId), eq(reminders.entityType, 'society_due')));
    await deleteAttachmentsFor(db, storage, 'society_due', String(d.id));
    await db.delete(societyDues).where(eq(societyDues.id, d.id));
    return { ok: true };
  });

  // ---- Notices ----
  app.get('/notices', { schema: { tags: ['society'], response: { 200: z.array(noticeOut) } } }, async () =>
    (await db.select().from(societyNotices).orderBy(desc(societyNotices.pinned), desc(societyNotices.noticeDate), desc(societyNotices.id)).limit(200)).map(jsonify));
  app.post('/notices', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], body: noticeBody, response: { 201: noticeOut } } }, async (req, reply) => {
    const [n] = await db.insert(societyNotices).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    reply.code(201);
    return jsonify(n!);
  });
  app.patch('/notices/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, body: noticeBody.partial(), response: { 200: noticeOut, 404: errorSchema } } }, async (req) => {
    const [n] = await db.update(societyNotices).set(req.body).where(eq(societyNotices.id, req.params.id)).returning();
    if (!n) throw notFound('Notice not found');
    return jsonify(n);
  });
  app.delete('/notices/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, response: { 200: ok, 404: errorSchema } } }, async (req) => {
    const r = await db.delete(societyNotices).where(eq(societyNotices.id, req.params.id)).returning({ id: societyNotices.id });
    if (!r.length) throw notFound('Notice not found');
    await deleteAttachmentsFor(db, storage, 'society_notice', String(req.params.id));
    return { ok: true };
  });

  // ---- Contacts ----
  app.get('/contacts', { schema: { tags: ['society'], response: { 200: z.array(contactOut) } } }, async () =>
    (await db.select().from(societyContacts).orderBy(asc(societyContacts.role), asc(societyContacts.name))).map(jsonify));
  app.post('/contacts', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], body: contactBody, response: { 201: contactOut } } }, async (req, reply) => {
    const [c] = await db.insert(societyContacts).values(req.body).returning();
    reply.code(201);
    return jsonify(c!);
  });
  app.patch('/contacts/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, body: contactBody.partial(), response: { 200: contactOut, 404: errorSchema } } }, async (req) => {
    const [c] = await db.update(societyContacts).set(req.body).where(eq(societyContacts.id, req.params.id)).returning();
    if (!c) throw notFound('Contact not found');
    return jsonify(c);
  });
  app.delete('/contacts/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['society'], params: idParam, response: { 200: ok, 404: errorSchema } } }, async (req) => {
    const r = await db.delete(societyContacts).where(eq(societyContacts.id, req.params.id)).returning({ id: societyContacts.id });
    if (!r.length) throw notFound('Contact not found');
    return { ok: true };
  });

  // ---- Dashboard summary ----
  app.get('/summary', {
    schema: {
      tags: ['society'],
      response: { 200: z.object({ module: z.literal('society'), widgets: z.array(z.object({
        key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
        items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
      })) }) },
    },
  }, async () => {
    const pending = await db.select().from(societyDues).where(eq(societyDues.status, 'unpaid')).orderBy(asc(societyDues.dueDate)).limit(200);
    const total = pending.reduce((s, d) => s + d.amountPaise, 0);
    const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
    return { module: 'society' as const, widgets: [
      { key: 'dues-pending', title: 'Society dues pending', kind: 'number' as const, value: pending.length },
      { key: 'dues-pending-amount', title: 'Society dues amount', kind: 'number' as const, value: fmt.format(total / 100) },
      { key: 'dues-list', title: 'Next society dues', kind: 'list' as const, items: pending.slice(0, 5).map((d) => ({
        label: d.title, sub: `${fmt.format(d.amountPaise / 100)}${d.dueDate < today() ? ' (overdue)' : ''}`, date: d.dueDate, href: '/society' })) },
    ] };
  });

  // Reminder fired for a due -> society.due on the bus (if still unpaid).
  bus.on('reminder.due', async (p) => {
    if (p.entityType !== 'society_due' || !p.entityId) return;
    const [d] = await db.select().from(societyDues).where(and(eq(societyDues.id, Number(p.entityId)), eq(societyDues.status, 'unpaid')));
    if (d) bus.publish('society.due', { dueId: d.id, title: d.title, dueDate: d.dueDate, amountPaise: d.amountPaise });
  });
}
