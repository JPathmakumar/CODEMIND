import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { z } from "zod";
import { hashToken, ownerId, requireAuth, sessionCookie } from "../auth.js";
import { sessionTokenFromHeaders } from "../utils/session-token.js";
import { prisma } from "../lib/prisma.js";
import { askNexus } from "../services/ai.service.js";
import { encryptAccountCredential } from "../services/account-credential.service.js";
import { decryptGitHubToken, getGitHubIdentity, revokeGitHubToken } from "../services/github-oauth.service.js";
import { getAccountAIConfiguration, type AccountAIProvider } from "../services/account-settings.service.js";
import { isPlatformOwner } from "../services/platform-owner.js";
import { verifyPassword, hashPassword } from "../services/password.service.js";

const router = Router();
const repositoryStorage = fileURLToPath(new URL("../../storage/repositories/", import.meta.url));
const usernameSchema = z.string().trim().toLowerCase().min(3).max(30).regex(/^[a-z0-9_]+$/).nullable();
const profileSchema = z.object({
  displayName: z.string().trim().max(80).nullable(),
  username: usernameSchema,
  avatarUrl: z.string().trim().url().max(2048).nullable().refine((value) => {
    if (!value) return true;
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  }, "Avatar URL must use HTTPS."),
  bio: z.string().trim().max(500).nullable(),
}).strict();
const editorPreferencesSchema = z.object({
  fontSize: z.number().int().min(10).max(32),
  tabSize: z.number().int().min(1).max(8),
  wordWrap: z.enum(["off", "on"]),
  minimap: z.boolean(),
  formatOnSave: z.boolean(),
  spellCheck: z.boolean(),
  autocomplete: z.boolean(),
}).strict();
const preferencesSchema = z.object({
  theme: z.enum(["light", "dark", "system"]).optional(),
  editor: editorPreferencesSchema.partial().optional(),
}).strict();
const aiSelectionSchema = z.object({
  provider: z.enum(["ollama", "gemini"]),
  model: z.string().trim().min(1).max(120),
}).strict();
const apiKeySchema = z.object({ apiKey: z.string().trim().min(16).max(512) }).strict();
const passwordSchema = z.object({
  currentPassword: z.string().max(128).optional(),
  newPassword: z.string().min(12).max(128),
}).strict();
const deleteSchema = z.object({
  confirmation: z.literal("DELETE MY ACCOUNT"),
  password: z.string().max(128).optional(),
}).strict();
const apiBaseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").trim().replace(/\/+$/, "");

function sessionToken(req: import("express").Request) {
  return sessionTokenFromHeaders(req.headers.cookie, req.headers.authorization);
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeWorkspaceFiles(value: unknown) {
  const files = asObject(value);
  const exportFiles: Record<string, string> = {};
  for (const [filePath, content] of Object.entries(files)) {
    if (/(^|\/)\.env(?:$|\.(?!example(?:$|\.)))/i.test(filePath) ||
      filePath.split("/").some((part) => [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase())) ||
      /\.(?:pem|p12|pfx|key)$/i.test(filePath)) continue;
    if (typeof content === "string") exportFiles[filePath] = content;
  }
  return exportFiles;
}

async function ensureAccountSettings(userId: string) {
  const provider = process.env.AI_PROVIDER?.trim().toLowerCase() === "gemini" ? "gemini" : "ollama";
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

async function providerModels(provider: AccountAIProvider, userId: string) {
  if (provider === "ollama") {
    let response: Response;
    try {
      response = await fetch(`${apiBaseUrl}/api/tags`, { signal: AbortSignal.timeout(8000) });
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
  const data = await response.json() as { models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }> };
  return (data.models ?? [])
    .filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
    .map((model) => model.name?.replace(/^models\//, ""))
    .filter((name): name is string => Boolean(name));
}

router.get("/", requireAuth, async (req, res) => {
  try {
    const userId = ownerId(req);
    const [user, settings, github, netlify, passwordStatus] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, displayName: true, username: true, avatarUrl: true, bio: true, emailVerifiedAt: true, createdAt: true },
      }),
      ensureAccountSettings(userId),
      prisma.gitHubConnection.findUnique({ where: { userId }, select: { username: true, createdAt: true, updatedAt: true } }),
      prisma.netlifyConnection.findUnique({ where: { userId }, select: { siteName: true, siteUrl: true, createdAt: true, updatedAt: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }),
    ]);
    if (!user) return res.status(404).json({ success: false, message: "Account not found." });
    const encryptedKey = settings.geminiApiKeyCiphertext && settings.geminiApiKeyIv && settings.geminiApiKeyAuthTag;
    return res.json({
      success: true,
      profile: user,
      preferences: settings.preferences,
      connections: { github, netlify },
      security: { hasPassword: Boolean(passwordStatus?.passwordHash) },
      ai: {
        provider: settings.aiProvider,
        model: settings.aiModel,
        ollamaEndpoint: apiBaseUrl,
        geminiConfigured: Boolean(encryptedKey || process.env.GEMINI_API_KEY),
        geminiCredentialSource: encryptedKey ? "account" : process.env.GEMINI_API_KEY ? "server" : null,
      },
      capabilities: { billing: false, twoFactorAuthentication: false, notificationPreferences: false },
    });
  } catch (error) {
    console.error("Settings overview failed:", error);
    return res.status(500).json({ success: false, message: "Unable to load account settings." });
  }
});

router.patch("/profile", requireAuth, async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Profile details are invalid." });
  try {
    const profile = await prisma.user.update({
      where: { id: ownerId(req) },
      data: parsed.data,
      select: { id: true, email: true, displayName: true, username: true, avatarUrl: true, bio: true, emailVerifiedAt: true, createdAt: true },
    });
    return res.json({ success: true, profile });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return res.status(409).json({ success: false, message: "That username is already in use." });
    }
    console.error("Profile update failed:", error);
    return res.status(500).json({ success: false, message: "Unable to update your profile." });
  }
});

router.patch("/preferences", requireAuth, async (req, res) => {
  const parsed = preferencesSchema.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ success: false, message: "Account preferences are invalid." });
  try {
    const current = await ensureAccountSettings(ownerId(req));
    const oldPreferences = asObject(current.preferences);
    const oldEditor = asObject(oldPreferences.editor);
    const preferences = {
      ...oldPreferences,
      ...(parsed.data.theme ? { theme: parsed.data.theme } : {}),
      ...(parsed.data.editor ? { editor: { ...oldEditor, ...parsed.data.editor } } : {}),
    };
    await prisma.accountSettings.update({ where: { userId: ownerId(req) }, data: { preferences: JSON.parse(JSON.stringify(preferences)) } });
    return res.json({ success: true, preferences });
  } catch (error) {
    console.error("Account preferences update failed:", error);
    return res.status(500).json({ success: false, message: "Unable to save account preferences." });
  }
});

router.get("/sessions", requireAuth, async (req, res) => {
  try {
    const currentToken = sessionToken(req);
    const sessions = await prisma.session.findMany({
      where: { userId: ownerId(req), expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, expiresAt: true, tokenHash: true },
    });
    return res.json({
      success: true,
      sessions: sessions.map(({ tokenHash, ...session }) => ({
        ...session,
        current: Boolean(currentToken && tokenHash === hashToken(currentToken)),
      })),
    });
  } catch (error) {
    console.error("Session listing failed:", error);
    return res.status(500).json({ success: false, message: "Unable to load active sessions." });
  }
});

router.delete("/sessions/others", requireAuth, async (req, res) => {
  const currentToken = sessionToken(req);
  if (!currentToken) return res.status(401).json({ success: false, message: "Current session could not be identified." });
  try {
    const result = await prisma.session.deleteMany({
      where: { userId: ownerId(req), tokenHash: { not: hashToken(currentToken) } },
    });
    return res.json({ success: true, revoked: result.count });
  } catch (error) {
    console.error("Other session revocation failed:", error);
    return res.status(500).json({ success: false, message: "Unable to sign out other sessions." });
  }
});

router.post("/password", requireAuth, async (req, res) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "New password must contain at least 12 characters." });
  try {
    const userId = ownerId(req);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    if (!user) return res.status(404).json({ success: false, message: "Account not found." });
    if (user.passwordHash && (!parsed.data.currentPassword || !(await verifyPassword(parsed.data.currentPassword, user.passwordHash)))) {
      return res.status(403).json({ success: false, message: "Current password is incorrect." });
    }
    const currentToken = sessionToken(req);
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(parsed.data.newPassword) } }),
      prisma.session.deleteMany({
        where: { userId, ...(currentToken ? { tokenHash: { not: hashToken(currentToken) } } : {}) },
      }),
    ]);
    return res.json({ success: true, message: "Password updated. Other active sessions were signed out." });
  } catch (error) {
    console.error("Password update failed:", error);
    return res.status(500).json({ success: false, message: "Unable to update your password." });
  }
});

router.get("/ai/models", requireAuth, async (req, res) => {
  const provider = z.enum(["ollama", "gemini"]).safeParse(req.query.provider);
  if (!provider.success) return res.status(400).json({ success: false, message: "Select a supported AI provider." });
  try {
    const models = await providerModels(provider.data, ownerId(req));
    return res.json({ success: true, provider: provider.data, models });
  } catch (error) {
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Unable to list provider models." });
  }
});

router.patch("/ai", requireAuth, async (req, res) => {
  const parsed = aiSelectionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Select a supported provider and model." });
  try {
    const models = await providerModels(parsed.data.provider, ownerId(req));
    if (!models.includes(parsed.data.model)) return res.status(422).json({ success: false, message: "The selected model is not currently available from this provider." });
    const settings = await ensureAccountSettings(ownerId(req));
    await prisma.accountSettings.update({
      where: { userId: ownerId(req) },
      data: { aiProvider: parsed.data.provider, aiModel: parsed.data.model },
    });
    return res.json({ success: true, ai: { provider: parsed.data.provider, model: parsed.data.model, ollamaEndpoint: apiBaseUrl, geminiConfigured: Boolean(settings.geminiApiKeyCiphertext || process.env.GEMINI_API_KEY) } });
  } catch (error) {
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Unable to save AI configuration." });
  }
});

router.put("/ai/gemini-key", requireAuth, async (req, res) => {
  const parsed = apiKeySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Provide a valid Gemini API key." });
  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": parsed.data.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return res.status(422).json({ success: false, message: "Google AI rejected this key or it lacks model-list permission." });
    const encrypted = encryptAccountCredential(parsed.data.apiKey);
    const current = await ensureAccountSettings(ownerId(req));
    await prisma.accountSettings.update({
      where: { userId: ownerId(req) },
      data: {
        geminiApiKeyCiphertext: encrypted.ciphertext,
        geminiApiKeyIv: encrypted.iv,
        geminiApiKeyAuthTag: encrypted.authTag,
        ...(current.aiProvider === "gemini" && !current.aiModel ? { aiModel: process.env.GEMINI_MODEL || null } : {}),
      },
    });
    return res.json({ success: true, configured: true, message: "Gemini API key saved securely." });
  } catch (error) {
    if (error instanceof Error && error.message.includes("ACCOUNT_CREDENTIAL_ENCRYPTION_KEY")) {
      return res.status(503).json({ success: false, code: "CREDENTIAL_ENCRYPTION_UNAVAILABLE", message: "Account credential encryption is not configured on the server." });
    }
    console.error("Gemini credential update failed.");
    return res.status(502).json({ success: false, message: "Unable to verify or save the Gemini API key." });
  }
});

router.delete("/ai/gemini-key", requireAuth, async (req, res) => {
  try {
    await prisma.accountSettings.updateMany({
      where: { userId: ownerId(req) },
      data: { geminiApiKeyCiphertext: null, geminiApiKeyIv: null, geminiApiKeyAuthTag: null },
    });
    return res.json({ success: true, configured: Boolean(process.env.GEMINI_API_KEY) });
  } catch (error) {
    console.error("Gemini credential removal failed:", error);
    return res.status(500).json({ success: false, message: "Unable to remove the Gemini API key." });
  }
});

router.post("/ai/test", requireAuth, async (req, res) => {
  try {
    const config = await getAccountAIConfiguration(ownerId(req));
    await askNexus("Reply with the exact words: CODEMIND connection test successful.", undefined, [], config);
    return res.json({ success: true, message: "AI provider connection succeeded." });
  } catch (error) {
    console.error("AI provider connection test failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(502).json({ success: false, message: "AI provider connection failed. Check the configured endpoint, credential, and model." });
  }
});

router.post("/connections/github/test", requireAuth, async (req, res) => {
  try {
    const connection = await prisma.gitHubConnection.findUnique({ where: { userId: ownerId(req) } });
    if (!connection) return res.status(404).json({ success: false, message: "GitHub is not connected." });
    await getGitHubIdentity(decryptGitHubToken(connection));
    return res.json({ success: true, message: "GitHub connection is valid.", username: connection.username });
  } catch {
    return res.status(502).json({ success: false, message: "GitHub could not validate the stored connection. Reconnect GitHub to restore access." });
  }
});

router.get("/export", requireAuth, async (req, res) => {
  try {
    const userId = ownerId(req);
    const [user, repositories, workspaces, conversations, settings] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, displayName: true, username: true, avatarUrl: true, bio: true, emailVerifiedAt: true, createdAt: true } }),
      prisma.repository.findMany({ where: { ownerId: userId }, select: { id: true, name: true, fullName: true, description: true, url: true, language: true, isPrivate: true, createdAt: true, updatedAt: true } }),
      prisma.iDEWorkspace.findMany({ where: { ownerId: userId }, select: { id: true, name: true, layout: true, settings: true, files: true, createdAt: true, updatedAt: true, archivedAt: true } }),
      prisma.conversation.findMany({ where: { ownerId: userId }, orderBy: { createdAt: "asc" }, include: { messages: { orderBy: { createdAt: "asc" }, select: { role: true, content: true, evidence: true, createdAt: true } } } }),
      prisma.accountSettings.findUnique({ where: { userId }, select: { preferences: true, aiProvider: true, aiModel: true, createdAt: true, updatedAt: true } }),
    ]);
    const data = {
      exportedAt: new Date().toISOString(),
      account: user,
      accountSettings: settings,
      repositories,
      workspaces: workspaces.map(({ files, ...workspace }) => ({ ...workspace, files: safeWorkspaceFiles(files) })),
      conversations,
    };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="codemind-account-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return res.send(JSON.stringify(data));
  } catch (error) {
    console.error("Account export failed:", error);
    return res.status(500).json({ success: false, message: "Unable to export account data." });
  }
});

router.delete("/account", requireAuth, async (req, res) => {
  const parsed = deleteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Type DELETE MY ACCOUNT to confirm account deletion." });
  try {
    const userId = ownerId(req);
    const [user, current] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, passwordHash: true } }),
      prisma.session.findUnique({ where: { tokenHash: hashToken(sessionToken(req) ?? "") }, select: { createdAt: true } }),
    ]);
    if (!user || !current) return res.status(401).json({ success: false, message: "Your session is no longer valid." });
    if (isPlatformOwner(user)) return res.status(403).json({ success: false, message: "The platform owner account cannot be deleted." });
    if (user.passwordHash && (!parsed.data.password || !(await verifyPassword(parsed.data.password, user.passwordHash)))) {
      return res.status(403).json({ success: false, message: "Your current password is required to delete this account." });
    }
    if (!user.passwordHash && Date.now() - current.createdAt.getTime() > 15 * 60 * 1000) {
      return res.status(403).json({ success: false, code: "RECENT_SIGN_IN_REQUIRED", message: "Sign in with GitHub again before deleting this account." });
    }
    const githubConnection = await prisma.gitHubConnection.findUnique({ where: { userId } });
    if (githubConnection) {
      try {
        await revokeGitHubToken(decryptGitHubToken(githubConnection));
      } catch {
        return res.status(502).json({ success: false, message: "GitHub could not confirm credential revocation. The account was not deleted; retry after resolving the GitHub connection." });
      }
    }
    const ownedRepositories = await prisma.repository.findMany({ where: { ownerId: userId }, select: { id: true } });
    const root = path.resolve(repositoryStorage);
    const targets = ownedRepositories.map(({ id }) => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid owned repository identifier.");
      const directory = path.resolve(root, id);
      if (path.dirname(directory) !== root) throw new Error("Invalid owned repository storage path.");
      return { directory, state: `${directory}.sync.json` };
    });
    for (const target of targets) {
      await fs.rm(target.directory, { recursive: true, force: true });
      await fs.rm(target.state, { force: true });
    }
    await prisma.user.delete({ where: { id: userId } });
    res.setHeader("Set-Cookie", sessionCookie("", 0));
    return res.json({ success: true, deleted: true });
  } catch (error) {
    console.error("Account deletion failed:", error);
    return res.status(500).json({ success: false, message: "Unable to delete the account and its owned resources." });
  }
});

router.delete("/sessions/:id", requireAuth, async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid session ID." });
  const currentToken = sessionToken(req);
  try {
    const target = await prisma.session.findFirst({ where: { id: id.data, userId: ownerId(req) }, select: { id: true, tokenHash: true } });
    if (!target) return res.status(404).json({ success: false, message: "Session not found." });
    if (currentToken && target.tokenHash === hashToken(currentToken)) return res.status(409).json({ success: false, message: "Sign out using the account menu to end your current session." });
    await prisma.session.delete({ where: { id: target.id } });
    return res.json({ success: true, revoked: true });
  } catch (error) {
    console.error("Session revocation failed:", error);
    return res.status(500).json({ success: false, message: "Unable to revoke this session." });
  }
});

export default router;
