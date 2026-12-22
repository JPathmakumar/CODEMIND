import { Router } from "express";
import { z } from "zod";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Prisma } from "../generated/prisma/client.js";

import { prisma } from "../lib/prisma.js";
import { ownerId } from "../auth.js";
import { askNexus, NexusProviderError } from "../services/ai.service.js";
import { getAccountAIConfiguration } from "../services/account-settings.service.js";
import type { AccountAIConfiguration } from "../services/account-settings.service.js";
import type { NexusHistoryMessage } from "../services/ai.service.js";
import { retrieveRepositoryContext } from "../services/repository-context.service.js";

const router = Router();
const storageDirectory = fileURLToPath(new URL("../../storage/repositories/", import.meta.url));
const messageSchema = z.object({
  message: z.string().trim().min(1).max(10000),
  clientMessageId: z.string().uuid(),
});
const createConversationSchema = z.object({ repositoryId: z.string().uuid().nullable().optional() });
const updateConversationSchema = z.object({ repositoryId: z.string().uuid().nullable() });
const conversationIdSchema = z.string().uuid();
const HISTORY_LIMIT = 16;

function getId(value: unknown) {
  return conversationIdSchema.safeParse(value);
}

async function askAndTrack(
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

async function loadRepositoryContext(repositoryId: string | null, message: string, userId: string) {
  if (!repositoryId) {
    return { repository: null, retrieved: null };
  }

  const repository = await prisma.repository.findFirst({ where: { id: repositoryId, ownerId: userId } });
  if (!repository) return { repository: false as const, retrieved: null };

  const repositoryRoot = path.resolve(storageDirectory, repository.id);
  const stats = await fs.stat(repositoryRoot).catch(() => null);
  if (!stats?.isDirectory()) {
    return { repository, retrieved: false as const };
  }

  const retrieved = await retrieveRepositoryContext(repositoryRoot, message);
  return { repository, retrieved };
}

router.get("/conversations", async (req, res) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: { ownerId: ownerId(req) },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      include: {
        repository: { select: { id: true, fullName: true, name: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, role: true, createdAt: true } },
      },
    });
    return res.json({
      success: true,
      conversations: conversations.map(({ messages, isProcessing: _isProcessing, ...conversation }) => ({
        ...conversation,
        latestMessage: messages[0] ?? null,
      })),
    });
  } catch (error) {
    console.error("Failed to list NEXUS conversations:", error);
    return res.status(500).json({ success: false, message: "Unable to load conversation history." });
  }
});

router.post("/conversations", async (req, res) => {
  const body = createConversationSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ success: false, message: "Invalid repository selection." });
  }
  try {
    if (body.data.repositoryId) {
      const repository = await prisma.repository.findFirst({ where: { id: body.data.repositoryId, ownerId: ownerId(req) }, select: { id: true } });
      if (!repository) return res.status(404).json({ success: false, message: "Repository not found." });
    }
    const conversation = await prisma.conversation.create({ data: { ownerId: ownerId(req), repositoryId: body.data.repositoryId ?? null } });
    return res.status(201).json({ success: true, conversation });
  } catch (error) {
    console.error("Failed to create NEXUS conversation:", error);
    return res.status(500).json({ success: false, message: "Unable to create a conversation." });
  }
});

router.get("/conversations/:id", async (req, res) => {
  const id = getId(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid conversation ID." });
  try {
    const conversation = await prisma.conversation.findFirst({
      where: { id: id.data, ownerId: ownerId(req) },
      include: {
        repository: { select: { id: true, fullName: true, name: true } },
        messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    });
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });
    return res.json({ success: true, conversation });
  } catch (error) {
    console.error("Failed to load NEXUS conversation:", error);
    return res.status(500).json({ success: false, message: "Unable to load this conversation." });
  }
});

router.patch("/conversations/:id", async (req, res) => {
  const id = getId(req.params.id);
  const body = updateConversationSchema.safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid conversation or repository selection." });
  try {
    if (body.data.repositoryId) {
      const repository = await prisma.repository.findFirst({ where: { id: body.data.repositoryId, ownerId: ownerId(req) }, select: { id: true } });
      if (!repository) return res.status(404).json({ success: false, message: "Repository not found." });
    }
    const updated = await prisma.conversation.updateMany({
      where: { id: id.data, ownerId: ownerId(req), isProcessing: false },
      data: { repositoryId: body.data.repositoryId, updatedAt: new Date() },
    });
    if (!updated.count) {
      const exists = await prisma.conversation.findFirst({ where: { id: id.data, ownerId: ownerId(req) }, select: { id: true } });
      return exists
        ? res.status(409).json({ success: false, message: "Wait for the current NEXUS response before changing repositories." })
        : res.status(404).json({ success: false, message: "Conversation not found." });
    }
    const conversation = await prisma.conversation.findFirst({ where: { id: id.data, ownerId: ownerId(req) }, include: { repository: { select: { id: true, fullName: true, name: true } } } });
    return res.json({ success: true, conversation });
  } catch (error) {
    console.error("Failed to update NEXUS conversation:", error);
    return res.status(500).json({ success: false, message: "Unable to update this conversation." });
  }
});

router.post("/conversations/:id/messages", async (req, res) => {
  const id = getId(req.params.id);
  const body = messageSchema.safeParse(req.body);
  if (!id.success || !body.success) {
    return res.status(400).json({ success: false, message: "Provide a valid conversation ID, message, and client message ID." });
  }

  const { message, clientMessageId } = body.data;
  try {
    // Atomic database compare-and-set prevents simultaneous turns, including across API workers.
    const claim = await prisma.conversation.updateMany({
      where: { id: id.data, ownerId: ownerId(req), isProcessing: false },
      data: { isProcessing: true },
    });
    if (!claim.count) {
      const exists = await prisma.conversation.findFirst({ where: { id: id.data, ownerId: ownerId(req) }, select: { id: true } });
      return exists
        ? res.status(409).json({ success: false, message: "NEXUS is already responding in this conversation. Please wait." })
        : res.status(404).json({ success: false, message: "Conversation not found." });
    }

    try {
      const duplicate = await prisma.message.findFirst({ where: { clientMessageId, conversation: { ownerId: ownerId(req) } }, include: { response: true } });
      if (duplicate) {
        if (duplicate.conversationId !== id.data) {
          return res.status(409).json({ success: false, message: "This message ID was already used in another conversation." });
        }
        if (duplicate.response) {
          return res.json({ success: true, userMessage: duplicate, assistantMessage: duplicate.response, duplicate: true });
        }
        return res.status(409).json({ success: false, message: "This request is already recorded. Retry it using the same message ID." });
      }

      const conversation = await prisma.conversation.findFirst({ where: { id: id.data, ownerId: ownerId(req) } });
      if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });

      const previous = await prisma.message.findMany({
        where: { conversationId: id.data, OR: [{ role: "ASSISTANT" }, { response: { isNot: null } }] },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: HISTORY_LIMIT,
      });
      const history: NexusHistoryMessage[] = previous.reverse().map((turn) => ({
        role: turn.role === "USER" ? "user" : "assistant",
        content: turn.content,
      }));

      const contextResult = await loadRepositoryContext(conversation.repositoryId, message, ownerId(req));
      if (contextResult.repository === false) return res.status(404).json({ success: false, message: "Selected repository no longer exists." });
      if (contextResult.retrieved === false) return res.status(409).json({ success: false, message: "Repository source code is not downloaded. Download the repository before asking NEXUS about it." });

      const evidence = contextResult.retrieved?.snippets ?? [];
      const aiConfiguration = await getAccountAIConfiguration(ownerId(req));
      const reply = await askAndTrack(ownerId(req), message, contextResult.retrieved?.context, history, aiConfiguration);
      const userContent = await prisma.$transaction(async (tx) => {
        const userMessage = await tx.message.create({
          data: { conversationId: id.data, role: "USER", content: message, clientMessageId },
        });
        const assistantMessage = await tx.message.create({
          data: {
            conversationId: id.data,
            role: "ASSISTANT",
            content: reply,
            replyToId: userMessage.id,
            evidence: JSON.parse(JSON.stringify(evidence)) as Prisma.InputJsonValue,
          },
        });
        const title = conversation.title === "New chat"
          ? message.replace(/\s+/g, " ").trim().slice(0, 72) || "New chat"
          : conversation.title;
        await tx.conversation.update({ where: { id: id.data }, data: { title, updatedAt: new Date() } });
        return { userMessage, assistantMessage };
      });
      return res.json({
        success: true,
        userMessage: userContent.userMessage,
        assistantMessage: userContent.assistantMessage,
        repository: contextResult.repository ? { id: contextResult.repository.id, fullName: contextResult.repository.fullName } : null,
        context: contextResult.retrieved?.statistics ?? null,
      });
    } finally {
      await prisma.conversation.updateMany({ where: { id: id.data, ownerId: ownerId(req) }, data: { isProcessing: false } });
    }
  } catch (error) {
    console.error("NEXUS conversation message failed:", error);
    if (error instanceof NexusProviderError) {
      const status = error.code === "OLLAMA_FAILED" && error.message.startsWith("Unsupported AI_PROVIDER") ? 500 : 503;
      return res.status(status).json({ success: false, code: error.code, message: error.message, retryable: error.code !== "OLLAMA_MODEL_MISSING" });
    }
    return res.status(500).json({ success: false, message: "NEXUS could not complete this message. Retry with the same message ID to avoid duplicates.", retryable: true });
  }
});

router.delete("/conversations/:id/messages", async (req, res) => {
  const id = getId(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid conversation ID." });
  try {
    const claim = await prisma.conversation.updateMany({ where: { id: id.data, ownerId: ownerId(req), isProcessing: false }, data: { isProcessing: true } });
    if (!claim.count) {
      const exists = await prisma.conversation.findFirst({ where: { id: id.data, ownerId: ownerId(req) }, select: { id: true } });
      return exists
        ? res.status(409).json({ success: false, message: "Wait for NEXUS to finish before clearing this conversation." })
        : res.status(404).json({ success: false, message: "Conversation not found." });
    }
    try {
      await prisma.$transaction([
        prisma.message.deleteMany({ where: { conversationId: id.data } }),
        prisma.conversation.update({ where: { id: id.data }, data: { title: "New chat", updatedAt: new Date() } }),
      ]);
      return res.json({ success: true, message: "Conversation cleared." });
    } finally {
      await prisma.conversation.updateMany({ where: { id: id.data, ownerId: ownerId(req) }, data: { isProcessing: false } });
    }
  } catch (error) {
    console.error("Failed to clear NEXUS conversation:", error);
    return res.status(500).json({ success: false, message: "Unable to clear this conversation." });
  }
});

// Backward-compatible stateless endpoint retained for existing clients.
router.post("/chat", async (req, res) => {
  const body = z.object({ message: z.string().trim().min(1).max(10000), repositoryId: z.string().uuid().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Please provide a valid message and repository ID." });
  try {
    const contextResult = await loadRepositoryContext(body.data.repositoryId ?? null, body.data.message, ownerId(req));
    if (contextResult.repository === false) return res.status(404).json({ success: false, message: "Repository not found." });
    if (contextResult.retrieved === false) return res.status(409).json({ success: false, message: "Repository source code is not downloaded. Please download the repository first." });
    const reply = await askAndTrack(ownerId(req), body.data.message, contextResult.retrieved?.context);
    return res.json({
      success: true,
      assistant: "NEXUS",
      reply,
      repository: contextResult.repository ? { id: contextResult.repository.id, fullName: contextResult.repository.fullName } : null,
      context: contextResult.retrieved?.statistics ?? null,
      evidence: contextResult.retrieved?.snippets ?? [],
    });
  } catch (error) {
    console.error("NEXUS assistant error:", error);
    if (error instanceof NexusProviderError) {
      return res.status(error.code === "OLLAMA_FAILED" ? 502 : 503).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, message: "NEXUS could not generate a response. Please retry." });
  }
});

export default router;
