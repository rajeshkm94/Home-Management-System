import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth, type User } from '@/lib/auth';
import { KIND_LABEL, MIN_PASSWORD, when, type ApiToken, type Device } from './shared';

function Status({ ok, err }: { ok?: string; err?: Error | null }) {
  if (err) return <p role="alert" className="text-sm text-destructive">{err.message}</p>;
  if (ok) return <p role="status" className="text-sm text-emerald-700">{ok}</p>;
  return null;
}

function ProfileCard() {
  const { user, setUser } = useAuth();
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.notificationPrefs.email ?? '', ntfyTopic: user?.notificationPrefs.ntfyTopic ?? '' });
  const save = useMutation({
    mutationFn: () => api.patch<User>('/auth/me', { name: f.name.trim(), notificationPrefs: { email: f.email.trim(), ntfyTopic: f.ntfyTopic.trim() } }),
    onSuccess: setUser,
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Profile and notifications</CardTitle>
        <CardDescription>Reminders reach you in the app, and also by email and ntfy push when set here.</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Display name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={120} autoComplete="name" /></Field>
          <Field label="Notification email" hint={`Blank = no email. Sign-in email: ${user?.email}`}>
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></Field>
          <Field label="ntfy topic" hint="Subscribe to this topic in the ntfy app. Letters, digits, - and _.">
            <Input value={f.ntfyTopic} onChange={(e) => setF({ ...f, ntfyTopic: e.target.value })} pattern="[A-Za-z0-9_\-]*" maxLength={64} placeholder="homehub-yourname" /></Field>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>Save profile</Button>
            <Status ok={save.isSuccess ? 'Saved.' : undefined} err={save.error} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function PasswordCard() {
  const qc = useQueryClient();
  const blank = { currentPassword: '', newPassword: '', confirm: '' };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<Error | null>(null);
  const save = useMutation({
    mutationFn: () => api.post('/auth/change-password', { currentPassword: f.currentPassword, newPassword: f.newPassword }),
    onSuccess: () => { setF(blank); setErr(null); qc.invalidateQueries({ queryKey: ['me', 'devices'] }); },
    onError: (e: Error) => setErr(e),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (f.newPassword !== f.confirm) { setErr(new Error('The new passwords do not match.')); return; }
    setErr(null);
    save.mutate();
  };
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Change password</CardTitle>
        <CardDescription>Changing it signs out all your other devices.</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-3" onSubmit={submit}>
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} required /></Field>
          <Field label="New password" hint={`At least ${MIN_PASSWORD} characters`}><Input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} required /></Field>
          <Field label="Confirm password"><Input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></Field>
          <div className="flex items-center gap-3 sm:col-span-3">
            <Button type="submit" disabled={save.isPending}>Change password</Button>
            <Status ok={save.isSuccess ? 'Password changed. Other devices were signed out.' : undefined} err={err} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function DevicesCard() {
  const qc = useQueryClient();
  const { logout } = useAuth();
  const list = useQuery({ queryKey: ['me', 'devices'], queryFn: () => api.get<Device[]>('/auth/devices') });
  const revoke = useMutation({
    mutationFn: (d: Device) => api.delete(`/auth/devices/${d.id}`),
    onSuccess: (_r, d) => { if (d.current) logout(); else qc.invalidateQueries({ queryKey: ['me', 'devices'] }); },
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">My devices</CardTitle>
        <CardDescription>Browsers and phones signed in to your account. Sign out any you do not recognise.</CardDescription></CardHeader>
      <CardContent>
        {list.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        <ul className="divide-y" aria-label="My devices">
          {list.data?.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium">{d.name}{d.current && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">This device</span>}</div>
                <div className="text-xs text-muted-foreground">{KIND_LABEL[d.kind]} · last active {when(d.lastSeenAt)}{d.ip ? ` · ${d.ip}` : ''}</div>
              </div>
              <Button size="sm" variant="outline" aria-label={`Sign out ${d.name}${d.current ? ' (this device)' : ''}`} disabled={revoke.isPending}
                onClick={() => { if (!d.current || window.confirm('Sign out this device? You will need to sign in again.')) revoke.mutate(d); }}>
                Sign out
              </Button>
            </li>
          ))}
        </ul>
        <Status err={revoke.error} />
      </CardContent>
    </Card>
  );
}

function TokensCard() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['me', 'tokens'], queryFn: () => api.get<ApiToken[]>('/auth/tokens') });
  const create = useMutation({
    mutationFn: () => api.post<ApiToken & { token: string }>('/auth/tokens', { name: name.trim() }),
    onSuccess: (t) => { setCreated(t.token); setName(''); qc.invalidateQueries({ queryKey: ['me', 'tokens'] }); },
  });
  const revoke = useMutation({ mutationFn: (id: number) => api.delete(`/auth/tokens/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'tokens'] }) });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">API tokens</CardTitle>
        <CardDescription>For scripts and integrations (Authorization: Bearer hht_…). A token is shown only once.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y" aria-label="My API tokens">
          {list.data?.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div><div className="font-medium">{t.name} <code className="text-xs text-muted-foreground">{t.prefix}…</code></div>
                <div className="text-xs text-muted-foreground">created {when(t.createdAt)} · last used {when(t.lastUsedAt)}</div></div>
              <Button size="sm" variant="outline" aria-label={`Revoke token ${t.name}`} onClick={() => { if (window.confirm(`Revoke ${t.name}?`)) revoke.mutate(t.id); }}>Revoke</Button>
            </li>
          ))}
          {list.data?.length === 0 && <li className="py-2 text-sm text-muted-foreground">No API tokens.</li>}
        </ul>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
          <Field label="New token name" className="min-w-[12rem] flex-1"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Home Assistant" /></Field>
          <Button type="submit" variant="secondary" disabled={create.isPending}>Create token</Button>
        </form>
        {created && (
          <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
            <p>Copy this token now. It will not be shown again.</p>
            <code className="block break-all font-mono">{created}</code>
            <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>Done</Button>
          </div>
        )}
        <Status err={create.error ?? revoke.error} />
      </CardContent>
    </Card>
  );
}

export default function AccountPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div><Link to="/settings" className="text-sm text-muted-foreground hover:underline">Settings</Link><h1 className="text-2xl font-semibold">My account</h1></div>
      <ProfileCard />
      <PasswordCard />
      <DevicesCard />
      <TokensCard />
    </div>
  );
}
