import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();

function validSupabaseUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

const validatedSupabaseUrl = validSupabaseUrl(supabaseUrl);

export type MobileSupabaseStatus = {
  status: "not_configured" | "configured" | "connected" | "connection_failed";
  detail: string;
};

export const supabase: SupabaseClient | null =
  validatedSupabaseUrl && supabaseAnonKey
    ? createClient(validatedSupabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

export function getMobileSupabaseStatus(): MobileSupabaseStatus {
  if (!supabaseUrl || !supabaseAnonKey) {
    return { status: "not_configured", detail: "Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to enable the optional client." };
  }
  if (!validatedSupabaseUrl) {
    return { status: "connection_failed", detail: "The Supabase Project URL is invalid." };
  }
  return { status: "configured", detail: "The public Supabase client is initialized." };
}

export async function checkMobileSupabaseConnection(fetcher: typeof fetch = globalThis.fetch): Promise<MobileSupabaseStatus> {
  if (!supabase || !validatedSupabaseUrl || !supabaseAnonKey) return getMobileSupabaseStatus();
  try {
    const response = await fetcher(`${validatedSupabaseUrl}/auth/v1/settings`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
    });
    return response.ok
      ? { status: "connected", detail: "Supabase public configuration responded successfully." }
      : { status: "connection_failed", detail: `Supabase rejected the configuration (${response.status}).` };
  } catch {
    return { status: "connection_failed", detail: "Supabase could not be reached or the health request timed out." };
  }
}

