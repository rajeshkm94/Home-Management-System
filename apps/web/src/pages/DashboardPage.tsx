import { useQuery } from '@tanstack/react-query';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, fyOf } from '@/lib/format';
import { dashboardWidgets } from '@/modules/registry';

/**
 * The single home dashboard: one request to GET /api/v1/dashboard, which aggregates every module's summary().
 * Mobile first: KPI tiles in two columns, then list cards stacked (2-3 columns on wider screens).
 */
interface Item { label: string; sub?: string; date?: string; href?: string }
interface Widget { module: string; key: string; title: string; kind: 'number' | 'list'; value?: number | string; items?: Item[] }
interface Dashboard { generatedAt: string; modules: { module: string; ok: boolean; error?: string }[]; widgets: Widget[] }

/** Where a card links to when its items carry no href. */
const MODULE_HOME: Record<string, string> = { people: '/people', documents: '/documents', expenses: '/expenses', bills: '/bills', assets: '/assets', society: '/society', events: '/events' };
const moduleHref = (w: Widget) => MODULE_HOME[w.module] ?? `/${w.module}`;

function ItemRow({ i }: { i: Item }) {
  const body = (
    <>
      <span className="min-w-0 truncate">{i.label}{i.sub && <span className="text-muted-foreground"> · {i.sub}</span>}</span>
      {i.date && <span className="shrink-0 text-muted-foreground">{formatDate(i.date)}</span>}
    </>
  );
  return <li>{i.href ? <Link to={i.href} className="flex justify-between gap-2 py-1 hover:underline">{body}</Link> : <div className="flex justify-between gap-2 py-1">{body}</div>}</li>;
}

function ListCard({ w }: { w: Widget }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{w.title}</CardTitle>
        <Link to={moduleHref(w)} className="text-muted-foreground hover:text-foreground" aria-label={`Open ${w.title}`}><ChevronRight className="h-4 w-4" /></Link>
      </CardHeader>
      <CardContent className="text-sm">
        <ul className="divide-y">{w.items?.map((i, n) => <ItemRow key={n} i={i} />)}</ul>
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/dashboard'), refetchInterval: 5 * 60_000 });
  const failed = q.data?.modules.filter((m) => !m.ok && m.error !== 'no summary') ?? [];
  const numbers = q.data?.widgets.filter((w) => w.kind === 'number') ?? [];
  const allLists = q.data?.widgets.filter((w) => w.kind === 'list') ?? [];
  // mobile first: empty lists collapse into one "all clear" line instead of a column of empty cards
  const lists = allLists.filter((w) => w.items?.length);
  const empty = allLists.filter((w) => !w.items?.length);
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Hello, {user?.name.split(' ')[0]}</h1>
          <p className="text-sm text-muted-foreground">Financial year {fyOf(new Date())}</p>
        </div>
        <Button size="icon" variant="ghost" aria-label="Refresh dashboard" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={`h-4 w-4 ${q.isFetching ? 'animate-spin' : ''}`} />
        </Button>
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {failed.length > 0 && <p className="text-xs text-amber-700">Could not load: {failed.map((m) => m.module).join(', ')}.</p>}
      {numbers.length > 0 && (
        <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {numbers.map((w) => (
            <Link key={`${w.module}/${w.key}`} to={moduleHref(w)} className="rounded-lg border bg-card p-3 shadow-sm hover:bg-accent/50">
              <div className="truncate text-xl font-semibold sm:text-2xl">{w.value ?? '—'}</div>
              <div className="text-xs text-muted-foreground">{w.title}</div>
            </Link>
          ))}
        </section>
      )}
      {lists.length > 0 && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{lists.map((w) => <ListCard key={`${w.module}/${w.key}`} w={w} />)}</div>}
      {empty.length > 0 && <p className="text-xs text-muted-foreground">All clear: {empty.map((w) => w.title.replace(/\s*\(.*\)$/, '')).join(' · ')}.</p>}
      {dashboardWidgets.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {dashboardWidgets.map((w) => <Card key={w.id}><CardHeader><CardTitle className="text-base">{w.title}</CardTitle></CardHeader><CardContent><w.component /></CardContent></Card>)}
        </div>
      )}
      {q.data && !q.data.widgets.length && <p className="text-sm text-muted-foreground">Nothing here yet. Cards appear as you add bills, documents, expenses and more.</p>}
    </div>
  );
}
