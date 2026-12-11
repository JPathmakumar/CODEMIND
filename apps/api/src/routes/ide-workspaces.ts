import { Router } from "express";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { isWorkspaceCredentialPath, isWorkspaceGeneratedPath } from "../utils/ide-workspace-sync.js";

const router = Router();
const repositoryStorage = fileURLToPath(new URL("../../storage/repositories/", import.meta.url));

function isSafeWorkspacePath(value: string) {
  return !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
function publicFiles(value: unknown) {
  const storedFiles = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const files: Record<string, string> = {};
  let credentialFiles = 0;
  let generatedPaths = 0;
  for (const [path, content] of Object.entries(storedFiles)) {
    if (isWorkspaceCredentialPath(path)) { credentialFiles += 1; continue; }
    if (isWorkspaceGeneratedPath(path)) { generatedPaths += 1; continue; }
    if (typeof content === "string") files[path] = content;
  }
  return { files, excluded: { credentialFiles, generatedPaths } };
}
function publicWorkspace<T extends { files: unknown }>(workspace: T) {
  return { ...workspace, files: publicFiles(workspace.files).files };
}
async function readRepositoryFile(repositoryId: string | null, relativePath: string) {
  if (!repositoryId || !isSafeWorkspacePath(relativePath)) return null;
  const root = path.resolve(repositoryStorage, repositoryId);
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(root + path.sep)) return null;
  let current = root;
  for (const [index, part] of relativePath.split("/").entries()) {
    current = path.join(current, part);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink() || (index < relativePath.split("/").length - 1 && !metadata.isDirectory()) || (index === relativePath.split("/").length - 1 && !metadata.isFile())) return null;
      if (index === relativePath.split("/").length - 1 && metadata.size <= 1_000_000) return await readFile(current, "utf8");
    } catch { return null; }
  }
  return null;
}
const workspaceIdSchema = z.string().uuid();
const jsonObjectSchema = z.record(z.string(), z.unknown());
const workspaceFileSchema = z.object({ path: z.string().min(1).max(1000), content: z.string().max(1_000_000) }).strict();
const workspaceFileBatchSchema = z.object({
  files: z.array(workspaceFileSchema).max(20).default([]),
  deletedFiles: z.array(z.string().min(1).max(1000)).max(20).default([]),
}).strict().refine((value) => value.files.length + value.deletedFiles.length > 0);

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  repositoryId: z.string().uuid().nullable().optional(),
  layout: jsonObjectSchema.optional(),
  settings: jsonObjectSchema.optional(),
}).strict();

const updateWorkspaceSchema = createWorkspaceSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "At least one workspace property must be provided.",
);

function starterFiles(name: string): Record<string, string> {
  const packageName = name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "nexus-project";
  return {
    "README.md": `# ${name}\n\nA project created in CODEMIND NEXUS IDE.\n`,
    "package.json": `${JSON.stringify({
      name: packageName,
      version: "1.0.0",
      private: true,
      type: "module",
      scripts: { start: "node src/index.js", test: "node --test" },
    }, null, 2)}\n`,
    "src/index.js": 'console.log("Hello from your NEXUS workspace!");\n',
  };
}

function ownedWorkspaceId(value: unknown) {
  return workspaceIdSchema.safeParse(value);
}

async function verifyOwnedRepository(repositoryId: string | null | undefined, userId: string) {
  if (repositoryId === undefined || repositoryId === null) return true;
  const repository = await prisma.repository.findFirst({
    where: { id: repositoryId, ownerId: userId },
    select: { id: true },
  });
  return Boolean(repository);
}

router.get("/", async (req, res) => {
  const includeArchived = req.query.includeArchived === "true";
  const workspaces = await prisma.iDEWorkspace.findMany({
    where: {
      ownerId: ownerId(req),
      ...(includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    include: { repository: { select: { id: true, fullName: true } } },
  });
  return res.json({ success: true, workspaces: workspaces.map(publicWorkspace) });
});

router.post("/", async (req, res) => {
  const parsed = createWorkspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: "Workspace details are invalid.", issues: parsed.error.issues });
  }
  const userId = ownerId(req);
  if (!await verifyOwnedRepository(parsed.data.repositoryId, userId)) {
    return res.status(404).json({ success: false, message: "Repository not found." });
  }
  const workspace = await prisma.iDEWorkspace.create({
    data: {
      ownerId: userId,
      name: parsed.data.name,
      repositoryId: parsed.data.repositoryId,
      layout: (parsed.data.layout ?? {}) as Prisma.InputJsonValue,
      settings: (parsed.data.settings ?? {}) as Prisma.InputJsonValue,
      ...(parsed.data.repositoryId ? {} : { files: starterFiles(parsed.data.name ?? "Untitled workspace") }),
    },
    include: { repository: { select: { id: true, fullName: true } } },
  });
  return res.status(201).json({ success: true, workspace: publicWorkspace(workspace) });
});

router.get("/:id", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: parsedId.data, ownerId: ownerId(req) },
    include: { repository: { select: { id: true, fullName: true } } },
  });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  return res.json({ success: true, workspace: publicWorkspace(workspace) });
});

router.get("/:id/files", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedFiles = Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((path): path is string => typeof path === "string") : [];
  const listing = publicFiles(workspace.files);
  return res.json({ success: true, ...listing, deletedFiles });
});

router.put("/:id/files/batch", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsed = workspaceFileBatchSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.files.some((file) => !isSafeWorkspacePath(file.path)) || parsed.data.deletedFiles.some((path) => !isSafeWorkspacePath(path))) {
    return res.status(400).json({ success: false, message: "Workspace file changes are invalid." });
  }
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { id: true, files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const files = { ...(workspace.files as Record<string, string>) };
  const changedPaths = new Set<string>();
  for (const file of parsed.data.files) { files[file.path] = file.content; changedPaths.add(file.path); }
  for (const path of parsed.data.deletedFiles) { delete files[path]; changedPaths.add(path); }
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deleted = Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((path): path is string => typeof path === "string" && !changedPaths.has(path)) : [];
  await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles: [...new Set([...deleted, ...parsed.data.deletedFiles])] } as Prisma.InputJsonValue } });
  return res.json({ success: true, files: parsed.data.files.map(({ path }) => path), deletedFiles: parsed.data.deletedFiles });
});

router.put("/:id/files", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsed = workspaceFileSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.path.includes("\\") || parsed.data.path.startsWith("/") || parsed.data.path.split("/").some((part) => !part || part === "." || part === "..")) {
    return res.status(400).json({ success: false, message: "Workspace file details are invalid." });
  }
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { id: true, files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const files = { ...(workspace.files as Record<string, string>), [parsed.data.path]: parsed.data.content };
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedFiles = Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((path): path is string => typeof path === "string" && path !== parsed.data.path) : [];
  await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles } as Prisma.InputJsonValue } });
  return res.json({ success: true, path: parsed.data.path, content: parsed.data.content });
});

router.patch("/:id", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsed = updateWorkspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: "Workspace updates are invalid.", issues: parsed.error.issues });
  }
  const userId = ownerId(req);
  const existing = await prisma.iDEWorkspace.findFirst({
    where: { id: parsedId.data, ownerId: userId, archivedAt: null },
    select: { id: true },
  });
  if (!existing) return res.status(404).json({ success: false, message: "Workspace not found." });
  if (!await verifyOwnedRepository(parsed.data.repositoryId, userId)) {
    return res.status(404).json({ success: false, message: "Repository not found." });
  }
  const workspace = await prisma.iDEWorkspace.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }),
      ...(parsed.data.repositoryId === undefined ? {} : { repositoryId: parsed.data.repositoryId }),
      ...(parsed.data.layout === undefined ? {} : { layout: parsed.data.layout as Prisma.InputJsonValue }),
      ...(parsed.data.settings === undefined ? {} : { settings: parsed.data.settings as Prisma.InputJsonValue }),
    },
    include: { repository: { select: { id: true, fullName: true } } },
  });
  return res.json({ success: true, workspace: publicWorkspace(workspace) });
});

router.post("/:id/archive", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const workspace = await prisma.iDEWorkspace.updateMany({
    where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null },
    data: { archivedAt: new Date() },
  });
  if (!workspace.count) return res.status(404).json({ success: false, message: "Workspace not found." });
  return res.json({ success: true, archived: true });
});

router.post("/:id/restore", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const workspace = await prisma.iDEWorkspace.updateMany({
    where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: { not: null } },
    data: { archivedAt: null },
  });
  if (!workspace.count) return res.status(404).json({ success: false, message: "Archived workspace not found." });
  return res.json({ success: true, restored: true });
});

router.post("/:id/files/rename", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsed = z.object({ fromPath: z.string().min(1).max(1000), toPath: z.string().min(1).max(1000) }).safeParse(req.body);
  if (!parsed.success || !isSafeWorkspacePath(parsed.data.fromPath) || !isSafeWorkspacePath(parsed.data.toPath)) {
    return res.status(400).json({ success: false, message: "Workspace file paths are invalid." });
  }
  if (parsed.data.fromPath === parsed.data.toPath) return res.status(400).json({ success: false, message: "Choose a different file name." });
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { id: true, files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const files = { ...(workspace.files as Record<string, string>) };
  if (files[parsed.data.fromPath] === undefined) return res.status(404).json({ success: false, message: "Workspace file not found." });
  if (files[parsed.data.toPath] !== undefined) return res.status(409).json({ success: false, message: "A workspace file already exists at that path." });
  files[parsed.data.toPath] = files[parsed.data.fromPath];
  delete files[parsed.data.fromPath];
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles: [...new Set([...(Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((item): item is string => typeof item === "string") : []), parsed.data.fromPath])] } as Prisma.InputJsonValue } });
  return res.json({ success: true, fromPath: parsed.data.fromPath, toPath: parsed.data.toPath });
});

router.delete("/:id/files", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsedPath = z.string().min(1).max(1000).safeParse(req.query.path);
  if (!parsedPath.success || !isSafeWorkspacePath(parsedPath.data)) return res.status(400).json({ success: false, message: "Workspace file path is invalid." });
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { id: true, repositoryId: true, files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const files = { ...(workspace.files as Record<string, string>) };
  if (files[parsedPath.data] === undefined && await readRepositoryFile(workspace.repositoryId, parsedPath.data) === null) return res.status(404).json({ success: false, message: "Workspace file not found." });
  delete files[parsedPath.data];
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles: [...new Set([...(Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((item): item is string => typeof item === "string") : []), parsedPath.data])] } as Prisma.InputJsonValue } });
  return res.json({ success: true, path: parsedPath.data });
});

export default router;
