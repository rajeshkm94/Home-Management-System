import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit.js';
import { WRITERS } from '../auth.js';
import { people } from '../db/schema.js';
import { errorSchema, idParam, jsonify, notFound, pageQuery, type App } from '../http.js';

const body = z.object({
  fullName: z.string().min(1).max(160),
  nickname: z.string().max(80).nullish(),
  relation: z.string().max(60).nullish(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  bloodGroup: z.string().max(8).nullish(),
  phone: z.string().max(40).nullish(),
  email: z.string().max(255).nullish(),
  photoAttachmentId: z.number().int().nullish(),
  contacts: z.array(z.object({ label: z.string().max(60), value: z.string().max(200) })).default([]),
  notes: z.string().max(5000).nullish(),
  isPrivate: z.boolean().default(false),
});
const out = body.extend({ id: z.number(), createdAt: z.string(), updatedAt: z.string() });

export default async function peopleRoutes(app: App) {
  const db = app.db;

  app.get('/api/v1/people', { onRequest: app.authenticate, schema: { tags: ['people'], querystring: pageQuery, response: { 200: z.array(out) } } }, async (req) => {
    const rows = await db.select().from(people).orderBy(people.fullName).limit(req.query.limit).offset(req.query.offset);
    // Private profiles: visible to admins and to the person's own linked user only.
    return rows.filter((p) => !p.isPrivate || req.auth.user.role === 'admin' || p.id === req.auth.user.personId).map(jsonify);
  });
  app.get('/api/v1/people/:id', { onRequest: app.authenticate, schema: { tags: ['people'], params: idParam, response: { 200: out, 404: errorSchema } } }, async (req) => {
    const [p] = await db.select().from(people).where(eq(people.id, req.params.id));
    if (!p || (p.isPrivate && req.auth.user.role !== 'admin' && p.id !== req.auth.user.personId)) throw notFound('Person not found');
    return jsonify(p);
  });
  app.post('/api/v1/people', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['people'], body, response: { 201: out } } }, async (req, reply) => {
    const [p] = await db.insert(people).values(req.body).returning();
    await audit(db, { userId: req.auth.user.id, action: 'person.create', entityType: 'person', entityId: p!.id, ip: req.ip });
    reply.code(201);
    return jsonify(p!);
  });
  app.patch('/api/v1/people/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['people'], params: idParam, body: body.partial(), response: { 200: out, 404: errorSchema } } }, async (req) => {
    const [p] = await db.update(people).set({ ...req.body, updatedAt: new Date() }).where(eq(people.id, req.params.id)).returning();
    if (!p) throw notFound('Person not found');
    await audit(db, { userId: req.auth.user.id, action: 'person.update', entityType: 'person', entityId: p.id, ip: req.ip });
    return jsonify(p);
  });
  app.delete('/api/v1/people/:id', { onRequest: app.requireRole('admin'), schema: { tags: ['people'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const r = await db.delete(people).where(eq(people.id, req.params.id)).returning({ id: people.id });
    if (!r.length) throw notFound('Person not found');
    await audit(db, { userId: req.auth.user.id, action: 'person.delete', entityType: 'person', entityId: req.params.id, ip: req.ip });
    return { ok: true };
  });
}
