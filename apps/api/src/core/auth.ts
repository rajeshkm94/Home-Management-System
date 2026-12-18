import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import { and, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { apiTokens, devices, users, type Role } from './db/schema.js';
import { HttpError, type App } from './http.js';
import { newId, randomSecret, safeEqual, sha256 } from './security.js';

export type User = typeof users.$inferSelect;
export interface AuthContext { user: User; deviceId: string | null; method: 'cookie' | 'bearer' | 'api_token' }

declare module 'fastify' {
  interface FastifyRequest { auth: AuthContext }
  interface FastifyInstance {
    /** preHandler/onRequest hook: 401 unless a valid session / access token / API token is presented. */
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Returns a hook that also requires one of the roles. */
    requireRole: (...roles: Role[]) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    config: Config;
    db: Db;
  }
}

export const SESSION_COOKIE = 'hh_session';
const DAY = 86_400_000;

export const WRITERS: Role[] = ['admin', 'adult'];

/** Create a Device row + the opaque secret ("<deviceId>.<secret>") shown to the client once. */
export async function createDevice(db: Db, user: User, o: { name: string; kind: 'web' | 'mobile' | 'cli'; days: number; ua?: string; ip?: string }) {
  const secret = randomSecret();
  const id = newId();
  await db.insert(devices).values({
    id, userId: user.id, name: o.name.slice(0, 120), kind: o.kind, secretHash: sha256(secret),
    userAgent: o.ua?.slice(0, 300), ip: o.ip, expiresAt: new Date(Date.now() + o.days * DAY),
  });
  return { id, secret: `${id}.${secret}` };
}

export function signAccessToken(app: App, user: User, deviceId: string) {
  return app.jwt.sign({ sub: String(user.id), did: deviceId }, { expiresIn: `${app.config.accessTokenMinutes}m` });
}

async function loadActiveUser(db: Db, id: number) {
  const [u] = await db.select().from(users).where(and(eq(users.id, id), eq(users.isActive, true)));
  return u;
}

async function resolve(app: App, req: FastifyRequest): Promise<AuthContext | null> {
  const db = app.db;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.startsWith('hht_')) {
      const [t] = await db.select().from(apiTokens).where(eq(apiTokens.tokenHash, sha256(token)));
      if (!t || t.revokedAt || (t.expiresAt && t.expiresAt < new Date())) return null;
      const user = await loadActiveUser(db, t.userId);
      if (!user) return null;
      await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, t.id));
      return { user, deviceId: null, method: 'api_token' };
    }
    let payload: { sub: string; did: string };
    try { payload = app.jwt.verify(token); } catch { return null; }
    const [dev] = await db.select().from(devices).where(eq(devices.id, payload.did));
    if (!dev || dev.revokedAt || dev.expiresAt < new Date()) return null;   // revoked device => access token dies immediately
    const user = await loadActiveUser(db, Number(payload.sub));
    return user ? { user, deviceId: dev.id, method: 'bearer' } : null;
  }
  const cookie = req.cookies[SESSION_COOKIE];
  if (cookie) {
    const [id, secret] = cookie.split('.');
    if (!id || !secret) return null;
    const [dev] = await db.select().from(devices).where(and(eq(devices.id, id), eq(devices.kind, 'web')));
    if (!dev || dev.revokedAt || dev.expiresAt < new Date() || !safeEqual(dev.secretHash, sha256(secret))) return null;
    // CSRF: cookie-authenticated state changes must carry a custom header (cross-site forms/fetches can't set it).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'homehub') {
      throw new HttpError(403, 'Missing X-Requested-With: homehub header');
    }
    const user = await loadActiveUser(db, dev.userId);
    if (!user) return null;
    if (Date.now() - dev.lastSeenAt.getTime() > 60_000) {   // sliding session
      await db.update(devices).set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + app.config.sessionDays * DAY) }).where(eq(devices.id, dev.id));
    }
    return { user, deviceId: dev.id, method: 'cookie' };
  }
  return null;
}

export const authPlugin = fp(async (app: App, opts: { config: Config; db: Db }) => {
  app.decorate('config', opts.config);
  app.decorate('db', opts.db);
  await app.register(fastifyCookie);
  await app.register(fastifyJwt, { secret: opts.config.secretKey });
  app.decorateRequest('auth');

  app.decorate('authenticate', async (req: FastifyRequest) => {
    const ctx = await resolve(app, req);
    if (!ctx) throw new HttpError(401, 'Not authenticated');
    req.auth = ctx;
  });
  app.decorate('requireRole', (...roles: Role[]) => async (req: FastifyRequest, reply: FastifyReply) => {
    await app.authenticate(req, reply);
    if (!roles.includes(req.auth.user.role)) throw new HttpError(403, 'Not allowed for your role');
  });
});
