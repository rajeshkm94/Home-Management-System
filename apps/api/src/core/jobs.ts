import PgBoss from 'pg-boss';

/**
 * Thin wrapper over pg-boss so modules (and tests) don't depend on its API.
 * Real pg-boss runs in-process on the same Postgres; no Redis, no extra container.
 */
export interface JobQueue {
  /** Register a handler. Jobs of one queue run one at a time (concurrency 1) - safe for OCR. */
  work<T extends object = object>(queue: string, handler: (data: T) => Promise<void>): Promise<void>;
  /** Cron (5-field, UTC unless tz given) recurring job; data is passed to the handler. */
  schedule(queue: string, cron: string, data?: object, tz?: string): Promise<void>;
  /** Enqueue a one-off job. */
  send(queue: string, data?: object, opts?: { startAfter?: Date }): Promise<void>;
  stop(): Promise<void>;
}

export class PgBossJobs implements JobQueue {
  private constructor(private readonly boss: PgBoss) {}
  static async start(connectionString: string, onError: (e: unknown) => void): Promise<PgBossJobs> {
    const boss = new PgBoss({ connectionString, max: 4, schema: 'pgboss' });
    boss.on('error', onError);
    await boss.start();
    return new PgBossJobs(boss);
  }
  async work<T extends object>(queue: string, handler: (data: T) => Promise<void>): Promise<void> {
    await this.boss.createQueue(queue);
    await this.boss.work<T>(queue, { batchSize: 1, pollingIntervalSeconds: 5 }, async (jobs) => {
      for (const j of jobs) await handler(j.data);
    });
  }
  async schedule(queue: string, cron: string, data: object = {}, tz = 'UTC'): Promise<void> {
    await this.boss.createQueue(queue);
    await this.boss.schedule(queue, cron, data, { tz });
  }
  async send(queue: string, data: object = {}, opts: { startAfter?: Date } = {}): Promise<void> {
    await this.boss.createQueue(queue);
    await this.boss.send(queue, data, opts.startAfter ? { startAfter: opts.startAfter } : {});
  }
  async stop(): Promise<void> { await this.boss.stop({ graceful: true, timeout: 10000 }); }
}

/** Used in tests / when jobs are disabled: remembers registrations, lets tests run a handler by hand. */
export class InMemoryJobs implements JobQueue {
  handlers = new Map<string, (data: never) => Promise<void>>();
  schedules = new Map<string, { cron: string; data: object }>();
  sent: { queue: string; data: object }[] = [];
  async work<T extends object>(queue: string, handler: (data: T) => Promise<void>) { this.handlers.set(queue, handler as never); }
  async schedule(queue: string, cron: string, data: object = {}) { this.schedules.set(queue, { cron, data }); }
  async send(queue: string, data: object = {}) { this.sent.push({ queue, data }); }
  async stop() { /* nothing */ }
  /** Test helper: run the handler for a queue. */
  async run(queue: string, data: object = {}) { await this.handlers.get(queue)?.(data as never); }
}
