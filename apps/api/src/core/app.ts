import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { authPlugin } from './auth.js';
import { registerIdempotency } from './idempotency.js';
import type { Config } from './config.js';
import { CORE_MIGRATIONS, discoverModules, type ModuleContext } from './modules.js';
import type { DbHandle } from './db/client.js';
import { EventBus } from './events.js';
import { HttpError, type App } from './http.js';
import { InMemoryJobs, type JobQueue } from './jobs.js';
import { defaultRegistry, type NotifierRegistry } from './notifiers.js';
import { LocalStorage, type Storage } from './storage.js';
import attachmentRoutes from './routes/attachments.js';
import { AttachmentGuards } from './attachment-access.js';
import authRoutes from './routes/auth.js';
import healthRoutes, { VERSION } from './routes/health.js';
import miscRoutes from './routes/misc.js';
import peopleRoutes from './routes/people.js';
import reminderRoutes from './routes/reminders.js';
import { fireDueReminders } from './reminders.js';
import { registerBackupMonitor } from './backup-status.js';

declare module 'fastify' { interface FastifyInstance { dbHandle: DbHandle; bus: EventBus; jobs: JobQueue; storage: Storage; notifiers: NotifierRegistry } }

export interface BuildOptions {
  config: Config;
  dbHandle: DbHandle;
  jobs?: JobQueue;
  storage?: Storage;
  notifiers?: NotifierRegistry;
  logger?: boolean;
  /** Run core + module migrations before serving (default true). */
  migrate?: boolean;
}

export async function buildApp(o: BuildOptions): Promise<App> {
  const { config, dbHandle } = o;
  const fastify = Fastify({
    logger: o.logger === false ? false : {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    genReqId: (req) => (req.headers['x-request-id'] as string) ?? randomUUID(),
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,       // behind Caddy
  }).withTypeProvider<ZodTypeProvider>();
  const app = fastify as unknown as App;
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const bus = new EventBus((err, event) => app.log.error({ err, event }, 'event handler failed'));
  const jobs = o.jobs ?? new InMemoryJobs();
  const storage = o.storage ?? new LocalStorage(path.resolve(config.dataDir, 'files'));
  const notifiers = o.notifiers ?? defaultRegistry(config);
  app.decorate('dbHandle', dbHandle);
  app.decorate('bus', bus);
  app.decorate('jobs', jobs);
  app.decorate('storage', storage);
  app.decorate('notifiers', notifiers);

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: httpName(err.statusCode), message: err.message });
    if (hasIssues(err)) return reply.code(400).send({ error: 'Bad Request', message: err.message });
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    return reply.code(status).send({ error: httpName(status), message: status >= 500 ? 'Internal server error' : err.message });
  });

  await app.register(helmet, { contentSecurityPolicy: false });   // CSP is set by Caddy for the SPA
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });
  if (config.env === 'dev') await app.register(cors, { origin: true, credentials: true });
  await app.register(swagger, {
    openapi: { info: { title: 'HomeHub API', version: VERSION }, components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, security: [{ bearer: [] }] },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs' });
  await app.register(authPlugin, { config, db: dbHandle.db });
  registerIdempotency(app, dbHandle.db);

  // ---- migrations (core, then each module in its own history table) ----
  const modules = await discoverModules(config);
  if (o.migrate !== false) {
    await dbHandle.migrate(CORE_MIGRATIONS, '__migrations_core');
    for (const m of modules) if (m.migrationsDir) await dbHandle.migrate(m.migrationsDir, `__migrations_${m.name.replace(/-/g, '_')}`);
  }

  // ---- core routes ----
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(peopleRoutes);
  const attachmentGuards = new AttachmentGuards();
  await app.register(attachmentRoutes, { storage, bus, guards: attachmentGuards });
  await app.register(reminderRoutes);
  await app.register(miscRoutes);

  // ---- reminder scheduler: every minute ----
  await jobs.work('core.reminders.fire', async () => { await fireDueReminders({ db: dbHandle.db, bus, notifiers }); });
  await jobs.schedule('core.reminders.fire', '* * * * *');
  await registerBackupMonitor({ db: dbHandle.db, jobs, notifiers, config, log: (err) => app.log.error({ err }, 'system alerts failed') });

  // ---- modules: each gets a scoped, authenticated, prefixed instance ----
  for (const m of modules) {
    await app.register(async (scoped) => {
      scoped.addHook('onRequest', app.authenticate);
      const ctx: ModuleContext = {
        name: m.name, app: scoped as unknown as App, bus, db: dbHandle.db, boss: jobs, storage, notifiers, config,
        guardAttachments: (entityType, guard) => attachmentGuards.register(m.name, entityType, guard),
      };
      await m.mod.register(ctx);
    }, { prefix: `/api/v1/${m.name}` });
    app.log.info({ module: m.name }, 'module loaded');
  }
  return app;
}

const names: Record<number, string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 413: 'Payload Too Large', 429: 'Too Many Requests' };
const httpName = (s: number) => names[s] ?? (s >= 500 ? 'Internal Server Error' : 'Error');
const hasIssues = (e: { validation?: unknown; code?: string }) => !!e.validation || e.code === 'FST_ERR_VALIDATION';
