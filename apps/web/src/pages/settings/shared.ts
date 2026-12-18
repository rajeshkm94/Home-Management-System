import type { Role } from '@/lib/auth';

export interface Device { id: string; name: string; kind: 'web' | 'mobile' | 'cli'; userAgent: string | null; ip: string | null; createdAt: string; lastSeenAt: string; expiresAt: string; current?: boolean }
export interface ApiToken { id: number; name: string; prefix: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null }
export interface Account {
  id: number; email: string; name: string; role: Role; personId: number | null; personName: string | null; isActive: boolean;
  createdAt: string; activeDevices: number; activeTokens: number; lastSeenAt: string | null;
}
export interface Person { id: number; fullName: string }

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin (full access, manages users)',
  adult: 'Adult (full access)',
  child: 'Child (limited)',
  guest: 'Guest (read only)',
};
export const KIND_LABEL: Record<Device['kind'], string> = { web: 'Browser', mobile: 'Mobile app', cli: 'Command line' };

export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
export const MIN_PASSWORD = 10;
