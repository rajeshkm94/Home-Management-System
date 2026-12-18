import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit.js';
import { SESSION_COOKIE, createDevice, signAccessToken, type User } from '../auth.js';
import { apiTokens, devices, users } from '../db/schema.js';
import { HttpError, errorSchema, idParam, jsonify, type App } from '../http.js';
import { burnPasswordCheck, hashPassword, randomSecret, safeEqual, sha256, verifyPassword } from '../security.js';

const userOut = z.object({
  id: z.number(), email: z.string(), name: z.string(), role: z.enum(['admin', 'adult', 'child', 'guest']),
  personId: z.number().nullable(), notificationPrefs: z.object({ email: z.string().optional(), ntfyTopic: z.string().optional() }),
});
const publicUser = (u: User) => jsonify({ id: u.id, email: u.email, name: u.name, role: u.role, personId: u.personId, notificationPrefs: u.notificationPrefs });
const credentials = z.object({ email: z.string().min(3).max(255), password: z.string().min(1).max(200) });
const strictRate = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const DAY = 86_400_000;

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
    if (!safeEqual(dev.secretHash, sha256(secret))) {   // old/stolen token replayed: kill the device
      await db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, dev.id));
      await audit(db, { userId: dev.userId, action: 'auth.refresh_reuse', entityType: 'device', entityId: dev.id, ip: req.ip });
      throw bad;
    }
    const [user] = await db.select().from(users).where(and(eq(users.id, dev.userId), eq(users.isActive, true)));
    if (!user) throw bad;
    const newSecret = randomSecret();
    await db.update(devices).set({ secretHash: sha256(newSecret), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + cfg.refreshTokenDays * DAY), ip: req.ip }).where(eq(devices.id, dev.id));
    return { accessToken: signAccessToken(app, user, dev.id), tokenType: 'Bearer' as const, expiresIn: cfg.accessTokenMinutes * 60, refreshToken: `${dev.id}.${newSecret}`, deviceId: dev.id, user: publicUser(user) };
  });

  app.get('/api/v1/auth/me', { onRequest: app.authenticate, schema: { tags: ['auth'], response: { 200: userOut } } }, async (req) => publicUser(req.auth.user));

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

  // ---- users (small household: list for pickers, admin creates) ----
  app.get('/api/v1/users', { onRequest: app.authenticate, schema: { tags: ['users'], response: { 200: z.array(userOut.pick({ id: true, name: true, role: true, personId: true })) } } }, async () => {
    const rows = await db.select().from(users).where(eq(users.isActive, true));
    return rows.map((u) => ({ id: u.id, name: u.name, role: u.role, personId: u.personId }));
  });
  app.post('/api/v1/users', {
    onRequest: app.requireRole('admin'),
    schema: { tags: ['users'], body: z.object({ email: z.string().email(), name: z.string().min(1).max(120), password: z.string().min(10).max(200), role: z.enum(['admin', 'adult', 'child', 'guest']).default('adult') }), response: { 201: userOut, 409: errorSchema } },
  }, async (req, reply) => {
    const email = req.body.email.toLowerCase();
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new HttpError(409, 'Email already in use');
    const [u] = await db.insert(users).values({ email, name: req.body.name, role: req.body.role, passwordHash: await hashPassword(req.body.password) }).returning();
    await audit(db, { userId: req.auth.user.id, action: 'user.created', entityType: 'user', entityId: u!.id, ip: req.ip });
    reply.code(201);
    return publicUser(u!);
  });
}
