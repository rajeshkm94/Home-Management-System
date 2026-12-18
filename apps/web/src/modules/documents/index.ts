import { FileText } from 'lucide-react';
import { defineModule } from '../types';
import { DocumentsWidget } from './DocumentsWidget';

export default defineModule({
  id: 'documents',
  routes: [{ path: '/documents', lazy: async () => ({ Component: (await import('./DocumentsPage')).default }) }],
  nav: [{ to: '/documents', label: 'Documents', icon: FileText, order: 10, primary: true }],
  widgets: [{ id: 'documents-expiring', title: 'Documents expiring', order: 10, component: DocumentsWidget }],
});
