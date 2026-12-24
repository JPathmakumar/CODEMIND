import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isWorkspaceCredentialPath, isWorkspaceGeneratedPath } from "../../utils/ide-workspace-sync.js";
import { isSafeWorkspacePath } from "../workspaces/workspace-file.service.js";

const repositoryStorage = fileURLToPath(new URL("../../../storage/repositories/", import.meta.url));

export async function readRepositoryFile(repositoryId: string | null, relativePath: string) {
  if (!repositoryId || !isSafeWorkspacePath(relativePath) || isWorkspaceCredentialPath(relativePath) || isWorkspaceGeneratedPath(relativePath)) return null;
  const root = path.resolve(repositoryStorage, repositoryId);
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(root + path.sep)) return null;
  const parts = relativePath.split("/");
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink() || (index < parts.length - 1 && !metadata.isDirectory()) || (index === parts.length - 1 && !metadata.isFile())) return null;
      if (index === parts.length - 1 && metadata.size <= 1_000_000) return await readFile(current, "utf8");
    } catch {
      return null;
    }
  }
  return null;
}
