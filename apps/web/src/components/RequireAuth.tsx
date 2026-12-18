import { WifiOff } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';

export default function RequireAuth() {
  const { user, loading, offline, retry } = useAuth();
  const loc = useLocation();
  if (loading && !user) return <div className="p-8 text-muted-foreground">Loading…</div>;
  if (!user && offline) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
        <WifiOff className="h-8 w-8 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">You are offline</h1>
        <p className="max-w-xs text-sm text-muted-foreground">HomeHub keeps your family data on your home server and does not store it on this device. Reconnect to continue.</p>
        <Button variant="outline" onClick={retry}>Try again</Button>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <Outlet />;
}
