import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Summary { widgets: { key: string; kind: string; value?: number | string; items?: { label: string; date?: string }[] }[] }

export function DocumentsWidget() {
  const q = useQuery({ queryKey: ['documents', 'summary'], queryFn: () => api.get<Summary>('/documents/summary') });
  const items = q.data?.widgets.find((w) => w.key === 'expiring')?.items ?? [];
  const expired = q.data?.widgets.find((w) => w.key === 'expired')?.value ?? 0;
  return (
    <div className="space-y-2 text-sm">
      {Number(expired) > 0 && <p className="text-destructive">{expired} expired</p>}
      {items.length === 0 && <p className="text-muted-foreground">Nothing expiring in the next 60 days.</p>}
      <ul className="space-y-1">{items.map((i) => <li key={i.label} className="flex justify-between gap-2"><span className="truncate">{i.label}</span><span className="text-muted-foreground shrink-0">{i.date && formatDate(i.date)}</span></li>)}</ul>
      <Link to="/documents" className="text-primary underline">Open vault</Link>
    </div>
  );
}
