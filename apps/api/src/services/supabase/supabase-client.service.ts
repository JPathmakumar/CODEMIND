import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfiguration } from "./supabase-configuration.service.js";

export class SupabaseServiceError extends Error {
  constructor(
    readonly code: "SUPABASE_NOT_CONFIGURED" | "STORAGE_NOT_CONFIGURED" | "STORAGE_OPERATION_FAILED" | "INVALID_STORAGE_PATH",
    message: string,
    readonly status = 503,
  ) {
    super(message);
    this.name = "SupabaseServiceError";
  }
}

export function createSupabaseStorageAdminClient(): SupabaseClient {
  const configuration = getSupabaseConfiguration();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (configuration.status !== "configured" || !configuration.url) {
    throw new SupabaseServiceError("SUPABASE_NOT_CONFIGURED", "Supabase public configuration is not available.");
  }
  if (!serviceRoleKey) {
    throw new SupabaseServiceError("STORAGE_NOT_CONFIGURED", "Server-side Supabase Storage is not configured.");
  }
  return createClient(configuration.url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
