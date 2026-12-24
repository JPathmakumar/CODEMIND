import { isWorkspaceCredentialPath, isWorkspaceGeneratedPath } from "../../utils/ide-workspace-sync.js";
import { projectDirectoryLimits } from "../storage/file-access.service.js";

function isSafeWorkspacePath(value: string) {
  return !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function workspaceDirectoryPage(value: unknown, directory: string, cursor: number, limit: number) {
  const storedFiles = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const prefix = directory ? `${directory}/` : "";
  const children = new Map<string, { path: string; name: string; type: "directory" | "file" | "unsupported"; size: number | null; reason?: string }>();
  const excluded = { credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 };
  const generatedDirectories = new Set<string>();
  for (const [filePath, content] of Object.entries(storedFiles)) {
    if (!isSafeWorkspacePath(filePath) || !filePath.startsWith(prefix)) continue;
    const remainder = filePath.slice(prefix.length);
    if (!remainder) continue;
    const [name, ...tail] = remainder.split("/");
    const childPath = prefix ? `${prefix}${name}` : name;
    if (isWorkspaceGeneratedPath(childPath)) {
      if (tail.length) generatedDirectories.add(childPath);
      continue;
    }
    if (isWorkspaceCredentialPath(filePath)) {
      if (!tail.length) excluded.credentialFiles += 1;
      continue;
    }
    if (tail.length) {
      if (!children.has(childPath)) children.set(childPath, { path: childPath, name, type: "directory", size: null });
      continue;
    }
    if (typeof content !== "string") continue;
    const size = Buffer.byteLength(content, "utf8");
    const unsupportedReason = content.includes("\0") ? "binary-file" : size > projectDirectoryLimits.maxFileBytes ? "file-too-large" : null;
    if (unsupportedReason === "binary-file") excluded.nonTextFiles += 1;
    if (unsupportedReason === "file-too-large") excluded.largeFiles += 1;
    children.set(childPath, {
      path: childPath,
      name,
      type: unsupportedReason ? "unsupported" : "file",
      size,
      ...(unsupportedReason ? { reason: unsupportedReason } : {}),
    });
  }
  excluded.generatedDirectories = generatedDirectories.size;
  const entries = [...children.values()].sort((left, right) => {
    const rank = (type: typeof left.type) => type === "directory" ? 0 : type === "file" ? 1 : 2;
    return rank(left.type) === rank(right.type) ? left.name.localeCompare(right.name) : rank(left.type) - rank(right.type);
  });
  const page = entries.slice(cursor, cursor + limit);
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
