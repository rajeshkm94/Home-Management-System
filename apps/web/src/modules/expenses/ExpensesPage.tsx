import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatDate, formatPaise } from '@/lib/format';
import ChartsTab from './ChartsTab';
import ExpenseForm from './ExpenseForm';
import ImportTab from './ImportTab';
import RecurringTab from './RecurringTab';
import { METHOD_LABEL, fieldCls, today, type Category, type Expense, type Person } from './shared';

/** Last day of a 'YYYY-MM' month as 'YYYY-MM-DD'. */
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number) as [number, number]; return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; };

const TABS = [['list', 'Expenses'], ['charts', 'Budget & charts'], ['recurring', 'Recurring'], ['import', 'Import / export']] as const;
type Tab = (typeof TABS)[number][0];

export default function ExpensesPage() {
  const [tab, setTab] = useState<Tab>('list');
  const categories = useQuery({ queryKey: ['expenses', 'categories'], queryFn: () => api.get<Category[]>('/categories?kind=expense') });
  const people = useQuery({ queryKey: ['expenses', 'people'], queryFn: () => api.get<Person[]>('/people') });
  const cats = categories.data ?? []; const ppl = people.data ?? [];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Expenses</h1>
      <div className="flex gap-1 overflow-x-auto border-b">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`whitespace-nowrap px-3 py-2 text-sm ${tab === k ? 'border-b-2 border-primary font-medium' : 'text-muted-foreground'}`}>{label}</button>))}
      </div>
      {tab === 'list' && <ListTab cats={cats} people={ppl} />}
      {tab === 'charts' && <ChartsTab categories={cats} />}
      {tab === 'recurring' && <RecurringTab categories={cats} people={ppl} />}
      {tab === 'import' && <ImportTab categories={cats} people={ppl} />}
    </div>
  );
}

function ListTab({ cats, people }: { cats: Category[]; people: Person[] }) {
  const [form, setForm] = useState<{ expense?: Expense } | null>(null);
  const [q, setQ] = useState(''); const [categoryId, setCategoryId] = useState('');
  const [month, setMonth] = useState(today().slice(0, 7));   // '' = all months
  const params = new URLSearchParams({ limit: '200' });
  if (q) params.set('q', q);
  if (categoryId) params.set('categoryId', categoryId);
  if (month) { params.set('from', `${month}-01`); params.set('to', monthEnd(month)); }
  const list = useQuery({ queryKey: ['expenses', 'list', q, categoryId, month], queryFn: () => api.get<{ total: number; totalPaise: number; items: Expense[] }>(`/expenses?${params}`) });
  const period = month ? new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : 'All months';
  const catName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? 'Uncategorised';
  const payer = (id: number | null) => people.find((p) => p.id === id)?.fullName;

  if (form) return <ExpenseForm expense={form.expense} categories={cats} people={people} onDone={() => setForm(null)} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search expenses" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-[8rem] flex-1" />
        <select aria-label="Filter by category" className={`${fieldCls} max-w-[10rem]`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <Button onClick={() => setForm({})}><Plus className="h-4 w-4" /> Add</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="month" aria-label="Month" className="max-w-[11rem]" value={month} onChange={(e) => setMonth(e.target.value)} />
        <Button size="sm" variant={month ? 'ghost' : 'secondary'} aria-pressed={!month} onClick={() => setMonth(month ? '' : today().slice(0, 7))}>{month ? 'All months' : 'This month'}</Button>
      </div>
      {list.data && (
        <p className="text-sm" aria-live="polite">
          <span className="text-muted-foreground">{month ? `Total for ${period}` : 'Total, all months'}{q || categoryId ? ' (filtered)' : ''}: </span>
          <span className="font-semibold" data-testid="expenses-period-total">{formatPaise(list.data.totalPaise)}</span>
          <span className="text-muted-foreground"> · {list.data.total} expense{list.data.total === 1 ? '' : 's'}</span>
        </p>
      )}
      <ul className="divide-y rounded-md border">
        {list.data?.items.map((e) => (
          <li key={e.id}><button className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left" onClick={() => setForm({ expense: e })}>
            <span className="min-w-0"><span className="block truncate font-medium">{e.description}{e.isPrivate ? ' 🔒' : ''}</span>
              <span className="block truncate text-xs text-muted-foreground">{formatDate(e.spentOn)} · {catName(e.categoryId)} · {METHOD_LABEL[e.paymentMethod] ?? e.paymentMethod}{payer(e.payerId) ? ` · ${payer(e.payerId)}` : ''}</span></span>
            <span className="shrink-0 font-medium">{formatPaise(e.amountPaise)}</span></button></li>
        ))}
        {list.data?.items.length === 0 && <li className="px-3 py-2 text-muted-foreground">{month ? `No expenses in ${period}.` : 'No expenses yet. Tap Add.'}</li>}
      </ul>
    </div>
  );
}
