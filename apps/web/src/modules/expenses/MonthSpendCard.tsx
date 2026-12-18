import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { formatPaise } from '@/lib/format';
import type { MonthReport } from './shared';

/** Dashboard widget: this month's spend and budget used. */
export default function MonthSpendCard() {
  const q = useQuery({ queryKey: ['expenses', 'report', 'current'], queryFn: () => api.get<MonthReport>('/expenses/report/month') });
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const pct = q.data.budgetUsedPercent;
  return (
    <Link to="/expenses" className="block space-y-1">
      <div className="text-2xl font-semibold">{formatPaise(q.data.totalSpentPaise)}</div>
      <div className="text-sm text-muted-foreground">{pct == null ? 'No budget set' : `${pct}% of ${formatPaise(q.data.totalBudgetPaise)} budget`}</div>
      {pct != null && <div className="h-2 rounded bg-muted"><div className={`h-2 rounded ${pct > 100 ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${Math.min(pct, 100)}%` }} /></div>}
    </Link>
  );
}
