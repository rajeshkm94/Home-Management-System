import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit.js';
import { reminders } from '../db/schema.js';
import { HttpError, errorSchema, idParam, isoDateTime, jsonify, notFound, pageQuery, type App } from '../http.js';
import { createReminder, markDone, snooze } from '../reminders.js';

const out = z.object({
  id: z.number(), ownerUserId: z.number(), title: z.string(), notes: z.string().nullable(), entityType: z.string().nullable(), entityId: z.string().nullable(),
  startAt: z.string(), dueAt: z.string(), rrule: z.string().nullable(), snoozedUntil: z.string().nullable(), status: z.enum(['pending', 'fired', 'done']),
  channels: z.array(z.string()), lastFiredAt: z.string().nullable(), fireCount: z.number(), doneAt: z.string().nullable(), createdAt: z.string(),
});
const channels = z.array(z.enum(['in_app', 'email', 'ntfy', 'webpush'])).default(['in_app']);
const create = z.object({
  title: z.string().min(1).max(200), notes: z.string().max(5000).nullish(), dueAt: isoDateTime,
  rrule: z.string().max(255).nullish().describe('RRULE-lite, e.g. FREQ=MONTHLY;BYMONTHDAY=5'),
  entityType: z.string().max(60).nullish(), entityId: z.string().max(64).nullish(), channels,
});

export default async function reminderRoutes(app: App) {
  const db = app.db;
  async function mine(id: number, userId: number) {
    const [r] = await db.select().from(reminders).where(and(eq(reminders.id, id), eq(reminders.ownerUserId, userId)));
    if (!r) throw notFound('Reminder not found');
    return r;
  }
  const bad = (e: unknown) => { throw new HttpError(400, (e as Error).message); };

  app.get('/api/v1/reminders', {
    onRequest: app.authenticate,
    schema: { tags: ['reminders'], querystring: pageQuery.extend({ status: z.enum(['pending', 'fired', 'done', 'open']).optional(), entityType: z.string().optional(), entityId: z.string().optional() }), response: { 200: z.array(out) } },
  }, async (req) => {
    const q = req.query;
    const conds = [eq(reminders.ownerUserId, req.auth.user.id)];
    if (q.status === 'open') conds.push(inArray(reminders.status, ['pending', 'fired']));
    else if (q.status) conds.push(eq(reminders.status, q.status));
    if (q.entityType) conds.push(eq(reminders.entityType, q.entityType));
    if (q.entityId) conds.push(eq(reminders.entityId, q.entityId));
    return (await db.select().from(reminders).where(and(...conds)).orderBy(asc(reminders.dueAt)).limit(q.limit).offset(q.offset)).map(jsonify);
  });
  app.get('/api/v1/reminders/:id', { onRequest: app.authenticate, schema: { tags: ['reminders'], params: idParam, response: { 200: out, 404: errorSchema } } }, async (req) => jsonify(await mine(req.params.id, req.auth.user.id)));

  app.post('/api/v1/reminders', { onRequest: app.authenticate, schema: { tags: ['reminders'], body: create, response: { 201: out, 400: errorSchema } } }, async (req, reply) => {
    const r = await createReminder(db, { ...req.body, dueAt: new Date(req.body.dueAt), ownerUserId: req.auth.user.id }).catch(bad);
    await audit(db, { userId: req.auth.user.id, action: 'reminder.create', entityType: 'reminder', entityId: r.id, ip: req.ip });
    reply.code(201);
    return jsonify(r);
  });
  app.patch('/api/v1/reminders/:id', { onRequest: app.authenticate, schema: { tags: ['reminders'], params: idParam, body: create.partial(), response: { 200: out, 400: errorSchema, 404: errorSchema } } }, async (req) => {
    const cur = await mine(req.params.id, req.auth.user.id);
    const b = req.body;
    const dueAt = b.dueAt ? new Date(b.dueAt) : undefined;
    const rrule = b.rrule === undefined ? cur.rrule : b.rrule;
    if (rrule) { const { validateRule } = await import('../recurrence.js'); try { validateRule(rrule, dueAt ?? cur.startAt); } catch (e) { bad(e); } }
    const [r] = await db.update(reminders).set({
      ...(b.title !== undefined && { title: b.title }), ...(b.notes !== undefined && { notes: b.notes }), ...(b.channels && { channels: b.channels }),
      ...(b.entityType !== undefined && { entityType: b.entityType }), ...(b.entityId !== undefined && { entityId: b.entityId }),
      rrule, ...(dueAt && { dueAt, startAt: dueAt, snoozedUntil: null, status: 'pending' as const }),
    }).where(eq(reminders.id, cur.id)).returning();
    return jsonify(r!);
  });
  app.delete('/api/v1/reminders/:id', { onRequest: app.authenticate, schema: { tags: ['reminders'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    await mine(req.params.id, req.auth.user.id);
    await db.delete(reminders).where(eq(reminders.id, req.params.id));
    return { ok: true };
  });
  app.post('/api/v1/reminders/:id/snooze', {
    onRequest: app.authenticate,
    schema: { tags: ['reminders'], params: idParam, body: z.object({ minutes: z.number().int().min(1).max(60 * 24 * 30).optional(), until: isoDateTime.optional() }).refine((b) => !!b.minutes !== !!b.until, 'Provide exactly one of minutes or until'), response: { 200: out, 404: errorSchema } },
  }, async (req) => {
    const r = await mine(req.params.id, req.auth.user.id);
    const until = req.body.until ? new Date(req.body.until) : new Date(Date.now() + req.body.minutes! * 60_000);
    return jsonify(await snooze(db, r, until));
  });
  app.post('/api/v1/reminders/:id/done', { onRequest: app.authenticate, schema: { tags: ['reminders'], params: idParam, response: { 200: out, 404: errorSchema } } }, async (req) =>
    jsonify(await markDone(db, await mine(req.params.id, req.auth.user.id))));
}
