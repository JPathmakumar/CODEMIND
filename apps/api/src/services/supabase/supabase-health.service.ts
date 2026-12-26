import { getSupabaseConfiguration } from "./supabase-configuration.service.js";

export type SupabaseConnectionStatus = "not_configured" | "configured" | "connected" | "connection_failed";

export interface SupabaseStatus {
  status: SupabaseConnectionStatus;
  detail: string;
  serviceRoleConfigured: boolean;
}

export async function checkSupabaseHealth(
  fetcher: typeof fetch = globalThis.fetch,
  probeConnection = true,
): Promise<SupabaseStatus> {
  const configuration = getSupabaseConfiguration();
  if (configuration.status === "not_configured") {
    const rawUrl = (process.env.SUPABASE_URL || "").trim();
    const rawAnonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
    const rawServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    if (rawUrl || rawAnonKey || rawServiceRoleKey) {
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
      detail: "Set SUPABASE_URL and SUPABASE_ANON_KEY on the API server to enable the optional integration.",
      serviceRoleConfigured: configuration.serviceRoleConfigured,
    };
  }

  if (!probeConnection) {
    return {
      status: "configured",
      detail: "Supabase server configuration is present; connectivity has not been checked.",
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
