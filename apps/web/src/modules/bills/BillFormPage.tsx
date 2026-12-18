import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, attachmentUrl } from '@/lib/api';
import { formatDate, formatPaise } from '@/lib/format';
import { BILL_TYPES, TYPE_LABEL, selectCls, toPaise, toRupeesInput, type Bill, type BillType, type Scan } from './shared';

interface Attachment { id: number; filename: string; contentType: string }
interface Form {
  billType: BillType; provider: string; consumerNo: string; units: string; amount: string; dueDate: string; billDate: string;
  periodStart: string; periodEnd: string; remindDaysBefore: string; notes: string; isPrivate: boolean;
}
const empty: Form = { billType: 'electricity', provider: '', consumerNo: '', units: '', amount: '', dueDate: '', billDate: '', periodStart: '', periodEnd: '', remindDaysBefore: '3', notes: '', isPrivate: false };

/** /bills/new (upload -> OCR pre-fill -> confirm) and /bills/:id (view, edit, pay, delete). */
export default function BillFormPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Form>(empty);
  const [scanId, setScanId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const bill = useQuery({ queryKey: ['bills', 'item', id], enabled: !isNew, queryFn: () => api.get<Bill>(`/bills/items/${id}`) });
  const files = useQuery({ queryKey: ['bills', 'files', id], enabled: !isNew, queryFn: () => api.get<Attachment[]>(`/attachments?entityType=bill&entityId=${id}`) });
  useEffect(() => {
    const b = bill.data; if (!b) return;
    setForm({ billType: b.billType, provider: b.provider, consumerNo: b.consumerNo ?? '', units: b.units == null ? '' : String(b.units), amount: toRupeesInput(b.amountPaise), dueDate: b.dueDate,
      billDate: b.billDate ?? '', periodStart: b.periodStart ?? '', periodEnd: b.periodEnd ?? '', remindDaysBefore: String(b.remindDaysBefore), notes: b.notes ?? '', isPrivate: b.isPrivate });
  }, [bill.data]);

  const ocrStatus = useQuery({ queryKey: ['bills', 'ocr'], queryFn: () => api.get<{ available: boolean }>('/bills/ocr/status'), enabled: isNew });
  const scan = useQuery({
    queryKey: ['bills', 'scan', scanId], enabled: scanId !== null,
    queryFn: () => api.get<Scan>(`/bills/scans/${scanId}`),
    refetchInterval: (q) => (['queued', 'running', 'awaiting_upload'].includes(q.state.data?.status ?? '') ? 1500 : false),
  });
  const filled = useRef<number | null>(null);
  useEffect(() => {      // pre-fill once when OCR finishes; the user still reviews and confirms
    const s = scan.data; if (!s || s.status !== 'done' || !s.parsed || filled.current === s.id) return;
    filled.current = s.id;
    const p = s.parsed;
    setForm((f) => ({ ...f, billType: p.billType ?? f.billType, provider: p.provider ?? f.provider, consumerNo: p.consumerNo ?? f.consumerNo, units: p.units == null ? f.units : String(p.units),
      amount: p.amountPaise == null ? f.amount : toRupeesInput(p.amountPaise), dueDate: p.dueDate ?? f.dueDate, billDate: p.billDate ?? f.billDate, periodStart: p.periodStart ?? f.periodStart, periodEnd: p.periodEnd ?? f.periodEnd }));
  }, [scan.data]);

  const upload = useMutation({
    mutationFn: async (file: File) => { const s = await api.post<Scan>('/bills/scans'); setScanId(s.id); await api.upload(file, 'bill_scan', s.id, 'private'); },
    onError: (e: Error) => setError(e.message),
  });

  const body = () => ({
    billType: form.billType, provider: form.provider.trim(), consumerNo: form.consumerNo || null, units: form.units === '' ? null : Number(form.units),
    amountPaise: toPaise(form.amount), dueDate: form.dueDate, billDate: form.billDate || null, periodStart: form.periodStart || null, periodEnd: form.periodEnd || null,
    remindDaysBefore: Number(form.remindDaysBefore) || 0, notes: form.notes || null, isPrivate: form.isPrivate,
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['bills'] });
  const save = useMutation({
    mutationFn: () => (isNew ? api.post<Bill>('/bills/items', { ...body(), scanId }) : api.patch<Bill>(`/bills/items/${id}`, body())),
    onSuccess: (b) => { invalidate(); nav(isNew ? '/bills' : `/bills/${b.id}`, { replace: true }); },
    onError: (e: Error) => setError(e.message),
  });
  const pay = useMutation({ mutationFn: (p: boolean) => api.post(`/bills/items/${id}/${p ? 'pay' : 'unpay'}`, {}), onSuccess: invalidate });
  const del = useMutation({ mutationFn: () => api.delete(`/bills/items/${id}`), onSuccess: () => { invalidate(); nav('/bills', { replace: true }); } });

  const valid = form.provider.trim() && form.dueDate && form.amount !== '' && !Number.isNaN(toPaise(form.amount));
  const scanning = upload.isPending || ['awaiting_upload', 'queued', 'running'].includes(scan.data?.status ?? '');
  const b = bill.data;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">{isNew ? 'Add bill' : (b?.provider ?? 'Bill')}</h1>

      {isNew && (
        <Card>
          <CardHeader><CardTitle className="text-base">Scan a bill</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) { setError(''); filled.current = null; upload.mutate(f); } e.target.value = ''; }} />
            <Button type="button" variant="outline" className="w-full" onClick={() => fileRef.current?.click()} disabled={scanning}>
              {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}{scanning ? 'Reading bill...' : 'Take photo or upload image / PDF'}
            </Button>
            {ocrStatus.data && !ocrStatus.data.available && <p className="text-sm text-amber-600">Automatic reading is not set up on this server. You can still attach the file and type the details.</p>}
            {scan.data?.status === 'done' && <p className="flex items-center gap-1 text-sm text-green-600"><CheckCircle2 className="h-4 w-4" />Details filled in. Please check them before saving.</p>}
            {scan.data && ['failed', 'unavailable'].includes(scan.data.status) && <p className="text-sm text-amber-600">{scan.data.error ?? 'Could not read the bill.'} Enter the details below.</p>}
          </CardContent>
        </Card>
      )}

      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(''); if (valid) save.mutate(); }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type"><select className={selectCls} value={form.billType} onChange={(e) => set('billType', e.target.value as BillType)}>{BILL_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select></Field>
          <Field label="Provider"><Input value={form.provider} onChange={(e) => set('provider', e.target.value)} placeholder="TPCODL, Airtel..." required /></Field>
        </div>
        <Field label="Consumer / account no."><Input value={form.consumerNo} onChange={(e) => set('consumerNo', e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount payable (₹)"><Input inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)} required /></Field>
          <Field label="Units consumed"><Input inputMode="decimal" value={form.units} onChange={(e) => set('units', e.target.value)} /></Field>
          <Field label="Due date"><Input type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} required /></Field>
          <Field label="Bill date"><Input type="date" value={form.billDate} onChange={(e) => set('billDate', e.target.value)} /></Field>
          <Field label="Period from"><Input type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)} /></Field>
          <Field label="Period to"><Input type="date" value={form.periodEnd} onChange={(e) => set('periodEnd', e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Remind me (days before)"><Input type="number" min={0} max={30} value={form.remindDaysBefore} onChange={(e) => set('remindDaysBefore', e.target.value)} /></Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={form.isPrivate} onChange={(e) => set('isPrivate', e.target.checked)} />Private (only me)</label>
        </div>
        <Field label="Notes"><Input value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={!valid || save.isPending || scanning}>{isNew ? 'Confirm and save' : 'Save changes'}</Button>
      </form>

      {b && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <p className="text-sm">{b.status === 'paid' ? `Paid ${formatPaise(b.paidAmountPaise ?? b.amountPaise)} on ${formatDate(b.paidOn!)}` : `${formatPaise(b.amountPaise)} due ${formatDate(b.dueDate)}${b.overdue ? ' (overdue)' : ''}`}</p>
            <div className="flex gap-2">
              <Button className="flex-1" variant={b.status === 'paid' ? 'outline' : 'default'} onClick={() => pay.mutate(b.status === 'unpaid')} disabled={pay.isPending}>{b.status === 'paid' ? 'Mark unpaid' : 'Mark paid'}</Button>
              <Button variant="destructive" size="icon" aria-label="Delete bill" onClick={() => { if (confirm('Delete this bill and its file?')) del.mutate(); }}><Trash2 className="h-4 w-4" /></Button>
            </div>
            {files.data?.map((f) => <a key={f.id} href={attachmentUrl(f.id)} target="_blank" rel="noreferrer" className="block truncate text-sm text-primary underline">{f.filename}</a>)}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1"><Label>{label}</Label>{children}</div>;
}
