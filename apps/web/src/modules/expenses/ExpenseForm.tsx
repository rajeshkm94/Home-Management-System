import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, attachmentUrl } from '@/lib/api';
import { METHODS, METHOD_LABEL, fieldCls, toPaise, today, type Category, type Expense, type Person } from './shared';
import { useQuery } from '@tanstack/react-query';

interface Att { id: number; filename: string }

/** Add / edit an expense, with receipt photo upload (Attachment building block, entityType "expense"). */
export default function ExpenseForm({ expense, categories, people, onDone }: { expense?: Expense; categories: Category[]; people: Person[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    amount: expense ? String(expense.amountPaise / 100) : '', spentOn: expense?.spentOn ?? today(), description: expense?.description ?? '',
    categoryId: expense?.categoryId ? String(expense.categoryId) : '', payerId: expense?.payerId ? String(expense.payerId) : '',
    paymentMethod: expense?.paymentMethod ?? 'upi', merchant: expense?.merchant ?? '', isPrivate: expense?.isPrivate ?? false,
  });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const atts = useQuery({ enabled: !!expense, queryKey: ['expenses', 'att', expense?.id], queryFn: () => api.get<Att[]>(`/attachments?entityType=expense&entityId=${expense!.id}`) });

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        amountPaise: Math.round(Number(f.amount) * 100), spentOn: f.spentOn, description: f.description.trim(),
        categoryId: f.categoryId ? Number(f.categoryId) : null, payerId: f.payerId ? Number(f.payerId) : null,
        paymentMethod: f.paymentMethod, merchant: f.merchant.trim() || null, isPrivate: f.isPrivate,
      };
      const saved = expense ? await api.patch<Expense>(`/expenses/${expense.id}`, body) : await api.post<Expense>('/expenses', body);
      if (file) await api.upload(file, 'expense', saved.id, f.isPrivate ? 'private' : 'shared');
      return saved;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenses'] }); onDone(); },
    onError: (e) => setErr((e as Error).message),
  });
  const valid = Number(f.amount) > 0 && toPaise(f.amount) > 0 && f.description.trim() && f.spentOn;

  return (
    <form className="space-y-3 rounded-lg border bg-card p-4" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }}>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">Amount (₹)<Input inputMode="decimal" type="number" step="0.01" min="0" value={f.amount} onChange={set('amount')} required autoFocus /></label>
        <label className="space-y-1 text-sm">Date<Input type="date" value={f.spentOn} onChange={set('spentOn')} required /></label>
      </div>
      <label className="block space-y-1 text-sm">What for<Input value={f.description} onChange={set('description')} maxLength={300} required /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">Category
          <select className={fieldCls} value={f.categoryId} onChange={set('categoryId')}><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="space-y-1 text-sm">Paid by
          <select className={fieldCls} value={f.payerId} onChange={set('payerId')}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></label>
        <label className="space-y-1 text-sm">Payment method
          <select className={fieldCls} value={f.paymentMethod} onChange={set('paymentMethod')}>{METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></label>
        <label className="space-y-1 text-sm">Shop / merchant<Input value={f.merchant} onChange={set('merchant')} maxLength={160} /></label>
      </div>
      <label className="block space-y-1 text-sm">Receipt photo
        <input type="file" accept="image/*,application/pdf" capture="environment" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      {atts.data?.map((a) => <a key={a.id} className="block text-sm underline" href={attachmentUrl(a.id)} target="_blank" rel="noreferrer">{a.filename}</a>)}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isPrivate} onChange={(e) => setF((x) => ({ ...x, isPrivate: e.target.checked }))} /> Private (only I can see it)</label>
      {err && <p className="text-sm text-destructive">{err}</p>}
      <div className="flex gap-2"><Button type="submit" disabled={!valid || save.isPending}>{expense ? 'Save' : 'Add expense'}</Button><Button type="button" variant="outline" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}
