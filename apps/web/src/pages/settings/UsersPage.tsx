import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, selectClass } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth, type Role } from '@/lib/auth';
import { KIND_LABEL, MIN_PASSWORD, ROLE_LABEL, when, type Account, type ApiToken, type Device, type Person } from './shared';

const ROLES = Object.keys(ROLE_LABEL) as Role[];
const KEY = ['settings', 'accounts'];

function usePeople() {
  return useQuery({ queryKey: ['settings', 'people'], queryFn: () => api.get<Person[]>('/people?limit=500') });
}

function PersonSelect({ value, onChange, ...aria }: { value: string; onChange: (v: string) => void; id?: string; 'aria-describedby'?: string }) {
  const people = usePeople();
  return (
    <select {...aria} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not linked</option>
      {people.data?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
    </select>
  );
}

function CreateUser({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ email: '', name: '', password: '', role: 'admin' as Role, personId: '' });
  const save = useMutation({
    mutationFn: () => api.post('/users', { email: f.email.trim(), name: f.name.trim(), password: f.password, role: f.role, personId: f.personId ? Number(f.personId) : null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); onDone(); },
  });
  return (
    <Card><CardContent className="pt-4">
      <form className="grid gap-3 sm:grid-cols-2" aria-label="New user" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Email"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" /></Field>
        <Field label="Name"><Input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Initial password" hint={`At least ${MIN_PASSWORD} characters. They can change it under My account.`}>
          <Input type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Role"><select className={selectClass} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        <Field label="Family profile" hint="Link the login to their person profile (kids need no login)." className="sm:col-span-2">
          <PersonSelect value={f.personId} onChange={(personId) => setF({ ...f, personId })} /></Field>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={save.isPending}>Create user</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        {save.error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{(save.error as Error).message}</p>}
      </form>
    </CardContent></Card>
  );
}

function EditUser({ a, self, onDone }: { a: Account; self: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: a.name, role: a.role, personId: a.personId ? String(a.personId) : '' });
  const save = useMutation({
    mutationFn: () => api.patch(`/users/${a.id}`, { name: f.name.trim(), role: f.role, personId: f.personId ? Number(f.personId) : null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); onDone(); },
  });
  return (
    <form className="grid gap-3 border-t pt-3 sm:grid-cols-3" aria-label={`Edit ${a.name}`} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <Field label="Name"><Input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Role" hint={self ? 'You cannot remove your own admin role.' : undefined}>
        <select className={selectClass} value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
      <Field label="Family profile"><PersonSelect value={f.personId} onChange={(personId) => setF({ ...f, personId })} /></Field>
      <div className="flex gap-2 sm:col-span-3"><Button type="submit" size="sm" disabled={save.isPending}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button></div>
      {save.error && <p role="alert" className="text-sm text-destructive sm:col-span-3">{(save.error as Error).message}</p>}
    </form>
  );
}

function ResetPassword({ a, onDone }: { a: Account; onDone: () => void }) {
  const qc = useQueryClient();
  const [pw, setPw] = useState('');
  const save = useMutation({
    mutationFn: () => api.post(`/users/${a.id}/reset-password`, { newPassword: pw }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ['settings', 'user', a.id] }); onDone(); },
  });
  return (
    <form className="flex flex-wrap items-end gap-2 border-t pt-3" aria-label={`Reset password for ${a.name}`} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <Field label="New password" hint={`At least ${MIN_PASSWORD} characters. Signs ${a.name} out everywhere and revokes their API tokens.`} className="min-w-[14rem] flex-1">
        <Input type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <Button type="submit" size="sm" disabled={save.isPending}>Save new password</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      {save.error && <p role="alert" className="w-full text-sm text-destructive">{(save.error as Error).message}</p>}
    </form>
  );
}

function Sessions({ a }: { a: Account }) {
  const qc = useQueryClient();
  const devices = useQuery({ queryKey: ['settings', 'user', a.id, 'devices'], queryFn: () => api.get<Device[]>(`/users/${a.id}/devices`) });
  const tokens = useQuery({ queryKey: ['settings', 'user', a.id, 'tokens'], queryFn: () => api.get<ApiToken[]>(`/users/${a.id}/tokens`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['settings', 'user', a.id] }); qc.invalidateQueries({ queryKey: KEY }); };
  const revokeDevice = useMutation({ mutationFn: (id: string) => api.delete(`/users/${a.id}/devices/${id}`), onSuccess: refresh });
  const revokeToken = useMutation({ mutationFn: (id: number) => api.delete(`/users/${a.id}/tokens/${id}`), onSuccess: refresh });
  return (
    <div className="grid gap-4 border-t pt-3 text-sm md:grid-cols-2">
      <section aria-label={`Devices of ${a.name}`}>
        <h4 className="mb-1 font-medium">Devices</h4>
        <ul className="divide-y">
          {devices.data?.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 py-1.5">
              <div className="min-w-0"><div className="truncate">{d.name}</div><div className="text-xs text-muted-foreground">{KIND_LABEL[d.kind]} · {when(d.lastSeenAt)}</div></div>
              <Button size="sm" variant="outline" aria-label={`Sign out ${d.name}`} onClick={() => revokeDevice.mutate(d.id)}>Sign out</Button>
            </li>
          ))}
          {devices.data?.length === 0 && <li className="py-1.5 text-muted-foreground">Not signed in anywhere.</li>}
        </ul>
      </section>
      <section aria-label={`API tokens of ${a.name}`}>
        <h4 className="mb-1 font-medium">API tokens</h4>
        <ul className="divide-y">
          {tokens.data?.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 py-1.5">
              <div className="min-w-0"><div className="truncate">{t.name} <code className="text-xs text-muted-foreground">{t.prefix}…</code></div><div className="text-xs text-muted-foreground">last used {when(t.lastUsedAt)}</div></div>
              <Button size="sm" variant="outline" aria-label={`Revoke token ${t.name}`} onClick={() => revokeToken.mutate(t.id)}>Revoke</Button>
            </li>
          ))}
          {tokens.data?.length === 0 && <li className="py-1.5 text-muted-foreground">No API tokens.</li>}
        </ul>
      </section>
      {(revokeDevice.error || revokeToken.error) && <p role="alert" className="text-destructive">{((revokeDevice.error ?? revokeToken.error) as Error).message}</p>}
    </div>
  );
}

function UserCard({ a, self }: { a: Account; self: boolean }) {
  const qc = useQueryClient();
  const [panel, setPanel] = useState<'edit' | 'password' | 'sessions' | null>(null);
  const toggle = (p: typeof panel) => setPanel((cur) => (cur === p ? null : p));
  const setActive = useMutation({
    mutationFn: (isActive: boolean) => api.patch(`/users/${a.id}`, { isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  return (
    <Card role="group" aria-label={`${a.name} <${a.email}>`} className={a.isActive ? '' : 'opacity-75'}>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-medium">{a.name}{self && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
              {!a.isActive && <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive">Disabled</span>}</div>
            <div className="truncate text-sm text-muted-foreground">{a.email}</div>
            <div className="text-xs text-muted-foreground">
              <span className="capitalize">{a.role}</span>{a.personName && <> · profile: {a.personName}</>} · {a.activeDevices} device{a.activeDevices === 1 ? '' : 's'}
              {a.activeTokens > 0 && <> · {a.activeTokens} token{a.activeTokens === 1 ? '' : 's'}</>} · last active {when(a.lastSeenAt)}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" aria-expanded={panel === 'edit'} onClick={() => toggle('edit')}>Edit</Button>
          <Button size="sm" variant="outline" aria-expanded={panel === 'password'} onClick={() => toggle('password')}>Reset password</Button>
          <Button size="sm" variant="outline" aria-expanded={panel === 'sessions'} onClick={() => toggle('sessions')}>Devices and tokens</Button>
          {!self && (a.isActive
            ? <Button size="sm" variant="destructive" disabled={setActive.isPending} onClick={() => { if (window.confirm(`Disable ${a.name}? They are signed out everywhere and cannot sign in.`)) setActive.mutate(false); }}>Disable</Button>
            : <Button size="sm" variant="secondary" disabled={setActive.isPending} onClick={() => setActive.mutate(true)}>Enable</Button>)}
        </div>
        {setActive.error && <p role="alert" className="text-sm text-destructive">{(setActive.error as Error).message}</p>}
        {panel === 'edit' && <EditUser a={a} self={self} onDone={() => setPanel(null)} />}
        {panel === 'password' && <ResetPassword a={a} onDone={() => setPanel(null)} />}
        {panel === 'sessions' && <Sessions a={a} />}
      </CardContent>
    </Card>
  );
}

export default function UsersPage() {
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const isAdmin = user?.role === 'admin';
  const list = useQuery({ queryKey: KEY, queryFn: () => api.get<Account[]>('/users/accounts'), enabled: isAdmin });
  if (!isAdmin) return <p className="text-muted-foreground">Only admins can manage users.</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-end justify-between gap-2">
        <div><Link to="/settings" className="text-sm text-muted-foreground hover:underline">Settings</Link><h1 className="text-2xl font-semibold">Users</h1>
          <p className="text-sm text-muted-foreground">Logins for the household. Kids are family profiles without a login.</p></div>
        {!adding && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add user</Button>}
      </div>
      {adding && <CreateUser onDone={() => setAdding(false)} />}
      {list.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {list.error && <p role="alert" className="text-sm text-destructive">{(list.error as Error).message}</p>}
      <div className="space-y-3">{list.data?.map((a) => <UserCard key={a.id} a={a} self={a.id === user.id} />)}</div>
    </div>
  );
}
