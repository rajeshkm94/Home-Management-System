import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Summary { widgets: { key: string; items?: { label: string; sub?: string; date?: string }[] }[] }

export function AssetsWidget() {
  const q = useQuery({ queryKey: ['assets', 'summary'], queryFn: () => api.get<Summary>('/assets/summary') });
  const items = q.data?.widgets.find((w) => w.key === 'expiring-warranties')?.items ?? [];
  if (!items.length) return <p className="text-sm text-muted-foreground">Nothing expiring in the next 60 days.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {items.map((i, n) => (
        <li key={n} className="flex justify-between gap-2"><span className="truncate">{i.label} <span className="text-muted-foreground">({i.sub})</span></span>
          <span className="shrink-0 text-muted-foreground">{i.date && formatDate(i.date)}</span></li>
      ))}
    </ul>
  );
}
