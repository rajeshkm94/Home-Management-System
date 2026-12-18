import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Doc {
  id: number; title: string; categoryId?: number | null; ownerPersonId?: number | null; isPrivate: boolean; docNumber?: string | null;
  issuedOn?: string | null; expiresOn?: string | null; reminderDays: number; notes?: string | null; hasText: boolean;
  attachments: { id: number; filename: string; downloadUrl: string }[]; tags: { id: number; name: string }[];
}
interface Cat { id: number; name: string }
interface Person { personId: number; fullName: string }

const blank = { title: '', categoryId: '', ownerPersonId: '', docNumber: '', issuedOn: '', expiresOn: '', reminderDays: '30', notes: '', isPrivate: false };
type Form = typeof blank;
const daysLeft = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);

export default function DocumentsPage() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [expiring, setExpiring] = useState(false);
  const [editing, setEditing] = useState<{ id: number | null; form: Form } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');

  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (catFilter) params.set('categoryId', catFilter);
  if (expiring) params.set('expiringInDays', '90');
  const docs = useQuery({ queryKey: ['documents', 'list', params.toString()], queryFn: () => api.get<Doc[]>(`/documents?${params}`) });
  const cats = useQuery({ queryKey: ['documents', 'cats'], queryFn: () => api.get<Cat[]>('/categories?kind=document') });
  const people = useQuery({ queryKey: ['people', 'profiles'], queryFn: () => api.get<Person[]>('/people/profiles').catch(() => [] as Person[]) });

  const save = useMutation({
    mutationFn: async () => {
      const e = editing!;
      const f = e.form;
      const body = {
        title: f.title, isPrivate: f.isPrivate, reminderDays: Number(f.reminderDays) || 30,
        categoryId: f.categoryId ? Number(f.categoryId) : null, ownerPersonId: f.ownerPersonId ? Number(f.ownerPersonId) : null,
        docNumber: f.docNumber || null, issuedOn: f.issuedOn || null, expiresOn: f.expiresOn || null, notes: f.notes || null,
      };
      const doc = e.id ? await api.patch<Doc>(`/documents/${e.id}`, body) : await api.post<Doc>('/documents', body);
      for (const file of files) await api.upload(file, 'document', doc.id, f.isPrivate ? 'private' : 'shared');
    },
    onSuccess: () => { setEditing(null); setFiles([]); setErr(''); qc.invalidateQueries({ queryKey: ['documents'] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/documents/${id}`),
    onSuccess: () => { setEditing(null); qc.invalidateQueries({ queryKey: ['documents'] }); },
  });
  const set = (k: keyof Form, v: string | boolean) => setEditing((e) => e && { ...e, form: { ...e.form, [k]: v } });
  const edit = (d: Doc) => setEditing({ id: d.id, form: {
    title: d.title, categoryId: d.categoryId ? String(d.categoryId) : '', ownerPersonId: d.ownerPersonId ? String(d.ownerPersonId) : '',
    docNumber: d.docNumber ?? '', issuedOn: d.issuedOn ?? '', expiresOn: d.expiresOn ?? '', reminderDays: String(d.reminderDays), notes: d.notes ?? '', isPrivate: d.isPrivate } });
  const current = editing?.id ? docs.data?.find((d) => d.id === editing.id) : undefined;
  const sel = 'h-10 w-full rounded-md border border-input bg-background px-3';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Documents</h1>
        <Button onClick={() => { setEditing({ id: null, form: blank }); setFiles([]); }}><Plus className="mr-1 h-4 w-4" />Add</Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[12rem]">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search documents" className="pl-9" placeholder="Search title, number, notes, scanned text" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select aria-label="Filter by category" className={`${sel} w-auto`} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
          <option value="">All categories</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={expiring} onChange={(e) => setExpiring(e.target.checked)} />Expiring in 90 days</label>
      </div>

      {editing && (
        <Card><CardContent className="pt-4">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Field label="Title" className="sm:col-span-2"><Input required value={editing.form.title} onChange={(e) => set('title', e.target.value)} /></Field>
            <Field label="Category">
              <select className={sel} value={editing.form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                <option value="">-</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></Field>
            <Field label="Belongs to">
              <select className={sel} value={editing.form.ownerPersonId} onChange={(e) => set('ownerPersonId', e.target.value)}>
                <option value="">Family (shared)</option>{people.data?.map((p) => <option key={p.personId} value={p.personId}>{p.fullName}</option>)}
              </select></Field>
            <Field label="Document number"><Input value={editing.form.docNumber} onChange={(e) => set('docNumber', e.target.value)} /></Field>
            <Field label="Issued on"><Input type="date" value={editing.form.issuedOn} onChange={(e) => set('issuedOn', e.target.value)} /></Field>
            <Field label="Expires on"><Input type="date" value={editing.form.expiresOn} onChange={(e) => set('expiresOn', e.target.value)} /></Field>
            <Field label="Remind me (days before)"><Input type="number" min={0} value={editing.form.reminderDays} onChange={(e) => set('reminderDays', e.target.value)} /></Field>
            <Field label="Notes" className="sm:col-span-2"><Input value={editing.form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
            <div className="sm:col-span-2"><Label>Files (PDF or photos)</Label>
              <Input aria-label="Files (PDF or photos)" type="file" multiple accept="application/pdf,image/*" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
              {current?.attachments.map((a) => (
                <a key={a.id} href={a.downloadUrl} target="_blank" rel="noreferrer" className="mt-1 flex items-center gap-1 text-sm text-primary underline"><Download className="h-3 w-3" />{a.filename}</a>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={editing.form.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} />Private (only me / the owner)</label>
            {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={save.isPending}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              {editing.id && <Button type="button" variant="outline" className="ml-auto" onClick={() => { if (confirm('Delete this document and its files?')) del.mutate(editing.id!); }}><Trash2 className="h-4 w-4" /></Button>}
            </div>
          </form>
        </CardContent></Card>
      )}

      <ul className="divide-y rounded-md border">
        {docs.data?.map((d) => {
          const left = d.expiresOn ? daysLeft(d.expiresOn) : null;
          return (
            <li key={d.id} className="flex cursor-pointer items-center gap-3 px-3 py-3" onClick={() => edit(d)}>
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{d.title}{d.isPrivate && <span className="ml-2 text-xs text-muted-foreground">private</span>}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[cats.data?.find((c) => c.id === d.categoryId)?.name, d.docNumber, `${d.attachments.length} file(s)`].filter(Boolean).join(' · ')}
                </div>
              </div>
              {d.expiresOn && left != null && (
                <span className={`shrink-0 text-xs ${left < 0 ? 'text-destructive font-semibold' : left <= d.reminderDays ? 'text-amber-600' : 'text-muted-foreground'}`}>
                  {left < 0 ? 'Expired' : `${left}d`} · {formatDate(d.expiresOn)}
                </span>
              )}
            </li>
          );
        })}
        {docs.data?.length === 0 && <li className="px-3 py-3 text-muted-foreground">No documents found.</li>}
      </ul>
    </div>
  );
}
