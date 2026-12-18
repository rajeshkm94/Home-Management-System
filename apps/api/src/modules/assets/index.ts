import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS, type User } from '../../core/auth.js';
import { reminders } from '../../core/db/schema.js';
import type { Db } from '../../core/db/client.js';
import { errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { createReminder } from '../../core/reminders.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { assetsItems, assetsServices } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap {
    'asset.created': { assetId: number; name: string };
    'warranty.expiring': { assetId: number; name: string; kind: 'warranty' | 'amc'; expiryDate: string };
  }
}

const REMIND_DAYS_BEFORE = 30;
const dateStr = z.iso.date();
const paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const itemBody = z.object({
  name: z.string().min(1).max(160),
  categoryId: z.number().int().nullish(),
  room: z.string().max(80).nullish(),
  brand: z.string().max(80).nullish(),
  model: z.string().max(120).nullish(),
  serialNumber: z.string().max(120).nullish(),
  purchaseDate: dateStr.nullish(),
  pricePaise: paise.nullish(),
  shop: z.string().max(160).nullish(),
  warrantyExpiry: dateStr.nullish(),
  amcExpiry: dateStr.nullish(),
  ownerPersonId: z.number().int().nullish(),
  isPrivate: z.boolean().default(false),
  notes: z.string().max(5000).nullish(),
});
const itemOut = itemBody.extend({
  id: z.number(), status: z.enum(['active', 'sold', 'disposed']),
  disposalDate: z.string().nullable(), disposalAmountPaise: z.number().nullable(), disposalNotes: z.string().nullable(),
  warrantyReminderId: z.number().nullable(), amcReminderId: z.number().nullable(),
  createdBy: z.number().nullable(), createdAt: z.string(), updatedAt: z.string(),
});
const serviceBody = z.object({
  serviceDate: dateStr, vendor: z.string().max(160).nullish(), description: z.string().max(5000).nullish(),
  costPaise: paise.nullish(), nextDueDate: dateStr.nullish(),
});
const serviceOut = serviceBody.extend({ id: z.number(), assetId: z.number(), createdAt: z.string() });

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Item = typeof assetsItems.$inferSelect;
const visible = (u: User) => or(
  eq(assetsItems.isPrivate, false), eq(assetsItems.createdBy, u.id),
  u.personId != null ? eq(assetsItems.ownerPersonId, u.personId) : undefined,
) as SQL;
const canSee = (a: Item, u: User) => !a.isPrivate || a.createdBy === u.id || (u.personId != null && a.ownerPersonId === u.personId);

/** Create/replace/remove the "expires in 30 days" reminder for one expiry date. Returns the new reminder id. */
async function syncReminder(db: Db, a: Item, kind: 'warranty' | 'amc', ownerUserId: number, expiry: string | null, oldId: number | null) {
  if (oldId) await db.delete(reminders).where(and(eq(reminders.id, oldId), eq(reminders.entityType, 'asset')));
  if (!expiry || expiry < today() || a.status !== 'active') return null;
  const target = new Date(`${addDays(expiry, -REMIND_DAYS_BEFORE)}T09:00:00+05:30`);
  const dueAt = target.getTime() > Date.now() ? target : new Date(Date.now() + 60_000);
  const r = await createReminder(db, {
    ownerUserId, dueAt, entityType: 'asset', entityId: String(a.id), channels: ['in_app', 'ntfy', 'email'],
    title: `${kind === 'amc' ? 'AMC' : 'Warranty'} expires ${expiry}: ${a.name}`,
  });
  return r.id;
}

async function syncReminders(db: Db, a: Item, ownerUserId: number) {
  const w = await syncReminder(db, a, 'warranty', ownerUserId, a.warrantyExpiry, a.warrantyReminderId);
  const m = await syncReminder(db, a, 'amc', ownerUserId, a.amcExpiry, a.amcReminderId);
  const [row] = await db.update(assetsItems).set({ warrantyReminderId: w, amcReminderId: m }).where(eq(assetsItems.id, a.id)).returning();
  return row!;
}

export async function register({ app, db, bus, boss, storage }: ModuleContext) {
  const getItem = async (id: number, user: User) => {
    const [a] = await db.select().from(assetsItems).where(eq(assetsItems.id, id));
    if (!a || !canSee(a, user)) throw notFound('Asset not found');
    return a;
  };

  app.get('/items', {
    schema: {
      tags: ['assets'],
      querystring: z.object({ q: z.string().optional(), room: z.string().optional(), categoryId: z.coerce.number().int().optional(), status: z.enum(['active', 'sold', 'disposed']).optional() }),
      response: { 200: z.array(itemOut) },
    },
  }, async (req) => {
    const { q, room, categoryId, status } = req.query;
    const conds: (SQL | undefined)[] = [visible(req.auth.user)];
    if (q) conds.push(sql`(${assetsItems.name} ilike ${'%' + q + '%'} or ${assetsItems.serialNumber} ilike ${'%' + q + '%'} or ${assetsItems.brand} ilike ${'%' + q + '%'})`);
    if (room) conds.push(eq(assetsItems.room, room));
    if (categoryId) conds.push(eq(assetsItems.categoryId, categoryId));
    if (status) conds.push(eq(assetsItems.status, status));
    return (await db.select().from(assetsItems).where(and(...conds)).orderBy(asc(assetsItems.name)).limit(500)).map(jsonify);
  });

  app.get('/items/:id', { schema: { tags: ['assets'], params: idParam, response: { 200: itemOut, 404: errorSchema } } },
    async (req) => jsonify(await getItem(req.params.id, req.auth.user)));

  app.post('/items', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['assets'], body: itemBody, response: { 201: itemOut } } }, async (req, reply) => {
    const [a] = await db.insert(assetsItems).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    const row = await syncReminders(db, a!, req.auth.user.id);
    await audit(db, { userId: req.auth.user.id, action: 'asset.created', entityType: 'asset', entityId: row.id });
    bus.publish('asset.created', { assetId: row.id, name: row.name });
    reply.code(201);
    return jsonify(row);
  });

  app.patch('/items/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['assets'], params: idParam, body: itemBody.partial(), response: { 200: itemOut, 404: errorSchema } } }, async (req) => {
    const cur = await getItem(req.params.id, req.auth.user);
    const [a] = await db.update(assetsItems).set({ ...req.body, updatedAt: new Date() }).where(eq(assetsItems.id, cur.id)).returning();
    const datesChanged = 'warrantyExpiry' in req.body || 'amcExpiry' in req.body;
    return jsonify(datesChanged ? await syncReminders(db, a!, req.auth.user.id) : a!);
  });

  app.delete('/items/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['assets'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const a = await getItem(req.params.id, req.auth.user);
    const rids = [a.warrantyReminderId, a.amcReminderId].filter((x): x is number => x != null);
    if (rids.length) await db.delete(reminders).where(and(inArray(reminders.id, rids), eq(reminders.entityType, 'asset')));
    const svcs = await db.select({ id: assetsServices.id }).from(assetsServices).where(eq(assetsServices.assetId, a.id));
    for (const s of svcs) await deleteAttachmentsFor(db, storage, 'asset_service', String(s.id));
    await deleteAttachmentsFor(db, storage, 'asset', String(a.id));
    await db.delete(assetsItems).where(eq(assetsItems.id, a.id));
    await audit(db, { userId: req.auth.user.id, action: 'asset.deleted', entityType: 'asset', entityId: a.id });
    return { ok: true };
  });

  // Resale / disposal record. Ends warranty reminders.
  app.post('/items/:id/dispose', {
    onRequest: app.requireRole(...WRITERS),
    schema: {
      tags: ['assets'], params: idParam,
      body: z.object({ status: z.enum(['sold', 'disposed']), disposalDate: dateStr, amountPaise: paise.nullish(), notes: z.string().max(5000).nullish() }),
      response: { 200: itemOut, 404: errorSchema },
    },
  }, async (req) => {
    const cur = await getItem(req.params.id, req.auth.user);
    const b = req.body;
    const [a] = await db.update(assetsItems).set({
      status: b.status, disposalDate: b.disposalDate, disposalAmountPaise: b.amountPaise ?? null, disposalNotes: b.notes ?? null, updatedAt: new Date(),
    }).where(eq(assetsItems.id, cur.id)).returning();
    await audit(db, { userId: req.auth.user.id, action: `asset.${b.status}`, entityType: 'asset', entityId: cur.id });
    return jsonify(await syncReminders(db, a!, req.auth.user.id));
  });

  // Service history
  app.get('/items/:id/services', { schema: { tags: ['assets'], params: idParam, response: { 200: z.array(serviceOut), 404: errorSchema } } }, async (req) => {
    const a = await getItem(req.params.id, req.auth.user);
    return (await db.select().from(assetsServices).where(eq(assetsServices.assetId, a.id)).orderBy(desc(assetsServices.serviceDate), desc(assetsServices.id))).map(jsonify);
  });
  app.post('/items/:id/services', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['assets'], params: idParam, body: serviceBody, response: { 201: serviceOut, 404: errorSchema } } }, async (req, reply) => {
    const a = await getItem(req.params.id, req.auth.user);
    const [s] = await db.insert(assetsServices).values({ ...req.body, assetId: a.id }).returning();
    reply.code(201);
    return jsonify(s!);
  });
  app.delete('/services/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['assets'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const [s] = await db.select().from(assetsServices).where(eq(assetsServices.id, req.params.id));
    if (!s) throw notFound('Service entry not found');
    await getItem(s.assetId, req.auth.user);
    await deleteAttachmentsFor(db, storage, 'asset_service', String(s.id));
    await db.delete(assetsServices).where(eq(assetsServices.id, s.id));
    return { ok: true };
  });

  // Dashboard summary
  app.get('/summary', {
    schema: {
      tags: ['assets'],
      response: { 200: z.object({ module: z.literal('assets'), widgets: z.array(z.object({
        key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
        items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
      })) }) },
    },
  }, async (req) => {
    const horizon = addDays(today(), 60);
    const rows = await db.select().from(assetsItems)
      .where(and(visible(req.auth.user), eq(assetsItems.status, 'active'),
        or(and(isNotNull(assetsItems.warrantyExpiry), sql`${assetsItems.warrantyExpiry} between ${today()} and ${horizon}`),
          and(isNotNull(assetsItems.amcExpiry), sql`${assetsItems.amcExpiry} between ${today()} and ${horizon}`))));
    const items = rows.flatMap((a) => [
      a.warrantyExpiry && a.warrantyExpiry >= today() && a.warrantyExpiry <= horizon ? { label: a.name, sub: 'Warranty expires', date: a.warrantyExpiry, href: '/assets' } : null,
      a.amcExpiry && a.amcExpiry >= today() && a.amcExpiry <= horizon ? { label: a.name, sub: 'AMC expires', date: a.amcExpiry, href: '/assets' } : null,
    ]).filter((x): x is NonNullable<typeof x> => x !== null).sort((x, y) => x.date.localeCompare(y.date));
    return { module: 'assets' as const, widgets: [
      { key: 'expiring-warranties', title: 'Expiring warranties (60 days)', kind: 'list' as const, items: items.slice(0, 8) },
      { key: 'expiring-count', title: 'Warranties/AMC expiring soon', kind: 'number' as const, value: items.length },
    ] };
  });

  // Reminder fired for an asset -> announce on the bus for other modules / automation.
  bus.on('reminder.due', async (p) => {
    if (p.entityType !== 'asset' || !p.entityId) return;
    const [a] = await db.select().from(assetsItems).where(eq(assetsItems.id, Number(p.entityId)));
    if (!a) return;
    const kind = a.amcReminderId === p.reminderId ? 'amc' : 'warranty';
    const expiryDate = kind === 'amc' ? a.amcExpiry : a.warrantyExpiry;
    if (expiryDate) bus.publish('warranty.expiring', { assetId: a.id, name: a.name, kind, expiryDate });
  });

  // Daily safety net: re-create missing reminders for items whose dates are in the future.
  await boss.work('assets.reminder-sync', async () => {
    const rows = await db.select().from(assetsItems).where(and(eq(assetsItems.status, 'active'), or(isNotNull(assetsItems.warrantyExpiry), isNotNull(assetsItems.amcExpiry))));
    for (const a of rows) {
      const needW = a.warrantyExpiry && a.warrantyExpiry >= today() && !a.warrantyReminderId;
      const needA = a.amcExpiry && a.amcExpiry >= today() && !a.amcReminderId;
      if ((needW || needA) && a.createdBy) await syncReminders(db, a, a.createdBy);
    }
  });
  await boss.schedule('assets.reminder-sync', '30 3 * * *');
}

