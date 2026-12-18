import { ChevronRight, UserCog, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstallApp } from '@/components/InstallApp';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';

export default function SettingsPage() {
  const { user } = useAuth();
  const links = [
    { to: '/settings/account', label: 'My account', sub: 'Password, devices, notifications', icon: UserCog },
    ...(user?.role === 'admin' ? [{ to: '/settings/users', label: 'Users', sub: 'Logins, roles, password resets', icon: Users }] : []),
  ];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <nav aria-label="Settings">
        <ul className="divide-y rounded-md border bg-card">
          {links.map((l) => (
            <li key={l.to}>
              <Link to={l.to} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/60">
                <l.icon className="h-5 w-5 text-muted-foreground" aria-hidden />
                <span className="flex-1"><span className="block font-medium">{l.label}</span><span className="block text-xs text-muted-foreground">{l.sub}</span></span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Card>
        <CardHeader><CardTitle className="text-base">Install HomeHub</CardTitle></CardHeader>
        <CardContent><InstallApp full /></CardContent>
      </Card>
    </div>
  );
}
