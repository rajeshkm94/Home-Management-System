import { and, eq, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db/client.js';
import { idempotencyKeys } from './db/schema.js';
import { HttpError, type App } from './http.js';

const KEY_RE = /^[A-Za-z0-9_.:-]{8,80}$/;
const KEEP_MS = 24 * 3_600_000;

declare module 'fastify' {
  interface FastifyRequest { idempotencyKey?: string }
}

/**
 * Safe retries for POSTs. A client (the Android app's offline queue) sends `Idempotency-Key: <uuid>`.
 * The first successful (2xx) response is stored per user for 24 h. A repeat with the same key gets
 * that stored response back (header `Idempotent-Replay: true`) and the handler does not run again,
 * so an expense whose response was lost on a flaky network is not saved twice.
 * Requests without the header, unauthenticated requests and non-POSTs are not affected.
 */
export function registerIdempotency(app: App, db: Db) {
  app.decorateRequest('idempotencyKey', undefined);

  const PENDING = 0;           // statusCode of a claimed key whose request is still running
  const STALE_MS = 120_000;    // a claim this old belongs to a request that never finished (crash): take it over
  const where = (userId: number, key: string) => and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));

  // Claim the key before the handler runs (insert ... on conflict do nothing is atomic), so two concurrent
  // requests with the same key cannot both run: the second gets 409 while the first is in progress.
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.method !== 'POST') return;
    const key = req.headers['idempotency-key'];
    const userId = req.auth?.user?.id;
    if (typeof key !== 'string' || !userId) return;
    if (!KEY_RE.test(key)) throw new HttpError(400, 'Idempotency-Key must be 8-80 characters: letters, digits or _ . : -');
    const url = req.url.slice(0, 300);
    const claimed = await db.insert(idempotencyKeys)
      .values({ userId, key, method: req.method, url, statusCode: PENDING, body: '' })
      .onConflictDoNothing().returning({ key: idempotencyKeys.key });
    if (claimed.length) { req.idempotencyKey = key; return; }

    const [hit] = await db.select().from(idempotencyKeys).where(where(userId, key));
    if (!hit) throw new HttpError(409, 'This Idempotency-Key is in use; retry the request');
    if (hit.method !== req.method || hit.url !== url) throw new HttpError(409, 'This Idempotency-Key was already used for a different request');
    if (hit.statusCode === PENDING) {
      const taken = Date.now() - hit.createdAt.getTime() > STALE_MS
        && (await db.update(idempotencyKeys).set({ createdAt: new Date() })
          .where(and(where(userId, key), eq(idempotencyKeys.statusCode, PENDING), eq(idempotencyKeys.createdAt, hit.createdAt)))
          .returning({ key: idempotencyKeys.key })).length > 0;
      if (!taken) throw new HttpError(409, 'A request with this Idempotency-Key is still in progress; retry shortly');
      req.idempotencyKey = key;
      return;
    }
    reply.code(hit.statusCode).header('idempotent-replay', 'true').header('content-type', 'application/json; charset=utf-8');
    return reply.send(hit.body);
  });

  // Store a success for replay; release the claim on failure so the request can be retried as new.
  app.addHook('onSend', async (req, reply, payload) => {
    const key = req.idempotencyKey;
    const userId = req.auth?.user?.id;
    if (!key || !userId) return payload;
    const ok = reply.statusCode >= 200 && reply.statusCode < 300 && typeof payload === 'string';
    if (ok) await db.update(idempotencyKeys).set({ statusCode: reply.statusCode, body: payload as string }).where(where(userId, key));
    else await db.delete(idempotencyKeys).where(and(where(userId, key), eq(idempotencyKeys.statusCode, PENDING)));
    req.idempotencyKey = undefined;
    if (Math.random() < 0.02) await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_MS)));
    return payload;
  });
}
