import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface Note { id: number; title: string }

export default function HelloPage() {
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const notes = useQuery({ queryKey: ['hello', 'notes'], queryFn: () => api.get<Note[]>('/hello/notes') });
  const add = useMutation({
    mutationFn: () => api.post('/hello/notes', { title }),
    onSuccess: () => { setTitle(''); qc.invalidateQueries({ queryKey: ['hello', 'notes'] }); },
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Hello (template module)</h1>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (title) add.mutate(); }}>
        <Input aria-label="New note" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New note" />
        <Button type="submit" disabled={add.isPending}>Add</Button>
      </form>
      <ul className="divide-y rounded-md border">
        {notes.data?.map((n) => <li key={n.id} className="px-3 py-2">{n.title}</li>)}
        {notes.data?.length === 0 && <li className="px-3 py-2 text-muted-foreground">No notes yet.</li>}
      </ul>
    </div>
  );
}
