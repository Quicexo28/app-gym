/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { loadJSON, removeKey, saveJSON, setStorageAccount, storageAccount } from "../lib/storage";

import {
  ApiError,
  authApple,
  authGuest,
  authGoogle,
  authLogin,
  authRegister,
  backendPlanToLabel,
  getMe,
  setApiToken,
  setUnauthorizedHandler,
  type AppleLoginExtras,
  type AuthResponse,
  type AuthUser,
  type PlanLabel,
} from "../api";

type AuthSession = {
  token: string;
  user: AuthUser;
};

type AuthContextValue = {
  ready: boolean;
  session: AuthSession | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  planLabel: PlanLabel | null;
  sessionExpired: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string, acceptedLegalVersion?: string) => Promise<void>;
  loginWithApple: (identityToken: string, extras?: AppleLoginExtras) => Promise<void>;
  loginAsGuest: () => Promise<void>;
  register: (email: string, password: string, phoneNumber?: string, acceptedLegalVersion?: string) => Promise<void>;
  refreshMe: () => Promise<void>;
  logout: () => void;
};

const KEY = "coach_ai_auth_v1";
const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredSession(): AuthSession | null {
  const parsed = loadJSON<Partial<AuthSession> | null>(KEY, null);
  if (!parsed?.token || !parsed.user) return null;
  return {
    token: parsed.token,
    user: parsed.user,
  };
}

function persistSession(session: AuthSession | null): void {
  if (!session) {
    removeKey(KEY);
    return;
  }
  saveJSON(KEY, session);
}

function toSession(payload: AuthResponse): AuthSession {
  return {
    token: payload.token.access_token,
    user: payload.user,
  };
}

// Lecturas del API que guarda el service worker (`vite.config.ts`, caché "api-get"). Van por
// dirección, no por cuenta: sin señal, la cuenta siguiente vería las de la anterior.
function clearApiReadCache(): void {
  if (typeof caches === "undefined") return;
  caches.delete("api-get").catch((err: unknown) => {
    console.warn("No se pudo borrar la caché de lecturas del API", err);
  });
}

/** Cambia la cuenta dueña de los datos guardados en el teléfono (ver `lib/storage.ts`). */
function switchStorageAccount(session: AuthSession | null): void {
  const next = session?.user.id ?? null;
  if (next === storageAccount()) return;
  clearApiReadCache();
  setStorageAccount(next);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => {
    const stored = readStoredSession();
    // Antes de que el resto de la app lea sus datos guardados: deben ser los de esta cuenta.
    setStorageAccount(stored?.user.id ?? null);
    return stored;
  });
  const [ready, setReady] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const hasSessionRef = useRef(false);

  const syncSession = useCallback((next: AuthSession | null) => {
    switchStorageAccount(next);
    setSession(next);
    persistSession(next);
    setApiToken(next?.token ?? null);
    hasSessionRef.current = !!next?.token;
    if (next) setSessionExpired(false);
  }, []);

  // Cualquier 401 con token vigente = sesión vencida (dura 24h y no hay refresh):
  // se cierra sola para caer en /login en vez de dejar cada pantalla en error.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!hasSessionRef.current) return;
      hasSessionRef.current = false;
      setSessionExpired(true);
      syncSession(null);
    });
    return () => setUnauthorizedHandler(null);
  }, [syncSession]);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      const existing = readStoredSession();
      if (!existing) {
        syncSession(null);
        if (!cancelled) setReady(true);
        return;
      }

      syncSession(existing);
      try {
        const user = await getMe();
        if (cancelled) return;
        syncSession({ token: existing.token, user });
      } catch (err) {
        if (cancelled) return;
        // Solo cerrar sesión si el token fue rechazado; en fallo de red se conserva.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          syncSession(null);
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    };

    boot();
    return () => {
      cancelled = true;
    };
  }, [syncSession]);

  const login = useCallback(
    async (identifier: string, password: string) => {
      const payload = await authLogin(identifier, password);
      syncSession(toSession(payload));
    },
    [syncSession],
  );

  const loginWithGoogle = useCallback(
    async (idToken: string, acceptedLegalVersion?: string) => {
      const payload = await authGoogle(idToken, acceptedLegalVersion);
      syncSession(toSession(payload));
    },
    [syncSession],
  );

  const loginWithApple = useCallback(
    async (identityToken: string, extras?: AppleLoginExtras) => {
      const payload = await authApple(identityToken, extras);
      syncSession(toSession(payload));
    },
    [syncSession],
  );

  const loginAsGuest = useCallback(async () => {
    const payload = await authGuest();
    syncSession(toSession(payload));
  }, [syncSession]);

  const register = useCallback(
    async (email: string, password: string, phoneNumber?: string, acceptedLegalVersion?: string) => {
      const payload = await authRegister(email, password, phoneNumber, acceptedLegalVersion);
      syncSession(toSession(payload));
    },
    [syncSession],
  );

  const token = session?.token;
  const refreshMe = useCallback(async () => {
    if (!token) return;
    const user = await getMe();
    syncSession({ token, user });
  }, [token, syncSession]);

  const logout = useCallback(() => {
    syncSession(null);
  }, [syncSession]);

  const value = useMemo<AuthContextValue>(() => {
    const user = session?.user ?? null;
    return {
      ready,
      session,
      user,
      isAuthenticated: !!session?.token,
      isAdmin: user?.role === "admin",
      planLabel: user ? backendPlanToLabel(user.plan) : null,
      sessionExpired,
      login,
      loginWithGoogle,
      loginWithApple,
      loginAsGuest,
      register,
      refreshMe,
      logout,
    };
  }, [ready, session, sessionExpired, login, loginWithGoogle, loginWithApple, loginAsGuest, register, refreshMe, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
