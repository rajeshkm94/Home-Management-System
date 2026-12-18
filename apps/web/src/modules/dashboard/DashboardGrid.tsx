import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { formatDate, fyOf } from '@/lib/format';

interface Item { label: string; sub?: string; date?: string; href?: string }
interface Widget { module: string; key: string; title: string; kind: 'number' | 'list'; value?: number | string; items?: Item[] }
interface Dashboard { generatedAt: string; modules: { module: string; ok: boolean; error?: string }[]; widgets: Widget[] }

function ItemRow({ i }: { i: Item }) {
  const body = (
    <>
      <span className="min-w-0 truncate">{i.label}{i.sub && <span className="text-muted-foreground"> · {i.sub}</span>}</span>
      {i.date && <span className="shrink-0 text-muted-foreground">{formatDate(i.date)}</span>}
    </>
  );
  return <li>{i.href ? <Link to={i.href} className="flex justify-between gap-2 py-0.5 hover:underline">{body}</Link> : <div className="flex justify-between gap-2 py-0.5">{body}</div>}</li>;
}

function WidgetCard({ w }: { w: Widget }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{w.title}</CardTitle></CardHeader>
      <CardContent className="text-sm">
        {w.kind === 'number' ? <div className="text-3xl font-semibold">{w.value ?? '—'}</div>
          : w.items?.length ? <ul>{w.items.map((i, n) => <ItemRow key={n} i={i} />)}</ul>
            : <p className="text-muted-foreground">Nothing to show.</p>}
      </CardContent>
    </Card>
  );
}

export default function DashboardGrid() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/dashboard'), refetchInterval: 5 * 60_000 });
  const failed = q.data?.modules.filter((m) => !m.ok && m.error !== 'no summary') ?? [];
  // Numbers first (compact KPI row), then list cards.
  const numbers = q.data?.widgets.filter((w) => w.kind === 'number') ?? [];
  const lists = q.data?.widgets.filter((w) => w.kind === 'list') ?? [];
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div><h1 className="text-2xl font-semibold">Overview</h1><p className="text-sm text-muted-foreground">Financial year {fyOf(new Date())}</p></div>
        <Button size="icon" variant="ghost" aria-label="Refresh" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw className={`h-4 w-4 ${q.isFetching ? 'animate-spin' : ''}`} /></Button>
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {q.error && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {failed.length > 0 && <p className="text-xs text-amber-600">Could not load: {failed.map((m) => m.module).join(', ')}.</p>}
      {numbers.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {numbers.map((w) => <Card key={`${w.module}/${w.key}`}><CardContent className="pt-4"><div className="text-2xl font-semibold">{w.value ?? '—'}</div><div className="text-xs text-muted-foreground">{w.title}</div></CardContent></Card>)}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{lists.map((w) => <WidgetCard key={`${w.module}/${w.key}`} w={w} />)}</div>
      {q.data && !q.data.widgets.length && <p className="text-sm text-muted-foreground">No module reported anything yet.</p>}
    </div>
  );
}
