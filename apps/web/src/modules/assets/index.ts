import { Package } from 'lucide-react';
import { defineModule } from '../types';
import { AssetsWidget } from './AssetsWidget';

export default defineModule({
  id: 'assets',
  routes: [{ path: '/assets', lazy: async () => ({ Component: (await import('./AssetsPage')).default }) }],
  nav: [{ to: '/assets', label: 'Assets', icon: Package, order: 40 }],
  widgets: [{ id: 'assets-expiring', title: 'Expiring warranties', order: 40, component: AssetsWidget }],
});
