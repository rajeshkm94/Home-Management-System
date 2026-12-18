import { Bell, Home, LogOut, Menu } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { navItems } from '@/modules/registry';
import type { NavItem } from '@/modules/types';

const core: NavItem[] = [{ to: '/', label: 'Home', icon: Home, order: 0, primary: true }];
const items = [...core, ...navItems];
const bottom = [...items.filter((i) => i.primary).slice(0, 3), { to: '/more', label: 'More', icon: Menu } as NavItem];

const link = ({ isActive }: { isActive: boolean }) =>
  cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium', isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60');

export default function AppLayout() {
  const { user, logout } = useAuth();
  return (
    <div className="min-h-screen md:flex">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-card p-4 md:flex">
        <div className="mb-6 px-3 text-lg font-bold text-primary">HomeHub</div>
        <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
          {items.map((i) => <NavLink key={i.to} to={i.to} end={i.to === '/'} className={link}><i.icon className="h-4 w-4" />{i.label}</NavLink>)}
        </nav>
        <div className="border-t pt-3 text-sm">
          <div className="px-3 font-medium">{user?.name}</div>
          <div className="px-3 pb-2 text-xs capitalize text-muted-foreground">{user?.role}</div>
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={logout}><LogOut className="h-4 w-4" />Sign out</Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-background/95 px-4 py-3 backdrop-blur md:hidden">
          <span className="font-bold text-primary">HomeHub</span>
          <Bell className="h-5 w-5 text-muted-foreground" aria-label="Notifications" />
        </header>
        <main className="flex-1 p-4 pb-24 md:p-8 md:pb-8"><Outlet /></main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">
        {bottom.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => cn('flex flex-1 flex-col items-center gap-1 py-2 text-xs', isActive ? 'text-primary' : 'text-muted-foreground')}>
            <i.icon className="h-5 w-5" />{i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
