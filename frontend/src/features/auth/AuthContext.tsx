import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  ACCESS_ACTIONS,
  MODULE_SUPPORTED_ACTIONS,
  type EffectiveAccessGrid,
  type EffectiveAccessResponse,
} from './accessControl';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

const EFFECTIVE_ACCESS_CACHE_KEY = 'oak_hims_effective_access_cache';

function buildSuperAdminFallbackAccess(user: AuthUser): EffectiveAccessResponse {
  const effective: EffectiveAccessGrid = {};
  const role_access: Record<string, Record<string, boolean>> = {};
  for (const key of Object.keys(MODULE_SUPPORTED_ACTIONS)) {
    effective[key] = {} as EffectiveAccessGrid[string];
    role_access[key] = {};
    for (const action of ACCESS_ACTIONS) {
      effective[key][action] = { allowed: true, source: 'PLATFORM_SUPER_ADMIN' };
      role_access[key][action] = true;
    }
  }
  return {
    user_id: user.id,
    property_id: user.property_id,
    full_name: user.full_name || user.username,
    username: user.username,
    role_id: user.role_id ?? null,
    role_name: user.role ?? 'Super Admin',
    is_platform_super_admin: true,
    resources: [],
    role_access: role_access as EffectiveAccessResponse['role_access'],
    overrides: [],
    effective,
  };
}


export interface AuthUser {
  id: number;
  email: string;
  username: string;
  full_name: string;
  role: string;
  role_id: number;
  property_id: number;
  scope?: 'FULL' | 'ONBOARDING';
  account_status?: string;
  must_change_password?: boolean;
  access_type?: 'PMS_STAFF' | 'MANAGER' | 'MOBILE_ONLY' | 'ADMIN';
}

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (emailOrUsername: string, password: string) => Promise<{ success: boolean; message?: string }>;
  logout: () => void;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  updateSessionToken: (newToken: string, updatedUserPartial?: Partial<AuthUser>) => void;
  effectiveAccess: EffectiveAccessResponse | null;
  refreshEffectiveAccess: () => Promise<void>;
  granularPermissions: string[];
  refreshGranularPermissions: () => Promise<void>;
  hasGranularPermission: (key: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const TOKEN_KEY = 'oak_hims_auth_token';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [effectiveAccess, setEffectiveAccess] = useState<EffectiveAccessResponse | null>(() => {
    try {
      const raw = localStorage.getItem(EFFECTIVE_ACCESS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.effective) {
          return parsed as EffectiveAccessResponse;
        }
      }
    } catch {}
    return null;
  });
  const [granularPermissions, setGranularPermissions] = useState<string[]>([]);

  // Authenticated fetch helper that injects Authorization header + 429/502/503/504 retry
  const authFetch = useCallback(
    async (url: string, init?: RequestInit): Promise<Response> => {
      const currentToken = token || localStorage.getItem(TOKEN_KEY);
      const headers = new Headers(init?.headers || {});
      if (currentToken) {
        headers.set('Authorization', `Bearer ${currentToken}`);
      }
      return authenticatedFetch(url, {
        ...init,
        headers,
      });
    },
    [token]
  );

  const refreshEffectiveAccess = useCallback(async () => {
    const currentToken = token || localStorage.getItem(TOKEN_KEY);
    if (!currentToken) {
      setEffectiveAccess(null);
      try {
        localStorage.removeItem(EFFECTIVE_ACCESS_CACHE_KEY);
      } catch {}
      return;
    }
    try {
      const res = await authenticatedFetch('/api/access-control/me', {
        headers: { Authorization: `Bearer ${currentToken}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.status === 'OK' && data.data) {
        setEffectiveAccess(data.data);
        try {
          localStorage.setItem(EFFECTIVE_ACCESS_CACHE_KEY, JSON.stringify(data.data));
        } catch {}
        return;
      }
      if (res.status === 401 || res.status === 403) {
        setEffectiveAccess(null);
        try {
          localStorage.removeItem(EFFECTIVE_ACCESS_CACHE_KEY);
        } catch {}
        return;
      }
      // Transient failure (429/502/503/504): keep cached access or Super Admin fallback
      setEffectiveAccess((prev) => {
        if (prev && (!user || prev.user_id === user.id)) return prev;
        if (user && String(user.role || '').trim().toLowerCase() === 'super admin') {
          return buildSuperAdminFallbackAccess(user);
        }
        return prev;
      });
    } catch {
      setEffectiveAccess((prev) => {
        if (prev && (!user || prev.user_id === user.id)) return prev;
        if (user && String(user.role || '').trim().toLowerCase() === 'super admin') {
          return buildSuperAdminFallbackAccess(user);
        }
        return prev;
      });
    }
  }, [token, user]);

  const refreshGranularPermissions = useCallback(async () => {
    const currentToken = token || localStorage.getItem(TOKEN_KEY);
    if (!currentToken) {
      setGranularPermissions([]);
      return;
    }
    try {
      const res = await authenticatedFetch('/api/auth/permissions', {
        headers: { Authorization: `Bearer ${currentToken}` },
      });
      const data = await res.json().catch(() => null);
      if (
        res.ok &&
        data?.status === 'OK' &&
        Array.isArray(data.data?.permissions)
      ) {
        // Defensive normalization: only accept string permission keys
        const keys: string[] = [];
        for (const item of data.data.permissions) {
          if (typeof item === 'string' && item.length > 0) {
            keys.push(item);
          }
        }
        setGranularPermissions(keys);
        return;
      }
      if (res.status === 401 || res.status === 403) {
        setGranularPermissions([]);
      }
    } catch {
      // Preserve existing granular permissions on transient network error
    }
  }, [token]);


  const hasGranularPermission = useCallback(
    (key: string): boolean => {
      if (!key || typeof key !== 'string' || key.length === 0) return false;
      return granularPermissions.includes(key);
    },
    [granularPermissions]
  );

  useEffect(() => {
    if (!token) {
      setEffectiveAccess(null);
      setGranularPermissions([]);
      try {
        localStorage.removeItem(EFFECTIVE_ACCESS_CACHE_KEY);
      } catch {}
      return;
    }
    if (!user) {
      return;
    }
    setEffectiveAccess((prev) => {
      if (prev && prev.user_id === user.id) return prev;
      if (String(user.role || '').trim().toLowerCase() === 'super admin') {
        return buildSuperAdminFallbackAccess(user);
      }
      return null;
    });
    void refreshEffectiveAccess();
    void refreshGranularPermissions();
  }, [user, token, refreshEffectiveAccess, refreshGranularPermissions]);

  // Validate session on mount or token change
  useEffect(() => {
    let isMounted = true;

    const validateSession = async () => {
      const storedToken = localStorage.getItem(TOKEN_KEY);
      if (!storedToken) {
        if (isMounted) {
          setUser(null);
          setToken(null);
          setIsLoading(false);
        }
        return;
      }

      try {
        const res = await authenticatedFetch('/api/auth/me', {
          headers: {
            Authorization: `Bearer ${storedToken}`,
          },
        });

        if (res.ok) {
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            const data = await res.json().catch(() => null);
            if (isMounted && data?.status === 'OK' && data.data?.user) {
              const loadedUser: AuthUser = data.data.user;
              setUser(loadedUser);
              setToken(storedToken);
              setEffectiveAccess((prev) => {
                if (prev && prev.user_id === loadedUser.id) return prev;
                if (String(loadedUser.role || '').trim().toLowerCase() === 'super admin') {
                  return buildSuperAdminFallbackAccess(loadedUser);
                }
                return prev;
              });
            } else {
              throw new Error('Invalid session response');
            }
          }
        } else if (res.status === 401 || res.status === 403) {
          // Token expired or invalid
          localStorage.removeItem(TOKEN_KEY);
          try {
            localStorage.removeItem(EFFECTIVE_ACCESS_CACHE_KEY);
          } catch {}
          if (isMounted) {
            setUser(null);
            setToken(null);
          }
        }
      } catch (err) {
        console.warn('Session verification note:', err);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };


    validateSession();

    return () => {
      isMounted = false;
    };
  }, []);

  const login = async (
    emailOrUsername: string,
    password: string
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: emailOrUsername, password }),
      });

      const contentType = res.headers.get('content-type') || '';
      let json: any = null;

      if (contentType.includes('application/json')) {
        try {
          json = await res.json();
        } catch {
          json = null;
        }
      }

      if (!res.ok) {
        if (res.status === 502 || res.status === 504) {
          return {
            success: false,
            message: 'Server cloud sedang memulai ulang atau kehabisan waktu respon (502/504). Mohon tunggu sekitar 30 detik lalu coba kembali.',
          };
        }
        if (res.status === 429) {
          return {
            success: false,
            message: 'Terlalu banyak percobaan permintaan dalam waktu singkat (429 Rate Limit). Mohon tunggu 1 menit lalu coba kembali.',
          };
        }
        if (res.status === 503 || res.status === 500) {
          return {
            success: false,
            message: json?.message || 'Layanan server sedang mengalami kendala sementara (500/503). Silakan coba sesaat lagi.',
          };
        }
        return {
          success: false,
          message: json?.message || `Gagal masuk ke sistem (Kode: ${res.status}). Periksa kembali email dan password Anda.`,
        };
      }

      if (json && json.status === 'OK' && json.data) {
        const { token: receivedToken, user: receivedUser } = json.data;
        localStorage.setItem(TOKEN_KEY, receivedToken);
        setToken(receivedToken);
        setUser(receivedUser);
        if (receivedUser && String(receivedUser.role || '').trim().toLowerCase() === 'super admin') {
          setEffectiveAccess(buildSuperAdminFallbackAccess(receivedUser));
        }
        return { success: true, message: json.message || 'Login berhasil' };
      } else {
        return {
          success: false,
          message: json?.message || 'Gagal masuk. Periksa kembali email dan password Anda.',
        };
      }
    } catch (err: any) {
      const msg = err?.message || '';
      return {
        success: false,
        message: msg.includes('Failed to fetch')
          ? 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda.'
          : (msg || 'Terjadi kesalahan koneksi ke server.'),
      };
    }
  };

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    try {
      localStorage.removeItem(EFFECTIVE_ACCESS_CACHE_KEY);
    } catch {}
    setToken(null);
    setUser(null);
    setEffectiveAccess(null);
    setGranularPermissions([]);
  };

  const updateSessionToken = (newToken: string, updatedUserPartial?: Partial<AuthUser>) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    if (updatedUserPartial) {
      setUser((prev) => (prev ? { ...prev, ...updatedUserPartial } : null));
    }
    // Do not manually trust new permissions; the useEffect below will refresh
    // from /api/auth/permissions using the new token once the state settles.
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(token && user),
        isLoading,
        login,
        logout,
        authFetch,
        updateSessionToken,
        effectiveAccess,
        refreshEffectiveAccess,
        granularPermissions,
        refreshGranularPermissions,
        hasGranularPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
