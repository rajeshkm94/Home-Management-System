import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Droplet, Phone, Plus, User } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, attachmentUrl } from '@/lib/api';

interface Profile {
  personId: number; fullName: string; nickname?: string | null; role: string; isChild: boolean; age: number | null; hasLogin: boolean;
  birthday?: string | null; bloodGroup?: string | null; phone?: string | null; email?: string | null; school?: string | null;
  allergies?: string | null; emergencyContact?: string | null; photoAttachmentId?: number | null; isPrivate: boolean;
  contacts: { label: string; value: string }[];
}
const ROLES = ['parent', 'child', 'grandparent', 'relative', 'other'];
const blank = { fullName: '', role: 'parent', birthday: '', bloodGroup: '', phone: '', email: '', school: '', allergies: '', emergencyContact: '', isPrivate: false };
type Form = typeof blank;
const clean = (f: Form) => ({ ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : v])), fullName: f.fullName, isChild: f.role === 'child' });

export default function PeoplePage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ id: number | null; form: Form } | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const list = useQuery({ queryKey: ['people', 'profiles'], queryFn: () => api.get<Profile[]>('/people/profiles') });

  const save = useMutation({
    mutationFn: async () => {
      const e = editing!;
      const saved = e.id ? await api.patch<Profile>(`/people/profiles/${e.id}`, clean(e.form)) : await api.post<Profile>('/people/profiles', clean(e.form));
      if (photo) {
        const att = await api.upload(photo, 'person', saved.personId);
        await api.patch(`/people/profiles/${saved.personId}`, { photoAttachmentId: att.id });
      }
    },
    onSuccess: () => { setEditing(null); setPhoto(null); setErr(''); qc.invalidateQueries({ queryKey: ['people'] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/people/profiles/${id}`),
    onSuccess: () => { setEditing(null); setErr(''); qc.invalidateQueries({ queryKey: ['people'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const current = editing?.id ? list.data?.find((p) => p.personId === editing.id) : undefined;
  const set = (k: keyof Form, v: string | boolean) => setEditing((e) => e && { ...e, form: { ...e.form, [k]: v } });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Family</h1>
        <Button onClick={() => setEditing({ id: null, form: blank })}><Plus className="mr-1 h-4 w-4" />Add</Button>
      </div>

      {editing && (
        <Card><CardContent className="space-y-3 pt-4">
          <form className="grid gap-3 sm:grid-cols-2" aria-label={editing.id ? 'Edit family member' : 'New family member'} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Field label="Name"><Input required value={editing.form.fullName} onChange={(e) => set('fullName', e.target.value)} /></Field>
            <Field label="Role">
              <select className="h-10 w-full rounded-md border border-input bg-background px-3" value={editing.form.role} onChange={(e) => set('role', e.target.value)}>
                {ROLES.map((r) => <option key={r}>{r}</option>)}
              </select></Field>
            <Field label="Birthday"><Input type="date" value={editing.form.birthday} onChange={(e) => set('birthday', e.target.value)} /></Field>
            <Field label="Blood group"><Input value={editing.form.bloodGroup} onChange={(e) => set('bloodGroup', e.target.value)} placeholder="O+" /></Field>
            <Field label="Phone"><Input type="tel" value={editing.form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label="Email"><Input type="email" value={editing.form.email} onChange={(e) => set('email', e.target.value)} /></Field>
            <Field label="School / work"><Input value={editing.form.school} onChange={(e) => set('school', e.target.value)} /></Field>
            <Field label="Allergies"><Input value={editing.form.allergies} onChange={(e) => set('allergies', e.target.value)} /></Field>
            <Field label="Emergency contact" className="sm:col-span-2"><Input value={editing.form.emergencyContact} onChange={(e) => set('emergencyContact', e.target.value)} /></Field>
            <Field label="Photo"><Input type="file" accept="image/*" capture="user" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></Field>
            <label className="flex items-center gap-2 text-sm self-end"><input type="checkbox" checked={editing.form.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} />Private (only me and admins)</label>
            {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={save.isPending}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              {current && (
                <Button type="button" variant="destructive" className="ml-auto" disabled={del.isPending || current.hasLogin}
                  title={current.hasLogin ? 'This person has a login: unlink it under Settings > Users first' : undefined}
                  onClick={() => { if (window.confirm(`Delete ${current.fullName}? Their documents, assets and expenses stay, marked as household.`)) del.mutate(current.personId); }}>
                  Delete
                </Button>
              )}
            </div>
            {current?.hasLogin && <p className="text-xs text-muted-foreground sm:col-span-2">{current.fullName} has a login, so the profile cannot be deleted. Unlink it under Settings &gt; Users first.</p>}
          </form>
        </CardContent></Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.data?.map((p) => (
          <Card key={p.personId}>
            <button type="button" aria-label={`Edit ${p.fullName}`} className="flex w-full gap-3 p-4 text-left md:p-6"
              onClick={() => setEditing({ id: p.personId, form: { ...blank, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v != null)) } as Form })}>
              {p.photoAttachmentId
                ? <img src={attachmentUrl(p.photoAttachmentId)} alt="" className="h-14 w-14 rounded-full object-cover" />
                : <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted"><User className="h-6 w-6 text-muted-foreground" /></div>}
              <div className="min-w-0 space-y-0.5 text-sm">
                <div className="font-medium truncate">{p.fullName}{p.age != null && <span className="text-muted-foreground"> · {p.age}y</span>}</div>
                <div className="text-muted-foreground capitalize">{p.role}{p.isChild && !p.hasLogin ? ' · no login' : ''}</div>
                {p.bloodGroup && <div className="flex items-center gap-1"><Droplet className="h-3 w-3" />{p.bloodGroup}</div>}
                {p.phone && <div className="flex items-center gap-1"><Phone className="h-3 w-3" />{p.phone}</div>}
              </div>
            </button>
          </Card>
        ))}
        {list.data?.length === 0 && <p className="text-sm text-muted-foreground">No family members yet.</p>}
      </div>
    </div>
  );
}
