import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, api, setUnauthorizedHandler } from './api';
import { clearPrivateCaches } from './pwa';

export type Role = 'admin' | 'adult' | 'child' | 'guest';
export interface User {
  id: number; email: string; name: string; role: Role; personId: number | null;
  notificationPrefs: { email?: string; ntfyTopic?: string };
}
interface AuthState {
  user: User | null; loading: boolean;
  /** The server could not be reached (no network, or the service worker answered "Offline"). */
  offline: boolean;
  retry(): void;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  /** Replace the cached user after a profile change (PATCH /auth/me returns the new user). */
  setUser(u: User): void;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const qc = useQueryClient();

  const load = useCallback(() => {
    setLoading(true);
    api.get<User>('/auth/me')
      .then((u) => { setUser(u); setOffline(false); })
      .catch((e) => {
        const unreachable = !(e instanceof ApiError) || e.status === 503 || e.status === 502;
        setOffline(unreachable);
        if (!unreachable && e.status !== 401) console.error(e);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { setUser(null); qc.clear(); });
    load();
    const back = () => load();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [qc, load]);

  const login = useCallback(async (email: string, password: string) => {
    setUser(await api.post<User>('/auth/login', { email, password, deviceName: deviceLabel() }));
  }, []);
  const logout = useCallback(async () => { await api.post('/auth/logout').catch(() => {}); setUser(null); qc.clear(); clearPrivateCaches(); }, [qc]);

  return <Ctx.Provider value={{ user, loading, offline, retry: load, login, logout, setUser }}>{children}</Ctx.Provider>;
}

/** Short, readable device name for the "My devices" list, e.g. "Chrome on Android". */
function deviceLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  return `${browser} on ${os}`;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
