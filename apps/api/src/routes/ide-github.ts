import { Router } from "express";
import { Octokit } from "octokit";
import { z } from "zod";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { decryptGitHubToken } from "../services/github/github-oauth.service.js";

const router = Router();
const schema = z.object({ message: z.string().trim().min(1).max(200), files: z.record(z.string(), z.string()).optional(), deletedFiles: z.array(z.string()).optional() }).strict();
const safePath = (path: string) => Boolean(path) && path.length <= 1000 && !path.includes("\\") && !path.includes("\0") && !path.startsWith("/") && path.split("/").every((part) => part && part !== "." && part !== "..") && !path.split("/").some((part) => /^\.env(?:\.|$)/i.test(part) || [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase()));

router.post("/:id/commit", async (req, res) => {
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: req.params.id, ownerId: ownerId(req), archivedAt: null },
    select: { id: true, ownerId: true, repositoryId: true, files: true, settings: true },
  });
  if (!workspace || !workspace.repositoryId) return res.status(404).json({ success: false, message: "Repository workspace not found." });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Commit details are invalid." });
  const repository = await prisma.repository.findFirst({ where: { id: workspace.repositoryId, ownerId: workspace.ownerId }, select: { fullName: true, defaultBranch: true } });
  const connection = await prisma.gitHubConnection.findUnique({ where: { userId: workspace.ownerId } });
  if (!repository || !connection) return res.status(409).json({ success: false, message: "Connect the repository owner’s GitHub account before committing." });
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const savedFiles = workspace.files && typeof workspace.files === "object" && !Array.isArray(workspace.files) ? workspace.files as Record<string, unknown> : {};
  const files = { ...savedFiles, ...(parsed.data.files ?? {}) };
  const tombstones = new Set([...(Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((path): path is string => typeof path === "string") : []), ...(parsed.data.deletedFiles ?? [])]);
  for (const [path, content] of Object.entries(files)) if (!safePath(path) || typeof content !== "string" || Buffer.byteLength(content, "utf8") > 1_000_000) return res.status(400).json({ success: false, message: "A workspace file path or size is invalid." });
  for (const path of tombstones) if (!safePath(path)) return res.status(400).json({ success: false, message: "A deleted workspace file path is invalid." });
  const changes = Object.keys(files).filter((path) => !tombstones.has(path));
  if (!changes.length && !tombstones.size) return res.status(400).json({ success: false, message: "There are no saved workspace changes to commit." });
  const [owner, name] = repository.fullName.split("/");
  if (!owner || !name) return res.status(409).json({ success: false, message: "Repository metadata is invalid." });

  try {
    const octokit = new Octokit({ auth: decryptGitHubToken(connection) });
    const branch = repository.defaultBranch;
    const ref = await octokit.rest.git.getRef({ owner, repo: name, ref: `heads/${branch}` });
    const baseSha = ref.data.object.sha;
    const baseCommit = await octokit.rest.git.getCommit({ owner, repo: name, commit_sha: baseSha });
    const entries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }> = await Promise.all(changes.map(async (path) => {
      const blob = await octokit.rest.git.createBlob({ owner, repo: name, content: files[path] as string, encoding: "utf-8" });
      return { path, mode: "100644" as const, type: "blob" as const, sha: blob.data.sha };
    }));
    entries.push(...[...tombstones].map((path) => ({ path, mode: "100644" as const, type: "blob" as const, sha: null })));
    const tree = await octokit.rest.git.createTree({ owner, repo: name, base_tree: baseCommit.data.tree.sha, tree: entries });
    const commit = await octokit.rest.git.createCommit({ owner, repo: name, message: parsed.data.message, tree: tree.data.sha, parents: [baseSha] });
    await octokit.rest.git.updateRef({ owner, repo: name, ref: `heads/${branch}`, sha: commit.data.sha, force: false });
    return res.json({ success: true, commit: { sha: commit.data.sha, url: commit.data.html_url, branch, files: changes.length, deletedFiles: tombstones.size } });
  } catch (error) {
    console.error("IDE GitHub commit failed:", error);
    return res.status(502).json({ success: false, message: "GitHub could not create this commit. Check repository write access and branch protection." });
  }
});

export default router;
