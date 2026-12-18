import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatPaise, formatDate } from '@/lib/format';
import { METHODS, METHOD_LABEL, fieldCls, today, type Category, type Person, type Recurring } from './shared';

const FREQ: Record<string, (day: number) => string> = {
  monthly: (d) => `FREQ=MONTHLY;BYMONTHDAY=${d}`, weekly: () => 'FREQ=WEEKLY', yearly: () => 'FREQ=YEARLY', daily: () => 'FREQ=DAILY',
};

export default function RecurringTab({ categories, people }: { categories: Category[]; people: Person[] }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['expenses', 'recurring'], queryFn: () => api.get<Recurring[]>('/expenses/recurring') });
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ description: '', amount: '', freq: 'monthly', startDate: today(), categoryId: '', payerId: '', paymentMethod: 'upi' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const inv = () => qc.invalidateQueries({ queryKey: ['expenses'] });
  const add = useMutation({
    mutationFn: () => api.post('/expenses/recurring', {
      description: f.description.trim(), amountPaise: Math.round(Number(f.amount) * 100), rrule: FREQ[f.freq]!(Number(f.startDate.slice(8, 10))), startDate: f.startDate,
      categoryId: f.categoryId ? Number(f.categoryId) : null, payerId: f.payerId ? Number(f.payerId) : null, paymentMethod: f.paymentMethod,
    }),
    onSuccess: () => { setOpen(false); setErr(''); inv(); },
    onError: (e) => setErr((e as Error).message),
  });
  const toggle = useMutation({ mutationFn: (r: Recurring) => api.patch(`/expenses/recurring/${r.id}`, { active: !r.active }), onSuccess: inv });
  const del = useMutation({ mutationFn: (id: number) => api.delete(`/expenses/recurring/${id}`), onSuccess: inv });
  const name = (id: number | null) => categories.find((c) => c.id === id)?.name;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Rent, EMIs, subscriptions: an expense is created automatically on each due date.</p>
      {!open && <Button onClick={() => setOpen(true)}>Add recurring expense</Button>}
      {open && (
        <form className="space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); if (f.description.trim() && Number(f.amount) > 0) add.mutate(); }}>
          <Input aria-label="Description" placeholder="Description (e.g. House rent)" value={f.description} onChange={set('description')} required />
          <div className="grid grid-cols-2 gap-3">
            <Input aria-label="Amount (₹)" type="number" min="0" step="0.01" inputMode="decimal" placeholder="Amount ₹" value={f.amount} onChange={set('amount')} required />
            <select aria-label="Frequency" className={fieldCls} value={f.freq} onChange={set('freq')}><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="yearly">Yearly</option><option value="daily">Daily</option></select>
            <label className="space-y-1 text-sm">Starts on<Input type="date" value={f.startDate} onChange={set('startDate')} required /></label>
            <label className="space-y-1 text-sm">Category<select className={fieldCls} value={f.categoryId} onChange={set('categoryId')}><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="space-y-1 text-sm">Paid by<select className={fieldCls} value={f.payerId} onChange={set('payerId')}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></label>
            <label className="space-y-1 text-sm">Method<select className={fieldCls} value={f.paymentMethod} onChange={set('paymentMethod')}>{METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></label>
          </div>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <div className="flex gap-2"><Button type="submit" disabled={add.isPending}>Save</Button><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button></div>
        </form>
      )}
      <ul className="divide-y rounded-md border">
        {list.data?.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <div className="truncate font-medium">{r.description} <span className="text-muted-foreground">· {formatPaise(r.amountPaise)}</span></div>
              <div className="text-xs text-muted-foreground">{r.rrule.replace('FREQ=', '').toLowerCase()} · {name(r.categoryId) ?? 'No category'} · {r.active ? (r.nextDate ? `next ${formatDate(r.nextDate)}` : 'finished') : 'paused'}</div>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="outline" onClick={() => toggle.mutate(r)}>{r.active ? 'Pause' : 'Resume'}</Button>
              <Button size="sm" variant="ghost" onClick={() => { if (confirm('Delete this recurring expense? Already created expenses stay.')) del.mutate(r.id); }}>Delete</Button>
            </div>
          </li>
        ))}
        {list.data?.length === 0 && <li className="px-3 py-2 text-muted-foreground">None yet.</li>}
      </ul>
    </div>
  );
}
