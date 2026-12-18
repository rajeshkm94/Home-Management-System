import { CalendarDays } from 'lucide-react';
import { defineModule } from '../types';
import { EventsWidget } from './EventsWidget';

export default defineModule({
  id: 'events',
  routes: [{ path: '/events', lazy: async () => ({ Component: (await import('./EventsPage')).default }) }],
  nav: [{ to: '/events', label: 'Calendar', icon: CalendarDays, order: 50 }],
  widgets: [{ id: 'events-upcoming', title: 'Upcoming events', order: 50, component: EventsWidget }],
});
