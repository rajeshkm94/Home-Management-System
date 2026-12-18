import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { people, reminders, users } from '../../core/db/schema.js';
import { todayIso } from '../../core/fy.js';
import { HttpError, errorSchema, jsonify, notFound } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { deleteAttachmentsFor } from '../../core/routes/attachments.js';
import { peopleProfiles } from './schema.js';

declare module '../../core/events.js' {
  interface EventMap { 'people.profile_saved': { personId: number }; 'people.profile_deleted': { personId: number } }
}

export const ROLES = ['parent', 'child', 'grandparent', 'relative', 'other'] as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const personFields = {
  fullName: z.string().min(1).max(160),
  nickname: z.string().max(80).nullish(),
  birthday: date.nullish(),
  bloodGroup: z.string().max(8).nullish(),
  phone: z.string().max(40).nullish(),
  email: z.string().max(255).nullish(),
  photoAttachmentId: z.number().int().nullish(),
  contacts: z.array(z.object({ label: z.string().max(60), value: z.string().max(200) })).default([]),
  notes: z.string().max(5000).nullish(),
  isPrivate: z.boolean().default(false),
};
const profileFields = {
  role: z.enum(ROLES).default('other'),
  isChild: z.boolean().default(false),
  school: z.string().max(160).nullish(),
  allergies: z.string().max(2000).nullish(),
  emergencyContact: z.string().max(200).nullish(),
};
const body = z.object({ ...personFields, ...profileFields });
// PATCH must not re-apply create defaults (zod .partial() keeps .default()), so unwrap them.
const patchBody = z.object(Object.fromEntries(Object.entries({ ...personFields, ...profileFields }).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v).optional()]))) as unknown as z.ZodType<Partial<z.infer<typeof body>>>;
const out = z.object({
  personId: z.number(), hasLogin: z.boolean(), age: z.number().nullable(),
  ...personFields, ...profileFields, createdAt: z.string(), updatedAt: z.string(),
});

const PROFILE_KEYS = ['role', 'isChild', 'school', 'allergies', 'emergencyContact'] as const;

function ageOf(birthday: string | null, today = todayIso()): number | null {
  if (!birthday) return null;
  const [y, m, d] = birthday.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let a = ty - y;
  if (tm < m || (tm === m && td < d)) a--;
  return a >= 0 ? a : null;
}

export async function register({ app, db, bus, storage }: ModuleContext) {
  type P = typeof people.$inferSelect;
  type Pr = typeof peopleProfiles.$inferSelect;
  const merge = (p: P, pr: Pr | null | undefined, hasLogin: boolean) => jsonify({
    personId: p.id, hasLogin, age: ageOf(p.birthday),
    fullName: p.fullName, nickname: p.nickname, birthday: p.birthday, bloodGroup: p.bloodGroup, phone: p.phone, email: p.email,
    photoAttachmentId: p.photoAttachmentId, contacts: p.contacts, notes: p.notes, isPrivate: p.isPrivate,
    role: (pr?.role ?? 'other') as (typeof ROLES)[number], isChild: pr?.isChild ?? false, school: pr?.school ?? null,
    allergies: pr?.allergies ?? null, emergencyContact: pr?.emergencyContact ?? null,
    createdAt: p.createdAt, updatedAt: pr?.updatedAt ?? p.updatedAt,
  });
  const visible = (p: P, user: { role: string; personId: number | null }) => !p.isPrivate || user.role === 'admin' || p.id === user.personId;

  async function load(personId: number) {
    const [p] = await db.select().from(people).where(eq(people.id, personId));
    if (!p) return null;
    const [pr] = await db.select().from(peopleProfiles).where(eq(peopleProfiles.personId, personId));
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.personId, personId));
    return merge(p, pr, !!u);
  }

  app.get('/profiles', { schema: { tags: ['people'], response: { 200: z.array(out) } } }, async (req) => {
    const rows = await db.select().from(people).leftJoin(peopleProfiles, eq(peopleProfiles.personId, people.id)).orderBy(people.fullName);
    const logins = new Set((await db.select({ p: users.personId }).from(users)).map((u) => u.p));
    return rows.filter((r) => visible(r.people, req.auth.user)).map((r) => merge(r.people, r.people_profiles, logins.has(r.people.id)));
  });

  app.get('/profiles/:personId', { schema: { tags: ['people'], params: z.object({ personId: z.coerce.number().int() }), response: { 200: out, 404: errorSchema } } }, async (req) => {
    const [p] = await db.select().from(people).where(eq(people.id, req.params.personId));
    if (!p || !visible(p, req.auth.user)) throw notFound('Profile not found');
    return (await load(p.id))!;
  });

  app.post('/profiles', { onRequest: app.requireRole(...WRITERS), schema: { tags: ['people'], body, response: { 201: out } } }, async (req, reply) => {
    const b = req.body;
    const personData = Object.fromEntries(Object.entries(b).filter(([k]) => !(PROFILE_KEYS as readonly string[]).includes(k))) as Omit<typeof b, (typeof PROFILE_KEYS)[number]>;
    const [p] = await db.insert(people).values({ ...personData, relation: b.role }).returning();
    await db.insert(peopleProfiles).values({ personId: p!.id, role: b.role, isChild: b.isChild, school: b.school, allergies: b.allergies, emergencyContact: b.emergencyContact });
    await audit(db, { userId: req.auth.user.id, action: 'people.profile_create', entityType: 'person', entityId: p!.id, ip: req.ip });
    bus.publish('people.profile_saved', { personId: p!.id });
    reply.code(201);
    return (await load(p!.id))!;
  });

  app.patch('/profiles/:personId', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['people'], params: z.object({ personId: z.coerce.number().int() }), body: patchBody, response: { 200: out, 404: errorSchema } },
  }, async (req) => {
    const id = req.params.personId;
    const [p0] = await db.select().from(people).where(eq(people.id, id));
    if (!p0 || !visible(p0, req.auth.user)) throw notFound('Profile not found');
    const personPatch: Record<string, unknown> = {};
    const profilePatch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.body)) (((PROFILE_KEYS as readonly string[]).includes(k)) ? profilePatch : personPatch)[k] = v;
    if (profilePatch.role) personPatch.relation = profilePatch.role;
    if (Object.keys(personPatch).length) await db.update(people).set({ ...personPatch, updatedAt: new Date() }).where(eq(people.id, id));
    await db.insert(peopleProfiles).values({ personId: id, ...profilePatch }).onConflictDoUpdate({ target: peopleProfiles.personId, set: { ...profilePatch, updatedAt: new Date() } });
    await audit(db, { userId: req.auth.user.id, action: 'people.profile_update', entityType: 'person', entityId: id, ip: req.ip });
    bus.publish('people.profile_saved', { personId: id });
    return (await load(id))!;
  });

  // Delete a family member. Records that pointed at them (asset/bill/document owner, expense payer, event person)
  // fall back to "household" through ON DELETE SET NULL. A person linked to a login is refused: unlink or
  // disable the login under Settings > Users first, so an account never silently loses its profile.
  app.delete('/profiles/:personId', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['people'], summary: 'Delete a family member profile (refused while linked to a login)', params: z.object({ personId: z.coerce.number().int() }), response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema, 409: errorSchema } },
  }, async (req) => {
    const id = req.params.personId;
    const [p] = await db.select().from(people).where(eq(people.id, id));
    if (!p || !visible(p, req.auth.user)) throw notFound('Profile not found');
    const [login] = await db.select({ id: users.id }).from(users).where(eq(users.personId, id));
    if (login) throw new HttpError(409, 'This person has a login. Unlink it under Settings > Users before deleting the profile.');
    // reminders that point at the person (yearly birthday reminders are created per person by the events module)
    await db.delete(reminders).where(and(inArray(reminders.entityType, ['event_birthday', 'person']), eq(reminders.entityId, String(id))));
    await deleteAttachmentsFor(db, storage, 'person', String(id));
    await db.delete(people).where(eq(people.id, id));   // people_profiles cascades
    await audit(db, { userId: req.auth.user.id, action: 'people.profile_delete', entityType: 'person', entityId: id, detail: { fullName: p.fullName }, ip: req.ip });
    bus.publish('people.profile_deleted', { personId: id });
    return { ok: true };
  });

  app.get('/summary', {
    schema: { tags: ['people'], response: { 200: z.object({ module: z.string(), widgets: z.array(z.object({
      key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
      items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
    })) }) } },
  }, async (req) => {
    const rows = (await db.select().from(people).leftJoin(peopleProfiles, eq(peopleProfiles.personId, people.id))).filter((r) => visible(r.people, req.auth.user));
    const kids = rows.filter((r) => r.people_profiles?.isChild).length;
    return {
      module: 'people',
      widgets: [
        { key: 'family-members', title: 'Family members', kind: 'number' as const, value: rows.length },
        { key: 'kids', title: 'Kids (no login)', kind: 'number' as const, value: kids },
      ],
    };
  });
}
