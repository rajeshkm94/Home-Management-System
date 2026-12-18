import { Building2 } from 'lucide-react';
import { defineModule } from '../types';
import { SocietyWidget } from './SocietyWidget';

export default defineModule({
  id: 'society',
  routes: [{ path: '/society', lazy: async () => ({ Component: (await import('./SocietyPage')).default }) }],
  nav: [{ to: '/society', label: 'Society', icon: Building2, order: 60 }],
  widgets: [{ id: 'society-dues', title: 'Society dues', order: 60, component: SocietyWidget }],
});
