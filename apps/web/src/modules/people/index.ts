import { Users } from 'lucide-react';
import { defineModule } from '../types';

export default defineModule({
  id: 'people',
  routes: [{ path: '/people', lazy: async () => ({ Component: (await import('./PeoplePage')).default }) }],
  nav: [{ to: '/people', label: 'Family', icon: Users, order: 5 }],
});
