import { Users } from 'lucide-react';
import { defineModule } from '../types';
import { PeopleWidget } from './PeopleWidget';

export default defineModule({
  id: 'people',
  routes: [{ path: '/people', lazy: async () => ({ Component: (await import('./PeoplePage')).default }) }],
  nav: [{ to: '/people', label: 'Family', icon: Users, order: 5 }],
  widgets: [{ id: 'people-summary', title: 'Family', order: 5, component: PeopleWidget }],
});
