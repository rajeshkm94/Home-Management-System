import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { KIND_DOT, KIND_LABEL, formatDay, todayStr, yearsLabel, ymd, type EventItem, type Kind, type Occurrence } from './shared';

const nz = (s: string) => (s.trim() === '' ? null : s.trim());
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function EventForm({ initial, date, onDone }: { initial?: EventItem; date: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    title: initial?.title ?? '', kind: (initial?.kind ?? 'appointment') as Kind, date: initial?.date ?? date, endDate: initial?.endDate ?? '',
    startTime: initial?.startTime ?? '', location: initial?.location ?? '', notes: initial?.notes ?? '', yearly: initial?.yearly ?? false,
    remind: initial?.remindDaysBefore == null ? '' : String(initial.remindDaysBefore), isPrivate: initial?.isPrivate ?? false,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: f.title.trim(), kind: f.kind, date: f.date, endDate: nz(f.endDate), startTime: nz(f.startTime), location: nz(f.location), notes: nz(f.notes),
        yearly: f.yearly, remindDaysBefore: f.remind === '' ? null : Number(f.remind), isPrivate: f.isPrivate,
      };
      return initial ? api.patch(`/events/items/${initial.id}`, body) : api.post('/events/items', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['events'] }); onDone(); },
  });
  const yearlyDefault = f.kind === 'anniversary' || f.kind === 'birthday';
  return (
    <Card><CardContent className="pt-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) save.mutate(); }}>
        <div className="space-y-1 sm:col-span-2"><Label>Title *</Label><Input value={f.title} onChange={set('title')} required /></div>
        <div className="space-y-1"><Label>Type</Label>
          <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Kind, yearly: e.target.value === 'anniversary' ? true : f.yearly })}>
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select></div>
        <div className="space-y-1"><Label>Date *</Label><Input type="date" value={f.date} onChange={set('date')} required /></div>
        <div className="space-y-1"><Label>Time (blank = all day)</Label><Input type="time" value={f.startTime} onChange={set('startTime')} /></div>
        <div className="space-y-1"><Label>End date</Label><Input type="date" value={f.endDate} onChange={set('endDate')} /></div>
        <div className="space-y-1"><Label>Location</Label><Input value={f.location} onChange={set('location')} /></div>
        <div className="space-y-1"><Label>Remind (days before, blank = none)</Label><Input type="number" min={0} max={365} value={f.remind} onChange={set('remind')} /></div>
        <div className="space-y-1 sm:col-span-2"><Label>Notes</Label><Input value={f.notes} onChange={set('notes')} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.yearly} onChange={set('yearly')} /> Repeats every year{yearlyDefault ? ' (counts years)' : ''}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isPrivate} onChange={set('isPrivate')} /> Private (only me)</label>
        <p className="text-xs text-muted-foreground sm:col-span-2">Birthdays of family members come from the People page automatically; add only other birthdays here.</p>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={save.isPending}>Save</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        {save.error && <p className="text-sm text-destructive sm:col-span-2">{(save.error as Error).message}</p>}
      </form>
    </CardContent></Card>
  );
}

function OccRow({ o, onEdit }: { o: Occurrence; onEdit?: (id: number) => void }) {
  const y = yearsLabel(o);
  return (
    <li className="flex items-center gap-2 py-1.5 text-sm">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_DOT[o.kind]}`} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{o.title}{y && <span className="text-muted-foreground"> · {y}</span>}</span>
        <span className="block text-xs text-muted-foreground">{formatDay(o.date)}{o.endDate && ` – ${formatDay(o.endDate)}`} · {o.startTime ?? 'All day'}{o.location && ` · ${o.location}`}</span>
      </span>
      {o.eventId !== null && onEdit && <Button size="sm" variant="ghost" onClick={() => onEdit(o.eventId!)}>Edit</Button>}
    </li>
  );
}

function MonthView({ onAdd, onEdit }: { onAdd: (date: string) => void; onEdit: (id: number) => void }) {
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [selected, setSelected] = useState(todayStr());
  const first = new Date(cursor.y, cursor.m, 1);
  const days = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;                       // Monday-first grid
  const from = ymd(cursor.y, cursor.m, 1), to = ymd(cursor.y, cursor.m, days);
  const q = useQuery({ queryKey: ['events', 'occ', from, to], queryFn: () => api.get<Occurrence[]>(`/events/occurrences?from=${from}&to=${to}`) });
  const byDay = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const o of q.data ?? []) {
      const end = o.endDate ?? o.date;
      for (let d = o.date; d <= end && d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
        if (d >= from) m.set(d, [...(m.get(d) ?? []), o]);
      }
    }
    return m;
  }, [q.data, from, to]);
  const move = (n: number) => setCursor((c) => { const d = new Date(c.y, c.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const chosen = byDay.get(selected) ?? [];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button size="icon" variant="ghost" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft className="h-4 w-4" /></Button>
        <h2 className="font-medium">{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2>
        <Button size="icon" variant="ghost" aria-label="Next month" onClick={() => move(1)}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid grid-cols-7 gap-px text-center text-xs text-muted-foreground">{WEEKDAYS.map((d) => <div key={d}>{d}</div>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <div key={`l${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = ymd(cursor.y, cursor.m, i + 1); const list = byDay.get(d) ?? [];
          return (
            <button key={d} type="button" onClick={() => setSelected(d)}
              className={`flex aspect-square flex-col items-center justify-start rounded-md border p-1 text-sm ${d === selected ? 'border-primary bg-accent' : ''} ${d === todayStr() ? 'font-bold' : ''}`}>
              <span>{i + 1}</span>
              <span className="mt-auto flex gap-0.5">{[...new Set(list.map((o) => o.kind))].slice(0, 3).map((k) => <span key={k} className={`h-1.5 w-1.5 rounded-full ${KIND_DOT[k]}`} />)}</span>
            </button>
          );
        })}
      </div>
      <Card><CardContent className="pt-4">
        <div className="mb-1 flex items-center justify-between"><h3 className="text-sm font-medium">{formatDay(selected)}</h3>
          <Button size="sm" variant="outline" onClick={() => onAdd(selected)}><Plus className="mr-1 h-3 w-3" />Add</Button></div>
        {chosen.length ? <ul className="divide-y">{chosen.map((o) => <OccRow key={o.key} o={o} onEdit={onEdit} />)}</ul> : <p className="text-sm text-muted-foreground">Nothing on this day.</p>}
      </CardContent></Card>
    </div>
  );
}

function AgendaView({ onEdit }: { onEdit: (id: number) => void }) {
  const from = todayStr();
  const to = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const q = useQuery({ queryKey: ['events', 'occ', from, to], queryFn: () => api.get<Occurrence[]>(`/events/occurrences?from=${from}&to=${to}`) });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!q.data?.length) return <p className="text-sm text-muted-foreground">Nothing in the next 90 days.</p>;
  return <Card><CardContent className="pt-4"><ul className="divide-y">{q.data.map((o) => <OccRow key={o.key} o={o} onEdit={onEdit} />)}</ul></CardContent></Card>;
}

export default function EventsPage() {
  const qc = useQueryClient();
  const [view, setView] = useState<'month' | 'agenda'>('month');
  const [form, setForm] = useState<{ date: string; id?: number } | null>(null);
  const editing = useQuery({ queryKey: ['events', 'item', form?.id], enabled: !!form?.id, queryFn: () => api.get<EventItem>(`/events/items/${form!.id}`) });
  const del = useMutation({ mutationFn: (id: number) => api.delete(`/events/items/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['events'] }); setForm(null); } });
  const seed = useMutation({ mutationFn: () => api.post<{ added: number }>('/events/seed-festivals'), onSuccess: () => qc.invalidateQueries({ queryKey: ['events'] }) });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Calendar</h1>
        <div className="flex gap-2">
          <Button size="sm" variant={view === 'month' ? 'default' : 'outline'} onClick={() => setView('month')}>Month</Button>
          <Button size="sm" variant={view === 'agenda' ? 'default' : 'outline'} onClick={() => setView('agenda')}>Agenda</Button>
          <Button size="sm" onClick={() => setForm({ date: todayStr() })}><Plus className="mr-1 h-3 w-3" />New</Button>
        </div>
      </div>
      {form && (form.id ? (editing.data && (
        <div className="space-y-2">
          <EventForm initial={editing.data} date={form.date} onDone={() => setForm(null)} />
          <Button variant="ghost" className="text-destructive" onClick={() => { if (confirm('Delete this event?')) del.mutate(form.id!); }}>Delete event</Button>
        </div>
      )) : <EventForm date={form.date} onDone={() => setForm(null)} />)}
      {view === 'month' ? <MonthView onAdd={(date) => setForm({ date })} onEdit={(id) => setForm({ id, date: todayStr() })} /> : <AgendaView onEdit={(id) => setForm({ id, date: todayStr() })} />}
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <span key={k} className="flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${KIND_DOT[k]}`} />{KIND_LABEL[k]}</span>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => { window.location.href = '/api/v1/events/export.ics'; }}><Download className="mr-1 h-3 w-3" />Export .ics</Button>
        <Button size="sm" variant="outline" disabled={seed.isPending} onClick={() => seed.mutate()}>Add India festivals{seed.data ? ` (${seed.data.added} new)` : ''}</Button>
      </div>
    </div>
  );
}
