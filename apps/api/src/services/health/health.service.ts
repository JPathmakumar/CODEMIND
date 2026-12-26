import { checkDatabaseHealth } from "./database-health.service.js";
import { checkSupabaseHealth } from "../supabase/supabase-health.service.js";

export async function checkApiDependencies() {
  const [database, supabase, ai] = await Promise.all([
    checkDatabaseHealth(),
    checkSupabaseHealth(),
    checkRemoteAIHealth(),
  ]);
  return { database, supabase, ai };
}

async function checkRemoteAIHealth() {
  const baseUrl = process.env.AI_SERVICE_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) return { status: "not_configured" as const, remote: false };
  const secret = process.env.AI_SERVICE_SECRET?.trim();
  if (!secret) return { status: "misconfigured" as const, remote: true };
  try {
    const startedAt = Date.now();
    const response = await fetch(`${baseUrl}/health`, {
      headers: { "X-CODEMIND-AI-SECRET": secret },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { status: "unavailable" as const, remote: true, responseTimeMs: Date.now() - startedAt };
    return { status: "connected" as const, remote: true, responseTimeMs: Date.now() - startedAt };
  } catch {
    return { status: "unavailable" as const, remote: true };
  }
}
