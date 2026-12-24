import { createContext } from "react";

export interface AuthUser {
  id: string;
  email: string;
  role?: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER";
  teamRole?: "OWNER" | "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER" | null;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<AuthUser | null>;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
