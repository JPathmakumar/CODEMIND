import { prisma } from "../../lib/prisma.js";
import { decryptAccountCredential } from "../account-credential.service.js";

export type AccountAIProvider = "ollama" | "gemini";
export interface AccountAIConfiguration {
  provider: AccountAIProvider;
  model?: string;
  geminiApiKey?: string;
}

export async function getAccountAIConfiguration(userId: string): Promise<AccountAIConfiguration | undefined> {
  const settings = await prisma.accountSettings.findUnique({
    where: { userId },
    select: {
      aiProvider: true,
      aiModel: true,
      geminiApiKeyCiphertext: true,
      geminiApiKeyIv: true,
      geminiApiKeyAuthTag: true,
    },
  });
  if (!settings) return undefined;
  const provider: AccountAIProvider = settings.aiProvider === "gemini" ? "gemini" : "ollama";
  const encrypted = settings.geminiApiKeyCiphertext && settings.geminiApiKeyIv && settings.geminiApiKeyAuthTag
    ? { ciphertext: settings.geminiApiKeyCiphertext, iv: settings.geminiApiKeyIv, authTag: settings.geminiApiKeyAuthTag }
    : undefined;
  return {
    provider,
    ...(settings.aiModel ? { model: settings.aiModel } : {}),
    ...(encrypted ? { geminiApiKey: decryptAccountCredential(encrypted) } : {}),
  };
}
