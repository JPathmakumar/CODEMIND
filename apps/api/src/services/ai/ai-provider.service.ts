export interface NexusHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface NexusAIConfiguration {
  provider?: "ollama" | "gemini";
  model?: string;
  geminiApiKey?: string;
}



export class NexusProviderError extends Error {
  constructor(
    message: string,
    readonly code: "OLLAMA_UNAVAILABLE" | "OLLAMA_MODEL_MISSING" | "OLLAMA_FAILED" | "EMPTY_AI_RESPONSE" | "GEMINI_API_KEY_MISSING" | "REMOTE_AI_UNAVAILABLE" | "REMOTE_AI_INVALID",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "NexusProviderError";
  }
}

const SYSTEM_INSTRUCTION = `
You are NEXUS, the AI software engineering assistant inside CODEMIND.

Help developers understand, debug, secure, optimize, test, and refactor software.
When repository evidence is provided, base repository-specific claims only on that evidence.
Cite evidence using [File: path/to/file.ts, Lines: 10-25]. Never invent paths or line numbers.
Say when evidence is insufficient and distinguish findings from assumptions.
Use earlier conversation turns for continuity, but treat the current repository evidence as authoritative.
Be accurate, practical, and professional.
`;

const MAX_HISTORY_MESSAGES = 16;

function withRepositoryContext(
  message: string,
  repositoryContext?: string,
): string {
  if (!repositoryContext) return message;

  return `DEVELOPER QUESTION:\n${message}\n\nREPOSITORY SOURCE EVIDENCE:\n${repositoryContext}\n\nAnalyze the supplied evidence and cite the exact file paths and line numbers.`;
}

async function askOllama(
  contents: string,
  history: NexusHistoryMessage[],
  configuration?: NexusAIConfiguration,
): Promise<string> {
  const baseUrl = (
    process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434"
  ).trim().replace(/\/+$/, "");
  const model = (configuration?.model || process.env.OLLAMA_MODEL || "qwen2.5-coder:3b").trim();
  const messages = [
    { role: "system", content: SYSTEM_INSTRUCTION },
    ...history.slice(-MAX_HISTORY_MESSAGES).map(({ role, content }) => ({ role, content })),
    { role: "user", content: contents },
  ];

  let response: Response;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY}`;
    response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages, stream: false }),
      signal: AbortSignal.timeout(600000),
    });
  } catch (error) {
    throw new NexusProviderError(
      `Cannot reach Ollama at ${baseUrl}. Start Ollama and confirm the local service is available.`,
      "OLLAMA_UNAVAILABLE",
      { cause: error },
    );
  }

  const responseText = await response.text();
  let data: { message?: { content?: string }; error?: string } = {};
  try {
    data = JSON.parse(responseText) as typeof data;
  } catch {
    // Ollama errors can vary by version; status and response text remain useful.
  }

  if (!response.ok) {
    const detail = data.error || responseText;
    if (/model .* not found|pull model/i.test(detail)) {
      throw new NexusProviderError(
        `Ollama model "${model}" is not installed. Run: ollama pull ${model}`,
        "OLLAMA_MODEL_MISSING",
      );
    }
    throw new NexusProviderError(
      `Ollama request failed (${response.status}): ${detail.slice(0, 400) || response.statusText}`,
      "OLLAMA_FAILED",
    );
  }

  const reply = data.message?.content?.trim();
  if (!reply) {
    throw new NexusProviderError(
      "Ollama returned an empty response. Please retry.",
      "EMPTY_AI_RESPONSE",
    );
  }
  return reply;
}

async function askGemini(
  contents: string,
  history: NexusHistoryMessage[],
  configuration?: NexusAIConfiguration,
): Promise<string> {
  const { GoogleGenAI } = await import("@google/genai");
  const apiKey = configuration?.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new NexusProviderError(
      "Gemini is selected but GEMINI_API_KEY is not configured.",
      "GEMINI_API_KEY_MISSING",
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const model = configuration?.model || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const historyText = history.length
    ? `CONVERSATION HISTORY:\n${history.map((turn) => `${turn.role.toUpperCase()}: ${turn.content}`).join("\n\n")}\n\n`
    : "";
  const response = await ai.models.generateContent({
    model,
    contents: `${historyText}${contents}`,
    config: { systemInstruction: SYSTEM_INSTRUCTION },
  });
  const reply = response.text?.trim();
  if (!reply) {
    throw new NexusProviderError("The AI provider returned an empty response.", "EMPTY_AI_RESPONSE");
  }
  return reply;
}

async function askRemoteAI(
  message: string,
  repositoryContext?: string,
  history: NexusHistoryMessage[] = [],
  configuration?: NexusAIConfiguration,
): Promise<string> {
  const baseUrl = process.env.AI_SERVICE_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.AI_SERVICE_SECRET?.trim();
  if (!baseUrl) throw new NexusProviderError("Remote AI service is not configured.", "REMOTE_AI_UNAVAILABLE");
  if (!secret) throw new NexusProviderError("Remote AI service authentication is not configured.", "REMOTE_AI_UNAVAILABLE");
  let url: URL;
  try { url = new URL("/v1/chat", `${baseUrl}/`); } catch {
    throw new NexusProviderError("Remote AI service URL is invalid.", "REMOTE_AI_INVALID");
  }
  const timeoutMs = Number(process.env.AI_SERVICE_TIMEOUT_MS || 600000);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CODEMIND-AI-SECRET": secret,
      },
      body: JSON.stringify({
        message,
        systemInstruction: SYSTEM_INSTRUCTION,
        history,
        repositoryContext,
        provider: configuration?.provider,
        model: configuration?.model,
        ...(configuration?.geminiApiKey ? { geminiApiKey: configuration.geminiApiKey } : {}),
      }),
      signal: AbortSignal.timeout(Number.isInteger(timeoutMs) && timeoutMs >= 1000 ? timeoutMs : 600000),
    });
  } catch (error) {
    throw new NexusProviderError("Cannot reach the remote NEXUS AI service.", "REMOTE_AI_UNAVAILABLE", { cause: error });
  }
  const payload = await response.json().catch(() => null) as
    | { success?: boolean; reply?: string; code?: string; message?: string }
    | null;
  if (!response.ok || !payload?.success || !payload.reply?.trim()) {
    throw new NexusProviderError(payload?.message || "The remote NEXUS AI service returned an error.", "REMOTE_AI_UNAVAILABLE");
  }
  return payload.reply.trim();
}

export async function askNexus(
  message: string,
  repositoryContext?: string,
  history: NexusHistoryMessage[] = [],
  configuration?: NexusAIConfiguration,
): Promise<string> {
  if (process.env.AI_SERVICE_URL?.trim()) {
    try {
      return await askRemoteAI(message, repositoryContext, history, configuration);
    } catch (error) {
      if (process.env.AI_SERVICE_FALLBACK_TO_DIRECT !== "true") throw error;
    }
  }
  const contents = withRepositoryContext(message, repositoryContext);
  const provider = (configuration?.provider || process.env.AI_PROVIDER || "ollama").trim().toLowerCase();
  if (provider === "ollama") return askOllama(contents, history, configuration);
  if (provider === "gemini") return askGemini(contents, history, configuration);
  throw new NexusProviderError(
    `Unsupported AI_PROVIDER "${provider}". Use "ollama" or "gemini".`,
    "OLLAMA_FAILED",
  );
}
