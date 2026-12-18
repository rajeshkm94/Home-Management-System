import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit.js';
import type { User } from '../auth.js';
import { apiTokens, devices, people, ROLES, users } from '../db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, type App } from '../http.js';
import { hashPassword } from '../security.js';

/**
 * Household user admin. Small by design (GOAL: two adults, both admin; kids are people without a login),
 * but every action is admin-only and audited. Disabling a user or resetting a password signs out every
 * device and revokes API tokens of that user.
 */
const role = z.enum(ROLES);
const prefs = z.object({ email: z.string().optional(), ntfyTopic: z.string().optional() });
export const userOut = z.object({ id: z.number(), email: z.string(), name: z.string(), role, personId: z.number().nullable(), notificationPrefs: prefs });
export const publicUser = (u: User) => jsonify({ id: u.id, email: u.email, name: u.name, role: u.role, personId: u.personId, notificationPrefs: u.notificationPrefs });

const accountOut = userOut.extend({
  isActive: z.boolean(), createdAt: z.string(), personName: z.string().nullable(),
  activeDevices: z.number(), activeTokens: z.number(), lastSeenAt: z.string().nullable(),
});
const deviceOut = z.object({ id: z.string(), name: z.string(), kind: z.enum(['web', 'mobile', 'cli']), userAgent: z.string().nullable(), ip: z.string().nullable(), createdAt: z.string(), lastSeenAt: z.string(), expiresAt: z.string() });
const tokenInfo = z.object({ id: z.number(), name: z.string(), prefix: z.string(), createdAt: z.string(), lastUsedAt: z.string().nullable(), expiresAt: z.string().nullable() });
const ok = z.object({ ok: z.boolean() });
const password = z.string().min(10).max(200);

export default async function userRoutes(app: App) {
  const db = app.db;
  const admin = app.requireRole('admin');

  async function getUser(id: number) {
    const [u] = await db.select().from(users).where(eq(users.id, id));
    if (!u) throw new HttpError(404, 'User not found');
    return u;
  }
  async function checkPerson(personId: number | null | undefined, userId?: number) {
    if (personId == null) return;
    const [p] = await db.select({ id: people.id }).from(people).where(eq(people.id, personId));
    if (!p) throw new HttpError(400, 'Person profile not found');
    const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.personId, personId), userId ? ne(users.id, userId) : undefined));
    if (taken) throw new HttpError(409, 'That person profile is already linked to another login');
  }
  /** Sign out everywhere: revoke all live devices (except `keepDeviceId`) and all API tokens. */
  async function revokeAll(userId: number, keepDeviceId?: string | null) {
    const now = new Date();
    await db.update(devices).set({ revokedAt: now }).where(and(eq(devices.userId, userId), isNull(devices.revokedAt), keepDeviceId ? ne(devices.id, keepDeviceId) : undefined));
    await db.update(apiTokens).set({ revokedAt: now }).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  }
  async function activeAdmins() {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true)));
    return r?.n ?? 0;
  }

  // ---- for pickers: any signed-in user ----
  app.get('/api/v1/users', { onRequest: app.authenticate, schema: { tags: ['users'], summary: 'Active users (for pickers)', response: { 200: z.array(userOut.pick({ id: true, name: true, role: true, personId: true })) } } }, async () => {
    const rows = await db.select().from(users).where(eq(users.isActive, true));
    return rows.map((u) => ({ id: u.id, name: u.name, role: u.role, personId: u.personId }));
  });

  // ---- admin ----
  app.get('/api/v1/users/accounts', { onRequest: admin, schema: { tags: ['users'], summary: 'All logins with status and device/token counts (admin)', response: { 200: z.array(accountOut) } } }, async () => {
    const now = new Date();
    const rows = await db.select().from(users).orderBy(users.id);
    const ppl = await db.select({ id: people.id, fullName: people.fullName }).from(people);
    const devs = await db.select().from(devices).where(isNull(devices.revokedAt));
    const toks = await db.select().from(apiTokens).where(isNull(apiTokens.revokedAt));
    return rows.map((u) => {
      const live = devs.filter((d) => d.userId === u.id && d.expiresAt > now);
      const last = live.map((d) => d.lastSeenAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      return jsonify({
        ...publicUser(u), isActive: u.isActive, createdAt: u.createdAt, personName: ppl.find((p) => p.id === u.personId)?.fullName ?? null,
        activeDevices: live.length, activeTokens: toks.filter((t) => t.userId === u.id && (!t.expiresAt || t.expiresAt > now)).length, lastSeenAt: last,
      });
    });
  });

  app.post('/api/v1/users', {
    onRequest: admin,
    schema: {
      tags: ['users'], summary: 'Create a login (admin)',
      body: z.object({ email: z.string().email(), name: z.string().min(1).max(120), password, role: role.default('adult'), personId: z.number().int().nullish() }),
      response: { 201: userOut, 400: errorSchema, 409: errorSchema },
    },
  }, async (req, reply) => {
    const email = req.body.email.trim().toLowerCase();
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new HttpError(409, 'Email already in use');
    await checkPerson(req.body.personId);
    const [u] = await db.insert(users).values({ email, name: req.body.name.trim(), role: req.body.role, personId: req.body.personId ?? null, passwordHash: await hashPassword(req.body.password) }).returning();
    await audit(db, { userId: req.auth.user.id, action: 'user.created', entityType: 'user', entityId: u!.id, detail: { email, role: u!.role }, ip: req.ip });
    reply.code(201);
    return publicUser(u!);
  });

  app.patch('/api/v1/users/:id', {
    onRequest: admin,
    schema: {
      tags: ['users'], summary: 'Update name, role, linked person or enable/disable a login (admin). Disabling signs the user out everywhere.',
      params: idParam,
      body: z.object({ name: z.string().min(1).max(120), role, personId: z.number().int().nullable(), isActive: z.boolean() }).partial(),
      response: { 200: userOut.extend({ isActive: z.boolean() }), 400: errorSchema, 404: errorSchema, 409: errorSchema },
    },
  }, async (req) => {
    const u = await getUser(req.params.id);
    const b = req.body;
    const self = u.id === req.auth.user.id;
    if (self && b.isActive === false) throw new HttpError(400, 'You cannot disable your own login');
    if (self && b.role && b.role !== 'admin') throw new HttpError(400, 'You cannot remove your own admin role');
    const losesAdmin = u.role === 'admin' && u.isActive && ((b.role && b.role !== 'admin') || b.isActive === false);
    if (losesAdmin && (await activeAdmins()) <= 1) throw new HttpError(400, 'At least one active admin is required');
    if ('personId' in b) await checkPerson(b.personId, u.id);
    const [row] = await db.update(users).set({ ...b, ...(b.name ? { name: b.name.trim() } : {}) }).where(eq(users.id, u.id)).returning();
    if (b.isActive === false && u.isActive) await revokeAll(u.id);
    const action = b.isActive === false && u.isActive ? 'user.disabled' : b.isActive === true && !u.isActive ? 'user.enabled' : 'user.updated';
    await audit(db, { userId: req.auth.user.id, action, entityType: 'user', entityId: u.id, detail: { fields: Object.keys(b), ...(b.role ? { role: b.role } : {}) }, ip: req.ip });
    return { ...publicUser(row!), isActive: row!.isActive };
  });

  app.post('/api/v1/users/:id/reset-password', {
    onRequest: admin,
    schema: { tags: ['users'], summary: 'Set a new password for a user (admin). Signs that user out everywhere and revokes their API tokens.', params: idParam, body: z.object({ newPassword: password }), response: { 200: ok, 404: errorSchema } },
  }, async (req) => {
    const u = await getUser(req.params.id);
    await db.update(users).set({ passwordHash: await hashPassword(req.body.newPassword) }).where(eq(users.id, u.id));
    await revokeAll(u.id, u.id === req.auth.user.id ? req.auth.deviceId : null);
    await audit(db, { userId: req.auth.user.id, action: 'user.password_reset', entityType: 'user', entityId: u.id, ip: req.ip });
    return { ok: true };
  });

  app.get('/api/v1/users/:id/devices', { onRequest: admin, schema: { tags: ['users'], summary: 'Signed-in devices of a user (admin)', params: idParam, response: { 200: z.array(deviceOut), 404: errorSchema } } }, async (req) => {
    const u = await getUser(req.params.id);
    const rows = await db.select().from(devices).where(and(eq(devices.userId, u.id), isNull(devices.revokedAt))).orderBy(desc(devices.lastSeenAt));
    return rows.filter((d) => d.expiresAt > new Date()).map((d) => jsonify({ id: d.id, name: d.name, kind: d.kind, userAgent: d.userAgent, ip: d.ip, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, expiresAt: d.expiresAt }));
  });
  app.delete('/api/v1/users/:id/devices/:deviceId', {
    onRequest: admin,
    schema: { tags: ['users'], summary: 'Revoke one device of a user (admin)', params: z.object({ id: z.coerce.number().int(), deviceId: z.string() }), response: { 200: ok, 404: errorSchema } },
  }, async (req) => {
    const r = await db.update(devices).set({ revokedAt: new Date() }).where(and(eq(devices.id, req.params.deviceId), eq(devices.userId, req.params.id), isNull(devices.revokedAt))).returning({ id: devices.id });
    if (!r.length) throw new HttpError(404, 'Device not found');
    await audit(db, { userId: req.auth.user.id, action: 'user.device_revoked', entityType: 'device', entityId: req.params.deviceId, detail: { targetUserId: req.params.id }, ip: req.ip });
    return { ok: true };
  });

  app.get('/api/v1/users/:id/tokens', { onRequest: admin, schema: { tags: ['users'], summary: 'API tokens of a user (admin)', params: idParam, response: { 200: z.array(tokenInfo), 404: errorSchema } } }, async (req) => {
    const u = await getUser(req.params.id);
    const rows = await db.select().from(apiTokens).where(and(eq(apiTokens.userId, u.id), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt));
    return rows.map((t) => jsonify({ id: t.id, name: t.name, prefix: t.prefix, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt, expiresAt: t.expiresAt }));
  });
  app.delete('/api/v1/users/:id/tokens/:tokenId', {
    onRequest: admin,
    schema: { tags: ['users'], summary: 'Revoke an API token of a user (admin)', params: z.object({ id: z.coerce.number().int(), tokenId: z.coerce.number().int() }), response: { 200: ok, 404: errorSchema } },
  }, async (req) => {
    const r = await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, req.params.tokenId), eq(apiTokens.userId, req.params.id), isNull(apiTokens.revokedAt))).returning({ id: apiTokens.id });
    if (!r.length) throw new HttpError(404, 'Token not found');
    await audit(db, { userId: req.auth.user.id, action: 'user.api_token_revoked', entityType: 'api_token', entityId: req.params.tokenId, detail: { targetUserId: req.params.id }, ip: req.ip });
    return { ok: true };
  });
}
