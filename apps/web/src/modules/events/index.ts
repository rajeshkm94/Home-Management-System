import { CalendarDays } from 'lucide-react';
import { defineModule } from '../types';

export default defineModule({
  id: 'events',
  routes: [{ path: '/events', lazy: async () => ({ Component: (await import('./EventsPage')).default }) }],
  nav: [{ to: '/events', label: 'Calendar', icon: CalendarDays, order: 50 }],
});
