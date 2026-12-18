import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { formatDate, formatPaise } from '@/lib/format';
import { Attachments } from './Attachments';

interface Asset {
  id: number; name: string; room: string | null; brand: string | null; model: string | null; serialNumber: string | null;
  purchaseDate: string | null; pricePaise: number | null; shop: string | null; warrantyExpiry: string | null; amcExpiry: string | null;
  status: 'active' | 'sold' | 'disposed'; disposalDate: string | null; disposalAmountPaise: number | null; isPrivate: boolean; notes: string | null;
}
interface Service { id: number; serviceDate: string; vendor: string | null; description: string | null; costPaise: number | null; nextDueDate: string | null }
const nz = (s: string) => (s.trim() === '' ? null : s.trim());
const rupeesToPaise = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100));
const today = () => new Date().toISOString().slice(0, 10);

function daysLeft(d: string | null) {
  if (!d) return null;
  return Math.ceil((Date.parse(d) - Date.parse(today())) / 86_400_000);
}
function Expiry({ label, date }: { label: string; date: string | null }) {
  const n = daysLeft(date);
  if (!date || n === null) return null;
  const tone = n < 0 ? 'text-destructive' : n <= 30 ? 'text-amber-600' : 'text-muted-foreground';
  return <span className={`text-xs ${tone}`}>{label} {formatDate(date)}{n < 0 ? ' (expired)' : ` (${n}d)`}</span>;
}

function AssetForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', room: '', brand: '', model: '', serialNumber: '', purchaseDate: '', price: '', shop: '', warrantyExpiry: '', amcExpiry: '', isPrivate: false });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = useMutation({
    mutationFn: () => api.post('/assets/items', {
      name: f.name, room: nz(f.room), brand: nz(f.brand), model: nz(f.model), serialNumber: nz(f.serialNumber), purchaseDate: nz(f.purchaseDate),
      pricePaise: rupeesToPaise(f.price), shop: nz(f.shop), warrantyExpiry: nz(f.warrantyExpiry), amcExpiry: nz(f.amcExpiry), isPrivate: f.isPrivate,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['assets'] }); onDone(); },
  });
  const field = (k: keyof typeof f, label: string, type = 'text') => (
    <div className="space-y-1"><Label>{label}</Label><Input type={type} value={String(f[k])} onChange={set(k)} /></div>
  );
  return (
    <Card><CardContent className="space-y-3 pt-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (f.name) save.mutate(); }}>
        {field('name', 'Item name *')}{field('room', 'Room')}{field('brand', 'Brand')}{field('model', 'Model')}
        {field('serialNumber', 'Serial number')}{field('shop', 'Shop')}{field('purchaseDate', 'Purchase date', 'date')}{field('price', 'Price (₹)', 'number')}
        {field('warrantyExpiry', 'Warranty expires', 'date')}{field('amcExpiry', 'AMC expires', 'date')}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isPrivate} onChange={set('isPrivate')} /> Private (only me)</label>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={save.isPending}>Save</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        {save.error && <p className="text-sm text-destructive sm:col-span-2">{(save.error as Error).message}</p>}
      </form>
    </CardContent></Card>
  );
}

function ServiceSection({ asset }: { asset: Asset }) {
  const qc = useQueryClient();
  const key = ['assets', 'services', asset.id];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Service[]>(`/assets/items/${asset.id}/services`) });
  const [f, setF] = useState({ serviceDate: today(), vendor: '', description: '', cost: '' });
  const add = useMutation({
    mutationFn: () => api.post(`/assets/items/${asset.id}/services`, { serviceDate: f.serviceDate, vendor: nz(f.vendor), description: nz(f.description), costPaise: rupeesToPaise(f.cost) }),
    onSuccess: () => { setF({ ...f, vendor: '', description: '', cost: '' }); qc.invalidateQueries({ queryKey: key }); },
  });
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">Service history</h4>
      <ul className="space-y-1 text-sm">
        {list.data?.map((s) => <li key={s.id}>{formatDate(s.serviceDate)} · {s.vendor ?? '—'} {s.costPaise != null && `· ${formatPaise(s.costPaise)}`}{s.description && <span className="text-muted-foreground"> · {s.description}</span>}</li>)}
        {list.data?.length === 0 && <li className="text-muted-foreground">No service entries.</li>}
      </ul>
      <form className="grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Input type="date" value={f.serviceDate} onChange={(e) => setF({ ...f, serviceDate: e.target.value })} />
        <Input placeholder="Vendor" value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} />
        <Input placeholder="What was done" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <Input type="number" placeholder="Cost (₹)" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
        <Button type="submit" size="sm" disabled={add.isPending}>Add service</Button>
      </form>
    </div>
  );
}

function AssetCard({ a }: { a: Asset }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const inval = () => qc.invalidateQueries({ queryKey: ['assets'] });
  const dispose = useMutation({
    mutationFn: (status: 'sold' | 'disposed') => {
      const amt = status === 'sold' ? window.prompt('Sale amount (₹)?', '') : null;
      return api.post(`/assets/items/${a.id}/dispose`, { status, disposalDate: today(), amountPaise: amt ? rupeesToPaise(amt) : null });
    },
    onSuccess: inval,
  });
  const del = useMutation({ mutationFn: () => api.delete(`/assets/items/${a.id}`), onSuccess: inval });
  return (
    <Card><CardContent className="space-y-2 pt-4">
      <button className="w-full text-left" onClick={() => setOpen(!open)}>
        <div className="flex items-start justify-between gap-2">
          <div><div className="font-medium">{a.name}{a.isPrivate && <span className="ml-2 text-xs text-muted-foreground">private</span>}{a.status !== 'active' && <span className="ml-2 text-xs uppercase text-muted-foreground">{a.status}</span>}</div>
            <div className="text-xs text-muted-foreground">{[a.room, a.brand, a.model].filter(Boolean).join(' · ')}</div></div>
          {a.pricePaise != null && <div className="shrink-0 text-sm">{formatPaise(a.pricePaise)}</div>}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3"><Expiry label="Warranty" date={a.status === 'active' ? a.warrantyExpiry : null} /><Expiry label="AMC" date={a.status === 'active' ? a.amcExpiry : null} /></div>
      </button>
      {open && (
        <div className="space-y-3 border-t pt-3 text-sm">
          <dl className="grid grid-cols-2 gap-1">
            <dt className="text-muted-foreground">Serial</dt><dd>{a.serialNumber ?? '—'}</dd>
            <dt className="text-muted-foreground">Shop</dt><dd>{a.shop ?? '—'}</dd>
            <dt className="text-muted-foreground">Purchased</dt><dd>{a.purchaseDate ? formatDate(a.purchaseDate) : '—'}</dd>
            {a.status !== 'active' && <><dt className="text-muted-foreground">{a.status === 'sold' ? 'Sold' : 'Disposed'}</dt><dd>{a.disposalDate && formatDate(a.disposalDate)} {a.disposalAmountPaise != null && formatPaise(a.disposalAmountPaise)}</dd></>}
          </dl>
          <div><h4 className="font-medium">Invoice / documents</h4><Attachments entityType="asset" entityId={a.id} label="Upload invoice" /></div>
          <ServiceSection asset={a} />
          <div className="flex flex-wrap gap-2">
            {a.status === 'active' && <><Button size="sm" variant="outline" onClick={() => dispose.mutate('sold')}>Mark sold</Button><Button size="sm" variant="outline" onClick={() => dispose.mutate('disposed')}>Mark disposed</Button></>}
            <Button size="sm" variant="destructive" onClick={() => { if (window.confirm(`Delete ${a.name}?`)) del.mutate(); }}>Delete</Button>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}

export default function AssetsPage() {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const items = useQuery({ queryKey: ['assets', 'items', q], queryFn: () => api.get<Asset[]>(`/assets/items${q ? `?q=${encodeURIComponent(q)}` : ''}`) });
  const total = items.data?.filter((a) => a.status === 'active').reduce((s, a) => s + (a.pricePaise ?? 0), 0) ?? 0;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-2xl font-semibold">Assets</h1><p className="text-sm text-muted-foreground">{items.data?.length ?? 0} items · {formatPaise(total)} purchase value</p></div>
        <Button onClick={() => setAdding(true)}>Add</Button>
      </div>
      {adding && <AssetForm onDone={() => setAdding(false)} />}
      <Input placeholder="Search name, brand, serial..." value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="space-y-3">
        {items.data?.map((a) => <AssetCard key={a.id} a={a} />)}
        {items.data?.length === 0 && <p className="text-sm text-muted-foreground">No assets yet.</p>}
      </div>
    </div>
  );
}
