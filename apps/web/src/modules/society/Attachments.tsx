import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip } from 'lucide-react';
import { api, attachmentUrl } from '@/lib/api';

interface Att { id: number; filename: string }

/** Lists files linked to a record and lets the user upload more (uses the core Attachment block). */
export function Attachments({ entityType, entityId, label = 'Attach file' }: { entityType: string; entityId: number; label?: string }) {
  const qc = useQueryClient();
  const key = ['society', 'att', entityType, entityId];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Att[]>(`/attachments?entityType=${entityType}&entityId=${entityId}`) });
  const up = useMutation({ mutationFn: (f: File) => api.upload(f, entityType, entityId), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  return (
    <div className="space-y-1 text-sm">
      {list.data?.map((a) => <a key={a.id} className="flex items-center gap-1 text-primary underline" href={attachmentUrl(a.id)} target="_blank" rel="noreferrer"><Paperclip className="h-3 w-3" />{a.filename}</a>)}
      <label className="inline-block cursor-pointer text-muted-foreground underline">
        {up.isPending ? 'Uploading...' : label}
        <input type="file" accept="image/*,application/pdf" capture={undefined} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} />
      </label>
    </div>
  );
}
