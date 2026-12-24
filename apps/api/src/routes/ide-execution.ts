import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { collectRepositoryFiles, getOwnedWorkspace, getWorkspaceSandbox, prepareWorkspaceSandbox } from "../services/sandbox/sandbox-execution.service.js";
import { isWorkspaceExcludedPath, reconcileEmptyStandaloneWorkspace } from "../utils/ide-workspace-sync.js";

const router = Router();
const workspaceIdSchema = z.string().uuid();
const commandSchema = z.object({ command: z.string().trim().min(1).max(2000) }).strict();
const previewSchema = z.object({
  command: z.string().trim().min(1).max(2000),
  port: z.union([z.literal(3000), z.literal(4173), z.literal(5173), z.literal(8000)]),
}).strict();
const networkSchema = z.object({ enabled: z.boolean() }).strict();
const maxFiles = 4000;
const maxBytes = 25 * 1024 * 1024;
const maxFileBytes = 2 * 1024 * 1024;
const safeRelativePath = (value: string) => Boolean(value) && !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") && value.split("/").every((part) => part && part !== "." && part !== "..");

async function loadWorkspace(req: Request, res: Response) {
  const parsedId = workspaceIdSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ success: false, message: "Workspace ID is invalid." });
    return null;
  }
  const workspace = await getOwnedWorkspace(ownerId(req), parsedId.data);
  if (!workspace) {
    res.status(404).json({ success: false, message: "Workspace not found." });
    return null;
  }
  return workspace;
}

function messageFor(error: unknown) {
  if (error instanceof Error && /not configured|not available|not available|too large|choose a repository/i.test(error.message)) return error.message;
  return "Unable to prepare the Vercel Sandbox. Check the API configuration and try again.";
}

router.patch("/:id/network", async (req, res) => {
  const parsed = networkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Network setting is invalid." });
  try {
    const workspace = await loadWorkspace(req, res);
    if (!workspace) return;
    const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
    const sandbox = await prepareWorkspaceSandbox(workspace);
    await sandbox.updateNetworkPolicy(parsed.data.enabled ? "allow-all" : "deny-all");
    await prisma.iDEWorkspace.update({
      where: { id: workspace.id },
      data: { settings: { ...settings, sandboxNetwork: parsed.data.enabled ? "enabled" : "disabled" } },
    });
    return res.json({ success: true, enabled: parsed.data.enabled });
  } catch (error) {
    console.error("IDE sandbox network update failed:", error);
    return res.status(502).json({ success: false, message: messageFor(error) });
  }
});

router.post("/:id/sync", async (req, res) => {
  try {
    const workspace = await loadWorkspace(req, res);
    if (!workspace) return;
    const sandbox = await getWorkspaceSandbox(workspace);
    const listing = await sandbox.runCommand({ cmd: "find", args: [".", "-type", "f", "-not", "-path", "./.git/*", "-not", "-path", "./.ssh/*", "-not", "-path", "./node_modules/*", "-not", "-path", "./dist/*", "-not", "-path", "./build/*", "-not", "-path", "./coverage/*", "-not", "-path", "./.next/*", "-not", "-path", "./.turbo/*", "-not", "-path", "./.vite/*", "-print"], cwd: "/vercel/sandbox", timeoutMs: 60_000 });
    if (listing.exitCode !== 0) return res.status(502).json({ success: false, message: "Could not read files from the sandbox." });
    const workspaceSettings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
    const alreadyDeleted = new Set(Array.isArray(workspaceSettings.deletedFiles) ? workspaceSettings.deletedFiles.filter((path): path is string => typeof path === "string") : []);
    const listedPaths = (await listing.stdout()).split(/\r?\n/).map((value) => value.trim().replace(/^\.\//, "")).filter((value) => safeRelativePath(value) && !isWorkspaceExcludedPath(value));
    if (!listedPaths.length) {
      if (workspace.repositoryId) return res.status(409).json({ success: false, message: "The sandbox workspace is empty; refusing to overwrite saved workspace files." });
      const result = reconcileEmptyStandaloneWorkspace(workspace.files, [...alreadyDeleted]);
      await prisma.iDEWorkspace.update({
        where: { id: workspace.id },
        data: { files: result.files as Prisma.InputJsonValue, settings: { ...workspaceSettings, deletedFiles: result.deletedFiles } as Prisma.InputJsonValue },
      });
      return res.json({ success: true, ...result, syncedFiles: 0 });
    }
    const paths = listedPaths.filter((path) => !alreadyDeleted.has(path));
    if (paths.length > maxFiles) return res.status(413).json({ success: false, message: "Sandbox has too many files to sync (maximum 4,000)." });
    if (!paths.length) return res.json({ success: true, files: workspace.files ?? {}, deletedFiles: [...alreadyDeleted], syncedFiles: 0 });
    const [base, stored] = await Promise.all([
      workspace.repositoryId ? collectRepositoryFiles(workspace.repositoryId) : Promise.resolve(new Map<string, Buffer>()),
      prisma.iDEWorkspace.findFirst({ where: { id: workspace.id, ownerId: ownerId(req) }, select: { files: true, settings: true } }),
    ]);
    if (!stored) return res.status(404).json({ success: false, message: "Workspace not found." });
    const existingFiles = stored.files && typeof stored.files === "object" && !Array.isArray(stored.files) ? stored.files as Record<string, unknown> : {};
    const synced = new Map<string, string>();
    const readablePaths = new Set<string>();
    let totalBytes = 0;
    for (const path of paths) {
      const content = await sandbox.readFileToBuffer({ path, cwd: "/vercel/sandbox" });
      if (!content || content.includes(0)) continue;
      readablePaths.add(path);
      totalBytes += content.byteLength;
      if (content.byteLength > maxFileBytes || totalBytes > maxBytes) return res.status(413).json({ success: false, message: "Sandbox files exceed the sync size limits." });
      const original = base.get(path);
      if (!original?.equals(content)) synced.set(path, content.toString("utf8"));
    }
    const present = readablePaths;
    const files: Record<string, string> = {};
    for (const [path, content] of Object.entries(existingFiles)) {
      if (isWorkspaceExcludedPath(path) && typeof content === "string") { files[path] = content; continue; }
      if (present.has(path) && base.has(path) && !synced.has(path) && typeof content === "string" && !base.get(path)!.equals(Buffer.from(content, "utf8"))) files[path] = content;
      if (workspace.repositoryId && !present.has(path) && !base.has(path) && typeof content === "string") files[path] = content;
    }
    for (const [path, content] of synced) files[path] = content;
    const settings = stored.settings && typeof stored.settings === "object" && !Array.isArray(stored.settings) ? stored.settings as Record<string, unknown> : {};
    const deleted = new Set(Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((path): path is string => typeof path === "string") : []);
    for (const path of base.keys()) if (!present.has(path)) deleted.add(path);
    if (!workspace.repositoryId) {
      for (const path of Object.keys(existingFiles)) if (!present.has(path) && !isWorkspaceExcludedPath(path)) deleted.add(path);
    }
    for (const path of present) deleted.delete(path);
    await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles: [...deleted] } } });
    return res.json({ success: true, files, deletedFiles: [...deleted], syncedFiles: synced.size });
  } catch (error) {
    console.error("IDE sandbox file sync failed:", error);
    return res.status(502).json({ success: false, message: messageFor(error) });
  }
});

router.post("/:id/terminal", async (req, res) => {
  try {
    const workspace = await loadWorkspace(req, res);
    if (!workspace) return;
    const sandbox = await prepareWorkspaceSandbox(workspace);
    const connection = await sandbox.openInteractive();
    return res.json({ success: true, terminal: connection });
  } catch (error) {
    console.error("IDE sandbox terminal setup failed:", error);
    return res.status(502).json({ success: false, message: messageFor(error) });
  }
});

router.post("/:id/command", async (req, res) => {
  const parsed = commandSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Command details are invalid." });
  try {
    const workspace = await loadWorkspace(req, res);
    if (!workspace) return;
    const sandbox = await prepareWorkspaceSandbox(workspace);
    const result = await sandbox.runCommand({
      cmd: "bash",
      args: ["-lc", parsed.data.command],
      cwd: "/vercel/sandbox",
      timeoutMs: 5 * 60 * 1000,
    });
    const [stdout, stderr] = await Promise.all([result.stdout(), result.stderr()]);
    return res.json({ success: true, exitCode: result.exitCode, stdout: stdout.slice(0, 100_000), stderr: stderr.slice(0, 100_000) });
  } catch (error) {
    console.error("IDE sandbox command failed:", error);
    return res.status(502).json({ success: false, message: messageFor(error) });
  }
});

router.post("/:id/preview", async (req, res) => {
  const parsed = previewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Preview details are invalid." });
  try {
    const workspace = await loadWorkspace(req, res);
    if (!workspace) return;
    const sandbox = await prepareWorkspaceSandbox(workspace);
    const command = await sandbox.runCommand({
      cmd: "bash",
      args: ["-lc", parsed.data.command],
      cwd: "/vercel/sandbox",
      detached: true,
      timeoutMs: 25 * 60 * 1000,
    });
    return res.json({ success: true, preview: { url: sandbox.domain(parsed.data.port), port: parsed.data.port, commandId: command.cmdId } });
  } catch (error) {
    console.error("IDE sandbox preview failed:", error);
    return res.status(502).json({ success: false, message: messageFor(error) });
  }
});

export default router;
