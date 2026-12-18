import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Summary { widgets: { key: string; value?: number | string; items?: { label: string; sub?: string; date?: string }[] }[] }

export function SocietyWidget() {
  const q = useQuery({ queryKey: ['society', 'summary'], queryFn: () => api.get<Summary>('/society/summary') });
  const w = q.data?.widgets;
  const count = w?.find((x) => x.key === 'dues-pending')?.value ?? 0;
  const amount = w?.find((x) => x.key === 'dues-pending-amount')?.value;
  const items = w?.find((x) => x.key === 'dues-list')?.items ?? [];
  if (!count) return <p className="text-sm text-muted-foreground">No society dues pending.</p>;
  return (
    <div className="space-y-2 text-sm">
      <div><span className="text-2xl font-semibold">{count}</span> pending · {amount}</div>
      <ul className="space-y-1">{items.map((i, n) => <li key={n} className="flex justify-between gap-2"><span className="truncate">{i.label} <span className="text-muted-foreground">({i.sub})</span></span><span className="shrink-0 text-muted-foreground">{i.date && formatDate(i.date)}</span></li>)}</ul>
    </div>
  );
}
