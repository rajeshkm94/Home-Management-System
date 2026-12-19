import { and, asc, desc, eq, gte, ilike, lte, or, type SQL } from 'drizzle-orm';
import path from 'node:path';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { attachments, reminders } from '../../core/db/schema.js';
import { formatInr, fyOf, parseFy, todayIso } from '../../core/fy.js';
import { HttpError, errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { createReminder } from '../../core/reminders.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { TesseractCliProvider, withTempCopy, type OcrProvider } from './ocr.js';
import { parseBillText } from './parse.js';
import { BILL_TYPES, billsBills, billsScans, type ParsedBill } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap {
    /**
     * A bill file was uploaded. billId is null while it is still an unconfirmed scan. Fields are optional only because core's
     * event-bus test (test/core.test.ts) publishes a bare `{ id }` under this name; this module always sends all three.
     */
    'bill.uploaded': { billId?: number | null; scanId?: number | null; attachmentId?: number; id?: number };
    'bill.due': { billId: number; provider: string; dueDate: string; amountPaise: number };
    'bill.paid': { billId: number; provider: string; amountPaise: number; paidOn: string };
  }
}

/** Swappable OCR engine (tests replace `.provider`). */
export const ocr: { provider: OcrProvider } = { provider: new TesseractCliProvider() };

export const SCAN_ENTITY = 'bill_scan';
export const BILL_ENTITY = 'bill';
const todayIst = todayIso;
const money = (p: number) => formatInr(p / 100, { decimals: p % 100 === 0 ? 0 : 2 });

const date = z.iso.date();
const billFields = {
  billType: z.enum(BILL_TYPES).default('electricity'),
  provider: z.string().trim().min(1).max(120),
  consumerNo: z.string().trim().max(60).nullish(),
  periodStart: date.nullish(),
  periodEnd: date.nullish(),
  billDate: date.nullish(),
  dueDate: date,
  units: z.number().min(0).max(10_000_000).nullish(),
  amountPaise: z.number().int().min(0).max(100_000_000_00),
  remindDaysBefore: z.number().int().min(0).max(30).default(3),
  notes: z.string().max(2000).nullish(),
  isPrivate: z.boolean().default(false),
  ownerPersonId: z.number().int().positive().nullish(),
};
const createBody = z.object({ ...billFields, scanId: z.number().int().positive().nullish() });
const patchBody = z.object(billFields).partial();
const payBody = z.object({ paidOn: date.optional(), amountPaise: z.number().int().min(0).optional(), paymentMethod: z.string().max(40).nullish() });

const billOut = z.object({
  id: z.number(), billType: z.enum(BILL_TYPES), provider: z.string(), consumerNo: z.string().nullable(),
  periodStart: z.string().nullable(), periodEnd: z.string().nullable(), billDate: z.string().nullable(), dueDate: z.string(), refDate: z.string(),
  units: z.number().nullable(), amountPaise: z.number(), status: z.enum(['unpaid', 'paid']), paidOn: z.string().nullable(),
  paidAmountPaise: z.number().nullable(), paymentMethod: z.string().nullable(), remindDaysBefore: z.number(), reminderId: z.number().nullable(),
  notes: z.string().nullable(), isPrivate: z.boolean(), ownerPersonId: z.number().nullable(), scanId: z.number().nullable(),
  createdBy: z.number().nullable(), createdAt: z.string(), updatedAt: z.string(), fy: z.string(), overdue: z.boolean(),
});
const parsedOut = z.object({
  billType: z.enum(BILL_TYPES).nullable(), provider: z.string().nullable(), consumerNo: z.string().nullable(), units: z.number().nullable(),
  amountPaise: z.number().nullable(), dueDate: z.string().nullable(), billDate: z.string().nullable(), periodStart: z.string().nullable(), periodEnd: z.string().nullable(),
});
const scanOut = z.object({
  id: z.number(), status: z.enum(['awaiting_upload', 'queued', 'running', 'done', 'unavailable', 'failed']), attachmentId: z.number().nullable(),
  parsed: parsedOut.nullable(), rawText: z.string().nullable(), error: z.string().nullable(), billId: z.number().nullable(), createdAt: z.string(), updatedAt: z.string(),
});
const listQuery = z.object({
  fy: z.string().regex(/^\d{4}(-\d{2})?$/).optional(), type: z.enum(BILL_TYPES).optional(), status: z.enum(['unpaid', 'paid']).optional(),
  q: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(500).default(200),
});
const statsQuery = z.object({ fy: z.string().regex(/^\d{4}(-\d{2})?$/).optional(), type: z.enum(BILL_TYPES).default('electricity'), provider: z.string().max(120).optional() });

type BillRow = typeof billsBills.$inferSelect;
const refDateOf = (b: { billDate?: string | null; periodEnd?: string | null; dueDate: string }) => b.billDate ?? b.periodEnd ?? b.dueDate;
const toBill = (b: BillRow) => jsonify({ ...b, fy: fyOf(b.refDate).label, overdue: b.status === 'unpaid' && b.dueDate < todayIst() });
const toScan = (s: typeof billsScans.$inferSelect) => jsonify({ ...s, parsed: s.parsed ?? null, rawText: s.rawText ?? null });

export async function register({ app, db, bus, boss, storage, guardAttachments }: ModuleContext) {
  // A bill's files follow the bill; a scan (before it becomes a bill) belongs to whoever started it.
  guardAttachments(BILL_ENTITY, async (entityId, user) => {
    const id = Number(entityId);
    if (!Number.isInteger(id)) return false;
    const [b] = await db.select({ isPrivate: billsBills.isPrivate, createdBy: billsBills.createdBy }).from(billsBills).where(eq(billsBills.id, id));
    return !!b && (!b.isPrivate || b.createdBy === user.id);
  });
  guardAttachments(SCAN_ENTITY, async (entityId, user) => {
    const id = Number(entityId);
    if (!Number.isInteger(id)) return false;
    const [s] = await db.select({ createdBy: billsScans.createdBy }).from(billsScans).where(eq(billsScans.id, id));
    return !!s && s.createdBy === user.id;
  });
  const visible = (uid: number): SQL => or(eq(billsBills.isPrivate, false), eq(billsBills.createdBy, uid))!;

  async function loadBill(id: number, uid: number): Promise<BillRow> {
    const [b] = await db.select().from(billsBills).where(and(eq(billsBills.id, id), visible(uid)));
    if (!b) throw notFound('Bill not found');
    return b;
  }
  async function loadScan(id: number, uid: number) {
    const [s] = await db.select().from(billsScans).where(and(eq(billsScans.id, id), eq(billsScans.createdBy, uid)));
    if (!s) throw notFound('Scan not found');
    return s;
  }

  /** (Re)create the due-date reminder through the core Reminder engine; none for paid or long-overdue bills. */
  async function syncReminder(b: BillRow): Promise<BillRow> {
    if (b.reminderId) await db.delete(reminders).where(eq(reminders.id, b.reminderId));
    let reminderId: number | null = null;
    const dueEnd = new Date(`${b.dueDate}T18:29:59Z`).getTime();     // end of the due day in IST
    if (b.status === 'unpaid' && b.createdBy && dueEnd > Date.now()) {
      const at = new Date(`${b.dueDate}T03:30:00Z`).getTime() - b.remindDaysBefore * 86_400_000;   // 09:00 IST
      const r = await createReminder(db, {
        ownerUserId: b.createdBy, dueAt: new Date(Math.max(at, Date.now() + 5 * 60_000)),
        title: `${b.provider} ${b.billType} bill ${money(b.amountPaise)} due ${b.dueDate}`,
        entityType: BILL_ENTITY, entityId: String(b.id), channels: ['in_app', 'ntfy', 'email'],
      });
      reminderId = r.id;
    }
    const [row] = await db.update(billsBills).set({ reminderId }).where(eq(billsBills.id, b.id)).returning();
    return row!;
  }

  // ---- OCR -------------------------------------------------------------------------------------------------
  app.get('/ocr/status', { schema: { tags: ['bills'], response: { 200: z.object({ provider: z.string(), available: z.boolean() }) } } },
    async () => ({ provider: ocr.provider.name, available: await ocr.provider.available() }));

  app.post('/scans', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], summary: 'Start a bill scan; then upload the file via POST /attachments with entityType "bill_scan" and this id', response: { 201: scanOut } } },
    async (req, reply) => {
      const [s] = await db.insert(billsScans).values({ createdBy: req.auth.user.id }).returning();
      reply.code(201);
      return toScan(s!);
    });

  app.get('/scans/:id', { schema: { tags: ['bills'], params: idParam, response: { 200: scanOut, 404: errorSchema } } },
    async (req) => toScan(await loadScan(req.params.id, req.auth.user.id)));

  app.post('/scans/:id/ocr', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], summary: 'Re-run OCR on an uploaded scan', params: idParam, response: { 200: scanOut, 400: errorSchema, 404: errorSchema } } },
    async (req) => {
      const s = await loadScan(req.params.id, req.auth.user.id);
      if (!s.attachmentId) throw new HttpError(400, 'Upload the bill file first');
      const [row] = await db.update(billsScans).set({ status: 'queued', error: null, updatedAt: new Date() }).where(eq(billsScans.id, s.id)).returning();
      await boss.send('bills.ocr', { scanId: s.id });
      return toScan(row!);
    });

  // Queue concurrency is 1 (pg-boss wrapper), so OCR runs one file at a time and never blocks the API.
  await boss.work<{ scanId: number }>('bills.ocr', async ({ scanId }) => {
    const [s] = await db.select().from(billsScans).where(eq(billsScans.id, scanId));
    if (!s || s.status !== 'queued' || !s.attachmentId) return;            // idempotent: only queued scans are processed
    const fail = (status: 'failed' | 'unavailable', error: string) =>
      db.update(billsScans).set({ status, error, updatedAt: new Date() }).where(eq(billsScans.id, s.id));
    try {
      if (!(await ocr.provider.available())) return void (await fail('unavailable', 'OCR engine (tesseract) is not installed on the server: enter the details manually'));
      const [a] = await db.select().from(attachments).where(eq(attachments.id, s.attachmentId));
      if (!a || !(await storage.exists(a.storageKey))) return void (await fail('failed', 'Uploaded file not found'));
      await db.update(billsScans).set({ status: 'running', updatedAt: new Date() }).where(eq(billsScans.id, s.id));
      const text = await withTempCopy(() => storage.open(a.storageKey), path.extname(a.filename), (file) => ocr.provider.recognize(file, a.contentType));
      const parsed: ParsedBill = parseBillText(text);
      await db.update(billsScans).set({ status: 'done', rawText: text.slice(0, 20_000), parsed, error: null, updatedAt: new Date() }).where(eq(billsScans.id, s.id));
    } catch (e) {
      app.log.warn({ err: e, scanId }, 'bills OCR failed');
      await fail('failed', `Could not read the bill: ${(e as Error).message}`.slice(0, 290));
    }
  });

  // A file uploaded through the core Attachment block drives the pipeline.
  bus.on('attachment.created', async ({ attachmentId, entityType, entityId }) => {
    if (entityType === BILL_ENTITY) return void bus.publish('bill.uploaded', { billId: Number(entityId), scanId: null, attachmentId });
    if (entityType !== SCAN_ENTITY) return;
    const scanId = Number(entityId);
    const [s] = await db.select().from(billsScans).where(eq(billsScans.id, scanId));
    const [a] = await db.select().from(attachments).where(eq(attachments.id, attachmentId));
    if (!s || !a || a.uploadedBy !== s.createdBy) return;                   // only the scan's owner can attach a file
    await db.update(billsScans).set({ attachmentId, status: 'queued', error: null, updatedAt: new Date() }).where(eq(billsScans.id, s.id));
    bus.publish('bill.uploaded', { billId: null, scanId, attachmentId });
    await boss.send('bills.ocr', { scanId });
  });

  // Reminder fired for a bill -> bill.due for other modules (dashboard, automations).
  bus.on('reminder.due', async ({ entityType, entityId }) => {
    if (entityType !== BILL_ENTITY || !entityId) return;
    const [b] = await db.select().from(billsBills).where(eq(billsBills.id, Number(entityId)));
    if (b && b.status === 'unpaid') bus.publish('bill.due', { billId: b.id, provider: b.provider, dueDate: b.dueDate, amountPaise: b.amountPaise });
  });

  // ---- Bills -----------------------------------------------------------------------------------------------
  app.post('/items', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], summary: 'Save a confirmed bill (optionally from a scan)', body: createBody, response: { 201: billOut, 404: errorSchema } } },
    async (req, reply) => {
      const { scanId, ...f } = req.body;
      const scan = scanId ? await loadScan(scanId, req.auth.user.id) : null;
      const [inserted] = await db.insert(billsBills).values({
        ...f, consumerNo: f.consumerNo || null, notes: f.notes || null, refDate: refDateOf(f), scanId: scan?.id ?? null, createdBy: req.auth.user.id,
      }).returning();
      let b = inserted!;
      if (scan?.attachmentId) {
        // Move the scanned file under the bill so it shows up with the record.
        await db.update(attachments).set({ entityType: BILL_ENTITY, entityId: String(b.id), visibility: b.isPrivate ? 'private' : 'shared' }).where(eq(attachments.id, scan.attachmentId));
        await db.update(billsScans).set({ billId: b.id, updatedAt: new Date() }).where(eq(billsScans.id, scan.id));
      }
      b = await syncReminder(b);
      await audit(db, { userId: req.auth.user.id, action: 'bills.created', entityType: BILL_ENTITY, entityId: b.id, ip: req.ip });
      reply.code(201);
      return toBill(b);
    });

  app.get('/items', { schema: { tags: ['bills'], querystring: listQuery, response: { 200: z.array(billOut) } } }, async (req) => {
    const { fy, type, status, q, limit } = req.query;
    const conds: SQL[] = [visible(req.auth.user.id)];
    if (fy) { const y = parseFy(fy); conds.push(gte(billsBills.refDate, y.start), lte(billsBills.refDate, y.end)); }
    if (type) conds.push(eq(billsBills.billType, type));
    if (status) conds.push(eq(billsBills.status, status));
    if (q) conds.push(or(ilike(billsBills.provider, `%${q}%`), ilike(billsBills.consumerNo, `%${q}%`), ilike(billsBills.notes, `%${q}%`))!);
    const rows = await db.select().from(billsBills).where(and(...conds)).orderBy(desc(billsBills.dueDate), desc(billsBills.id)).limit(limit);
    return rows.map(toBill);
  });

  app.get('/items/:id', { schema: { tags: ['bills'], params: idParam, response: { 200: billOut, 404: errorSchema } } },
    async (req) => toBill(await loadBill(req.params.id, req.auth.user.id)));

  app.patch('/items/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], params: idParam, body: patchBody, response: { 200: billOut, 404: errorSchema } } }, async (req) => {
    const cur = await loadBill(req.params.id, req.auth.user.id);
    const patch = { ...req.body };
    const merged = { billDate: cur.billDate, periodEnd: cur.periodEnd, dueDate: cur.dueDate, ...patch };
    const [row] = await db.update(billsBills).set({ ...patch, refDate: refDateOf(merged), updatedAt: new Date() }).where(eq(billsBills.id, cur.id)).returning();
    let b = row!;
    if (b.status === 'unpaid' && (patch.dueDate || patch.remindDaysBefore !== undefined || patch.amountPaise !== undefined || patch.provider)) b = await syncReminder(b);
    if (patch.isPrivate !== undefined) await db.update(attachments).set({ visibility: b.isPrivate ? 'private' : 'shared' }).where(and(eq(attachments.entityType, BILL_ENTITY), eq(attachments.entityId, String(b.id))));
    return toBill(b);
  });

  app.delete('/items/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const b = await loadBill(req.params.id, req.auth.user.id);
    if (b.reminderId) await db.delete(reminders).where(eq(reminders.id, b.reminderId));
    await deleteAttachmentsFor(db, storage, BILL_ENTITY, String(b.id));
    await db.update(billsScans).set({ billId: null }).where(eq(billsScans.billId, b.id));
    await db.delete(billsBills).where(eq(billsBills.id, b.id));
    await audit(db, { userId: req.auth.user.id, action: 'bills.deleted', entityType: BILL_ENTITY, entityId: b.id, ip: req.ip });
    return { ok: true };
  });

  app.post('/items/:id/pay', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], params: idParam, body: payBody, response: { 200: billOut, 404: errorSchema } } }, async (req) => {
    const cur = await loadBill(req.params.id, req.auth.user.id);
    const paidOn = req.body.paidOn ?? todayIst();
    const [row] = await db.update(billsBills).set({
      status: 'paid', paidOn, paidAmountPaise: req.body.amountPaise ?? cur.amountPaise, paymentMethod: req.body.paymentMethod ?? null, updatedAt: new Date(),
    }).where(eq(billsBills.id, cur.id)).returning();
    const b = await syncReminder(row!);                                      // paid -> drops the pending reminder
    await audit(db, { userId: req.auth.user.id, action: 'bills.paid', entityType: BILL_ENTITY, entityId: b.id, ip: req.ip });
    bus.publish('bill.paid', { billId: b.id, provider: b.provider, amountPaise: b.paidAmountPaise ?? b.amountPaise, paidOn });
    return toBill(b);
  });

  app.post('/items/:id/unpay', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['bills'], params: idParam, response: { 200: billOut, 404: errorSchema } } }, async (req) => {
    const cur = await loadBill(req.params.id, req.auth.user.id);
    const [row] = await db.update(billsBills).set({ status: 'unpaid', paidOn: null, paidAmountPaise: null, paymentMethod: null, updatedAt: new Date() }).where(eq(billsBills.id, cur.id)).returning();
    return toBill(await syncReminder(row!));
  });

  // ---- Trends ----------------------------------------------------------------------------------------------
  app.get('/stats', {
    schema: {
      tags: ['bills'], summary: 'Monthly units and cost for one bill type (FY filter) - feeds the trend charts', querystring: statsQuery,
      response: { 200: z.object({
        fy: z.string(), type: z.enum(BILL_TYPES),
        series: z.array(z.object({ month: z.string(), label: z.string(), units: z.number(), amountPaise: z.number(), count: z.number() })),
        totals: z.object({ count: z.number(), units: z.number(), amountPaise: z.number(), paidPaise: z.number(), unpaidPaise: z.number(), avgPerUnitPaise: z.number().nullable() }),
        providers: z.array(z.string()),
      }) },
    },
  }, async (req) => {
    const y = req.query.fy ? parseFy(req.query.fy) : fyOf(todayIst());
    const base = [visible(req.auth.user.id), eq(billsBills.billType, req.query.type), gte(billsBills.refDate, y.start), lte(billsBills.refDate, y.end)];
    const rows = await db.select().from(billsBills).where(and(...base, ...(req.query.provider ? [eq(billsBills.provider, req.query.provider)] : []))).orderBy(asc(billsBills.refDate));
    const provs = await db.selectDistinct({ p: billsBills.provider }).from(billsBills).where(and(...base)).orderBy(asc(billsBills.provider));
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const series = Array.from({ length: 12 }, (_, i) => {
      const m = (3 + i) % 12, yr = y.startYear + (m < 3 ? 1 : 0);
      return { month: `${yr}-${String(m + 1).padStart(2, '0')}`, label: `${MON[m]} ${String(yr).slice(2)}`, units: 0, amountPaise: 0, count: 0 };
    });
    let units = 0, amountPaise = 0, paidPaise = 0, unitCost = 0, unitBase = 0;
    for (const b of rows) {
      const s = series.find((x) => x.month === b.refDate.slice(0, 7))!;
      s.units += b.units ?? 0; s.amountPaise += b.amountPaise; s.count++;
      units += b.units ?? 0; amountPaise += b.amountPaise;
      if (b.status === 'paid') paidPaise += b.paidAmountPaise ?? b.amountPaise;
      if (b.units) { unitCost += b.amountPaise; unitBase += b.units; }
    }
    for (const s of series) s.units = Math.round(s.units * 100) / 100;
    return {
      fy: y.label, type: req.query.type, series, providers: provs.map((p) => p.p),
      totals: {
        count: rows.length, units: Math.round(units * 100) / 100, amountPaise, paidPaise, unpaidPaise: rows.filter((b) => b.status === 'unpaid').reduce((n, b) => n + b.amountPaise, 0),
        avgPerUnitPaise: unitBase > 0 ? Math.round(unitCost / unitBase) : null,
      },
    };
  });

  // ---- Dashboard summary -----------------------------------------------------------------------------------
  app.get('/summary', {
    schema: { tags: ['bills'], response: { 200: z.object({ module: z.literal('bills'), widgets: z.array(z.object({
      key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
      items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
    })) }) } },
  }, async (req) => {
    const unpaid = await db.select().from(billsBills).where(and(visible(req.auth.user.id), eq(billsBills.status, 'unpaid'))).orderBy(asc(billsBills.dueDate), asc(billsBills.id));
    const today = todayIst();
    const total = unpaid.reduce((n, b) => n + b.amountPaise, 0);
    return {
      module: 'bills' as const,
      widgets: [
        { key: 'bills-unpaid-total', title: 'Unpaid bills', kind: 'number' as const, value: formatInr(total / 100) },
        { key: 'bills-unpaid-count', title: 'Bills to pay', kind: 'number' as const, value: unpaid.length },
        {
          key: 'bills-due', title: 'Bills due', kind: 'list' as const,
          items: unpaid.slice(0, 6).map((b) => ({
            label: `${b.provider} (${b.billType}) ${formatInr(b.amountPaise / 100, { decimals: b.amountPaise % 100 === 0 ? 0 : 2 })}`,
            sub: b.dueDate < today ? `Overdue since ${b.dueDate}` : `Due ${b.dueDate}`, date: b.dueDate, href: `/bills/${b.id}`,
          })),
        },
      ],
    };
  });
}
