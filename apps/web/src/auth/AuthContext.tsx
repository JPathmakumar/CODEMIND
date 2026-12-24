import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { authRequest } from "./auth-request";
import { AuthContext, type AuthContextValue, type AuthUser } from "./auth-context";

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try { const current = await authRequest<AuthUser>("/me"); setUser(current); return current; }
    catch { setUser(null); return null; }
    finally { setLoading(false); }
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const current = await authRequest<AuthUser>("/me");
        if (active) setUser(current);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);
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
