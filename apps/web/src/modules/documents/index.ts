import { FileText } from 'lucide-react';
import { defineModule } from '../types';

export default defineModule({
  id: 'documents',
  routes: [{ path: '/documents', lazy: async () => ({ Component: (await import('./DocumentsPage')).default }) }],
  nav: [{ to: '/documents', label: 'Documents', icon: FileText, order: 10, primary: true }],
});
