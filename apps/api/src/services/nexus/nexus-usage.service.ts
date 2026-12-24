import { prisma } from "../../lib/prisma.js";
import { askNexus, type NexusHistoryMessage } from "../ai/ai-provider.service.js";
import type { AccountAIConfiguration } from "../ai/account-ai-configuration.service.js";

export async function askNexusAndTrack(
  userId: string,
  message: string,
  context?: string,
  history?: NexusHistoryMessage[],
  configuration?: AccountAIConfiguration,
) {
  const startedAt = Date.now();
  let status = "SUCCESS";
  try {
    return await askNexus(message, context, history, configuration);
  } catch (error) {
    status = "FAILED";
    throw error;
  } finally {
    try {
      const provider = configuration?.provider ?? process.env.AI_PROVIDER ?? "ollama";
      await prisma.aIRequest.create({
        data: {
          userId,
          provider,
          model: configuration?.model ?? (provider.toLowerCase() === "gemini" ? process.env.GEMINI_MODEL : process.env.OLLAMA_MODEL) ?? "default",
          status,
          responseTimeMs: Date.now() - startedAt,
        },
      });
    } catch (error) {
      console.error("NEXUS usage metric could not be recorded:", error instanceof Error ? error.name : "UnknownError");
    }
  }
}
