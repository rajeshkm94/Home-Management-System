import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, selectClass } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatDate, formatPaise, todayLocal } from '@/lib/format';
import { Attachments } from './Attachments';

interface Due { id: number; kind: 'maintenance' | 'levy'; title: string; dueDate: string; amountPaise: number; status: 'unpaid' | 'paid'; paidDate: string | null; receiptNo: string | null; overdue: boolean }
interface Notice { id: number; title: string; body: string | null; noticeDate: string; pinned: boolean }
interface Contact { id: number; role: string; name: string; phone: string | null; email: string | null }
const rupeesToPaise = (s: string) => Math.round(Number(s) * 100);
const today = todayLocal;

function DueRow({ d }: { d: Due }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const inval = () => { qc.invalidateQueries({ queryKey: ['society'] }); };
  const pay = useMutation({ mutationFn: () => api.post(`/society/dues/${d.id}/pay`, { receiptNo: window.prompt('Receipt no. (optional)') || null }), onSuccess: inval });
  const unpay = useMutation({ mutationFn: () => api.post(`/society/dues/${d.id}/unpay`), onSuccess: inval });
  const del = useMutation({ mutationFn: () => api.delete(`/society/dues/${d.id}`), onSuccess: inval });
  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)}>
          <div className="truncate font-medium">{d.title}{d.kind === 'levy' && <span className="ml-2 text-xs text-muted-foreground">levy</span>}</div>
          <div className={`text-xs ${d.overdue ? 'text-destructive' : 'text-muted-foreground'}`}>
            {d.status === 'paid' ? `Paid ${d.paidDate ? formatDate(d.paidDate) : ''}${d.receiptNo ? ` · ${d.receiptNo}` : ''}` : `Due ${formatDate(d.dueDate)}${d.overdue ? ' (overdue)' : ''}`}
          </div>
        </button>
        <div className="text-right"><div className="text-sm">{formatPaise(d.amountPaise)}</div>
          {d.status === 'unpaid' ? <Button size="sm" onClick={() => pay.mutate()}>Mark paid</Button> : <Button size="sm" variant="ghost" onClick={() => unpay.mutate()}>Undo</Button>}</div>
      </div>
      {open && <div className="space-y-2"><Attachments entityType="society_due" entityId={d.id} label="Upload receipt" />
        <Button size="sm" variant="destructive" onClick={() => { if (window.confirm('Delete this due?')) del.mutate(); }}>Delete</Button></div>}
    </li>
  );
}

function DuesTab() {
  const qc = useQueryClient();
  const dues = useQuery({ queryKey: ['society', 'dues'], queryFn: () => api.get<Due[]>('/society/dues') });
  const [mode, setMode] = useState<'none' | 'gen' | 'one'>('none');
  const [g, setG] = useState({ frequency: 'monthly', start: `${today().slice(0, 7)}-01`, count: '12', amount: '', day: '10' });
  const blankOne = (kind: Due['kind']) => ({ kind, title: kind === 'levy' ? '' : `Maintenance ${new Date().toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}`, period: today().slice(0, 7), dueDate: today(), amount: '', notes: '' });
  const [o, setO] = useState(blankOne('maintenance'));
  const open = (kind: Due['kind']) => { setO(blankOne(kind)); setMode('one'); };
  const done = () => { setMode('none'); qc.invalidateQueries({ queryKey: ['society'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const gen = useMutation({ mutationFn: () => api.post('/society/dues/generate', { frequency: g.frequency, firstPeriodStart: g.start, count: Number(g.count), amountPaise: rupeesToPaise(g.amount), dueDayOfMonth: Number(g.day) }), onSuccess: done });
  const one = useMutation({
    mutationFn: () => api.post('/society/dues', {
      kind: o.kind, title: o.title.trim(), dueDate: o.dueDate, amountPaise: rupeesToPaise(o.amount), notes: o.notes.trim() || null,
      periodStart: o.kind === 'maintenance' && o.period ? `${o.period}-01` : null,
    }),
    onSuccess: done,
  });
  const pending = dues.data?.filter((d) => d.status === 'unpaid') ?? [];
  const pendingTotal = pending.reduce((s, d) => s + d.amountPaise, 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{pending.length} unpaid · {formatPaise(pendingTotal)}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => open('maintenance')}>Add due</Button>
          <Button size="sm" variant="outline" onClick={() => setMode('gen')}>Generate dues</Button>
          <Button size="sm" variant="outline" onClick={() => open('levy')}>Special levy</Button>
        </div>
      </div>
      {mode === 'gen' && (
        <Card><CardContent className="pt-4"><form className="grid grid-cols-2 gap-3" aria-label="Generate dues" onSubmit={(e) => { e.preventDefault(); if (g.amount) gen.mutate(); }}>
          <Field label="Frequency"><select className={selectClass} value={g.frequency} onChange={(e) => setG({ ...g, frequency: e.target.value })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></Field>
          <Field label="First period starts"><Input type="date" required value={g.start} onChange={(e) => setG({ ...g, start: e.target.value })} /></Field>
          <Field label="Amount per period (₹)"><Input type="number" min="0" step="0.01" inputMode="decimal" required value={g.amount} onChange={(e) => setG({ ...g, amount: e.target.value })} /></Field>
          <Field label="Number of periods"><Input type="number" min={1} max={60} required value={g.count} onChange={(e) => setG({ ...g, count: e.target.value })} /></Field>
          <Field label="Due day of month"><Input type="number" min={1} max={28} required value={g.day} onChange={(e) => setG({ ...g, day: e.target.value })} /></Field>
          <div className="col-span-2 flex gap-2"><Button type="submit" disabled={gen.isPending}>Create</Button><Button type="button" variant="ghost" onClick={() => setMode('none')}>Cancel</Button></div>
          {gen.error && <p role="alert" className="col-span-2 text-sm text-destructive">{(gen.error as Error).message}</p>}
        </form></CardContent></Card>
      )}
      {mode === 'one' && (
        <Card><CardContent className="pt-4"><form className="grid grid-cols-2 gap-3" aria-label={o.kind === 'levy' ? 'Special levy' : 'Add due'} onSubmit={(e) => { e.preventDefault(); if (o.title.trim() && o.amount) one.mutate(); }}>
          <Field label="Type"><select className={selectClass} value={o.kind} onChange={(e) => setO({ ...o, kind: e.target.value as Due['kind'] })}><option value="maintenance">Maintenance</option><option value="levy">Special levy</option></select></Field>
          {o.kind === 'maintenance'
            ? <Field label="For month"><Input type="month" value={o.period} onChange={(e) => setO({ ...o, period: e.target.value })} /></Field>
            : <div />}
          <Field label="Title" className="col-span-2"><Input required maxLength={160} placeholder={o.kind === 'levy' ? 'Lift repair' : undefined} value={o.title} onChange={(e) => setO({ ...o, title: e.target.value })} /></Field>
          <Field label="Due date"><Input type="date" required value={o.dueDate} onChange={(e) => setO({ ...o, dueDate: e.target.value })} /></Field>
          <Field label="Amount (₹)"><Input type="number" min="0" step="0.01" inputMode="decimal" required value={o.amount} onChange={(e) => setO({ ...o, amount: e.target.value })} /></Field>
          <Field label="Notes" className="col-span-2"><Input maxLength={5000} value={o.notes} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
          <div className="col-span-2 flex gap-2"><Button type="submit" disabled={one.isPending}>Add</Button><Button type="button" variant="ghost" onClick={() => setMode('none')}>Cancel</Button></div>
          {one.error && <p role="alert" className="col-span-2 text-sm text-destructive">{(one.error as Error).message}</p>}
        </form></CardContent></Card>
      )}
      <ul className="divide-y rounded-md border">
        {dues.data?.map((d) => <DueRow key={d.id} d={d} />)}
        {dues.data?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No dues yet. Use "Generate dues" to create the year, or "Add due" for one.</li>}
      </ul>
    </div>
  );
}

function NoticesTab() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['society', 'notices'], queryFn: () => api.get<Notice[]>('/society/notices') });
  const [f, setF] = useState({ title: '', body: '' });
  const inval = () => qc.invalidateQueries({ queryKey: ['society', 'notices'] });
  const add = useMutation({ mutationFn: () => api.post('/society/notices', { title: f.title, body: f.body || null, noticeDate: today() }), onSuccess: () => { setF({ title: '', body: '' }); inval(); } });
  const del = useMutation({ mutationFn: (id: number) => api.delete(`/society/notices/${id}`), onSuccess: inval });
  const pin = useMutation({ mutationFn: (n: Notice) => api.patch(`/society/notices/${n.id}`, { pinned: !n.pinned }), onSuccess: inval });
  return (
    <div className="space-y-3">
      <form className="space-y-2" aria-label="New notice" onSubmit={(e) => { e.preventDefault(); if (f.title) add.mutate(); }}>
        <Field label="Notice title"><Input required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Details (optional)"><Input value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <Button type="submit" size="sm" disabled={add.isPending}>Add notice</Button>
      </form>
      {list.data?.map((n) => (
        <Card key={n.id}><CardContent className="space-y-1 pt-4 text-sm">
          <div className="flex justify-between gap-2"><div className="font-medium">{n.pinned && '📌 '}{n.title}</div><div className="shrink-0 text-xs text-muted-foreground">{formatDate(n.noticeDate)}</div></div>
          {n.body && <p className="whitespace-pre-wrap">{n.body}</p>}
          <Attachments entityType="society_notice" entityId={n.id} label="Attach notice copy" />
          <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => pin.mutate(n)}>{n.pinned ? 'Unpin' : 'Pin'}</Button><Button size="sm" variant="ghost" onClick={() => del.mutate(n.id)}>Delete</Button></div>
        </CardContent></Card>
      ))}
      {list.data?.length === 0 && <p className="text-sm text-muted-foreground">No notices.</p>}
    </div>
  );
}

function ContactsTab() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['society', 'contacts'], queryFn: () => api.get<Contact[]>('/society/contacts') });
  const [f, setF] = useState({ role: 'Secretary', name: '', phone: '' });
  const inval = () => qc.invalidateQueries({ queryKey: ['society', 'contacts'] });
  const add = useMutation({ mutationFn: () => api.post('/society/contacts', { role: f.role, name: f.name, phone: f.phone || null }), onSuccess: () => { setF({ ...f, name: '', phone: '' }); inval(); } });
  const del = useMutation({ mutationFn: (id: number) => api.delete(`/society/contacts/${id}`), onSuccess: inval });
  return (
    <div className="space-y-3">
      <form className="grid grid-cols-2 gap-3" aria-label="New contact" onSubmit={(e) => { e.preventDefault(); if (f.name && f.role) add.mutate(); }}>
        <Field label="Role"><Input required placeholder="Secretary, Security..." value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} /></Field>
        <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <div className="flex items-end"><Button type="submit" disabled={add.isPending}>Add contact</Button></div>
      </form>
      <ul className="divide-y rounded-md border">
        {list.data?.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <div><div className="font-medium">{c.name} <span className="text-xs text-muted-foreground">{c.role}</span></div>{c.phone && <a className="text-primary underline" href={`tel:${c.phone}`}>{c.phone}</a>}</div>
            <Button size="sm" variant="ghost" onClick={() => del.mutate(c.id)}>Delete</Button>
          </li>
        ))}
        {list.data?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No contacts yet.</li>}
      </ul>
    </div>
  );
}

export default function SocietyPage() {
  const [tab, setTab] = useState<'dues' | 'notices' | 'contacts'>('dues');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Society</h1>
      <div className="flex gap-2">
        {(['dues', 'notices', 'contacts'] as const).map((t) => <Button key={t} size="sm" variant={tab === t ? 'default' : 'outline'} onClick={() => setTab(t)} className="capitalize">{t}</Button>)}
      </div>
      {tab === 'dues' && <DuesTab />}
      {tab === 'notices' && <NoticesTab />}
      {tab === 'contacts' && <ContactsTab />}
    </div>
  );
}
