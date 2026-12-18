import { buildApp } from './core/app.js';
import { loadConfig } from './core/config.js';
import { connectPostgres, waitForDb } from './core/db/client.js';
import { PgBossJobs } from './core/jobs.js';

const config = loadConfig();
const dbHandle = connectPostgres(config.databaseUrl);
await waitForDb(dbHandle);

// Migrations must finish before pg-boss/jobs start, so build the app first (it migrates), then start the queue.
const jobs = config.jobsEnabled
  ? await PgBossJobs.start(config.databaseUrl, (e) => console.error(JSON.stringify({ level: 'error', msg: 'pg-boss', err: String(e) })))
  : undefined;
const app = await buildApp({ config, dbHandle, jobs });
await app.listen({ host: config.host, port: config.port });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    app.log.info({ sig }, 'shutting down');
    await app.close();
    await jobs?.stop();
    await dbHandle.close();
    process.exit(0);
  });
}
