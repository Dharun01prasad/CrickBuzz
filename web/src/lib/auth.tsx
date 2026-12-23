import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { UserPublic } from '@krik/shared';
import { api, getToken, setToken } from './api';

interface AuthState {
  user: UserPublic | null;
  ready: boolean;
  login(email: string, password: string): Promise<void>;
  signup(email: string, password: string, name: string): Promise<void>;
  logout(): void;
  /** Open the sign-in sheet; resolves true if the user ends up signed in. */
  requireAuth(reason?: string): void;
  sheet: { open: boolean; reason?: string };
  closeSheet(): void;
}

const Ctx = createContext<AuthState | null>(null);
const USER_KEY = 'krik.user';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(() => {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw && getToken() ? (JSON.parse(raw) as UserPublic) : null;
    } catch {
      return null;
    }
  });
  const [ready, setReady] = useState(!getToken());
  const [sheet, setSheet] = useState<{ open: boolean; reason?: string }>({ open: false });

  const persist = useCallback((token: string | null, u: UserPublic | null) => {
    setToken(token);
    try {
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch {
      /* ignore */
    }
    setUser(u);
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    api<{ user: UserPublic }>('/api/auth/me')
      .then((r) => persist(getToken(), r.user))
      .catch((e) => {
        if (e.status === 401 || e.status === 404) persist(null, null);
      })
      .finally(() => setReady(true));
  }, [persist]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      sheet,
      async login(email, password) {
        const r = await api<{ token: string; user: UserPublic }>('/api/auth/login', { body: { email, password } });
        persist(r.token, r.user);
        setSheet({ open: false });
      },
      async signup(email, password, name) {
        const r = await api<{ token: string; user: UserPublic }>('/api/auth/signup', { body: { email, password, name } });
        persist(r.token, r.user);
        setSheet({ open: false });
      },
      logout() {
        persist(null, null);
      },
      requireAuth(reason) {
        setSheet({ open: true, reason });
      },
      closeSheet() {
        setSheet({ open: false });
      },
    }),
    [user, ready, sheet, persist],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
