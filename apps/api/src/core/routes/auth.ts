import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit.js';
import { SESSION_COOKIE, createDevice, signAccessToken, type User } from '../auth.js';
import { apiTokens, devices, users } from '../db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, type App } from '../http.js';
import { burnPasswordCheck, hashPassword, randomSecret, safeEqual, sha256, verifyPassword } from '../security.js';
import userRoutes, { publicUser, userOut } from './users.js';

const credentials = z.object({ email: z.string().min(3).max(255), password: z.string().min(1).max(200) });
const strictRate = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const DAY = 86_400_000;
/** How long the previous refresh token may be retried after a rotation (lost response on a mobile network). */
export const REFRESH_GRACE_MS = 60_000;

export default async function authRoutes(app: App) {
  const cfg = app.config;
  const db = app.db;

  async function checkLogin(email: string, password: string, ip: string): Promise<User> {
    const [u] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
    if (!u || !u.isActive || !(await verifyPassword(u.passwordHash, password))) {
      if (!u) await burnPasswordCheck(password);
      await audit(db, { userId: u?.id, action: 'auth.login_failed', detail: { email }, ip });
      throw new HttpError(401, 'Invalid email or password');
    }
    return u;
  }

  app.post('/api/v1/auth/login', {
    config: strictRate,
    schema: { tags: ['auth'], summary: 'Web login: sets an httpOnly session cookie', body: credentials.extend({ deviceName: z.string().max(120).optional() }), response: { 200: userOut, 401: errorSchema } },
  }, async (req, reply) => {
    const u = await checkLogin(req.body.email, req.body.password, req.ip);
    const dev = await createDevice(db, u, { name: req.body.deviceName ?? 'Web browser', kind: 'web', days: cfg.sessionDays, ua: req.headers['user-agent'], ip: req.ip });
    reply.setCookie(SESSION_COOKIE, dev.secret, { httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, path: '/', maxAge: cfg.sessionDays * 86400 });
    await audit(db, { userId: u.id, action: 'auth.login', entityType: 'device', entityId: dev.id, ip: req.ip });
    return publicUser(u);
  });

  app.post('/api/v1/auth/logout', { onRequest: app.authenticate, schema: { tags: ['auth'], response: { 200: z.object({ ok: z.boolean() }) } } }, async (req, reply) => {
    if (req.auth.deviceId) await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, req.auth.deviceId));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  const tokenOut = z.object({ accessToken: z.string(), tokenType: z.literal('Bearer'), expiresIn: z.number(), refreshToken: z.string(), deviceId: z.string(), user: userOut });

  app.post('/api/v1/auth/token', {
    config: strictRate,
    schema: { tags: ['auth'], summary: 'Mobile/API login: short-lived access token + rotating refresh token, bound to a revocable device', body: credentials.extend({ deviceName: z.string().min(1).max(120) }), response: { 200: tokenOut, 401: errorSchema } },
  }, async (req) => {
    const u = await checkLogin(req.body.email, req.body.password, req.ip);
    const dev = await createDevice(db, u, { name: req.body.deviceName, kind: 'mobile', days: cfg.refreshTokenDays, ua: req.headers['user-agent'], ip: req.ip });
    await audit(db, { userId: u.id, action: 'auth.token_login', entityType: 'device', entityId: dev.id, ip: req.ip });
    return { accessToken: signAccessToken(app, u, dev.id), tokenType: 'Bearer' as const, expiresIn: cfg.accessTokenMinutes * 60, refreshToken: dev.secret, deviceId: dev.id, user: publicUser(u) };
  });

  app.post('/api/v1/auth/token/refresh', {
    config: strictRate,
    schema: { tags: ['auth'], summary: 'Exchange a refresh token for a new access token. The refresh token rotates; reusing an old one revokes the device.', body: z.object({ refreshToken: z.string() }), response: { 200: tokenOut, 401: errorSchema } },
  }, async (req) => {
    const [id, secret] = req.body.refreshToken.split('.');
    const bad = new HttpError(401, 'Invalid refresh token');
    if (!id || !secret) throw bad;
    const [dev] = await db.select().from(devices).where(and(eq(devices.id, id), eq(devices.kind, 'mobile')));
    if (!dev || dev.revokedAt || dev.expiresAt < new Date()) throw bad;
    const presented = sha256(secret);
    const isCurrent = safeEqual(dev.secretHash, presented);
    // The token just replaced, presented again within the grace window: a retry after a lost response.
    // Issue a new secret but keep prev/rotatedAt, so the window is not extended and the token handed out
    // by the lost response stops working (if it was a thief, the real phone's next refresh revokes the device).
    const isGraceRetry = !isCurrent && !!dev.prevSecretHash && !!dev.rotatedAt
      && Date.now() - dev.rotatedAt.getTime() < REFRESH_GRACE_MS && safeEqual(dev.prevSecretHash, presented);
    if (!isCurrent && !isGraceRetry) {   // old/stolen token replayed: kill the device
      await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, dev.id));
      await audit(db, { userId: dev.userId, action: 'auth.refresh_reuse', entityType: 'device', entityId: dev.id, ip: req.ip });
      throw bad;
    }
    const [user] = await db.select().from(users).where(and(eq(users.id, dev.userId), eq(users.isActive, true)));
    if (!user) throw bad;
    const newSecret = randomSecret();
    const rotation = isCurrent ? { prevSecretHash: dev.secretHash, rotatedAt: new Date() } : {};
    await db.update(devices).set({ secretHash: sha256(newSecret), ...rotation, lastSeenAt: new Date(), expiresAt: new Date(Date.now() + cfg.refreshTokenDays * DAY), ip: req.ip }).where(eq(devices.id, dev.id));
    return { accessToken: signAccessToken(app, user, dev.id), tokenType: 'Bearer' as const, expiresIn: cfg.accessTokenMinutes * 60, refreshToken: `${dev.id}.${newSecret}`, deviceId: dev.id, user: publicUser(user) };
  });

  app.get('/api/v1/auth/me', { onRequest: app.authenticate, schema: { tags: ['auth'], response: { 200: userOut } } }, async (req) => publicUser(req.auth.user));

  const clientConfigOut = z.object({
    serverTime: z.string(),
    accessTokenMinutes: z.number(),
    maxUploadBytes: z.number(),
    ntfy: z.object({ enabled: z.boolean(), url: z.string().nullable(), topic: z.string().nullable() }),
  });
  app.get('/api/v1/auth/client-config', {
    onRequest: app.authenticate,
    schema: { tags: ['auth'], summary: 'Settings an app needs: where to subscribe for push (ntfy) and upload limits', response: { 200: clientConfigOut } },
  }, async (req) => {
    const n = cfg.ntfy;
    const enabled = !!n.url;
    return {
      serverTime: new Date().toISOString(),
      accessTokenMinutes: cfg.accessTokenMinutes,
      maxUploadBytes: cfg.maxUploadBytes,
      ntfy: { enabled, url: enabled ? (n.publicUrl ?? n.url ?? null) : null, topic: enabled ? (req.auth.user.notificationPrefs.ntfyTopic || n.defaultTopic || null) : null },
    };
  });

  app.patch('/api/v1/auth/me', {
    onRequest: app.authenticate,
    schema: {
      tags: ['auth'], summary: 'Update my display name and notification preferences (email address, ntfy topic). Empty string clears a preference.',
      body: z.object({
        name: z.string().trim().min(1).max(120).optional(),
        notificationPrefs: z.object({ email: z.union([z.literal(''), z.string().email().max(255)]).optional(), ntfyTopic: z.string().trim().max(64).regex(/^[A-Za-z0-9_-]*$/, 'ntfy topic may only use letters, digits, _ and -').optional() }).optional(),
      }),
      response: { 200: userOut, 400: errorSchema },
    },
  }, async (req) => {
    const u = req.auth.user;
    const set: Partial<typeof users.$inferInsert> = {};
    if (req.body.name) set.name = req.body.name;
    if (req.body.notificationPrefs) {
      const next = { ...u.notificationPrefs };
      for (const k of ['email', 'ntfyTopic'] as const) {
        const v = req.body.notificationPrefs[k];
        if (v === undefined) continue;
        if (v.trim() === '') delete next[k]; else next[k] = v.trim();
      }
      set.notificationPrefs = next;
    }
    if (!Object.keys(set).length) return publicUser(u);
    const [row] = await db.update(users).set(set).where(eq(users.id, u.id)).returning();
    await audit(db, { userId: u.id, action: 'auth.profile_updated', entityType: 'user', entityId: u.id, detail: { fields: Object.keys(set) }, ip: req.ip });
    return publicUser(row!);
  });

  app.post('/api/v1/auth/change-password', {
    onRequest: app.authenticate,
    schema: { tags: ['auth'], body: z.object({ currentPassword: z.string(), newPassword: z.string().min(10).max(200) }), response: { 200: z.object({ ok: z.boolean() }), 400: errorSchema } },
  }, async (req) => {
    const u = req.auth.user;
    if (!(await verifyPassword(u.passwordHash, req.body.currentPassword))) throw new HttpError(400, 'Current password is wrong');
    await db.update(users).set({ passwordHash: await hashPassword(req.body.newPassword) }).where(eq(users.id, u.id));
    // sign out every other device
    const all = await db.select().from(devices).where(and(eq(devices.userId, u.id), isNull(devices.revokedAt)));
    for (const d of all) if (d.id !== req.auth.deviceId) await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, d.id));
    await audit(db, { userId: u.id, action: 'auth.password_changed', ip: req.ip });
    return { ok: true };
  });

  // ---- devices ----
  const deviceOut = z.object({ id: z.string(), name: z.string(), kind: z.enum(['web', 'mobile', 'cli']), userAgent: z.string().nullable(), ip: z.string().nullable(), createdAt: z.string(), lastSeenAt: z.string(), expiresAt: z.string(), current: z.boolean() });
  app.get('/api/v1/auth/devices', { onRequest: app.authenticate, schema: { tags: ['auth'], summary: 'Signed-in devices of the current user', response: { 200: z.array(deviceOut) } } }, async (req) => {
    const rows = await db.select().from(devices).where(and(eq(devices.userId, req.auth.user.id), isNull(devices.revokedAt))).orderBy(desc(devices.lastSeenAt));
    return rows.filter((d) => d.expiresAt > new Date()).map((d) => jsonify({ id: d.id, name: d.name, kind: d.kind, userAgent: d.userAgent, ip: d.ip, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, expiresAt: d.expiresAt, current: d.id === req.auth.deviceId }));
  });
  app.delete('/api/v1/auth/devices/:id', { onRequest: app.authenticate, schema: { tags: ['auth'], summary: 'Revoke (remote sign-out) a device', params: z.object({ id: z.string() }), response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const [d] = await db.select().from(devices).where(eq(devices.id, req.params.id));
    if (!d || (d.userId !== req.auth.user.id && req.auth.user.role !== 'admin')) throw new HttpError(404, 'Device not found');
    await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, d.id));
    await audit(db, { userId: req.auth.user.id, action: 'auth.device_revoked', entityType: 'device', entityId: d.id, ip: req.ip });
    return { ok: true };
  });

  // ---- API tokens ----
  const tokenInfo = z.object({ id: z.number(), name: z.string(), prefix: z.string(), createdAt: z.string(), lastUsedAt: z.string().nullable(), expiresAt: z.string().nullable() });
  app.get('/api/v1/auth/tokens', { onRequest: app.authenticate, schema: { tags: ['auth'], response: { 200: z.array(tokenInfo) } } }, async (req) => {
    const rows = await db.select().from(apiTokens).where(and(eq(apiTokens.userId, req.auth.user.id), isNull(apiTokens.revokedAt)));
    return rows.map((t) => jsonify({ id: t.id, name: t.name, prefix: t.prefix, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt, expiresAt: t.expiresAt }));
  });
  app.post('/api/v1/auth/tokens', {
    onRequest: app.authenticate,
    schema: { tags: ['auth'], summary: 'Create a personal API token (shown once). Use as "Authorization: Bearer hht_..."', body: z.object({ name: z.string().min(1).max(120), expiresInDays: z.number().int().min(1).max(3650).optional() }), response: { 201: tokenInfo.extend({ token: z.string() }) } },
  }, async (req, reply) => {
    const token = `hht_${randomSecret(32)}`;
    const [t] = await db.insert(apiTokens).values({
      userId: req.auth.user.id, name: req.body.name, prefix: token.slice(0, 8), tokenHash: sha256(token),
      expiresAt: req.body.expiresInDays ? new Date(Date.now() + req.body.expiresInDays * DAY) : null,
    }).returning();
    await audit(db, { userId: req.auth.user.id, action: 'auth.api_token_created', entityType: 'api_token', entityId: t!.id, ip: req.ip });
    reply.code(201);
    return { ...jsonify({ id: t!.id, name: t!.name, prefix: t!.prefix, createdAt: t!.createdAt, lastUsedAt: t!.lastUsedAt, expiresAt: t!.expiresAt }), token };
  });
  app.delete('/api/v1/auth/tokens/:id', { onRequest: app.authenticate, schema: { tags: ['auth'], params: idParam, response: { 200: z.object({ ok: z.boolean() }), 404: errorSchema } } }, async (req) => {
    const r = await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, req.params.id), eq(apiTokens.userId, req.auth.user.id))).returning({ id: apiTokens.id });
    if (!r.length) throw new HttpError(404, 'Token not found');
    await audit(db, { userId: req.auth.user.id, action: 'auth.api_token_revoked', entityType: 'api_token', entityId: req.params.id, ip: req.ip });
    return { ok: true };
  });

  // ---- users: pickers + admin user management live in users.ts ----
  await app.register(userRoutes);
}
