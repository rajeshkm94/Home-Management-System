import { and, asc, eq, gte, inArray, isNotNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { attachments, categories, entityTags, reminders, tags } from '../../core/db/schema.js';
import { errorSchema, idParam, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { createReminder } from '../../core/reminders.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { documentsDocs } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap {
    'document.uploaded': { documentId: number; attachmentId: number };
    'document.expiring': { documentId: number; title: string; expiresOn: string };
    'document.ocr_done': { documentId: number; text: string };
  }
}

const ENTITY = 'document';
const DEFAULT_CATEGORIES = ['Identity', 'Property', 'Vehicle', 'Insurance', 'Medical', 'Tax', 'Education', 'Bank & Finance', 'Warranty', 'Other'];
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const fields = {
  title: z.string().min(1).max(200),
  categoryId: z.number().int().nullish(),
  ownerPersonId: z.number().int().nullish(),
  isPrivate: z.boolean().default(false),
  docNumber: z.string().max(100).nullish(),
  issuedOn: date.nullish(),
  expiresOn: date.nullish(),
  reminderDays: z.number().int().min(0).max(730).default(30),
  notes: z.string().max(5000).nullish(),
};
const patchFields = z.object(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v).optional()]))) as unknown as z.ZodType<Partial<z.infer<z.ZodObject<typeof fields>>>>;
const tagOut = z.object({ id: z.number(), name: z.string(), color: z.string().nullable() });
const out = z.object({
  id: z.number(), ...fields, hasText: z.boolean(), createdBy: z.number().nullable(), createdAt: z.string(), updatedAt: z.string(),
  attachments: z.array(z.object({ id: z.number(), filename: z.string(), contentType: z.string(), size: z.number(), downloadUrl: z.string() })),
  tags: z.array(tagOut),
});
const listQuery = z.object({
  q: z.string().max(200).optional(), categoryId: z.coerce.number().int().optional(), ownerPersonId: z.coerce.number().int().optional(),
  tagId: z.coerce.number().int().optional(), expiringInDays: z.coerce.number().int().min(0).max(3650).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100), offset: z.coerce.number().int().min(0).default(0),
});

type Row = typeof documentsDocs.$inferSelect;

export async function register({ app, db, bus, storage, boss, guardAttachments }: ModuleContext) {
  const canSee = (d: Row, u: { id: number; personId: number | null }) =>
    !d.isPrivate || d.createdBy === u.id || (d.ownerPersonId != null && d.ownerPersonId === u.personId);

  // A private document's files follow the document: nobody else (admins included) can list, download, add or delete them.
  guardAttachments(ENTITY, async (entityId, user) => {
    const id = Number(entityId);
    if (!Number.isInteger(id)) return false;
    const [d] = await db.select().from(documentsDocs).where(eq(documentsDocs.id, id));
    return !!d && canSee(d, user);
  });
  /** SQL form of canSee for list queries. */
  const visibleSql = (u: { id: number; personId: number | null }): SQL =>
    or(eq(documentsDocs.isPrivate, false), eq(documentsDocs.createdBy, u.id), u.personId != null ? eq(documentsDocs.ownerPersonId, u.personId) : sql`false`)!;

  async function present(rows: Row[], userId: number) {
    if (!rows.length) return [];
    const ids = rows.map((r) => String(r.id));
    const atts = await db.select().from(attachments).where(and(eq(attachments.entityType, ENTITY), inArray(attachments.entityId, ids)));
    const tgs = await db.select({ entityId: entityTags.entityId, id: tags.id, name: tags.name, color: tags.color })
      .from(entityTags).innerJoin(tags, eq(tags.id, entityTags.tagId)).where(and(eq(entityTags.entityType, ENTITY), inArray(entityTags.entityId, ids)));
    return rows.map((r) => jsonify({
      ...r, reminderId: undefined, textContent: undefined, hasText: !!r.textContent,
      attachments: atts.filter((a) => a.entityId === String(r.id) && (a.visibility === 'shared' || a.uploadedBy === userId))
        .map((a) => ({ id: a.id, filename: a.filename, contentType: a.contentType, size: a.size, downloadUrl: `/api/v1/attachments/${a.id}/download` })),
      tags: tgs.filter((t) => t.entityId === String(r.id)).map(({ id, name, color }) => ({ id, name, color })),
    }));
  }

  /** (Re)create the expiry reminder for a document; the owner of the reminder is the saving user. */
  async function syncReminder(d: Row, userId: number): Promise<Row> {
    if (d.reminderId) await db.delete(reminders).where(eq(reminders.id, d.reminderId));
    let reminderId: number | null = null;
    if (d.expiresOn) {
      const expiry = new Date(`${d.expiresOn}T09:00:00`);
      let dueAt = new Date(expiry.getTime() - d.reminderDays * 86_400_000);
      if (dueAt.getTime() < Date.now()) dueAt = new Date(Date.now() + 60_000); // already inside the window: alert soon
      if (expiry.getTime() > Date.now() - 86_400_000 * 365) {
        const r = await createReminder(db, {
          ownerUserId: userId, title: `Document expiring: ${d.title}`, notes: `Expires on ${d.expiresOn}`, dueAt,
          entityType: ENTITY, entityId: String(d.id), channels: ['in_app', 'ntfy', 'email'],
        });
        reminderId = r.id;
      }
    }
    const [row] = await db.update(documentsDocs).set({ reminderId }).where(eq(documentsDocs.id, d.id)).returning();
    return row!;
  }

  async function get(id: number, u: { id: number; personId: number | null }) {
    const [d] = await db.select().from(documentsDocs).where(eq(documentsDocs.id, id));
    if (!d || !canSee(d, u)) throw notFound('Document not found');
    return d;
  }

  // Default categories (kind = "document"), idempotent.
  await db.insert(categories).values(DEFAULT_CATEGORIES.map((name, i) => ({ kind: 'document', name, sortOrder: i }))).onConflictDoNothing();

  app.get('/', { schema: { tags: ['documents'], querystring: listQuery, response: { 200: z.array(out) } } }, async (req) => {
    const { q, categoryId, ownerPersonId, tagId, expiringInDays, limit, offset } = req.query;
    const where: SQL[] = [visibleSql(req.auth.user)];
    if (categoryId) where.push(eq(documentsDocs.categoryId, categoryId));
    if (ownerPersonId) where.push(eq(documentsDocs.ownerPersonId, ownerPersonId));
    if (tagId) where.push(sql`${documentsDocs.id}::text in (select entity_id from entity_tags where entity_type = ${ENTITY} and tag_id = ${tagId})`);
    if (expiringInDays != null) {
      const until = new Date(Date.now() + expiringInDays * 86_400_000).toISOString().slice(0, 10);
      where.push(isNotNull(documentsDocs.expiresOn), lte(documentsDocs.expiresOn, until));
    }
    let order: SQL[] = [sql`${documentsDocs.id} desc`];
    if (q?.trim()) {
      // Full-text search over title, number, notes, OCR text; prefix match via ILIKE on title as a fallback for short terms.
      const doc = sql`to_tsvector('simple', coalesce(${documentsDocs.title},'') || ' ' || coalesce(${documentsDocs.docNumber},'') || ' ' || coalesce(${documentsDocs.notes},'') || ' ' || coalesce(${documentsDocs.textContent},''))`;
      const tsq = sql`websearch_to_tsquery('simple', ${q})`;
      where.push(or(sql`${doc} @@ ${tsq}`, sql`${documentsDocs.title} ilike ${'%' + q.replace(/[%_\\]/g, '\\$&') + '%'}`)!);
      order = [sql`ts_rank(${doc}, ${tsq}) desc`, sql`${documentsDocs.id} desc`];
    }
    const rows = await db.select().from(documentsDocs).where(and(...where)).orderBy(...order).limit(limit).offset(offset);
    return present(rows, req.auth.user.id);
  });

  app.get('/:id', { schema: { tags: ['documents'], params: idParam, response: { 200: out, 404: errorSchema } } }, async (req) => {
    const d = await get(req.params.id, req.auth.user);
    return (await present([d], req.auth.user.id))[0]!;
  });

  app.post('/', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['documents'], body: z.object(fields), response: { 201: out } } }, async (req, reply) => {
    let [d] = await db.insert(documentsDocs).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    d = await syncReminder(d!, req.auth.user.id);
    await audit(db, { userId: req.auth.user.id, action: 'document.create', entityType: ENTITY, entityId: d.id, ip: req.ip });
    reply.code(201);
    return (await present([d], req.auth.user.id))[0]!;
  });

  app.patch('/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['documents'], params: idParam, body: patchFields, response: { 200: out, 404: errorSchema } } }, async (req) => {
    const cur = await get(req.params.id, req.auth.user);
    let [d] = await db.update(documentsDocs).set({ ...req.body, updatedAt: new Date() }).where(eq(documentsDocs.id, cur.id)).returning();
    if (req.body.expiresOn !== undefined || req.body.reminderDays !== undefined || req.body.title !== undefined) d = await syncReminder(d!, req.auth.user.id);
    await audit(db, { userId: req.auth.user.id, action: 'document.update', entityType: ENTITY, entityId: cur.id, ip: req.ip });
    return (await present([d!], req.auth.user.id))[0]!;
  });

  app.delete('/:id', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['documents'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const d = await get(req.params.id, req.auth.user);
    if (d.reminderId) await db.delete(reminders).where(eq(reminders.id, d.reminderId));
    await deleteAttachmentsFor(db, storage, ENTITY, String(d.id));
    await db.delete(entityTags).where(and(eq(entityTags.entityType, ENTITY), eq(entityTags.entityId, String(d.id))));
    await db.delete(documentsDocs).where(eq(documentsDocs.id, d.id));
    await audit(db, { userId: req.auth.user.id, action: 'document.delete', entityType: ENTITY, entityId: d.id, ip: req.ip });
    return { ok: true };
  });

  const widgetSchema = z.object({ module: z.string(), widgets: z.array(z.object({
    key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
    items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
  })) });
  app.get('/summary', { schema: { tags: ['documents'], response: { 200: widgetSchema } } }, async (req) => {
    const today = new Date().toISOString().slice(0, 10);
    const in60 = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    const base = [visibleSql(req.auth.user), isNotNull(documentsDocs.expiresOn)];
    const soon = await db.select().from(documentsDocs).where(and(...base, gte(documentsDocs.expiresOn, today), lte(documentsDocs.expiresOn, in60))).orderBy(asc(documentsDocs.expiresOn)).limit(5);
    const expired = await db.select({ n: sql<number>`count(*)::int` }).from(documentsDocs).where(and(...base, sql`${documentsDocs.expiresOn} < ${today}`));
    const total = await db.select({ n: sql<number>`count(*)::int` }).from(documentsDocs).where(visibleSql(req.auth.user));
    return {
      module: 'documents',
      widgets: [
        { key: 'expiring', title: 'Documents expiring (60 days)', kind: 'list' as const,
          items: soon.map((d) => ({ label: d.title, sub: `Expires ${d.expiresOn}`, date: d.expiresOn!, href: `/documents?open=${d.id}` })) },
        { key: 'expired', title: 'Expired documents', kind: 'number' as const, value: expired[0]?.n ?? 0 },
        { key: 'total', title: 'Documents in vault', kind: 'number' as const, value: total[0]?.n ?? 0 },
      ],
    };
  });

  // ---- events ----
  bus.on('attachment.created', async (p) => {
    if (p.entityType !== ENTITY) return;
    bus.publish('document.uploaded', { documentId: Number(p.entityId), attachmentId: p.attachmentId });
  });
  bus.on('document.ocr_done', async (p) => {
    await db.update(documentsDocs).set({ textContent: p.text, updatedAt: new Date() }).where(eq(documentsDocs.id, p.documentId));
  });
  bus.on('reminder.due', async (p) => {
    if (p.entityType !== ENTITY || !p.entityId) return;
    const [d] = await db.select().from(documentsDocs).where(eq(documentsDocs.id, Number(p.entityId)));
    if (d?.expiresOn) bus.publish('document.expiring', { documentId: d.id, title: d.title, expiresOn: d.expiresOn });
  });

  // Daily safety net: documents whose reminder is missing (e.g. created before reminders were possible) get one.
  await boss.work('documents.reminder_sync', async () => {
    const until = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.select().from(documentsDocs).where(and(isNotNull(documentsDocs.expiresOn), lte(documentsDocs.expiresOn, until), sql`${documentsDocs.reminderId} is null`, isNotNull(documentsDocs.createdBy)));
    for (const d of rows) await syncReminder(d, d.createdBy!);
  });
  await boss.schedule('documents.reminder_sync', '30 3 * * *');
}
