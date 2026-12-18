import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AttachmentGuard } from './attachment-access.js';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { EventBus } from './events.js';
import type { App } from './http.js';
import type { JobQueue } from './jobs.js';
import type { NotifierRegistry } from './notifiers.js';
import type { Storage } from './storage.js';

/** Everything a module receives. `app` is already scoped: routes live under /api/v1/<module-name> and require login. */
export interface ModuleContext {
  name: string;
  app: App;
  bus: EventBus;
  db: Db;
  /** Job queue (pg-boss in prod). Queue names must be prefixed with the module name: `<name>.something`. */
  boss: JobQueue;
  storage: Storage;
  notifiers: NotifierRegistry;
  config: Config;
  /**
   * Guard the attachments of one of your entity types: core then only lets a user list, download, upload to or delete
   * attachments of `<entityType>:<entityId>` when `guard` returns true (e.g. the user can see the parent record).
   */
  guardAttachments(entityType: string, guard: AttachmentGuard): void;
}
export interface ModuleExports {
  register(ctx: ModuleContext): void | Promise<void>;
  /** Template/example modules are only loaded when HOMEHUB_LOAD_TEMPLATE_MODULES=true. */
  template?: boolean;
}
export interface DiscoveredModule { name: string; dir: string; mod: ModuleExports; migrationsDir: string | null }

export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CORE_MIGRATIONS = path.join(API_ROOT, 'drizzle', 'core');
const MODULES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'modules');

/** Scan src/modules/* (dist/modules/* when built) for packages with an index file exporting register(). */
export async function discoverModules(config: Config): Promise<DiscoveredModule[]> {
  if (!existsSync(MODULES_DIR)) return [];
  const found: DiscoveredModule[] = [];
  for (const entry of readdirSync(MODULES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
    if (!/^[a-z][a-z0-9-]*$/.test(entry.name)) throw new Error(`Invalid module folder name: ${entry.name}`);
    const dir = path.join(MODULES_DIR, entry.name);
    const index = ['index.js', 'index.ts'].map((f) => path.join(dir, f)).find(existsSync);
    if (!index) continue;
    const mod = (await import(pathToFileURL(index).href)) as ModuleExports;
    if (typeof mod.register !== 'function') throw new Error(`Module ${entry.name} must export register(ctx)`);
    if (mod.template && !config.loadTemplateModules) continue;
    const mig = path.join(dir, 'migrations');
    found.push({ name: entry.name, dir, mod, migrationsDir: existsSync(path.join(mig, 'meta', '_journal.json')) ? mig : null });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}
