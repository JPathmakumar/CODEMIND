import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

export interface AuthUser {
  id: string;
  email: string;
  role?: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER";
  teamRole?: "OWNER" | "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER" | null;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}
interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<AuthUser | null>;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}
const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
const AuthContext = createContext<AuthContextValue | null>(null);

export async function authRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured. Set VITE_API_URL in the frontend deployment environment.");
  const response = await fetch(`${API_URL}/auth${path}`, {
    ...init, credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string; user?: T };
  if (!response.ok || !payload.success) {
    const error = new Error(payload.message || `Authentication request failed (${response.status}).`);
    Object.assign(error, { status: response.status, code: (payload as { code?: string }).code });
    throw error;
  }
  return (payload.user ?? payload) as T;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try { const current = await authRequest<AuthUser>("/me"); setUser(current); return current; }
    catch { setUser(null); return null; }
    finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);
  const value = useMemo<AuthContextValue>(() => ({
    user, loading, refresh,
    async login(email, password) {
      const current = await authRequest<AuthUser>("/login", { method: "POST", body: JSON.stringify({ email, password }) });
      setUser(current); return current;
    },
    async logout() {
      await authRequest<void>("/logout", { method: "POST" });
      setUser(null);
      navigate("/", { replace: true });
    },
  }), [user, loading, navigate]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider.");
  return value;
}
