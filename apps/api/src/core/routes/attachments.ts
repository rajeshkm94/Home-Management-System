import multipart from '@fastify/multipart';
import { and, eq } from 'drizzle-orm';
import path from 'node:path';
import { z } from 'zod';
import type { AttachmentGuards } from '../attachment-access.js';
import { audit } from '../audit.js';
import { WRITERS, type User } from '../auth.js';
import { attachments, type Role } from '../db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, notFound, type App } from '../http.js';
import { FileTooLargeError, type Storage } from '../storage.js';

const out = z.object({
  id: z.number(), entityType: z.string(), entityId: z.string(), filename: z.string(), contentType: z.string(), size: z.number(),
  sha256: z.string(), visibility: z.enum(['shared', 'private']), uploadedBy: z.number().nullable(), createdAt: z.string(),
});
const INLINE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const SAFE_NAME = /^[a-z][a-z0-9_.-]{0,59}$/i;

type Row = typeof attachments.$inferSelect;
const ownFlagAllows = (a: Row, userId: number, role: Role) => a.visibility === 'shared' || a.uploadedBy === userId || role === 'admin';
const toOut = (a: Row) => jsonify({ ...a, storageKey: undefined });

export default async function attachmentRoutes(app: App, opts: { storage: Storage; bus: import('../events.js').EventBus; guards: AttachmentGuards }) {
  const { db, config } = app;
  const { storage, bus, guards } = opts;

  /** The owning module's guard (if any) must allow the parent record, and the attachment's own flag must allow the file. */
  const guardAllows = async (entityType: string, entityId: string, user: User) => {
    const guard = guards.get(entityType);
    return guard ? await guard(entityId, user) : true;
  };
  const canSee = async (a: Row, user: User) => ownFlagAllows(a, user.id, user.role) && (await guardAllows(a.entityType, a.entityId, user));
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1 } });

  app.post('/api/v1/attachments', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['attachments'], summary: 'Upload a file (multipart: fields entityType, entityId, visibility? then file)', consumes: ['multipart/form-data'], response: { 201: out, 400: errorSchema, 413: errorSchema } },
    attachValidation: false,
  }, async (req, reply) => {
    const fields: Record<string, string> = {};
    let saved: Awaited<ReturnType<Storage['save']>> | undefined;
    let filename = 'file', contentType = 'application/octet-stream';
    for await (const part of req.parts()) {
      if (part.type === 'field') { fields[part.fieldname] = String(part.value); continue; }
      if (saved) { part.file.resume(); continue; }
      filename = path.basename(part.filename || 'file').slice(0, 255);
      contentType = part.mimetype || contentType;
      try {
        saved = await storage.save(part.file, { maxBytes: config.maxUploadBytes, ext: path.extname(filename) });
      } catch (e) {
        if (e instanceof FileTooLargeError || (e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new HttpError(413, 'File too large');
        throw e;
      }
    }
    try {
      if (!saved) throw new HttpError(400, 'No file provided');
      const meta = z.object({ entityType: z.string().regex(SAFE_NAME), entityId: z.string().min(1).max(64), visibility: z.enum(['shared', 'private']).default('shared') }).safeParse(fields);
      if (!meta.success) throw new HttpError(400, 'entityType, entityId required (visibility: shared|private)');
      if (!(await guardAllows(meta.data.entityType, meta.data.entityId, req.auth.user))) throw notFound('Record not found');
      const [a] = await db.insert(attachments).values({
        ...meta.data, filename, contentType, size: saved.size, sha256: saved.sha256, storageKey: saved.key, uploadedBy: req.auth.user.id,
      }).returning();
      await audit(db, { userId: req.auth.user.id, action: 'attachment.create', entityType: 'attachment', entityId: a!.id, detail: { for: `${a!.entityType}:${a!.entityId}` }, ip: req.ip });
      bus.publish('attachment.created', { attachmentId: a!.id, entityType: a!.entityType, entityId: a!.entityId });
      reply.code(201);
      return toOut(a!);
    } catch (e) {
      if (saved) await storage.delete(saved.key);
      throw e;
    }
  });

  app.get('/api/v1/attachments', {
    onRequest: app.authenticate,
    schema: { tags: ['attachments'], querystring: z.object({ entityType: z.string(), entityId: z.string() }), response: { 200: z.array(out) } },
  }, async (req) => {
    const rows = await db.select().from(attachments).where(and(eq(attachments.entityType, req.query.entityType), eq(attachments.entityId, req.query.entityId)));
    if (!(await guardAllows(req.query.entityType, req.query.entityId, req.auth.user))) return [];
    return rows.filter((a) => ownFlagAllows(a, req.auth.user.id, req.auth.user.role)).map(toOut);
  });

  app.get('/api/v1/attachments/:id/download', {
    onRequest: app.authenticate,
    schema: { tags: ['attachments'], summary: 'Authenticated file download (the only way files are served)', params: idParam, querystring: z.object({ download: z.coerce.boolean().optional() }) },
  }, async (req, reply) => {
    const [a] = await db.select().from(attachments).where(eq(attachments.id, req.params.id));
    if (!a || !(await canSee(a, req.auth.user)) || !(await storage.exists(a.storageKey))) throw notFound('Attachment not found');
    const inline = INLINE_TYPES.has(a.contentType) && !req.query.download;
    reply
      .header('Content-Type', INLINE_TYPES.has(a.contentType) ? a.contentType : 'application/octet-stream')
      .header('Content-Length', a.size)
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store');
    return reply.send(storage.open(a.storageKey));
  });

  app.delete('/api/v1/attachments/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['attachments'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const [a] = await db.select().from(attachments).where(eq(attachments.id, req.params.id));
    if (!a || !(await canSee(a, req.auth.user))) throw notFound('Attachment not found');
    await db.delete(attachments).where(eq(attachments.id, a.id));
    await storage.delete(a.storageKey);
    await audit(db, { userId: req.auth.user.id, action: 'attachment.delete', entityType: 'attachment', entityId: a.id, ip: req.ip });
    bus.publish('attachment.deleted', { attachmentId: a.id, entityType: a.entityType, entityId: a.entityId });
    return { ok: true };
  });
}

/** Service helper for modules that need the file stream or want to delete all files of a record. */
export async function deleteAttachmentsFor(db: import('../db/client.js').Db, storage: Storage, entityType: string, entityId: string) {
  const rows = await db.delete(attachments).where(and(eq(attachments.entityType, entityType), eq(attachments.entityId, entityId))).returning();
  for (const a of rows) await storage.delete(a.storageKey);
  return rows.length;
}
