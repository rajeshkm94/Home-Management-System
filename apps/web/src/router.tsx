import { createBrowserRouter } from 'react-router-dom';
import AppLayout from '@/components/layout/AppLayout';
import RequireAuth from '@/components/RequireAuth';
import { moduleRoutes } from '@/modules/registry';
import DashboardPage from '@/pages/DashboardPage';
import LoginPage from '@/pages/LoginPage';
import MorePage from '@/pages/MorePage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [{
      element: <AppLayout />,
      children: [
        { path: '/', element: <DashboardPage /> },
        { path: '/more', element: <MorePage /> },
        { path: '/settings', lazy: async () => ({ Component: (await import('@/pages/settings/SettingsPage')).default }) },
        { path: '/settings/account', lazy: async () => ({ Component: (await import('@/pages/settings/AccountPage')).default }) },
        { path: '/settings/users', lazy: async () => ({ Component: (await import('@/pages/settings/UsersPage')).default }) },
        // the old module "Overview" page: the home page is now the single dashboard
        { path: '/dashboard', lazy: async () => ({ Component: (await import('@/pages/RedirectHome')).default }) },
        ...moduleRoutes,
        { path: '*', element: <div className="text-muted-foreground">Page not found.</div> },
      ],
    }],
  },
]);
