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
import { METHOD_LABEL, fieldCls, type Category, type Expense, type Person } from './shared';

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
  const params = new URLSearchParams({ limit: '200' });
  if (q) params.set('q', q);
  if (categoryId) params.set('categoryId', categoryId);
  const list = useQuery({ queryKey: ['expenses', 'list', q, categoryId], queryFn: () => api.get<{ total: number; totalPaise: number; items: Expense[] }>(`/expenses?${params}`) });
  const catName = (id: number | null) => cats.find((c) => c.id === id)?.name ?? 'Uncategorised';
  const payer = (id: number | null) => people.find((p) => p.id === id)?.fullName;

  if (form) return <ExpenseForm expense={form.expense} categories={cats} people={people} onDone={() => setForm(null)} />;
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={`${fieldCls} max-w-[10rem]`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <Button onClick={() => setForm({})}><Plus className="h-4 w-4" /> Add</Button>
      </div>
      {list.data && <p className="text-sm text-muted-foreground">{list.data.total} expenses · {formatPaise(list.data.totalPaise)}</p>}
      <ul className="divide-y rounded-md border">
        {list.data?.items.map((e) => (
          <li key={e.id}><button className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left" onClick={() => setForm({ expense: e })}>
            <span className="min-w-0"><span className="block truncate font-medium">{e.description}{e.isPrivate ? ' 🔒' : ''}</span>
              <span className="block truncate text-xs text-muted-foreground">{formatDate(e.spentOn)} · {catName(e.categoryId)} · {METHOD_LABEL[e.paymentMethod] ?? e.paymentMethod}{payer(e.payerId) ? ` · ${payer(e.payerId)}` : ''}</span></span>
            <span className="shrink-0 font-medium">{formatPaise(e.amountPaise)}</span></button></li>
        ))}
        {list.data?.items.length === 0 && <li className="px-3 py-2 text-muted-foreground">No expenses yet. Tap Add.</li>}
      </ul>
    </div>
  );
}
