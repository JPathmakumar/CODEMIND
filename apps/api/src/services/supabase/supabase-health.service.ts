import { getSupabaseConfiguration } from "./supabase-configuration.service.js";

export type SupabaseConnectionStatus = "not_configured" | "configured" | "connected" | "connection_failed";

export interface SupabaseStatus {
  status: SupabaseConnectionStatus;
  detail: string;
  serviceRoleConfigured: boolean;
}

export async function checkSupabaseHealth(fetcher: typeof fetch = globalThis.fetch): Promise<SupabaseStatus> {
  const configuration = getSupabaseConfiguration();
  if (configuration.status === "not_configured") {
    const rawUrl = (process.env.SUPABASE_URL || "").trim();
    const rawAnonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
    if (rawUrl || rawAnonKey) {
      return {
        status: "connection_failed",
        detail: rawUrl && !configuration.url
          ? "The Supabase Project URL is invalid."
          : "Supabase URL and anon/public key must both be configured.",
        serviceRoleConfigured: configuration.serviceRoleConfigured,
      };
    }
    return {
      status: "not_configured",
      detail: "Set SUPABASE_URL and SUPABASE_ANON_KEY on the API server or EXPO_PUBLIC values on Expo.",
      serviceRoleConfigured: configuration.serviceRoleConfigured,
    };
  }

  const anonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
  try {
    const response = await fetcher(`${configuration.url}/auth/v1/settings`, {
      method: "GET",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      return {
        status: "connection_failed",
        detail: `Supabase rejected the configuration (${response.status}).`,
        serviceRoleConfigured: configuration.serviceRoleConfigured,
      };
    }
    return {
      status: "connected",
      detail: "Supabase public configuration responded successfully.",
      serviceRoleConfigured: configuration.serviceRoleConfigured,
    };
  } catch {
    return {
      status: "connection_failed",
      detail: "Supabase could not be reached or the health request timed out.",
      serviceRoleConfigured: configuration.serviceRoleConfigured,
    };
  }
}
