import { Smile } from 'lucide-react';
import { defineModule } from '../types';

/** TEMPLATE module: copy this folder to start a new one (docs/MODULE_CONTRACT.md). `template: true` hides it in production builds. */
export default defineModule({
  id: 'hello',
  template: true,
  routes: [{ path: '/hello', lazy: async () => ({ Component: (await import('./HelloPage')).default }) }],
  nav: [{ to: '/hello', label: 'Hello', icon: Smile, order: 900 }],
  widgets: [{ id: 'hello', title: 'Hello module', order: 900, component: () => null }],
});
