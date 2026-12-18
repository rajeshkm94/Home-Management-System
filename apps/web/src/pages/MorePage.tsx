import { LogOut } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstallApp } from '@/components/InstallApp';
import { allNav } from '@/components/layout/nav';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';

/** Mobile overflow menu: every nav entry (modules + Settings), install, sign out. */
export default function MorePage() {
  const { user, logout } = useAuth();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">More</h1>
      <nav aria-label="All sections">
        <ul className="divide-y rounded-md border">
          {allNav.filter((i) => i.to !== '/').map((i) => <li key={i.to}><Link to={i.to} className="flex items-center gap-3 px-4 py-3"><i.icon className="h-5 w-5 text-muted-foreground" aria-hidden />{i.label}</Link></li>)}
        </ul>
      </nav>
      <InstallApp />
      <p className="text-sm text-muted-foreground">Signed in as {user?.email}</p>
      <Button variant="outline" onClick={logout}><LogOut className="h-4 w-4" />Sign out</Button>
    </div>
  );
}
