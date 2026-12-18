import { z } from 'zod';
import type { App } from '../http.js';
import { backupHealthSchema, dataFreeGb, readBackupHealth } from '../backup-status.js';

export const VERSION = '0.1.0';

export default async function healthRoutes(app: App) {
  const handler = async (_req: unknown, reply: { code(n: number): unknown }) => {
    let dbOk = true;
    try { await app.dbHandle.ping(); } catch { dbOk = false; }
    const diskFreeGb = await dataFreeGb(app.config.dataDir);   // null if the data dir does not exist yet
    // Backup state is reported (and alerted on) but never makes the api unhealthy: Docker must not restart it for that.
    const backup = await readBackupHealth();
    if (!dbOk) reply.code(503);
    return { status: dbOk ? 'ok' : 'degraded', version: VERSION, db: dbOk, jobs: app.config.jobsEnabled, diskFreeGb, backup };
  };
  const body = z.object({ status: z.string(), version: z.string(), db: z.boolean(), jobs: z.boolean(), diskFreeGb: z.number().nullable(), backup: backupHealthSchema });
  const schema = { tags: ['system'], response: { 200: body, 503: body } };
  // Both paths: /health for Docker, /api/v1/health reachable through the proxy.
  app.get('/health', { schema }, handler);
  app.get('/api/v1/health', { schema }, handler);
}
