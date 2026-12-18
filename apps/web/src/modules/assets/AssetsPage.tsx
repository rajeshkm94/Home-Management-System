import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, selectClass } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatDate, formatPaise, todayLocal } from '@/lib/format';
import { Attachments } from './Attachments';

interface Asset {
  id: number; name: string; categoryId: number | null; room: string | null; brand: string | null; model: string | null; serialNumber: string | null;
  purchaseDate: string | null; pricePaise: number | null; shop: string | null; warrantyExpiry: string | null; amcExpiry: string | null;
  ownerPersonId: number | null; status: 'active' | 'sold' | 'disposed'; disposalDate: string | null; disposalAmountPaise: number | null;
  isPrivate: boolean; notes: string | null;
}
interface Service { id: number; serviceDate: string; vendor: string | null; description: string | null; costPaise: number | null; nextDueDate: string | null }
interface Category { id: number; name: string }
interface Person { id: number; fullName: string }

const nz = (s: string) => (s.trim() === '' ? null : s.trim());
const rupeesToPaise = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100));
const paiseToRupees = (p: number | null) => (p == null ? '' : String(p / 100));
const today = todayLocal;
const ROOMS = ['Living room', 'Kitchen', 'Master bedroom', 'Kids room', 'Guest room', 'Study', 'Balcony', 'Garage', 'Utility'];
const NEW_CATEGORY = '__new__';

function useLookups() {
  const categories = useQuery({ queryKey: ['assets', 'categories'], queryFn: () => api.get<Category[]>('/categories?kind=asset') });
  const people = useQuery({ queryKey: ['assets', 'people'], queryFn: () => api.get<Person[]>('/people?limit=500') });
  return { categories: categories.data ?? [], people: people.data ?? [] };
}

function daysLeft(d: string | null) {
  if (!d) return null;
  return Math.ceil((Date.parse(d) - Date.parse(today())) / 86_400_000);
}
function Expiry({ label, date }: { label: string; date: string | null }) {
  const n = daysLeft(date);
  if (!date || n === null) return null;
  const tone = n < 0 ? 'text-destructive' : n <= 30 ? 'text-amber-700' : 'text-muted-foreground';
  return <span className={`text-xs ${tone}`}>{label} {formatDate(date)}{n < 0 ? ' (expired)' : ` (${n}d)`}</span>;
}

const toForm = (a?: Asset) => ({
  name: a?.name ?? '', categoryId: a?.categoryId ? String(a.categoryId) : '', newCategory: '', room: a?.room ?? '', ownerPersonId: a?.ownerPersonId ? String(a.ownerPersonId) : '',
  brand: a?.brand ?? '', model: a?.model ?? '', serialNumber: a?.serialNumber ?? '', purchaseDate: a?.purchaseDate ?? '', price: paiseToRupees(a?.pricePaise ?? null),
  shop: a?.shop ?? '', warrantyExpiry: a?.warrantyExpiry ?? '', amcExpiry: a?.amcExpiry ?? '', notes: a?.notes ?? '', isPrivate: a?.isPrivate ?? false,
});
type Form = ReturnType<typeof toForm>;

/** Create (no `asset`) or edit an asset. */
function AssetForm({ asset, rooms, onDone }: { asset?: Asset; rooms: string[]; onDone: () => void }) {
  const qc = useQueryClient();
  const { categories, people } = useLookups();
  const [f, setF] = useState<Form>(() => toForm(asset));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const text = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value as never);
  const save = useMutation({
    mutationFn: async () => {
      let categoryId = f.categoryId && f.categoryId !== NEW_CATEGORY ? Number(f.categoryId) : null;
      if (f.categoryId === NEW_CATEGORY && f.newCategory.trim()) {
        categoryId = (await api.post<Category>('/categories', { kind: 'asset', name: f.newCategory.trim() })).id;
      }
      const body = {
        name: f.name.trim(), categoryId, room: nz(f.room), ownerPersonId: f.ownerPersonId ? Number(f.ownerPersonId) : null,
        brand: nz(f.brand), model: nz(f.model), serialNumber: nz(f.serialNumber), purchaseDate: nz(f.purchaseDate), pricePaise: rupeesToPaise(f.price),
        shop: nz(f.shop), warrantyExpiry: nz(f.warrantyExpiry), amcExpiry: nz(f.amcExpiry), notes: nz(f.notes), isPrivate: f.isPrivate,
      };
      return asset ? api.patch(`/assets/items/${asset.id}`, body) : api.post('/assets/items', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['assets'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); onDone(); },
  });
  const roomOptions = [...new Set([...rooms, ...ROOMS])].sort();
  const listId = `asset-rooms-${asset?.id ?? 'new'}`;
  return (
    <form className="grid gap-3 sm:grid-cols-2" aria-label={asset ? `Edit ${asset.name}` : 'New asset'} onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) save.mutate(); }}>
      <Field label="Item name"><Input required maxLength={160} value={f.name} onChange={text('name')} /></Field>
      <Field label="Category">
        <select className={selectClass} value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
          <option value="">None</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value={NEW_CATEGORY}>+ New category…</option>
        </select>
      </Field>
      {f.categoryId === NEW_CATEGORY && <Field label="New category name"><Input required maxLength={80} value={f.newCategory} onChange={text('newCategory')} placeholder="Appliances" /></Field>}
      <Field label="Room" hint="Pick one or type a new room.">
        <Input list={listId} maxLength={80} value={f.room} onChange={text('room')} />
        <datalist id={listId}>{roomOptions.map((r) => <option key={r} value={r} />)}</datalist>
      </Field>
      <Field label="Owner">
        <select className={selectClass} value={f.ownerPersonId} onChange={(e) => set('ownerPersonId', e.target.value)}>
          <option value="">Household (shared)</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
        </select>
      </Field>
      <Field label="Brand"><Input maxLength={80} value={f.brand} onChange={text('brand')} /></Field>
      <Field label="Model"><Input maxLength={120} value={f.model} onChange={text('model')} /></Field>
      <Field label="Serial number"><Input maxLength={120} value={f.serialNumber} onChange={text('serialNumber')} /></Field>
      <Field label="Shop"><Input maxLength={160} value={f.shop} onChange={text('shop')} /></Field>
      <Field label="Purchase date"><Input type="date" value={f.purchaseDate} onChange={text('purchaseDate')} /></Field>
      <Field label="Price (₹)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={f.price} onChange={text('price')} /></Field>
      <Field label="Warranty expires"><Input type="date" value={f.warrantyExpiry} onChange={text('warrantyExpiry')} /></Field>
      <Field label="AMC expires"><Input type="date" value={f.amcExpiry} onChange={text('amcExpiry')} /></Field>
      <Field label="Notes" className="sm:col-span-2"><Input maxLength={5000} value={f.notes} onChange={text('notes')} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} /> Private (hidden from other members)</label>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={save.isPending}>{asset ? 'Save changes' : 'Save'}</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
      {save.error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{(save.error as Error).message}</p>}
    </form>
  );
}

function ServiceSection({ asset }: { asset: Asset }) {
  const qc = useQueryClient();
  const key = ['assets', 'services', asset.id];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Service[]>(`/assets/items/${asset.id}/services`) });
  const [f, setF] = useState({ serviceDate: today(), vendor: '', description: '', cost: '', nextDueDate: '' });
  const add = useMutation({
    mutationFn: () => api.post(`/assets/items/${asset.id}/services`, { serviceDate: f.serviceDate, vendor: nz(f.vendor), description: nz(f.description), costPaise: rupeesToPaise(f.cost), nextDueDate: nz(f.nextDueDate) }),
    onSuccess: () => { setF({ ...f, vendor: '', description: '', cost: '', nextDueDate: '' }); qc.invalidateQueries({ queryKey: key }); },
  });
  const del = useMutation({ mutationFn: (id: number) => api.delete(`/assets/services/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">Service history</h4>
      <ul className="space-y-1 text-sm">
        {list.data?.map((s) => (
          <li key={s.id} className="flex items-start justify-between gap-2">
            <span>{formatDate(s.serviceDate)} · {s.vendor ?? '—'} {s.costPaise != null && `· ${formatPaise(s.costPaise)}`}{s.description && <span className="text-muted-foreground"> · {s.description}</span>}
              {s.nextDueDate && <span className="text-muted-foreground"> · next {formatDate(s.nextDueDate)}</span>}</span>
            <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={`Delete service entry of ${formatDate(s.serviceDate)}`} onClick={() => { if (window.confirm('Delete this service entry?')) del.mutate(s.id); }}>Delete</Button>
          </li>
        ))}
        {list.data?.length === 0 && <li className="text-muted-foreground">No service entries.</li>}
      </ul>
      <form className="grid grid-cols-2 gap-2" aria-label={`Add service for ${asset.name}`} onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Field label="Service date"><Input type="date" required value={f.serviceDate} onChange={(e) => setF({ ...f, serviceDate: e.target.value })} /></Field>
        <Field label="Vendor"><Input value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
        <Field label="What was done"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Cost (₹)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
        <Field label="Next service due"><Input type="date" value={f.nextDueDate} onChange={(e) => setF({ ...f, nextDueDate: e.target.value })} /></Field>
        <div className="flex items-end"><Button type="submit" size="sm" disabled={add.isPending}>Add service</Button></div>
      </form>
    </div>
  );
}

function AssetCard({ a, rooms, categoryName, ownerName }: { a: Asset; rooms: string[]; categoryName?: string; ownerName?: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const inval = () => { qc.invalidateQueries({ queryKey: ['assets'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const dispose = useMutation({
    mutationFn: (status: 'sold' | 'disposed') => {
      const amt = status === 'sold' ? window.prompt('Sale amount (₹)?', '') : null;
      return api.post(`/assets/items/${a.id}/dispose`, { status, disposalDate: today(), amountPaise: amt ? rupeesToPaise(amt) : null });
    },
    onSuccess: inval,
  });
  const del = useMutation({ mutationFn: () => api.delete(`/assets/items/${a.id}`), onSuccess: inval });
  if (editing) return <Card><CardContent className="pt-4"><AssetForm asset={a} rooms={rooms} onDone={() => setEditing(false)} /></CardContent></Card>;
  return (
    <Card><CardContent className="space-y-2 pt-4">
      <button className="w-full text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="flex items-start justify-between gap-2">
          <div><div className="font-medium">{a.name}{a.isPrivate && <span className="ml-2 text-xs text-muted-foreground">private</span>}{a.status !== 'active' && <span className="ml-2 text-xs uppercase text-muted-foreground">{a.status}</span>}</div>
            <div className="text-xs text-muted-foreground">{[categoryName, a.room, a.brand, a.model].filter(Boolean).join(' · ')}</div></div>
          {a.pricePaise != null && <div className="shrink-0 text-sm">{formatPaise(a.pricePaise)}</div>}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3"><Expiry label="Warranty" date={a.status === 'active' ? a.warrantyExpiry : null} /><Expiry label="AMC" date={a.status === 'active' ? a.amcExpiry : null} /></div>
      </button>
      {open && (
        <div className="space-y-3 border-t pt-3 text-sm">
          <dl className="grid grid-cols-2 gap-1">
            <dt className="text-muted-foreground">Owner</dt><dd>{ownerName ?? 'Household'}</dd>
            <dt className="text-muted-foreground">Serial</dt><dd>{a.serialNumber ?? '—'}</dd>
            <dt className="text-muted-foreground">Shop</dt><dd>{a.shop ?? '—'}</dd>
            <dt className="text-muted-foreground">Purchased</dt><dd>{a.purchaseDate ? formatDate(a.purchaseDate) : '—'}</dd>
            {a.notes && <><dt className="text-muted-foreground">Notes</dt><dd>{a.notes}</dd></>}
            {a.status !== 'active' && <><dt className="text-muted-foreground">{a.status === 'sold' ? 'Sold' : 'Disposed'}</dt><dd>{a.disposalDate && formatDate(a.disposalDate)} {a.disposalAmountPaise != null && formatPaise(a.disposalAmountPaise)}</dd></>}
          </dl>
          <div><h4 className="font-medium">Invoice / documents</h4><Attachments entityType="asset" entityId={a.id} label="Upload invoice" /></div>
          <ServiceSection asset={a} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>
            {a.status === 'active' && <><Button size="sm" variant="outline" onClick={() => dispose.mutate('sold')}>Mark sold</Button><Button size="sm" variant="outline" onClick={() => dispose.mutate('disposed')}>Mark disposed</Button></>}
            <Button size="sm" variant="destructive" onClick={() => { if (window.confirm(`Delete ${a.name}?`)) del.mutate(); }}>Delete</Button>
          </div>
          {(dispose.error || del.error) && <p role="alert" className="text-destructive">{((dispose.error ?? del.error) as Error).message}</p>}
        </div>
      )}
    </CardContent></Card>
  );
}

export default function AssetsPage() {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [room, setRoom] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('active');
  const { categories, people } = useLookups();
  const qs = new URLSearchParams(Object.entries({ q, room, categoryId, status }).filter(([, v]) => v)).toString();
  const items = useQuery({ queryKey: ['assets', 'items', qs], queryFn: () => api.get<Asset[]>(`/assets/items${qs ? `?${qs}` : ''}`) });
  // rooms for the filter and the form's suggestions come from all (unfiltered) assets
  const all = useQuery({ queryKey: ['assets', 'items', 'all'], queryFn: () => api.get<Asset[]>('/assets/items') });
  const rooms = [...new Set((all.data ?? []).map((a) => a.room).filter((r): r is string => !!r))].sort();
  const total = items.data?.filter((a) => a.status === 'active').reduce((s, a) => s + (a.pricePaise ?? 0), 0) ?? 0;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-2xl font-semibold">Assets</h1><p className="text-sm text-muted-foreground">{items.data?.length ?? 0} items · {formatPaise(total)} purchase value</p></div>
        {!adding && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add asset</Button>}
      </div>
      {adding && <Card><CardContent className="pt-4"><AssetForm rooms={rooms} onDone={() => setAdding(false)} /></CardContent></Card>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Input className="col-span-2 sm:col-span-1" aria-label="Search assets" placeholder="Search name, brand, serial..." value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={selectClass} aria-label="Filter by room" value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="">All rooms</option>{rooms.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select className={selectClass} aria-label="Filter by category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className={selectClass} aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">In use</option><option value="sold">Sold</option><option value="disposed">Disposed</option><option value="">All</option>
        </select>
      </div>
      <div className="space-y-3">
        {items.data?.map((a) => (
          <AssetCard key={a.id} a={a} rooms={rooms} categoryName={categories.find((c) => c.id === a.categoryId)?.name}
            ownerName={people.find((p) => p.id === a.ownerPersonId)?.fullName} />
        ))}
        {items.data?.length === 0 && <p className="text-sm text-muted-foreground">No assets match.</p>}
      </div>
    </div>
  );
}
