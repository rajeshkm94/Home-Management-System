import { z } from 'zod';
import type { App } from '../../core/http.js';
import { discoverModules, type ModuleContext } from '../../core/modules.js';

const widgetSchema = z.object({
  key: z.string(), title: z.string(), kind: z.enum(['number', 'list']), value: z.union([z.number(), z.string()]).optional(),
  items: z.array(z.object({ label: z.string(), sub: z.string().optional(), date: z.string().optional(), href: z.string().optional() })).optional(),
});
const summarySchema = z.object({ module: z.string(), widgets: z.array(widgetSchema) });

const moduleOut = z.object({ module: z.string(), ok: z.boolean(), error: z.string().optional(), widgets: z.array(widgetSchema) });
const dashboardOut = z.object({
  generatedAt: z.string(),
  modules: z.array(moduleOut),
  /** Flat list, each widget tagged with its module, in module order. */
  widgets: z.array(widgetSchema.extend({ module: z.string() })),
});

const TIMEOUT_MS = 5000;
const FORWARD = ['cookie', 'authorization', 'x-requested-with', 'user-agent'] as const;

export async function register({ app, config, name }: ModuleContext) {
  // Module list comes from the core module discovery (same folders the server loaded); resolved once.
  let names: Promise<string[]> | null = null;
  const moduleNames = () => (names ??= discoverModules(config).then((m) => m.map((x) => x.name).filter((n) => n !== name)));

  /** Call one module's /summary as the caller. Never throws. */
  async function fetchSummary(root: App, module: string, headers: Record<string, string>): Promise<z.infer<typeof moduleOut>> {
    try {
      const res = await Promise.race([
        root.inject({ method: 'GET', url: `/api/v1/${module}/summary`, headers }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS).unref()),
      ]);
      if (res.statusCode === 404) return { module, ok: false, error: 'no summary', widgets: [] };
      if (res.statusCode !== 200) return { module, ok: false, error: `HTTP ${res.statusCode}`, widgets: [] };
      const parsed = summarySchema.safeParse(res.json());
      if (!parsed.success) return { module, ok: false, error: 'invalid summary shape', widgets: [] };
      return { module, ok: true, widgets: parsed.data.widgets };
    } catch (e) {
      return { module, ok: false, error: (e as Error).message, widgets: [] };
    }
  }

  app.get('/', {
    schema: { tags: ['dashboard'], summary: 'Aggregate every module summary for the caller', response: { 200: dashboardOut } },
  }, async (req) => {
    const headers: Record<string, string> = {};
    for (const h of FORWARD) { const v = req.headers[h]; if (typeof v === 'string') headers[h] = v; }
    const results = await Promise.all((await moduleNames()).map((m) => fetchSummary(app as unknown as App, m, headers)));
    for (const r of results.filter((x) => !x.ok && x.error !== 'no summary')) app.log.warn({ module: r.module, error: r.error }, 'dashboard: summary failed');
    return {
      generatedAt: new Date().toISOString(),
      modules: results,
      widgets: results.flatMap((r) => r.widgets.map((w) => ({ ...w, module: r.module }))),
    };
  });

  // The dashboard is an aggregator: its own summary is empty so it is never called recursively.
  app.get('/summary', { schema: { tags: ['dashboard'], response: { 200: z.object({ module: z.literal('dashboard'), widgets: z.array(widgetSchema) }) } } },
    async () => ({ module: 'dashboard' as const, widgets: [] }));
}
