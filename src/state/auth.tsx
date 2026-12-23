import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, post } from '../lib/api';

export type Me = {
  user: any | null;
  role: string | null;
  roleLabel: string | null;
  permissions: string[];
  suspended?: boolean;
  ownerSetupAvailable?: boolean;
};

export type SiteConfig = {
  site: {
    shopName: string;
    tagline: string;
    legalNotice: string;
    discordInvite: string;
    supportEmail: string;
    currency: string;
  };
  categories: { id: string; label: string; description?: string }[];
  maintenance: { enabled: boolean; message?: string; until?: string | null };
  discord: { enabled: boolean; redirectUri?: string | null; webhook?: boolean };
  stripe: { enabled: boolean; publishableKey?: string | null; webhookConfigured?: boolean; simulated?: boolean };
  apiBaseUrl: string;
  ownerSetupAvailable: boolean;
  databasePersistent: boolean;
};

type AuthValue = {
  me: Me | null;
  loading: boolean;
  config: SiteConfig | null;
  refresh: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: string) => boolean;
};

const Ctx = createContext<AuthValue>({
  me: null,
  loading: true,
  config: null,
  refresh: async () => {},
  refreshConfig: async () => {},
  logout: async () => {},
  can: () => false,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<SiteConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api<Me>('/auth/me');
      setMe({
        user: data.user || null,
        role: data.role || null,
        roleLabel: data.roleLabel || null,
        permissions: data.permissions || [],
        suspended: Boolean(data.suspended),
        ownerSetupAvailable: Boolean(data.ownerSetupAvailable),
      });
    } catch {
      setMe({ user: null, role: null, roleLabel: null, permissions: [] });
    }
  }, []);

  const refreshConfig = useCallback(async () => {
    try {
      setConfig(await api<SiteConfig>('/auth/config'));
    } catch {
      /* config indisponible : les pages gèrent un état vide */
    }
  }, []);

  useEffect(() => {
    Promise.all([refresh(), refreshConfig()]).finally(() => setLoading(false));
  }, [refresh, refreshConfig]);

  // Présence : met à jour la dernière activité de l'utilisateur connecté.
  useEffect(() => {
    if (!me?.user) return;
    const beat = () => post('/auth/presence').catch(() => {});
    beat();
    const id = window.setInterval(beat, 60_000);
    return () => window.clearInterval(id);
  }, [me?.user?.id]);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => {});
    await refresh();
  }, [refresh]);

  const can = useCallback((perm: string) => Boolean(me?.permissions?.includes(perm)), [me]);

  const value = useMemo<AuthValue>(
    () => ({ me, loading, config, refresh, refreshConfig, logout, can }),
    [me, loading, config, refresh, refreshConfig, logout, can],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
