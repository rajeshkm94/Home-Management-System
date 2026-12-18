import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { formatPaise } from '@/lib/format';
import { METHODS, METHOD_LABEL, fieldCls, type Category, type Person } from './shared';

interface Preview { headers: string[]; rows: string[][]; totalRows: number; suggestedMapping: Record<'date' | 'description' | 'debit' | 'credit' | 'amount', number | null> }
interface Result { dryRun: boolean; imported: number; duplicates: number; skipped: number; errors: { row: number; reason: string }[]; sample: { spentOn: string; description: string; amountPaise: number; duplicate: boolean }[] }
const FORMATS = ['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DD/MM/YY', 'DD-MMM-YYYY', 'MM/DD/YYYY'];

export default function ImportTab({ categories, people }: { categories: Category[]; people: Person[] }) {
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  const [prev, setPrev] = useState<Preview | null>(null);
  const [map, setMap] = useState({ date: '', description: '', debit: '', credit: '', amount: '' });
  const [opt, setOpt] = useState({ dateFormat: 'DD/MM/YYYY', categoryId: '', payerId: '', paymentMethod: 'netbanking', spendIsNegative: true });
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState('');
  const num = (s: string) => (s === '' ? null : Number(s));

  const preview = useMutation({
    mutationFn: (text: string) => api.post<Preview>('/expenses/import/preview', { csv: text }),
    onSuccess: (p) => {
      setPrev(p); setRes(null); setErr('');
      const m = p.suggestedMapping; const s = (v: number | null) => (v == null ? '' : String(v));
      setMap({ date: s(m.date), description: s(m.description), debit: s(m.debit), credit: s(m.credit), amount: s(m.amount) });
    },
    onError: (e) => setErr((e as Error).message),
  });
  const run = useMutation({
    mutationFn: (dryRun: boolean) => api.post<Result>('/expenses/import/commit', {
      csv, dryRun, mapping: { date: num(map.date), description: num(map.description), debit: num(map.debit), credit: num(map.credit), amount: num(map.amount) },
      dateFormat: opt.dateFormat, spendIsNegative: opt.spendIsNegative, paymentMethod: opt.paymentMethod,
      categoryId: opt.categoryId ? Number(opt.categoryId) : null, payerId: opt.payerId ? Number(opt.payerId) : null,
    }),
    onSuccess: (r) => { setRes(r); setErr(''); if (!r.dryRun) qc.invalidateQueries({ queryKey: ['expenses'] }); },
    onError: (e) => setErr((e as Error).message),
  });
  const colSel = (k: keyof typeof map, label: string, required = false) => (
    <label className="space-y-1 text-sm">{label}{required && ' *'}
      <select className={fieldCls} value={map[k]} onChange={(e) => setMap((m) => ({ ...m, [k]: e.target.value }))}>
        <option value="">— not used —</option>{prev?.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select></label>
  );
  const ready = map.date !== '' && map.description !== '' && (map.debit !== '' || map.amount !== '');

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="font-medium">Import a bank statement (CSV)</h2>
        <input type="file" accept=".csv,text/csv,text/plain" className="block text-sm" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          const text = await f.text(); setCsv(text); preview.mutate(text);
        }} />
        {err && <p className="text-sm text-destructive">{err}</p>}
        {prev && (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded border text-xs"><table className="w-full"><thead><tr>{prev.headers.map((h, i) => <th key={i} className="px-2 py-1 text-left">{h}</th>)}</tr></thead>
              <tbody>{prev.rows.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => <td key={j} className="whitespace-nowrap px-2 py-1">{c}</td>)}</tr>)}</tbody></table></div>
            <p className="text-xs text-muted-foreground">{prev.totalRows} rows. Map the columns. Only debits (money out) are imported.</p>
            <div className="grid grid-cols-2 gap-3">
              {colSel('date', 'Date column', true)}{colSel('description', 'Description column', true)}
              {colSel('debit', 'Debit / withdrawal column')}{colSel('amount', 'OR signed amount column')}
              <label className="space-y-1 text-sm">Date format<select className={fieldCls} value={opt.dateFormat} onChange={(e) => setOpt((o) => ({ ...o, dateFormat: e.target.value }))}>{FORMATS.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="space-y-1 text-sm">Payment method<select className={fieldCls} value={opt.paymentMethod} onChange={(e) => setOpt((o) => ({ ...o, paymentMethod: e.target.value }))}>{METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></label>
              <label className="space-y-1 text-sm">Category for all<select className={fieldCls} value={opt.categoryId} onChange={(e) => setOpt((o) => ({ ...o, categoryId: e.target.value }))}><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label className="space-y-1 text-sm">Paid by<select className={fieldCls} value={opt.payerId} onChange={(e) => setOpt((o) => ({ ...o, payerId: e.target.value }))}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></label>
            </div>
            {map.amount !== '' && map.debit === '' && (
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={opt.spendIsNegative} onChange={(e) => setOpt((o) => ({ ...o, spendIsNegative: e.target.checked }))} /> Spending is shown as negative amounts</label>)}
            <div className="flex gap-2">
              <Button variant="outline" disabled={!ready || run.isPending} onClick={() => run.mutate(true)}>Check (dry run)</Button>
              <Button disabled={!ready || run.isPending} onClick={() => run.mutate(false)}>Import</Button>
            </div>
          </div>
        )}
        {res && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p className="font-medium">{res.dryRun ? 'Dry run: nothing saved yet.' : `Imported ${res.imported} expenses.`}</p>
            <p>{res.dryRun ? `${res.sample.filter((s) => !s.duplicate).length}+ new` : ''} {res.duplicates} duplicates skipped · {res.skipped} credits/empty rows ignored · {res.errors.length} unreadable rows</p>
            {res.errors.slice(0, 5).map((e) => <p key={e.row} className="text-destructive">Row {e.row}: {e.reason}</p>)}
            <ul className="divide-y">{res.sample.slice(0, 8).map((s, i) => <li key={i} className={`flex justify-between gap-2 py-1 ${s.duplicate ? 'text-muted-foreground line-through' : ''}`}><span className="truncate">{s.spentOn} {s.description}</span><span>{formatPaise(s.amountPaise)}</span></li>)}</ul>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Export</h2>
        <div className="flex gap-2">
          <Button asChild variant="outline"><a href="/api/v1/expenses/export?format=csv" download>Download CSV</a></Button>
          <Button asChild variant="outline"><a href="/api/v1/expenses/export?format=json" download>Download JSON</a></Button>
        </div>
      </section>
    </div>
  );
}
