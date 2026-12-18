import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Droplet, Phone, Plus, User } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  const set = (k: keyof Form, v: string | boolean) => setEditing((e) => e && { ...e, form: { ...e.form, [k]: v } });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Family</h1>
        <Button onClick={() => setEditing({ id: null, form: blank })}><Plus className="mr-1 h-4 w-4" />Add</Button>
      </div>

      {editing && (
        <Card><CardContent className="space-y-3 pt-4">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <div><Label>Name</Label><Input required value={editing.form.fullName} onChange={(e) => set('fullName', e.target.value)} /></div>
            <div><Label>Role</Label>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3" value={editing.form.role} onChange={(e) => set('role', e.target.value)}>
                {ROLES.map((r) => <option key={r}>{r}</option>)}
              </select></div>
            <div><Label>Birthday</Label><Input type="date" value={editing.form.birthday} onChange={(e) => set('birthday', e.target.value)} /></div>
            <div><Label>Blood group</Label><Input value={editing.form.bloodGroup} onChange={(e) => set('bloodGroup', e.target.value)} placeholder="O+" /></div>
            <div><Label>Phone</Label><Input type="tel" value={editing.form.phone} onChange={(e) => set('phone', e.target.value)} /></div>
            <div><Label>Email</Label><Input type="email" value={editing.form.email} onChange={(e) => set('email', e.target.value)} /></div>
            <div><Label>School / work</Label><Input value={editing.form.school} onChange={(e) => set('school', e.target.value)} /></div>
            <div><Label>Allergies</Label><Input value={editing.form.allergies} onChange={(e) => set('allergies', e.target.value)} /></div>
            <div className="sm:col-span-2"><Label>Emergency contact</Label><Input value={editing.form.emergencyContact} onChange={(e) => set('emergencyContact', e.target.value)} /></div>
            <div><Label>Photo</Label><Input type="file" accept="image/*" capture="user" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></div>
            <label className="flex items-center gap-2 text-sm self-end"><input type="checkbox" checked={editing.form.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} />Private (only me and admins)</label>
            {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={save.isPending}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </CardContent></Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.data?.map((p) => (
          <Card key={p.personId} className="cursor-pointer" onClick={() => setEditing({ id: p.personId, form: { ...blank, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v != null)) } as Form })}>
            <CardContent className="flex gap-3 pt-4">
              {p.photoAttachmentId
                ? <img src={attachmentUrl(p.photoAttachmentId)} alt="" className="h-14 w-14 rounded-full object-cover" />
                : <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted"><User className="h-6 w-6 text-muted-foreground" /></div>}
              <div className="min-w-0 space-y-0.5 text-sm">
                <div className="font-medium truncate">{p.fullName}{p.age != null && <span className="text-muted-foreground"> · {p.age}y</span>}</div>
                <div className="text-muted-foreground capitalize">{p.role}{p.isChild && !p.hasLogin ? ' · no login' : ''}</div>
                {p.bloodGroup && <div className="flex items-center gap-1"><Droplet className="h-3 w-3" />{p.bloodGroup}</div>}
                {p.phone && <div className="flex items-center gap-1"><Phone className="h-3 w-3" />{p.phone}</div>}
              </div>
            </CardContent>
          </Card>
        ))}
        {list.data?.length === 0 && <p className="text-sm text-muted-foreground">No family members yet.</p>}
      </div>
    </div>
  );
}
