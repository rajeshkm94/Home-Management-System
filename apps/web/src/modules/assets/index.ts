import { Package } from 'lucide-react';
import { defineModule } from '../types';

export default defineModule({
  id: 'assets',
  routes: [{ path: '/assets', lazy: async () => ({ Component: (await import('./AssetsPage')).default }) }],
  nav: [{ to: '/assets', label: 'Assets', icon: Package, order: 40 }],
});
