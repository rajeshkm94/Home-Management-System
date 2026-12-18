import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { fyOf, formatDate, formatPaise } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BILL_TYPES, TYPE_LABEL, fyOptions, selectCls, type Bill, type BillType, type Stats } from './shared';
import TrendCharts from './TrendCharts';

export default function BillsPage() {
  const [fy, setFy] = useState(fyOf(new Date()));
  const [type, setType] = useState<BillType>('electricity');
  const [status, setStatus] = useState<'' | 'unpaid' | 'paid'>('');
  const bills = useQuery({ queryKey: ['bills', 'items', fy, type, status], queryFn: () => api.get<Bill[]>(`/bills/items?fy=${fy}&type=${type}${status ? `&status=${status}` : ''}`) });
  const stats = useQuery({ queryKey: ['bills', 'stats', fy, type], queryFn: () => api.get<Stats>(`/bills/stats?fy=${fy}&type=${type}`) });
  const t = stats.data?.totals;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Bills</h1>
        <Button asChild><Link to="/bills/new"><Plus className="h-4 w-4" />Add bill</Link></Button>
      </div>

      <div className="flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Bill type">
        {BILL_TYPES.map((b) => (
          <button key={b} role="tab" aria-selected={type === b} onClick={() => setType(b)}
            className={cn('shrink-0 rounded-full border px-3 py-1.5 text-sm', type === b ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent')}>{TYPE_LABEL[b]}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <select className={selectCls} value={fy} onChange={(e) => setFy(e.target.value)} aria-label="Financial year">
          {fyOptions().map((y) => <option key={y} value={y}>FY {y}</option>)}
        </select>
        <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
          <option value="">All</option><option value="unpaid">Unpaid</option><option value="paid">Paid</option>
        </select>
      </div>

      {t && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Total this FY" value={formatPaise(t.amountPaise)} />
          <Stat label="Unpaid" value={formatPaise(t.unpaidPaise)} warn={t.unpaidPaise > 0} />
          <Stat label="Units" value={t.units ? String(t.units) : '-'} />
          <Stat label="Avg per unit" value={t.avgPerUnitPaise ? formatPaise(t.avgPerUnitPaise) : '-'} />
        </div>
      )}
      {stats.data && stats.data.totals.count > 0 && <TrendCharts stats={stats.data} />}

      <ul className="divide-y rounded-md border bg-card">
        {bills.isLoading && <li className="px-3 py-3 text-sm text-muted-foreground">Loading...</li>}
        {bills.data?.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No {TYPE_LABEL[type].toLowerCase()} bills in FY {fy}.</li>}
        {bills.data?.map((b) => (
          <li key={b.id}>
            <Link to={`/bills/${b.id}`} className="flex items-center justify-between gap-3 px-3 py-3 hover:bg-accent">
              <div className="min-w-0">
                <p className="truncate font-medium">{b.provider}{b.isPrivate && <span className="ml-2 text-xs text-muted-foreground">private</span>}</p>
                <p className="text-xs text-muted-foreground">Due {formatDate(b.dueDate)}{b.units != null && ` · ${b.units} units`}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-medium">{formatPaise(b.amountPaise)}</p>
                <p className={cn('text-xs', b.status === 'paid' ? 'text-green-600' : b.overdue ? 'text-destructive' : 'text-amber-600')}>
                  {b.status === 'paid' ? 'Paid' : b.overdue ? 'Overdue' : 'Unpaid'}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <Card><CardContent className="p-3 pt-3 md:p-4 md:pt-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold', warn && 'text-amber-600')}>{value}</p>
    </CardContent></Card>
  );
}
