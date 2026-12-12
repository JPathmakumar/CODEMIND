import { Router } from "express";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { isWorkspaceCredentialPath, isWorkspaceGeneratedPath } from "../utils/ide-workspace-sync.js";
import { projectDirectoryLimits } from "../services/project-files.service.js";
import { workspaceDirectoryPage } from "../services/ide-workspace-files.service.js";

const router = Router();
const repositoryStorage = fileURLToPath(new URL("../../storage/repositories/", import.meta.url));

function isSafeWorkspacePath(value: string) {
  return !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
function isEligibleWorkspacePath(value: string) {
  return isSafeWorkspacePath(value) && !isWorkspaceCredentialPath(value) && !isWorkspaceGeneratedPath(value);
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
function publicWorkspaceSummary<T extends { files: unknown }>({ files: _files, ...workspace }: T) {
  return workspace;
}
function searchWorkspaceFiles(value: unknown, query: string, cursor: number, limit: number) {
  const storedFiles = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const matches = Object.entries(storedFiles)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" &&
      isSafeWorkspacePath(entry[0]) && !isWorkspaceCredentialPath(entry[0]) &&
      !isWorkspaceGeneratedPath(entry[0]) && entry[0].toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .sort(([left], [right]) => left.localeCompare(right));
  const entries = matches.slice(cursor, cursor + limit).map(([filePath, content]) => {
    const name = filePath.split("/").pop() ?? filePath;
    const size = Buffer.byteLength(content, "utf8");
    const reason = content.includes("\0") ? "binary-file" : size > projectDirectoryLimits.maxFileBytes ? "file-too-large" : undefined;
    return {
      path: filePath,
      name,
      type: reason ? "unsupported" as const : "file" as const,
      size,
      ...(reason ? { reason } : {}),
    };
  });
  const hasMore = cursor + entries.length < matches.length;
  return { entries, cursor: hasMore ? cursor + entries.length : null, hasMore, pageSize: limit };
}
async function readRepositoryFile(repositoryId: string | null, relativePath: string) {
  if (!repositoryId || !isSafeWorkspacePath(relativePath) || isWorkspaceCredentialPath(relativePath) || isWorkspaceGeneratedPath(relativePath)) return null;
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
  return res.json({ success: true, workspaces: workspaces.map(publicWorkspaceSummary) });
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

router.get("/:id/tree", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsedQuery = z.object({
    path: z.string().max(1000).optional().default(""),
    cursor: z.coerce.number().int().min(0).optional().default(0),
    limit: z.coerce.number().int().min(1).max(projectDirectoryLimits.maxPageSize).optional().default(projectDirectoryLimits.pageSize),
  }).safeParse(req.query);
  if (!parsedQuery.success) return res.status(400).json({ success: false, message: "Invalid workspace directory page." });
  const directory = parsedQuery.data.path;
  if ((directory && !isSafeWorkspacePath(directory)) || isWorkspaceCredentialPath(directory) || isWorkspaceGeneratedPath(directory)) {
    return res.status(400).json({ success: false, message: "Workspace directory path is invalid or excluded." });
  }
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null },
    select: { files: true, settings: true },
  });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedFiles = Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((filePath): filePath is string => typeof filePath === "string") : [];
  const listing = workspaceDirectoryPage(workspace.files, directory, parsedQuery.data.cursor, parsedQuery.data.limit);
  if (listing.hasMore || parsedQuery.data.cursor > 0) {
    console.info("Workspace directory listing page", {
      cursor: parsedQuery.data.cursor,
      returned: listing.entries.length,
      eligibleEntries: listing.totalEntries,
      hasMore: listing.hasMore,
      excluded: listing.excluded,
    });
  }
  return res.json({
    success: true,
    path: directory,
    ...listing,
    deletedFiles,
  });
});

router.get("/:id/search", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsedQuery = z.object({
    q: z.string().trim().min(1).max(200),
    cursor: z.coerce.number().int().min(0).optional().default(0),
    limit: z.coerce.number().int().min(1).max(projectDirectoryLimits.maxPageSize).optional().default(50),
  }).safeParse(req.query);
  if (!parsedQuery.success) return res.status(400).json({ success: false, message: "Invalid workspace search query." });
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null },
    select: { files: true },
  });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const results = searchWorkspaceFiles(workspace.files, parsedQuery.data.q, parsedQuery.data.cursor, parsedQuery.data.limit);
  if (results.hasMore || parsedQuery.data.cursor > 0) {
    console.info("Workspace filename search page", {
      cursor: parsedQuery.data.cursor,
      returned: results.entries.length,
      hasMore: results.hasMore,
    });
  }
  return res.json({
    success: true,
    ...results,
  });
});

router.get("/:id/file", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsedPath = z.string().min(1).max(1000).safeParse(req.query.path);
  if (!parsedPath.success || !isSafeWorkspacePath(parsedPath.data) ||
      isWorkspaceCredentialPath(parsedPath.data) || isWorkspaceGeneratedPath(parsedPath.data)) {
    return res.status(400).json({ success: false, message: "Workspace file path is invalid or excluded." });
  }
  const workspace = await prisma.iDEWorkspace.findFirst({
    where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null },
    select: { files: true, repositoryId: true, settings: true },
  });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedFiles = Array.isArray(settings.deletedFiles) ? settings.deletedFiles : [];
  if (deletedFiles.includes(parsedPath.data)) return res.status(404).json({ success: false, message: "Workspace file was deleted." });
  const files = workspace.files && typeof workspace.files === "object" && !Array.isArray(workspace.files)
    ? workspace.files as Record<string, unknown>
    : {};
  const storedContent = deletedFiles.includes(parsedPath.data) ? undefined : files[parsedPath.data];
  const content = typeof storedContent === "string" ? storedContent : await readRepositoryFile(workspace.repositoryId, parsedPath.data);
  if (content === null || content === undefined) return res.status(404).json({ success: false, message: "Workspace file not found." });
  if (Buffer.byteLength(content, "utf8") > projectDirectoryLimits.maxFileBytes) {
    return res.status(413).json({ success: false, message: "File exceeds the 1 MB editor limit." });
  }
  if (content.includes("\0")) return res.status(415).json({ success: false, message: "Binary files cannot be opened in the editor." });
  return res.json({ success: true, path: parsedPath.data, content, source: typeof storedContent === "string" ? "workspace" : "repository" });
});

router.put("/:id/files/batch", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsed = workspaceFileBatchSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.files.some((file) => !isEligibleWorkspacePath(file.path)) || parsed.data.deletedFiles.some((path) => !isEligibleWorkspacePath(path))) {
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
  if (!parsed.success || !isEligibleWorkspacePath(parsed.data.path)) {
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
  if (!parsed.success || !isEligibleWorkspacePath(parsed.data.fromPath) || !isEligibleWorkspacePath(parsed.data.toPath)) {
    return res.status(400).json({ success: false, message: "Workspace file paths are invalid." });
  }
  if (parsed.data.fromPath === parsed.data.toPath) return res.status(400).json({ success: false, message: "Choose a different file name." });
  const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: parsedId.data, ownerId: ownerId(req), archivedAt: null }, select: { id: true, repositoryId: true, files: true, settings: true } });
  if (!workspace) return res.status(404).json({ success: false, message: "Workspace not found." });
  const files = { ...(workspace.files as Record<string, string>) };
  const settings = workspace.settings && typeof workspace.settings === "object" && !Array.isArray(workspace.settings) ? workspace.settings as Record<string, unknown> : {};
  const deletedPaths = Array.isArray(settings.deletedFiles) ? settings.deletedFiles.filter((item): item is string => typeof item === "string") : [];
  const sourceContent = files[parsed.data.fromPath] ?? (deletedPaths.includes(parsed.data.fromPath) ? null : await readRepositoryFile(workspace.repositoryId, parsed.data.fromPath));
  if (sourceContent === undefined || sourceContent === null) return res.status(404).json({ success: false, message: "Workspace file not found." });
  const destinationContent = files[parsed.data.toPath] ?? (deletedPaths.includes(parsed.data.toPath) ? null : await readRepositoryFile(workspace.repositoryId, parsed.data.toPath));
  if (destinationContent !== null && destinationContent !== undefined) return res.status(409).json({ success: false, message: "A file already exists at that path." });
  files[parsed.data.toPath] = sourceContent;
  delete files[parsed.data.fromPath];
  const existingDeleted = deletedPaths.filter((item) => item !== parsed.data.toPath);
  await prisma.iDEWorkspace.update({ where: { id: workspace.id }, data: { files, settings: { ...settings, deletedFiles: [...new Set([...existingDeleted, parsed.data.fromPath])] } as Prisma.InputJsonValue } });
  return res.json({ success: true, fromPath: parsed.data.fromPath, toPath: parsed.data.toPath });
});

router.delete("/:id/files", async (req, res) => {
  const parsedId = ownedWorkspaceId(req.params.id);
  if (!parsedId.success) return res.status(400).json({ success: false, message: "Workspace ID is invalid." });
  const parsedPath = z.string().min(1).max(1000).safeParse(req.query.path);
  if (!parsedPath.success || !isEligibleWorkspacePath(parsedPath.data)) return res.status(400).json({ success: false, message: "Workspace file path is invalid or excluded." });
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
