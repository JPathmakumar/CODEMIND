import { prisma } from "../../lib/prisma.js";
import type { AccountAIProvider } from "../ai/account-ai-configuration.service.js";

export interface UserPreferencesPatch {
  theme?: "light" | "dark" | "system";
  editor?: Record<string, unknown>;
}

export async function ensureUserSettings(userId: string) {
  const provider: AccountAIProvider = process.env.AI_PROVIDER?.trim().toLowerCase() === "gemini" ? "gemini" : "ollama";
  return prisma.accountSettings.upsert({
    where: { userId },
    create: {
      userId,
      aiProvider: provider,
      aiModel: provider === "gemini" ? process.env.GEMINI_MODEL?.trim() || null : process.env.OLLAMA_MODEL?.trim() || null,
    },
    update: {},
  });
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function updateUserPreferences(userId: string, patch: UserPreferencesPatch) {
  const current = await ensureUserSettings(userId);
  const oldPreferences = objectValue(current.preferences);
  const preferences = {
    ...oldPreferences,
    ...(patch.theme ? { theme: patch.theme } : {}),
    ...(patch.editor ? { editor: { ...objectValue(oldPreferences.editor), ...patch.editor } } : {}),
  };
  await prisma.accountSettings.update({
    where: { userId },
    data: { preferences: JSON.parse(JSON.stringify(preferences)) },
  });
  return preferences;
}
