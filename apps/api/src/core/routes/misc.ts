import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { WRITERS } from '../auth.js';
import { auditLog, categories, entityTags, notifications, tags } from '../db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, notFound, pageQuery, type App } from '../http.js';

const ok = z.object({ ok: z.boolean() });
const tagOut = z.object({ id: z.number(), name: z.string(), color: z.string().nullable() });
const catBody = z.object({ kind: z.string().min(1).max(40), name: z.string().min(1).max(80), parentId: z.number().int().nullish(), icon: z.string().max(40).nullish(), color: z.string().max(9).nullish(), sortOrder: z.number().int().default(0) });
const catOut = catBody.extend({ id: z.number() });
const notifOut = z.object({ id: z.number(), kind: z.string(), title: z.string(), body: z.string().nullable(), entityType: z.string().nullable(), entityId: z.string().nullable(), delivery: z.record(z.string(), z.string()), readAt: z.string().nullable(), createdAt: z.string() });

export default async function miscRoutes(app: App) {
  const db = app.db;
  const unique = (e: unknown, msg: string) => { if ((e as { code?: string; cause?: { code?: string } }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505') throw new HttpError(409, msg); throw e; };

  // ---- tags ----
  app.get('/api/v1/tags', { onRequest: app.authenticate, schema: { tags: ['tags'], response: { 200: z.array(tagOut) } } }, async () => db.select().from(tags).orderBy(tags.name));
  app.post('/api/v1/tags', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['tags'], body: z.object({ name: z.string().min(1).max(60), color: z.string().max(9).nullish() }), response: { 201: tagOut, 409: errorSchema } } }, async (req, reply) => {
    const [t] = await db.insert(tags).values(req.body).returning().catch((e) => unique(e, 'Tag already exists'));
    reply.code(201); return t!;
  });
  app.delete('/api/v1/tags/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['tags'], params: idParam, response: { 200: ok } } }, async (req) => { await db.delete(tags).where(eq(tags.id, req.params.id)); return { ok: true }; });
  app.get('/api/v1/entities/:entityType/:entityId/tags', { onRequest: app.authenticate, schema: { tags: ['tags'], params: z.object({ entityType: z.string(), entityId: z.string() }), response: { 200: z.array(tagOut) } } }, async (req) =>
    db.select({ id: tags.id, name: tags.name, color: tags.color }).from(entityTags).innerJoin(tags, eq(tags.id, entityTags.tagId)).where(and(eq(entityTags.entityType, req.params.entityType), eq(entityTags.entityId, req.params.entityId))));
  app.put('/api/v1/entities/:entityType/:entityId/tags', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['tags'], summary: 'Replace the tag set of any record', params: z.object({ entityType: z.string(), entityId: z.string() }), body: z.object({ tagIds: z.array(z.number().int()).max(50) }), response: { 200: z.array(tagOut) } },
  }, async (req) => {
    const { entityType, entityId } = req.params;
    const valid = req.body.tagIds.length ? await db.select().from(tags).where(inArray(tags.id, req.body.tagIds)) : [];
    await db.transaction(async (tx) => {
      await tx.delete(entityTags).where(and(eq(entityTags.entityType, entityType), eq(entityTags.entityId, entityId)));
      if (valid.length) await tx.insert(entityTags).values(valid.map((t) => ({ tagId: t.id, entityType, entityId })));
    });
    return valid;
  });

  // ---- categories ----
  app.get('/api/v1/categories', { onRequest: app.authenticate, schema: { tags: ['categories'], querystring: z.object({ kind: z.string().optional() }), response: { 200: z.array(catOut) } } }, async (req) =>
    db.select().from(categories).where(req.query.kind ? eq(categories.kind, req.query.kind) : undefined).orderBy(categories.kind, categories.sortOrder, categories.name));
  app.post('/api/v1/categories', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['categories'], body: catBody, response: { 201: catOut, 409: errorSchema } } }, async (req, reply) => {
    const [c] = await db.insert(categories).values(req.body).returning().catch((e) => unique(e, 'Category already exists for this kind'));
    reply.code(201); return c!;
  });
  app.patch('/api/v1/categories/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['categories'], params: idParam, body: catBody.partial(), response: { 200: catOut, 404: errorSchema } } }, async (req) => {
    const [c] = await db.update(categories).set(req.body).where(eq(categories.id, req.params.id)).returning();
    if (!c) throw notFound('Category not found'); return c;
  });
  app.delete('/api/v1/categories/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['categories'], params: idParam, response: { 200: ok } } }, async (req) => { await db.delete(categories).where(eq(categories.id, req.params.id)); return { ok: true }; });

  // ---- notifications (in-app inbox) ----
  app.get('/api/v1/notifications', { onRequest: app.authenticate, schema: { tags: ['notifications'], querystring: pageQuery.extend({ unread: z.coerce.boolean().optional() }), response: { 200: z.array(notifOut) } } }, async (req) =>
    (await db.select().from(notifications).where(and(eq(notifications.userId, req.auth.user.id), req.query.unread ? isNull(notifications.readAt) : undefined)).orderBy(desc(notifications.createdAt)).limit(req.query.limit).offset(req.query.offset)).map(jsonify));
  app.get('/api/v1/notifications/unread-count', { onRequest: app.authenticate, schema: { tags: ['notifications'], response: { 200: z.object({ count: z.number() }) } } }, async (req) => {
    const [r] = await db.select({ c: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, req.auth.user.id), isNull(notifications.readAt)));
    return { count: r?.c ?? 0 };
  });
  app.post('/api/v1/notifications/:id/read', { onRequest: app.authenticate, schema: { tags: ['notifications'], params: idParam, response: { 200: ok } } }, async (req) => {
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, req.params.id), eq(notifications.userId, req.auth.user.id))); return { ok: true };
  });
  app.post('/api/v1/notifications/read-all', { onRequest: app.authenticate, schema: { tags: ['notifications'], response: { 200: ok } } }, async (req) => {
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, req.auth.user.id), isNull(notifications.readAt))); return { ok: true };
  });

  // ---- audit log (admin) ----
  app.get('/api/v1/audit', {
    onRequest: app.requireRole('admin'),
    schema: { tags: ['audit'], querystring: pageQuery.extend({ action: z.string().optional(), entityType: z.string().optional() }), response: { 200: z.array(z.object({ id: z.number(), at: z.string(), userId: z.number().nullable(), action: z.string(), entityType: z.string().nullable(), entityId: z.string().nullable(), detail: z.record(z.string(), z.unknown()), ip: z.string().nullable() })) } },
  }, async (req) => (await db.select().from(auditLog).where(and(req.query.action ? eq(auditLog.action, req.query.action) : undefined, req.query.entityType ? eq(auditLog.entityType, req.query.entityType) : undefined)).orderBy(desc(auditLog.id)).limit(req.query.limit).offset(req.query.offset)).map(jsonify));
}
