import { LayoutDashboard } from 'lucide-react';
import { defineModule } from '../types';

/** Full dashboard grid at /dashboard (the core home page keeps showing each module's own card). */
export default defineModule({
  id: 'dashboard',
  routes: [{ path: '/dashboard', lazy: async () => ({ Component: (await import('./DashboardGrid')).default }) }],
  nav: [{ to: '/dashboard', label: 'Overview', icon: LayoutDashboard, order: 5, primary: true }],
});
