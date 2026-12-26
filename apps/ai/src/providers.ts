import { GoogleGenAI } from "@google/genai";

export type AIProvider = "ollama" | "gemini";
export interface ChatTurn { role: "user" | "assistant"; content: string }
export interface ChatRequest {
  message: string;
  systemInstruction: string;
  history?: ChatTurn[];
  provider?: AIProvider;
  model?: string;
  repositoryContext?: string;
  geminiApiKey?: string;
}

export class AIProviderError extends Error {
  constructor(message: string, readonly code: string, readonly status = 502) {
    super(message);
    this.name = "AIProviderError";
  }
}

export async function askOllama(request: ChatRequest): Promise<{ reply: string; provider: "ollama"; model: string }> {
  const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
  const model = (request.model || process.env.OLLAMA_MODEL || "qwen2.5-coder:3b").trim();
  const messages = [
    { role: "system", content: request.systemInstruction },
    ...(request.history ?? []).slice(-16).map((turn) => ({ role: turn.role, content: turn.content })),
    { role: "user", content: request.repositoryContext ? `DEVELOPER QUESTION:\n${request.message}\n\nREPOSITORY SOURCE EVIDENCE:\n${request.repositoryContext}` : request.message },
  ];
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY}`;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages, stream: false }),
      signal: AbortSignal.timeout(Number(process.env.AI_REQUEST_TIMEOUT_MS || 600000)),
    });
  } catch (error) {
    throw new AIProviderError("Cannot reach the configured Ollama service.", "OLLAMA_UNAVAILABLE", 503);
  }
  const text = await response.text();
  let data: { message?: { content?: string }; error?: string } = {};
  try { data = JSON.parse(text); } catch { /* Ollama error bodies vary by version. */ }
  if (!response.ok) {
    const detail = data.error || text;
    if (/model .* not found|pull model/i.test(detail)) throw new AIProviderError(`Ollama model "${model}" is not installed.`, "OLLAMA_MODEL_MISSING", 503);
    throw new AIProviderError(detail.slice(0, 400) || "Ollama request failed.", "OLLAMA_FAILED", 502);
  }
  const reply = data.message?.content?.trim();
  if (!reply) throw new AIProviderError("Ollama returned an empty response.", "EMPTY_AI_RESPONSE", 502);
  return { reply, provider: "ollama", model };
}

export async function askGemini(request: ChatRequest): Promise<{ reply: string; provider: "gemini"; model: string }> {
  const apiKey = request.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AIProviderError("Gemini API key is not configured.", "GEMINI_API_KEY_MISSING", 503);
  const model = (request.model || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const ai = new GoogleGenAI({ apiKey });
  const historyText = (request.history ?? []).length
    ? `CONVERSATION HISTORY:\n${(request.history ?? []).map((turn) => `${turn.role.toUpperCase()}: ${turn.content}`).join("\n\n")}\n\n`
    : "";
  const response = await ai.models.generateContent({
    model,
    contents: `${historyText}${request.repositoryContext ? `DEVELOPER QUESTION:\n${request.message}\n\nREPOSITORY SOURCE EVIDENCE:\n${request.repositoryContext}` : request.message}`,
    config: { systemInstruction: request.systemInstruction },
  });
  const reply = response.text?.trim();
  if (!reply) throw new AIProviderError("Gemini returned an empty response.", "EMPTY_AI_RESPONSE", 502);
  return { reply, provider: "gemini", model };
}
