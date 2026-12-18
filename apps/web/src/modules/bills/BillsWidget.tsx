import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Summary { widgets: { key: string; value?: number | string; items?: { label: string; sub?: string; date?: string; href?: string }[] }[] }

export default function BillsWidget() {
  const q = useQuery({ queryKey: ['bills', 'summary'], queryFn: () => api.get<Summary>('/bills/summary') });
  const total = q.data?.widgets.find((w) => w.key === 'bills-unpaid-total')?.value;
  const items = q.data?.widgets.find((w) => w.key === 'bills-due')?.items ?? [];
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading...</p>;
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold">{total}<span className="ml-2 text-sm font-normal text-muted-foreground">unpaid</span></p>
      {items.length === 0 && <p className="text-sm text-muted-foreground">No bills due.</p>}
      <ul className="space-y-1">
        {items.slice(0, 4).map((i) => (
          <li key={i.href}><Link to={i.href ?? '/bills'} className="block text-sm hover:underline"><span className="font-medium">{i.label}</span>
            <span className="block text-xs text-muted-foreground">{i.date ? `Due ${formatDate(i.date)}` : i.sub}</span></Link></li>
        ))}
      </ul>
    </div>
  );
}
