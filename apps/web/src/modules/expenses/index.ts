import { Receipt } from 'lucide-react';
import { defineModule } from '../types';

export default defineModule({
  id: 'expenses',
  routes: [{ path: '/expenses', lazy: async () => ({ Component: (await import('./ExpensesPage')).default }) }],
  nav: [{ to: '/expenses', label: 'Expenses', icon: Receipt, order: 20, primary: true }],
});
