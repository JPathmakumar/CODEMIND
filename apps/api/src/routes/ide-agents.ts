import { Router } from "express";
import { z } from "zod";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { askNexus } from "../services/ai/ai-provider.service.js";
import { getAccountAIConfiguration } from "../services/ai/account-ai-configuration.service.js";

const router = Router();
const requestSchema = z.object({
  task: z.string().trim().min(1).max(2000),
  files: z.array(z.object({ path: z.string().min(1).max(1000), content: z.string().max(40_000) }).strict()).max(8),
}).strict();
const roles = [
  { id: "architecture", title: "Architecture", focus: "Review modularity, dependency direction, data flow, scalability, and maintainability. Give prioritized concrete findings." },
  { id: "security", title: "Security", focus: "Review trust boundaries, authorization, injection, secret exposure, unsafe file paths, and sandbox assumptions. Give severity-ranked findings." },
  { id: "debugging", title: "Debugging", focus: "Trace likely runtime and logic failures for the requested task. Identify root causes, reproduction steps, and targeted fixes." },
  { id: "testing", title: "Testing", focus: "Review behavior and edge cases. Propose concrete tests and call out missing assertions or integration coverage." },
] as const;
const isCredentialPath = (value: string) => value.split("/").some((part) => /^\.env(?:\.|$)/i.test(part) || [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase()));

router.post("/:id/review", async (req, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Agent review details are invalid." });
  if (parsed.data.files.some(({ path }) => isCredentialPath(path))) return res.status(400).json({ success: false, message: "Credential files cannot be sent to NEXUS review agents." });
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: req.params.id, ownerId: ownerId(req), archivedAt: null }, select: { id: true, repositoryId: true, files: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  if (workspace.repositoryId) {
    const repository = await prisma.repository.findFirst({ where: { id: workspace.repositoryId, ownerId: ownerId(req) }, select: { id: true } });
    if (!repository) return res.status(404).json({ success: false, message: "Repository not found." });
  }
  const saved = workspace.files && typeof workspace.files === "object" && !Array.isArray(workspace.files) ? workspace.files as Record<string, unknown> : {};
  const safeSaved = Object.entries(saved).filter(([path]) => !isCredentialPath(path)).slice(0, 8);
  const context = parsed.data.files.map(({ path, content }) => `${path}\n${content}`).join("\n\n---\n\n") || safeSaved.map(([path, content]) => `${path}\n${String(content).slice(0, 40_000)}`).join("\n\n---\n\n");
  try {
    const aiConfiguration = await getAccountAIConfiguration(ownerId(req));
    const reports = await Promise.all(roles.map(async (role) => ({
      agent: role.id,
      title: role.title,
      report: await askNexus(`You are the NEXUS ${role.title} review agent. Focus: ${role.focus}\n\nUser task: ${parsed.data.task}\n\nReview the supplied workspace source and return concise actionable findings. If you find no issue, say so explicitly. Do not claim tests were run.`, context, [], aiConfiguration),
    })));
    return res.json({ success: true, reports });
  } catch (error) {
    console.error("NEXUS agent review failed:", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "NEXUS review agents are unavailable." });
  }
});

export default router;
