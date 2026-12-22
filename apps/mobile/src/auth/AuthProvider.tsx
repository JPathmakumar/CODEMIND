import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import { ApiError } from "../api/client";
import { clearSessionToken, getSessionToken, saveSessionToken } from "../api/session";
import { mobileApi } from "../api/mobile-api";
import type { AuthUser } from "./types";

interface AuthContextValue {
  user: AuthUser | null;
  initializing: boolean;
  initializationError: string | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (displayName: string, email: string, password: string) => Promise<string>;
  acceptTeamInvitation: (invitationId: string, email: string, password: string, code: string) => Promise<AuthUser>;
  changeEmail: (email: string, currentPassword: string) => Promise<string>;
  resendVerification: (email: string) => Promise<string>;
  verifyEmail: (token: string) => Promise<AuthUser>;
  forgotPassword: (email: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<string>;
  logout: () => Promise<void>;
  refresh: () => Promise<AuthUser | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [initializationError, setInitializationError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!await getSessionToken()) return null;
    try {
      const response = await mobileApi.request<{ user: AuthUser }>("/auth/me");
      if (!response.user) throw new ApiError("The API did not return an authenticated user.", 502);
      return response.user;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await clearSessionToken();
        return null;
      }
      throw error;
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const current = await loadSession();
      setUser(current);
      setInitializationError(null);
      return current;
    } catch (error) {
      setUser(null);
      setInitializationError(error instanceof Error ? error.message : "Could not check the current session.");
      return null;
    } finally {
      setInitializing(false);
    }
  }, [loadSession]);

  useEffect(() => {
    let active = true;
    async function initializeSession() {
      try {
        const current = await loadSession();
        if (!active) return;
        setUser(current);
        setInitializationError(null);
      } catch (error) {
        if (!active) return;
        setUser(null);
        setInitializationError(error instanceof Error ? error.message : "Could not check the current session.");
      } finally {
        if (active) setInitializing(false);
      }
    }
    void initializeSession();
    return () => { active = false; };
  }, [loadSession]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await mobileApi.request<{ user: AuthUser; sessionToken: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, client: "mobile" }),
    });
    if (!response.user) throw new ApiError("The API did not return a signed-in user.", 502);
    if (!response.sessionToken) throw new ApiError("The API did not issue a secure mobile session.", 502);
    try {
      await saveSessionToken(response.sessionToken);
    } catch (error) {
      throw new Error(error instanceof Error
        ? `Sign-in succeeded, but this device could not securely store the session: ${error.message}`
        : "Sign-in succeeded, but this device could not securely store the session.");
    }
    setUser(response.user);
    setInitializationError(null);
    return response.user;
  }, []);

  const register = useCallback(async (displayName: string, email: string, password: string) => {
    const response = await mobileApi.request<{ message?: string }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ displayName, email, password, client: "mobile" }),
    });
    return response.message ?? "Check your email for a verification link before signing in.";
  }, []);

  const acceptTeamInvitation = useCallback(async (invitationId: string, email: string, password: string, code: string) => {
    const response = await mobileApi.request<{ user: AuthUser; sessionToken: string }>("/team/accept", {
      method: "POST",
      body: JSON.stringify({ invitationId, email, password, code, client: "mobile" }),
    });
    if (!response.user || !response.sessionToken) throw new ApiError("Team activation did not create a secure mobile session.", 502);
    await saveSessionToken(response.sessionToken);
    setUser(response.user);
    setInitializationError(null);
    return response.user;
  }, []);

  const changeEmail = useCallback(async (email: string, currentPassword: string) => {
    const response = await mobileApi.request<{ message?: string }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ email, currentPassword, client: "mobile" }),
    });
    return response.message ?? "Check the new address for a verification link.";
  }, []);

  const resendVerification = useCallback(async (email: string) => {
    const response = await mobileApi.request<{ message?: string }>("/auth/resend-verification", {
      method: "POST",
      body: JSON.stringify({ email, client: "mobile" }),
    });
    return response.message ?? "If the account needs verification, check your inbox. Wait at least 60 seconds before requesting another link.";
  }, []);

  const verifyEmail = useCallback(async (token: string) => {
    const response = await mobileApi.request<{ user: AuthUser; sessionToken: string }>("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token, client: "mobile" }),
    });
    if (!response.user || !response.sessionToken) throw new ApiError("Email verification did not create a secure mobile session.", 502);
    await saveSessionToken(response.sessionToken);
    setUser(response.user);
    setInitializationError(null);
    return response.user;
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    const response = await mobileApi.request<{ message?: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email, client: "mobile" }),
    });
    return response.message ?? "If an account exists for that email, a password reset link has been sent.";
  }, []);

  const resetPassword = useCallback(async (token: string, password: string) => {
    const response = await mobileApi.request<{ message?: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    });
    return response.message ?? "Password updated. Please sign in.";
  }, []);

  const logout = useCallback(async () => {
    try {
      await mobileApi.request("/auth/logout", { method: "POST" });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    setUser(null);
    setInitializationError(null);
    try {
      await clearSessionToken();
    } catch (error) {
      throw new Error(error instanceof Error
        ? `You are signed out, but the saved session credential could not be removed: ${error.message}`
        : "You are signed out, but the saved session credential could not be removed.");
    }
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    initializing,
    initializationError,
    login,
    register,
    acceptTeamInvitation,
    changeEmail,
    resendVerification,
    verifyEmail,
    forgotPassword,
    resetPassword,
    logout,
    refresh,
  }), [user, initializing, initializationError, login, register, acceptTeamInvitation, changeEmail, resendVerification, verifyEmail, forgotPassword, resetPassword, logout, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider.");
  return value;
}
