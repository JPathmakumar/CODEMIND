export type SupabaseConfigurationStatus = "not_configured" | "configured";

export interface SupabaseConfiguration {
  status: SupabaseConfigurationStatus;
  url: string | null;
  anonKeyConfigured: boolean;
  serviceRoleConfigured: boolean;
}

function validSupabaseUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function getSupabaseConfiguration(): SupabaseConfiguration {
  const url = validSupabaseUrl(process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL);
  const anonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const configured = Boolean(url && anonKey);
  return {
    status: configured ? "configured" : "not_configured",
    url,
    anonKeyConfigured: Boolean(anonKey),
    serviceRoleConfigured: Boolean(serviceRoleKey),
  };
}
