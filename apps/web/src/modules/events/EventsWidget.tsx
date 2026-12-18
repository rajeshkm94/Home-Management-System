import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Summary { widgets: { key: string; items?: { label: string; sub?: string; date?: string }[] }[] }

export function EventsWidget() {
  const q = useQuery({ queryKey: ['events', 'summary'], queryFn: () => api.get<Summary>('/events/summary') });
  const items = q.data?.widgets.find((w) => w.key === 'upcoming-events')?.items ?? [];
  if (!items.length) return <p className="text-sm text-muted-foreground">Nothing in the next 30 days.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {items.map((i, n) => (
        <li key={n} className="flex justify-between gap-2"><span className="truncate">{i.label}</span>
          <span className="shrink-0 text-muted-foreground">{i.date && formatDate(i.date)}</span></li>
      ))}
    </ul>
  );
}
