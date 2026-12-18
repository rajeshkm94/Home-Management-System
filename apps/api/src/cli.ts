import { createInterface } from 'node:readline/promises';
import { eq } from 'drizzle-orm';
import { loadConfig } from './core/config.js';
import { connectPostgres, waitForDb } from './core/db/client.js';
import { CORE_MIGRATIONS } from './core/modules.js';
import { people, users, ROLES, type Role } from './core/db/schema.js';
import { hashPassword } from './core/security.js';

const [cmd, ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k!, v ?? 'true']; }));

async function ask(q: string, secret = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !secret ? undefined : false });
  try { return (await rl.question(q)).trim(); } finally { rl.close(); }
}
function usage(): never {
  console.log(`HomeHub CLI
  npm run cli -- create-user [--email=a@b.c] [--name="Full Name"] [--role=admin|adult|child|guest] [--password=...]
  npm run cli -- reset-password --email=a@b.c [--password=...]
  npm run cli -- list-users
In Docker: docker compose exec api node dist/cli.js create-user`);
  process.exit(1);
}
if (!cmd || !['create-user', 'reset-password', 'list-users'].includes(cmd)) usage();

const config = loadConfig();
const handle = connectPostgres(config.databaseUrl);
try {
  await waitForDb(handle, 10);
  await handle.migrate(CORE_MIGRATIONS, '__migrations_core');   // so the CLI works on a fresh database too
  const db = handle.db;
  if (cmd === 'list-users') {
    for (const u of await db.select().from(users)) console.log(`${u.id}\t${u.email}\t${u.role}\t${u.isActive ? 'active' : 'disabled'}\t${u.name}`);
  } else if (cmd === 'create-user') {
    const email = (flags.email ?? await ask('Email: ')).toLowerCase();
    const name = flags.name ?? await ask('Full name: ');
    const role = (flags.role ?? 'admin') as Role;
    if (!ROLES.includes(role)) throw new Error(`role must be one of ${ROLES.join(', ')}`);
    const password = flags.password ?? await ask('Password (min 10 chars; visible as you type): ', true);
    if (password.length < 10) throw new Error('Password must be at least 10 characters');
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw new Error(`User ${email} already exists`);
    const [person] = await db.insert(people).values({ fullName: name, email }).returning();
    const [u] = await db.insert(users).values({ email, name, role, passwordHash: await hashPassword(password), personId: person!.id }).returning();
    console.log(`Created ${role} user #${u!.id} (${email}) with person profile #${person!.id}`);
  } else if (cmd === 'reset-password') {
    const email = (flags.email ?? await ask('Email: ')).toLowerCase();
    const password = flags.password ?? await ask('New password: ', true);
    if (password.length < 10) throw new Error('Password must be at least 10 characters');
    const r = await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.email, email)).returning({ id: users.id });
    if (!r.length) throw new Error('No such user');
    console.log('Password updated');
  }
} catch (e) {
  console.error(`Error: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await handle.close();
}
