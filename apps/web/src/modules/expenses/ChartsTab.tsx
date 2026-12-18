import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatInr, formatPaise } from '@/lib/format';
import type { Category, MonthReport } from './shared';

const COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4b5563'];

/** Charts + monthly budget vs actual. */
export default function ChartsTab({ categories }: { categories: Category[] }) {
  const qc = useQueryClient();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const rep = useQuery({ queryKey: ['expenses', 'report', month], queryFn: () => api.get<MonthReport>(`/expenses/report/month?month=${month}`) });
  const trend = useQuery({ queryKey: ['expenses', 'trend'], queryFn: () => api.get<{ month: string; spentPaise: number }[]>('/expenses/report/trend?months=12') });
  const payers = useQuery({ queryKey: ['expenses', 'payers', month], queryFn: () => api.get<{ payer: string; spentPaise: number }[]>(`/expenses/report/payers?month=${month}`) });
  const [editing, setEditing] = useState<number | null>(null);
  const [val, setVal] = useState('');
  const setBudget = useMutation({
    mutationFn: ({ id, rupees }: { id: number; rupees: number }) => rupees > 0
      ? api.put(`/expenses/budgets/${id}`, { amountPaise: Math.round(rupees * 100) })
      : api.delete(`/expenses/budgets/${id}`),
    onSuccess: () => { setEditing(null); qc.invalidateQueries({ queryKey: ['expenses'] }); },
  });
  const lines = rep.data?.categories ?? [];
  const pie = lines.filter((l) => l.spentPaise > 0).map((l) => ({ name: l.category, value: l.spentPaise / 100 }));
  const unbudgeted = categories.filter((c) => !lines.some((l) => l.categoryId === c.id && l.budgetPaise != null));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Input aria-label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="max-w-[12rem]" />
        <div className="text-lg font-semibold">{formatPaise(rep.data?.totalSpentPaise ?? 0)}</div>
      </div>

      <section className="space-y-2">
        <h2 className="font-medium">Budget vs actual</h2>
        {lines.length === 0 && <p className="text-sm text-muted-foreground">Nothing spent or budgeted this month.</p>}
        {lines.map((l) => (
          <div key={l.categoryId ?? 'none'} className="space-y-1 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium">{l.category}</span>
              <span>{formatPaise(l.spentPaise)}{l.budgetPaise != null && <span className="text-muted-foreground"> / {formatPaise(l.budgetPaise)}</span>}</span>
            </div>
            {l.budgetPaise != null && (
              <div className="h-2 rounded bg-muted"><div className={`h-2 rounded ${(l.usedPercent ?? 0) > 100 ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${Math.min(l.usedPercent ?? 0, 100)}%` }} /></div>
            )}
            {l.categoryId != null && (editing === l.categoryId
              ? <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setBudget.mutate({ id: l.categoryId!, rupees: Number(val) || 0 }); }}>
                  <Input aria-label="Monthly budget (₹)" type="number" min="0" inputMode="decimal" placeholder="Monthly budget ₹ (0 removes)" value={val} onChange={(e) => setVal(e.target.value)} autoFocus />
                  <Button type="submit" size="sm">Save</Button>
                </form>
              : <button className="text-xs text-primary underline" onClick={() => { setEditing(l.categoryId); setVal(l.budgetPaise ? String(l.budgetPaise / 100) : ''); }}>{l.budgetPaise != null ? 'Change budget' : 'Set budget'}</button>)}
          </div>
        ))}
        {unbudgeted.length > 0 && (
          <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Set a budget for another category</summary>
            <div className="mt-2 flex flex-wrap gap-2">{unbudgeted.map((c) => (
              <Button key={c.id} size="sm" variant="outline" onClick={() => { setEditing(c.id); setVal(''); }}>{c.name}</Button>))}</div>
            {editing != null && !lines.some((l) => l.categoryId === editing) && (
              <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); setBudget.mutate({ id: editing, rupees: Number(val) || 0 }); }}>
                <Input aria-label="Monthly budget (₹)" type="number" min="0" inputMode="decimal" placeholder="Monthly budget ₹" value={val} onChange={(e) => setVal(e.target.value)} />
                <Button type="submit" size="sm">Save</Button>
              </form>)}
          </details>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">By category</h2>
        {pie.length ? (
          <div className="h-64"><ResponsiveContainer><PieChart><Pie data={pie} dataKey="value" nameKey="name" outerRadius={90} label={(p) => p.name}>
            {pie.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v: number) => formatInr(v)} /></PieChart></ResponsiveContainer></div>
        ) : <p className="text-sm text-muted-foreground">No data.</p>}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Last 12 months</h2>
        <div className="h-64"><ResponsiveContainer><BarChart data={(trend.data ?? []).map((t) => ({ month: t.month.slice(2), spend: t.spentPaise / 100 }))}>
          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" fontSize={11} /><YAxis fontSize={11} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} width={40} />
          <Tooltip formatter={(v: number) => formatInr(v)} /><Bar dataKey="spend" fill="#2563eb" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>
      </section>

      <section className="space-y-1">
        <h2 className="font-medium">Who paid</h2>
        {payers.data?.map((p) => <div key={p.payer} className="flex justify-between border-b py-1 text-sm"><span>{p.payer}</span><span>{formatPaise(p.spentPaise)}</span></div>)}
        {payers.data?.length === 0 && <p className="text-sm text-muted-foreground">No data.</p>}
      </section>
    </div>
  );
}
