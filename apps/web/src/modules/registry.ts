import type { ModuleDefinition } from './types';

/**
 * Auto-collects every `src/modules/<name>/index.ts` (default export = defineModule({...})).
 * Core never needs editing to add a module. See docs/MODULE_CONTRACT.md.
 */
const found = import.meta.glob<{ default: ModuleDefinition }>('./*/index.ts', { eager: true });

export const modules: ModuleDefinition[] = Object.values(found)
  .map((m) => m.default)
  .filter((m) => !m.template || import.meta.env.DEV)
  .sort((a, b) => a.id.localeCompare(b.id));

export const moduleRoutes = modules.flatMap((m) => m.routes ?? []);
export const navItems = modules.flatMap((m) => m.nav ?? []).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
export const dashboardWidgets = modules.flatMap((m) => m.widgets ?? []).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
