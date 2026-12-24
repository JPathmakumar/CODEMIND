import { isWorkspaceCredentialPath, isWorkspaceGeneratedPath } from "../../utils/ide-workspace-sync.js";
import { projectDirectoryLimits } from "../storage/file-access.service.js";

export function isSafeWorkspacePath(value: string) {
  return !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function isEligibleWorkspacePath(value: string) {
  return isSafeWorkspacePath(value) && !isWorkspaceCredentialPath(value) && !isWorkspaceGeneratedPath(value);
}

export function publicWorkspaceFiles(value: unknown) {
  const storedFiles = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const files: Record<string, string> = {};
  let credentialFiles = 0;
  let generatedPaths = 0;
  for (const [filePath, content] of Object.entries(storedFiles)) {
    if (isWorkspaceCredentialPath(filePath)) { credentialFiles += 1; continue; }
    if (isWorkspaceGeneratedPath(filePath)) { generatedPaths += 1; continue; }
    if (isSafeWorkspacePath(filePath) && typeof content === "string") files[filePath] = content;
  }
  return { files, excluded: { credentialFiles, generatedPaths } };
}

export function searchWorkspaceFiles(value: unknown, query: string, cursor: number, limit: number) {
  const storedFiles = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const matches = Object.entries(storedFiles)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" &&
      isEligibleWorkspacePath(entry[0]) && entry[0].toLocaleLowerCase().includes(query.toLocaleLowerCase()))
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
