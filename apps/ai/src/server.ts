import express from "express";
import { z } from "zod";
import { AIProviderError, askGemini, askOllama, type AIProvider, type ChatRequest } from "./providers.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

const chatSchema = z.object({
  message: z.string().trim().min(1).max(10000),
  systemInstruction: z.string().max(10000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(10000) })).max(16).optional(),
  repositoryContext: z.string().max(50000).optional(),
  provider: z.enum(["ollama", "gemini"]).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  geminiApiKey: z.string().trim().min(16).max(512).optional(),
}).strict();

const usage = { requests: 0, failures: 0, startedAt: new Date().toISOString() };

function authenticate(req: express.Request, res: express.Response, next: express.NextFunction) {
  const secret = process.env.AI_SERVICE_SECRET?.trim();
  if (secret && req.header("X-CODEMIND-AI-SECRET") !== secret) {
    return res.status(401).json({ success: false, code: "AI_SERVICE_UNAUTHORIZED", message: "Internal AI authentication failed." });
  }
  if (!secret && process.env.NODE_ENV === "production") {
    return res.status(503).json({ success: false, code: "AI_SERVICE_NOT_CONFIGURED", message: "Internal AI service authentication is not configured." });
  }
  return next();
}

async function askWithFallback(request: ChatRequest) {
  const primary = request.provider || (process.env.AI_PROVIDER === "gemini" ? "gemini" : "ollama");
  const fallback = (process.env.AI_FALLBACK_PROVIDERS || "")
    .split(",").map((value) => value.trim().toLowerCase()).filter((value): value is AIProvider => value === "ollama" || value === "gemini");
  const providers = [...new Set([primary, ...fallback])];
  let lastError: unknown;
  for (const provider of providers) {
    try {
      return provider === "gemini" ? await askGemini({ ...request, provider }) : await askOllama({ ...request, provider });
    } catch (error) {
      lastError = error;
      if (error instanceof AIProviderError && (error.code === "GEMINI_API_KEY_MISSING" || error.code === "OLLAMA_MODEL_MISSING")) continue;
    }
  }
  throw lastError;
}

app.get("/health", (_req, res) => {
  res.json({ success: true, status: "operational", providers: {
    ollama: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
    gemini: Boolean(process.env.GEMINI_API_KEY),
  }, usage });
});

app.post("/v1/chat", authenticate, async (req, res) => {
  const body = chatSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, code: "INVALID_AI_REQUEST", message: "The AI request is invalid." });
  usage.requests += 1;
  try {
    const result = await askWithFallback(body.data);
    return res.json({ success: true, ...result });
  } catch (error) {
    usage.failures += 1;
    if (error instanceof AIProviderError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    return res.status(500).json({ success: false, code: "AI_REQUEST_FAILED", message: "The AI provider could not complete the request." });
  }
});

app.post("/v1/chat/stream", authenticate, async (req, res) => {
  const body = chatSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, code: "INVALID_AI_REQUEST", message: "The AI request is invalid." });
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  usage.requests += 1;
  try {
    const result = await askWithFallback(body.data);
    res.write(`data: ${JSON.stringify({ delta: result.reply })}\n\n`);
    res.write("data: [DONE]\n\n");
  } catch (error) {
    usage.failures += 1;
    const code = error instanceof AIProviderError ? error.code : "AI_REQUEST_FAILED";
    res.write(`data: ${JSON.stringify({ error: code })}\n\n`);
  }
  res.end();
});

const port = Number(process.env.PORT || 4100);
const host = process.env.AI_SERVICE_HOST?.trim() || "127.0.0.1";
app.listen(port, host, () => {
  console.log(`CODEMIND AI service listening on configured host:${port}`);
});
