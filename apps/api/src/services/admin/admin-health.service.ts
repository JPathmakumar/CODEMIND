import { checkApiDependencies } from "../health/health.service.js";

export async function getPlatformHealth() {
  const { database, supabase } = await checkApiDependencies();
  const provider = (process.env.AI_PROVIDER || "ollama").toLowerCase();
  let ollama: "available" | "unavailable" | "not_configured" = "not_configured";
  if (process.env.OLLAMA_BASE_URL) {
    try {
      const base = process.env.OLLAMA_BASE_URL.replace(/\/$/, "");
      const response = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
      ollama = response.ok ? "available" : "unavailable";
    } catch {
      ollama = "unavailable";
    }
  }
  return {
    api: "operational",
    database,
    supabase,
    aiProviders: {
      configuredDefault: provider,
      ollama,
      gemini: process.env.GEMINI_API_KEY ? "configured" : "not_configured",
    },
    integrations: {
      resend: process.env.RESEND_API_KEY && (process.env.EMAIL_FROM || process.env.AUTH_EMAIL_FROM) ? "configured" : "not_configured",
      github: process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? "configured" : "not_configured",
      sandbox: process.env.VERCEL_TOKEN || process.env.VERCEL_OIDC_TOKEN ? "configured" : "not_configured",
    },
    applicationUptimeSeconds: Math.floor(process.uptime()),
    processMemoryBytes: process.memoryUsage().rss,
    webApplication: "not_measured_by_api",
    mobileNetworkReachability: "not_measured_by_api",
    backgroundJobs: "not_configured",
    apiRequestVolume: null,
  };
}
