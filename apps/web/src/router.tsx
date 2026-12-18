import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router-dom';
import AppLayout from '@/components/layout/AppLayout';
import { useAuth } from '@/lib/auth';
import { moduleRoutes } from '@/modules/registry';
import DashboardPage from '@/pages/DashboardPage';
import LoginPage from '@/pages/LoginPage';
import MorePage from '@/pages/MorePage';

function RequireAuth() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="p-8 text-muted-foreground">Loading…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <Outlet />;
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [{
      element: <AppLayout />,
      children: [
        { path: '/', element: <DashboardPage /> },
        { path: '/more', element: <MorePage /> },
        ...moduleRoutes,
        { path: '*', element: <div className="text-muted-foreground">Page not found.</div> },
      ],
    }],
  },
]);
