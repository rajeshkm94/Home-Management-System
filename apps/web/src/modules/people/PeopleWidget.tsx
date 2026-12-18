import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

interface Summary { widgets: { key: string; title: string; value?: number | string }[] }

export function PeopleWidget() {
  const q = useQuery({ queryKey: ['people', 'summary'], queryFn: () => api.get<Summary>('/people/summary') });
  return (
    <ul className="text-sm space-y-1">
      {q.data?.widgets.map((w) => <li key={w.key} className="flex justify-between"><span className="text-muted-foreground">{w.title}</span><b>{w.value}</b></li>)}
    </ul>
  );
}
