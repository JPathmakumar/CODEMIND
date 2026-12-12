import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { isWorkspaceExcludedPath, isWorkspaceGeneratedPath } from "../utils/ide-workspace-sync.js";

export const projectFileLimits = {
  maxFiles: 4000,
  maxEntries: 10000,
  maxFileBytes: 1_000_000,
  maxTotalBytes: 25 * 1024 * 1024,
} as const;

export type ProjectFileEntry = {
  path: string;
  name: string;
  type: "directory" | "file";
  size: number | null;
};

export type ProjectFileListing = {
  entries: ProjectFileEntry[];
  fileCount: number;
  totalBytes: number;
  excluded: {
    credentialFiles: number;
    generatedDirectories: number;
    largeFiles: number;
    nonTextFiles: number;
  };
  limits: typeof projectFileLimits;
};

export class ProjectFileLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectFileLimitError";
  }
}

export type ProjectDirectoryEntry = {
  path: string;
  name: string;
  type: "directory" | "file" | "unsupported";
  size: number | null;
  reason?: "symbolic-link" | "file-too-large" | "binary-file" | "unsupported-entry";
};

export type ProjectDirectoryPage = {
  entries: ProjectDirectoryEntry[];
  cursor: number | null;
  hasMore: boolean;
  totalEntries: number;
  excluded: {
    credentialFiles: number;
    generatedDirectories: number;
    largeFiles: number;
    nonTextFiles: number;
  };
  limits: { pageSize: number; maxPageSize: number; maxFileBytes: number };
};

export const projectDirectoryLimits = {
  pageSize: 200,
  maxPageSize: 200,
  maxFileBytes: 1_000_000,
} as const;

const binaryExtensions = new Set([
  "7z", "a", "avi", "bmp", "class", "dll", "doc", "docx", "eot", "exe", "gif", "gz",
  "ico", "jar", "jpeg", "jpg", "mp3", "mp4", "ogg", "otf", "pdf", "png", "ppt",
  "pptx", "rar", "so", "svgz", "tar", "ttf", "wasm", "webm", "webp", "woff", "woff2",
  "xls", "xlsx", "zip",
]);

function isSafeRelativePath(value: string) {
  return !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part && part !== "." && part !== "..");
}

function unsupportedEntry(pathname: string, name: string, reason: ProjectDirectoryEntry["reason"], size: number | null): ProjectDirectoryEntry {
  return { path: pathname, name, type: "unsupported", reason, size };
}

async function getEntry(root: string, relativeDirectory: string, name: string) {
  const relativePath = relativeDirectory ? `${relativeDirectory}/${name}` : name;
  const absolutePath = path.join(root, ...relativePath.split("/"));
  const metadata = await lstat(absolutePath);
  if (metadata.isSymbolicLink()) return unsupportedEntry(relativePath, name, "symbolic-link", null);
  if (metadata.isDirectory()) return { path: relativePath, name, type: "directory" as const, size: null };
  if (!metadata.isFile()) return unsupportedEntry(relativePath, name, "unsupported-entry", null);
  if (metadata.size > projectDirectoryLimits.maxFileBytes) {
    return unsupportedEntry(relativePath, name, "file-too-large", metadata.size);
  }
  const extension = path.posix.extname(name).slice(1).toLowerCase();
  if (binaryExtensions.has(extension)) return unsupportedEntry(relativePath, name, "binary-file", metadata.size);
  return { path: relativePath, name, type: "file" as const, size: metadata.size };
}

function compareEntries(left: ProjectDirectoryEntry, right: ProjectDirectoryEntry) {
  if (left.type !== right.type) {
    const rank = (type: ProjectDirectoryEntry["type"]) => type === "directory" ? 0 : type === "file" ? 1 : 2;
    return rank(left.type) - rank(right.type);
  }
  return left.name.localeCompare(right.name);
}

export async function listProjectDirectory(
  root: string,
  relativeDirectory: string,
  cursor: number,
  pageSize: number,
): Promise<ProjectDirectoryPage> {
  if ((relativeDirectory && !isSafeRelativePath(relativeDirectory)) || !Number.isInteger(cursor) || cursor < 0 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > projectDirectoryLimits.maxPageSize) {
    throw new TypeError("Invalid project directory page parameters.");
  }
  const target = path.resolve(root, ...relativeDirectory.split("/").filter(Boolean));
  if (target !== root && !target.startsWith(root + path.sep)) throw new TypeError("Invalid project directory path.");
  const directoryEntries = await readdir(target, { withFileTypes: true });
  const entries: ProjectDirectoryEntry[] = [];
  const excluded = { credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 };

  for (const child of directoryEntries) {
    if (child.name.includes("\\") || child.name.includes("\0")) continue;
    const relativePath = relativeDirectory ? `${relativeDirectory}/${child.name}` : child.name;
    if (isWorkspaceGeneratedPath(relativePath)) {
      if (child.isDirectory()) excluded.generatedDirectories += 1;
      continue;
    }
    if (isWorkspaceExcludedPath(relativePath)) {
      excluded.credentialFiles += 1;
      continue;
    }
    const entry = await getEntry(root, relativeDirectory, child.name);
    if (entry.reason === "file-too-large") excluded.largeFiles += 1;
    if (entry.reason === "binary-file") excluded.nonTextFiles += 1;
    entries.push(entry);
  }
  entries.sort(compareEntries);
  const page = entries.slice(cursor, cursor + pageSize);
  const hasMore = cursor + page.length < entries.length;
  return {
    entries: page,
    cursor: hasMore ? cursor + page.length : null,
    hasMore,
    totalEntries: entries.length,
    excluded,
    limits: projectDirectoryLimits,
  };
}

export async function searchProjectFiles(root: string, query: string, cursor: number, pageSize: number) {
  if (!query.trim() || !Number.isInteger(cursor) || cursor < 0 || !Number.isInteger(pageSize) ||
      pageSize < 1 || pageSize > projectDirectoryLimits.maxPageSize) {
    throw new TypeError("Invalid project search parameters.");
  }
  const needle = query.trim().toLocaleLowerCase();
  const matches: ProjectDirectoryEntry[] = [];
  let matchIndex = 0;
  let hasMore = false;

  async function visit(directory: string, relativeDirectory = ""): Promise<void> {
    const children = await readdir(directory, { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      if (child.name.includes("\\") || child.name.includes("\0")) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${child.name}` : child.name;
      if (isWorkspaceExcludedPath(relativePath)) continue;
      if (isWorkspaceGeneratedPath(relativePath)) continue;
      const entry = await getEntry(root, relativeDirectory, child.name);
      if (relativePath.toLocaleLowerCase().includes(needle)) {
        if (matchIndex >= cursor) matches.push(entry);
        matchIndex += 1;
        if (matches.length > pageSize) { hasMore = true; return; }
      }
      if (entry.type === "directory") {
        await visit(path.join(directory, child.name), relativePath);
        if (hasMore) return;
      }
    }
  }

  await visit(root);
  const entries = matches.slice(0, pageSize);
  return { entries, cursor: hasMore ? cursor + entries.length : null, hasMore, pageSize };
}

export async function listProjectFiles(root: string): Promise<ProjectFileListing> {
  const entries: ProjectFileEntry[] = [];
  const excluded = {
    credentialFiles: 0,
    generatedDirectories: 0,
    largeFiles: 0,
    nonTextFiles: 0,
  };
  let fileCount = 0;
  let totalBytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  async function visit(directory: string, relativeDirectory = "") {
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children) {
      if (child.name.includes("\\") || child.name.includes("\0")) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${child.name}` : child.name;
      if (isWorkspaceGeneratedPath(relativePath)) {
        if (child.isDirectory()) excluded.generatedDirectories += 1;
        continue;
      }
      if (isWorkspaceExcludedPath(relativePath)) {
        excluded.credentialFiles += 1;
        continue;
      }

      const absolutePath = path.join(directory, child.name);
      const metadata = await lstat(absolutePath);
      if (metadata.isSymbolicLink()) continue;
      if (metadata.isDirectory()) {
        entries.push({ path: relativePath, name: child.name, type: "directory", size: null });
        if (entries.length > projectFileLimits.maxEntries) {
          throw new ProjectFileLimitError(`Project contains more than ${projectFileLimits.maxEntries.toLocaleString()} eligible files and folders.`);
        }
        await visit(absolutePath, relativePath);
        continue;
      }
      if (!metadata.isFile()) continue;
      if (metadata.size > projectFileLimits.maxFileBytes) {
        excluded.largeFiles += 1;
        continue;
      }

      const content = await readFile(absolutePath);
      if (content.includes(0)) {
        excluded.nonTextFiles += 1;
        continue;
      }
      try {
        decoder.decode(content);
      } catch {
        excluded.nonTextFiles += 1;
        continue;
      }

      fileCount += 1;
      totalBytes += content.byteLength;
      if (fileCount > projectFileLimits.maxFiles) {
        throw new ProjectFileLimitError(`Project exceeds the ${projectFileLimits.maxFiles.toLocaleString()}-file explorer limit.`);
      }
      if (totalBytes > projectFileLimits.maxTotalBytes) {
        throw new ProjectFileLimitError(`Project exceeds the ${Math.round(projectFileLimits.maxTotalBytes / (1024 * 1024))} MB explorer size limit.`);
      }
      entries.push({ path: relativePath, name: child.name, type: "file", size: content.byteLength });
      if (entries.length > projectFileLimits.maxEntries) {
        throw new ProjectFileLimitError(`Project contains more than ${projectFileLimits.maxEntries.toLocaleString()} eligible files and folders.`);
      }
    }
  }

  await visit(root);
  entries.sort((left, right) => {
    const parentLeft = path.posix.dirname(left.path);
    const parentRight = path.posix.dirname(right.path);
    if (parentLeft !== parentRight) return left.path.localeCompare(right.path);
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });

  return { entries, fileCount, totalBytes, excluded, limits: projectFileLimits };
}
