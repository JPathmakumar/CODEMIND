import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Sandbox } from "@vercel/sandbox";
import { prisma } from "../lib/prisma.js";

const repositoryStorage = fileURLToPath(new URL("../../storage/repositories/", import.meta.url));
const ignoredDirectories = new Set([".git", ".ssh", "node_modules", "dist", "build", "coverage", ".next", ".turbo", ".vite"]);
const MAX_FILES = 4000;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

type WorkspaceRecord = {
  id: string;
  ownerId: string;
  repositoryId: string | null;
  files: unknown;
  settings?: unknown;
};

function safeRelativePath(value: string) {
  return Boolean(value) && !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function containsCredentialFile(value: string) {
  return value.split("/").some((part) => /^\.env(?:\.|$)/i.test(part) || [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase()));
}

export async function collectRepositoryFiles(repositoryId: string) {
  const root = path.resolve(repositoryStorage, repositoryId);
  const files = new Map<string, Buffer>();
  let totalBytes = 0;

  async function visit(directory: string, relativeDirectory = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (containsCredentialFile(entry.name)) continue;
      if (ignoredDirectories.has(entry.name)) continue;
      if (entry.name.includes("\\") || entry.name.includes("\0")) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (!safeRelativePath(relativePath) || containsCredentialFile(relativePath)) continue;
      const absolutePath = path.join(directory, entry.name);
      const metadata = await lstat(absolutePath);
      if (metadata.isSymbolicLink()) continue;
      if (metadata.isDirectory()) {
        await visit(absolutePath, relativePath);
        continue;
      }
      if (!metadata.isFile()) continue;
      if (metadata.size > MAX_FILE_BYTES) continue;
      if (files.size >= MAX_FILES || totalBytes + metadata.size > MAX_TOTAL_BYTES) {
        throw new Error("Repository is too large to prepare in a sandbox (limits: 4,000 files and 25 MB).");
      }
      const content = await readFile(absolutePath);
      if (content.includes(0)) continue;
      files.set(relativePath, content);
      totalBytes += content.byteLength;
    }
  }

  await visit(root);
  if (!files.size) throw new Error("Repository source files are not available. Download the repository before starting a sandbox.");
  return files;
}

export async function getOwnedWorkspace(ownerId: string, workspaceId: string): Promise<WorkspaceRecord | null> {
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: workspaceId, ownerId, archivedAt: null },
    select: { id: true, ownerId: true, repositoryId: true, files: true, settings: true },
  });
  if (!workspace || !workspace.repositoryId) return workspace;
  const repository = await prisma.repository.findFirst({ where: { id: workspace.repositoryId, ownerId }, select: { id: true } });
  return repository ? workspace : null;
}

export async function getWorkspaceSandbox(workspace: WorkspaceRecord) {
  if (!process.env.VERCEL_OIDC_TOKEN && !process.env.VERCEL_TOKEN) {
    throw new Error("Vercel Sandbox is not configured. Add VERCEL_OIDC_TOKEN or VERCEL_TOKEN to the API environment.");
  }

  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const sandboxName = `cm-${workspace.ownerId.slice(0, 8)}-${workspace.id}`;
  const sandbox = await Sandbox.getOrCreate({
    name: sandboxName,
    ports: [3000, 4173, 5173, 8000],
    timeout: 30 * 60 * 1000,
    persistent: true,
    networkPolicy: settings.sandboxNetwork === "enabled" ? "allow-all" : "deny-all",
  });
  await sandbox.updateNetworkPolicy(settings.sandboxNetwork === "enabled" ? "allow-all" : "deny-all");
  return sandbox;
}

export async function prepareWorkspaceSandbox(workspace: WorkspaceRecord) {
  if (!workspace.repositoryId) throw new Error("Choose a repository before starting a sandbox.");
  const sandbox = await getWorkspaceSandbox(workspace);
  const files = await collectRepositoryFiles(workspace.repositoryId);
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedFiles = Array.isArray(settings.deletedFiles) ? settings.deletedFiles : [];
  const safeDeletions = deletedFiles.filter((relativePath): relativePath is string => typeof relativePath === "string" && safeRelativePath(relativePath));
  for (const relativePath of safeDeletions) files.delete(relativePath);
  if (workspace.files && typeof workspace.files === "object" && !Array.isArray(workspace.files)) {
    for (const [relativePath, content] of Object.entries(workspace.files as Record<string, unknown>)) {
      if (!safeRelativePath(relativePath) || containsCredentialFile(relativePath) || typeof content !== "string") continue;
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes > MAX_FILE_BYTES) throw new Error(`Workspace file is too large to sync: ${relativePath}`);
      files.set(relativePath, Buffer.from(content, "utf8"));
    }
  }
  const totalBytes = [...files.values()].reduce((total, content) => total + content.byteLength, 0);
  if (files.size > MAX_FILES || totalBytes > MAX_TOTAL_BYTES) {
    throw new Error("Workspace is too large to prepare in a sandbox (limits: 4,000 files and 25 MB).");
  }
  for (let index = 0; index < safeDeletions.length; index += 100) {
    const result = await sandbox.runCommand({ cmd: "rm", args: ["-f", "--", ...safeDeletions.slice(index, index + 100)], cwd: "/vercel/sandbox", timeoutMs: 30_000 });
    if (result.exitCode !== 0) throw new Error("Could not apply workspace file deletions in the sandbox.");
  }
  await sandbox.writeFiles([...files].map(([relativePath, content]) => ({ path: relativePath, content })));
  return sandbox;
}
