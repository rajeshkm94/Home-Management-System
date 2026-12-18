// Usage: npm run db:generate -- [module] [-- --name my_change]
// No module => core schema (drizzle/core). With module => src/modules/<module>/migrations.
import { spawnSync } from 'node:child_process';
const [mod, ...rest] = process.argv.slice(2).filter((a) => a !== '--');
const env = { ...process.env };
let args = rest;
if (mod && !mod.startsWith('-')) env.MODULE = mod; else args = process.argv.slice(2);
const r = spawnSync('npx', ['drizzle-kit', 'generate', ...args], { stdio: 'inherit', env, shell: true });
process.exit(r.status ?? 1);
