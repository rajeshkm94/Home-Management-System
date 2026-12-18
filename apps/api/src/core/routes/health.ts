import { statfs } from 'node:fs/promises';
import { z } from 'zod';
import type { App } from '../http.js';

export const VERSION = '0.1.0';

export default async function healthRoutes(app: App) {
  const handler = async (_req: unknown, reply: { code(n: number): unknown }) => {
    let dbOk = true;
    try { await app.dbHandle.ping(); } catch { dbOk = false; }
    let diskFreeGb: number | null = null;
    try { const s = await statfs(app.config.dataDir); diskFreeGb = Math.round((s.bavail * s.bsize) / 1e8) / 10; } catch { /* data dir may not exist yet */ }
    if (!dbOk) reply.code(503);
    return { status: dbOk ? 'ok' : 'degraded', version: VERSION, db: dbOk, jobs: app.config.jobsEnabled, diskFreeGb };
  };
  const schema = {
    tags: ['system'], response: { 200: z.object({ status: z.string(), version: z.string(), db: z.boolean(), jobs: z.boolean(), diskFreeGb: z.number().nullable() }),
      503: z.object({ status: z.string(), version: z.string(), db: z.boolean(), jobs: z.boolean(), diskFreeGb: z.number().nullable() }) },
  };
  // Both paths: /health for Docker, /api/v1/health reachable through the proxy.
  app.get('/health', { schema }, handler);
  app.get('/api/v1/health', { schema }, handler);
}
