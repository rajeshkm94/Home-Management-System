import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/core/app.js';
import { loadConfig } from '../src/core/config.js';
import { connectPglite } from '../src/core/db/client.js';
import { users, type Role } from '../src/core/db/schema.js';
import { InMemoryJobs } from '../src/core/jobs.js';
import { NotifierRegistry, type Notifier, type Message, type Recipient } from '../src/core/notifiers.js';
import { hashPassword } from '../src/core/security.js';

export class FakeNotifier implements Notifier {
  name = 'ntfy'; sent: { to: Recipient; msg: Message }[] = [];
  configured() { return true; }
  async send(to: Recipient, msg: Message) { this.sent.push({ to, msg }); }
}

export async function makeApp() {
  const dir = mkdtempSync(path.join(tmpdir(), 'homehub-test-'));
  const config = loadConfig({ HOMEHUB_ENV: 'test', HOMEHUB_LOAD_TEMPLATE_MODULES: 'true', HOMEHUB_DATA_DIR: dir, HOMEHUB_SECRET_KEY: 'test-secret-test-secret-test-secret-1234' } as NodeJS.ProcessEnv);
  const dbHandle = await connectPglite();
  const jobs = new InMemoryJobs();
  const notifier = new FakeNotifier();
  const notifiers = new NotifierRegistry(); notifiers.register(notifier);
  const app = await buildApp({ config, dbHandle, jobs, notifiers, logger: false });
  await app.ready();
  const db = dbHandle.db;
  async function addUser(email: string, role: Role = 'admin', password = 'correct-horse-battery') {
    const [u] = await db.insert(users).values({ email, name: email.split('@')[0]!, role, passwordHash: await hashPassword(password) }).returning();
    return u!;
  }
  /** Log in with the web cookie flow; returns headers for subsequent requests. */
  async function login(email: string, password = 'correct-horse-battery') {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
    const cookie = String(r.headers['set-cookie']).split(';')[0]!;
    return { res: r, headers: { cookie, 'x-requested-with': 'homehub' } };
  }
  async function bearer(email: string, password = 'correct-horse-battery', deviceName = 'Pixel') {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/token', payload: { email, password, deviceName } });
    return { res: r, body: r.json(), headers: { authorization: `Bearer ${r.json().accessToken}` } };
  }
  return { app, db, jobs, notifier, notifiers, config, addUser, login, bearer, eq, close: async () => { await app.close(); await dbHandle.close(); } };
}
