
import { Router } from "express";
import { z } from "zod";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { prisma } from "../lib/prisma.js";
import { askNexus } from "../services/ai.service.js";
import {
  retrieveRepositoryContext,
} from "../services/repository-context.service.js";

const router = Router();

const chatSchema = z.object({
  message: z.string().trim().min(1).max(10000),
  repositoryId: z.string().uuid().optional(),
});

const storageDirectory = fileURLToPath(
  new URL("../../storage/repositories/", import.meta.url)
);

router.post("/chat", async (req, res) => {
  try {
    const validation = chatSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid message and repository ID.",
      });
    }

    const { message, repositoryId } = validation.data;

    let repositoryContext: string | undefined;
    let repositoryInfo:
      | {
          id: string;
          fullName: string;
        }
      | undefined;

    let contextStatistics:
      | {
          scannedFiles: number;
          matchedFiles: number;
          returnedSnippets: number;
          truncated: boolean;
        }
      | undefined;

	let contextEvidence: unknown;

    if (repositoryId) {
      const repository = await prisma.repository.findUnique({
        where: {
          id: repositoryId,
        },
      });

      if (!repository) {
        return res.status(404).json({
          success: false,
          message: "Repository not found.",
        });
      }

      const repositoryRoot = path.resolve(
        storageDirectory,
        repository.id
      );

      const storageStats = await fs.stat(repositoryRoot).catch(
        () => null
      );

      if (!storageStats || !storageStats.isDirectory()) {
        return res.status(409).json({
          success: false,
          message:
            "Repository source code is not downloaded. Please download the repository first.",
        });
      }

      const retrieved = await retrieveRepositoryContext(
        repositoryRoot,
        message
      );

      repositoryContext = retrieved.context;
      contextStatistics = retrieved.statistics;
      contextEvidence = retrieved.snippets;

      repositoryInfo = {
        id: repository.id,
        fullName: repository.fullName,
      };
    }

    const reply = await askNexus(
      message,
      repositoryContext
    );

    return res.json({
  success: true,
  assistant: "NEXUS",
  reply,
  repository: repositoryInfo ?? null,
  context: contextStatistics ?? null,
  evidence: contextEvidence ?? [],
});
  } catch (error) {
    console.error("NEXUS assistant error:", error);

    if (
      error instanceof Error &&
      error.message === "GEMINI_API_KEY_MISSING"
    ) {
      return res.status(503).json({
        success: false,
        message: "NEXUS is not configured. Please check the API environment.",
      });
    }

    return res.status(502).json({
      success: false,
      message: "NEXUS could not generate a response. Please try again.",
    });
  }
});

export default router;
