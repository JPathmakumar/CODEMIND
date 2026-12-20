import type { EditorPreferences } from "../pages/editor-preferences";

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

export type ThemePreference = "light" | "dark" | "system";
export interface SettingsProfile {
  id: string;
  email: string;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  bio: string | null;
  emailVerifiedAt: string | null;
  createdAt: string;
}
export interface SettingsSnapshot {
  profile: SettingsProfile;
  preferences: { theme?: ThemePreference; editor?: Partial<EditorPreferences> };
  connections: {
    github: { username: string; createdAt: string; updatedAt: string } | null;
    netlify: { siteName: string; siteUrl: string; createdAt: string; updatedAt: string } | null;
  };
  security: { hasPassword: boolean };
  ai: {
    provider: "ollama" | "gemini";
    model: string | null;
    ollamaEndpoint: string;
    geminiConfigured: boolean;
    geminiCredentialSource: "account" | "server" | null;
  };
  capabilities: { billing: boolean; twoFactorAuthentication: boolean; notificationPreferences: boolean };
}

export async function accountSettingsRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured.");
  const response = await fetch(`${API_URL}/settings${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string };
  if (!response.ok || !payload.success) {
    throw new Error(payload.message || `Settings request failed (${response.status}).`);
  }
  return payload as T;
}

export function applyThemePreference(theme: ThemePreference) {
  const useDark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = useDark ? "dark" : "light";
  localStorage.setItem("codemind-theme", theme);
  window.dispatchEvent(new CustomEvent("codemind-theme-change", { detail: theme }));
}

export function currentThemePreference(): ThemePreference {
  const value = localStorage.getItem("codemind-theme");
  return value === "dark" || value === "system" ? value : "light";
}
