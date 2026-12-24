import { getAccountAIConfiguration, type AccountAIProvider } from "./account-ai-configuration.service.js";

const ollamaBaseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").trim().replace(/\/+$/, "");

export async function discoverAIModels(provider: AccountAIProvider, userId: string): Promise<string[]> {
  if (provider === "ollama") {
    let response: Response;
    try {
      response = await fetch(`${ollamaBaseUrl}/api/tags`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new Error("Ollama could not be reached at the API server's configured endpoint.");
    }
    if (!response.ok) throw new Error(`Ollama model discovery failed (${response.status}).`);
    const data = await response.json() as { models?: Array<{ name?: string; model?: string }> };
    return (data.models ?? []).map((model) => model.name ?? model.model).filter((name): name is string => Boolean(name));
  }

  const accountConfig = await getAccountAIConfiguration(userId);
  const apiKey = accountConfig?.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Configure a Gemini API key to list available Gemini models.");
  let response: Response;
  try {
    response = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error("Google AI could not be reached.");
  }
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403
    ? "The Gemini API key was rejected or lacks permission."
    : `Gemini model discovery failed (${response.status}).`);
  const data = await response.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
  return (data.models ?? [])
    .filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
    .map((model) => model.name?.replace(/^models\//, ""))
    .filter((name): name is string => Boolean(name));
}
