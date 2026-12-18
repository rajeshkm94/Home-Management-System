import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router-dom';

export interface NavItem {
  /** Absolute path, e.g. "/documents". */
  to: string;
  label: string;
  icon: LucideIcon;
  /** Lower comes first. Core "Home" is 0; leave gaps (10, 20, ...). */
  order?: number;
  /** Show in the mobile bottom bar (max ~3 fit; the rest live under "More"). Default false. */
  primary?: boolean;
}
/**
 * Extra interactive dashboard card. The home dashboard is built from GET /api/v1/dashboard (each backend module's
 * `summary()`), so plain numbers and lists belong there; use a widget only for something a summary cannot express
 * (a chart, a quick-add form). Widgets render below the summary cards.
 */
export interface DashboardWidget {
  id: string;
  title: string;
  order?: number;
  /** Rendered inside a Card on the dashboard. */
  component: ComponentType;
}
/** What `apps/web/src/modules/<name>/index.ts` must `export default`. */
export interface ModuleDefinition {
  /** Same as the folder name / backend module name. */
  id: string;
  /** Routes are mounted inside the authenticated layout. Use absolute paths ("/documents", "/documents/:id"). Use `lazy` for code splitting. */
  routes?: RouteObject[];
  nav?: NavItem[];
  widgets?: DashboardWidget[];
  /** Example/template modules are only shown in `vite dev`. */
  template?: boolean;
}
export const defineModule = (m: ModuleDefinition) => m;
