import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, api, setUnauthorizedHandler } from './api';

export interface User { id: number; email: string; name: string; role: 'admin' | 'adult' | 'child' | 'guest'; personId: number | null }
interface AuthState { user: User | null; loading: boolean; login(email: string, password: string): Promise<void>; logout(): Promise<void> }
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  useEffect(() => {
    setUnauthorizedHandler(() => { setUser(null); qc.clear(); });
    api.get<User>('/auth/me').then(setUser).catch((e) => { if (!(e instanceof ApiError && e.status === 401)) console.error(e); }).finally(() => setLoading(false));
  }, [qc]);

  const login = useCallback(async (email: string, password: string) => {
    setUser(await api.post<User>('/auth/login', { email, password, deviceName: navigator.userAgent.slice(0, 100) }));
  }, []);
  const logout = useCallback(async () => { await api.post('/auth/logout').catch(() => {}); setUser(null); qc.clear(); }, [qc]);

  return <Ctx.Provider value={{ user, loading, login, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
