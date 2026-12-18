import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { fyOf } from '@/lib/format';
import { dashboardWidgets } from '@/modules/registry';

/** Placeholder. Modules contribute cards through `widgets` in their module definition. */
export default function DashboardPage() {
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Hello, {user?.name.split(' ')[0]}</h1>
        <p className="text-sm text-muted-foreground">Financial year {fyOf(new Date())}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {dashboardWidgets.length === 0 && (
          <Card><CardHeader><CardTitle>Nothing here yet</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">Dashboard cards will appear as modules are added.</CardContent></Card>
        )}
        {dashboardWidgets.map((w) => (
          <Card key={w.id}><CardHeader><CardTitle>{w.title}</CardTitle></CardHeader><CardContent><w.component /></CardContent></Card>
        ))}
      </div>
    </div>
  );
}
