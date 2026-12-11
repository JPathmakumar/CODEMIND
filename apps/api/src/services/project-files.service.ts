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
