import { Receipt } from 'lucide-react';
import { defineModule } from '../types';
import BillsWidget from './BillsWidget';

export default defineModule({
  id: 'bills',
  routes: [
    { path: '/bills', lazy: async () => ({ Component: (await import('./BillsPage')).default }) },
    { path: '/bills/:id', lazy: async () => ({ Component: (await import('./BillFormPage')).default }) },
  ],
  nav: [{ to: '/bills', label: 'Bills', icon: Receipt, order: 30 }],
  widgets: [{ id: 'bills', title: 'Bills due', order: 30, component: BillsWidget }],
});
